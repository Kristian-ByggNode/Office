const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { createHash } = require('node:crypto');
const { catalog, localChats } = require('./catalog');
const { observe, observeOutput, createMonitor } = require('./servers');

function usageSnapshot(data, timestamp) {
  const snapshot = data.accountingSnapshot || data;
  const providers = snapshot.providerModelMetrics || data.providerModelMetrics;
  const metrics = providers?.length ? providers.map(p => p.metrics) :
    Object.values(snapshot.modelMetrics || data.modelMetrics || {});
  const valid = n => Number.isSafeInteger(n) && n >= 0;
  const sum = key => metrics.length && metrics.every(m => valid(m?.usage?.[key]))
    ? metrics.reduce((total, m) => total + m.usage[key], 0) : null;
  const nano = snapshot.totalNanoAiu ?? data.totalNanoAiu;
  const status = snapshot.aiCreditsStatus ?? data.aiCreditsStatus;
  return {
    input: sum('inputTokens'), output: sum('outputTokens'),
    credits: valid(nano) && (!status || status === 'complete') ? nano / 1e9 : null,
    timestamp
  };
}

function statusOf(text, now = Date.now(), details = { servers: new Set() }) {
  const pending = new Map();
  let status = 'unknown';
  let time = 0;
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    const { type, data = {}, timestamp, agentId } = JSON.parse(line);
    if (type === 'tool.execution_complete') observeOutput(data, details.servers);
    if (type === 'tool.execution_start' || type === 'external_tool.requested') observe(data, details.servers);
    if (agentId) {
      // A delegated turn can fill the entire tail. Only the parent can finish the chat.
      if (['assistant.turn_start','assistant.message','tool.execution_start','tool.execution_complete',
          'subagent.started','subagent.completed'].includes(type)) {
        if (status==='unknown') status='busy';
        if (status==='busy') time=Date.parse(timestamp);
      }
      continue;
    }
    // These are cumulative reports, not increments from individual model calls.
    if (type === 'session.usage_checkpoint' || type === 'session.shutdown') {
      const report = usageSnapshot(data, timestamp);
      if (report.input !== null || report.credits !== null) details.usage = report;
    }
    if (type === 'session.model_change') details.model = data.newModel;
    if (type === 'assistant.message' && data.model) details.model = data.model;
    if (type === 'session.permissions_changed' && typeof data.allowAllPermissions === 'boolean')
      details.allow = data.allowAllPermissions ? 'På' : 'Av';
    const at = Date.parse(timestamp);
    const key = data.requestId || data.toolCallId;
    switch (type) {
      case 'user.message':
        pending.clear();
        status = 'busy';
        break;
      case 'assistant.turn_start':
      case 'assistant.turn_end':
        if (status !== 'done' || type === 'assistant.turn_start') status = 'busy';
        break;
      case 'assistant.message':
        status = data.phase === 'final_answer' || (!data.phase && data.toolRequests?.length === 0)
          ? 'done' : 'busy';
        if (status === 'done') pending.clear();
        break;
      case 'tool.execution_start':
        if (['ask_user', 'vscode_askQuestions'].includes(data.toolName)) pending.set(key, at);
        status = 'busy';
        break;
      case 'permission.requested':
      case 'user_input.requested':
        pending.set(key, at);
        status = 'busy';
        break;
      case 'permission.completed':
      case 'user_input.completed':
      case 'tool.execution_complete':
        pending.delete(key);
        status = 'busy';
        break;
      case 'session.error':
      case 'abort':
      case 'session.shutdown':
        pending.clear();
        if (type !== 'session.shutdown' || status !== 'done')
          status = type === 'session.error' ? 'error' : 'idle';
        break;
      default: continue;
    }
    time = at;
  }
  if ([...pending.values()].some(at => now - at >= 2500)) return 'help';
  if (status === 'busy' && now - time > 1800000) return 'unknown';
  return status;
}

function field(yaml, name) {
  const value = yaml.match(new RegExp(`^${name}: (.+)$`, 'm'))?.[1].trim() || '';
  if (value.startsWith('"')) return JSON.parse(value);
  return value.replace(/^'|'$/g, '').replaceAll("''", "'");
}

async function readTail(file, size) {
  const length = Math.min(size, 512 * 1024);
  const handle = await fs.open(file, 'r');
  try {
    const buffer = Buffer.alloc(length);
    const { bytesRead } = await handle.read(buffer, 0, length, size - length);
    const text = buffer.toString('utf8', 0, bytesRead);
    const start = size > length ? text.indexOf('\n') + 1 : 0;
    return text.slice(start, text.lastIndexOf('\n') + 1);
  } finally {
    await handle.close();
  }
}

function localCredits(lines) {
  let amounts;
  for(const line of lines) {
    if(!line.trim()) continue;
    const {kind,k,v,i}=JSON.parse(line);
    if(kind===0) amounts=v.requests?.map(r=>r.copilotCredits);
    else if(k?.[0]==='requests' && amounts) {
      if(k.length===1 && kind===2 && Array.isArray(v)) {
        if(i!==undefined) amounts.length=i;
        amounts.push(...v.map(r=>r.copilotCredits));
      } else if(k.length===2 && kind===1) amounts[k[1]]=v.copilotCredits;
      else if(k.length===3 && k[2]==='copilotCredits' && kind===1) amounts[k[1]]=v;
      else if(k.length<=2 || k[2]==='copilotCredits') return null;
    }
  }
  if(!amounts?.length || !Array.from(amounts).every(n=>Number.isFinite(n) && n>=0)) return null;
  return amounts.reduce((sum,n)=>sum+n,0);
}

function createScanner(root = path.join(os.homedir(), '.copilot', 'session-state'),
                       code = path.join(process.env.APPDATA, 'Code')) {
  const cache = new Map();
  const localCache = new Map();
  const costs=new Map();
  const monitor = createMonitor();
  return async () => {
    const rows = [];
    const errors = [];
    let chats = new Map();
    const local = await localChats(code, errors, localCache);
    try {
      chats = catalog(code, errors);
      if (!chats.size && !local.size) errors.push('Ingen chatter i VS Code-katalogen. Viser bare lokale logger.');
    } catch (error) {
      errors.push(`VS Code-katalogen er utilgjengelig (${error.code || error.message}). Viser lokale logger.`);
    }
    const entries = await fs.readdir(root, { withFileTypes: true }).catch(error => {
      if (!chats.size && !local.size) throw error;
      errors.push(`Arbeidslogger utilgjengelige (${error.code}). Viser chatkatalogen.`);
      return [];
    });
    for (const dir of entries) {
      const id = dir.name;
      if (!dir.isDirectory() || !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id)) continue;
      try {
        const folder = path.join(root, id);
        const file = path.join(folder, 'events.jsonl');
        const meta = path.join(folder, 'workspace.yaml');
        const { size, mtimeMs } = await fs.stat(file);
        const stamp = `${mtimeMs}:${size}:${(await fs.stat(meta)).mtimeMs}`;
        let row = cache.get(id);
        if (row?.stamp !== stamp || Date.now() >= row.refresh) {
          const yaml = await fs.readFile(meta, 'utf8');
          if (field(yaml, 'client_name') !== 'vscode-agent-host') continue;
          const directory = field(yaml, 'git_root') || field(yaml, 'cwd');
          const repository = field(yaml, 'repository');
          const title = field(yaml, 'user_named') === 'true' ? field(yaml, 'name') : '';
          const details = { servers: new Set(), usage: size >= row?.size ? row.item.usage : undefined };
          const status = statusOf(await readTail(file, size), Date.now(), details);
          // Recheck delayed approvals and stale work even when the log stops changing.
          const refresh = status === 'busy' ? (Date.now() - mtimeMs < 5000 ? Date.now() + 1500 : mtimeMs + 1800001) : Infinity;
          row = { stamp, size, refresh, item: { id, title, directory, repository, status, time: mtimeMs, usage: details.usage,
            servers: [...details.servers], model: details.model, allow: details.allow } };
          cache.set(id, row);
        }
        const chat = chats.get(id);
        chats.delete(id);
        if (!chat?.archived) rows.push(combine(row.item, chat));
      } catch (error) {
        if (error.code !== 'ENOENT') errors.push(`${id.slice(0, 6)}: ${error.code || 'Ukjent loggformat'}`);
      }
    }
    for (const chat of chats.values()) {
      if (!chat.archived) rows.push(combine({ status:'unknown', servers:[] }, chat));
    }
    for (const chat of local.values()) {
      if(chat.file.endsWith('.jsonl') && !monthElapsed(chat.time)) {
        try {
          const {size,mtimeMs}=await fs.stat(chat.file);
          const previous=costs.get(chat.id);
          if(size<=32*1024*1024) {
            if(previous?.stamp!==`${size}:${mtimeMs}`) {
              const text=await fs.readFile(chat.file,'utf8');
              const credits=localCredits(text.split('\n'));
              costs.set(chat.id,{stamp:`${size}:${mtimeMs}`,credits});
            }
            chat.credits=costs.get(chat.id).credits;
          }
        } catch(error) {
          errors.push(`${chat.localId.slice(0,6)}: Kan ikke lese lokal kredittbruk (${error.code || error.name})`);
        }
      }
      rows.push(combine({ status:chat.status, servers:[] }, chat));
    }
    const repos = new Map(rows.filter(r => r.repository).map(r => [r.folderKey, r.repository]));
    for (const row of rows) {
      row.repository ||= repos.get(row.folderKey);
      row.group = createHash('sha256').update(row.folderKey || row.repository?.toLowerCase() || row.id).digest('hex');
      delete row.folderKey;
    }
    await monitor(rows, errors);
    const order = ['help', 'error', 'busy', 'done', 'unknown', 'idle', 'sleep'];
    rows.sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status) || b.time - a.time);
    return { rows, errors };
  };
}

function monthElapsed(time, now = Date.now()) {
  if (!Number.isFinite(time) || time <= 0) return false;
  const anniversary = new Date(time);
  const day = anniversary.getDate();
  anniversary.setMonth(anniversary.getMonth()+1, 1);
  const end = new Date(anniversary.getFullYear(), anniversary.getMonth()+1, 0);
  anniversary.setDate(Math.min(day, end.getDate()));
  return now >= anniversary.getTime();
}

function combine(log, chat) {
  const id = chat?.id || log.id;
  const folder = chat?.directory || log.directory || '';
  const allow = chat?.allow && chat.allow !== 'Ukjent' ? chat.allow :
    log.allow ? `${log.allow} (sist logget)` : 'Ukjent';
  const time = Math.max(log.time || 0, chat?.time || 0);
  const status = monthElapsed(time) && !['busy','help'].includes(log.status) ? 'sleep' : log.status;
  const usage=Number.isFinite(chat?.credits) && (!Number.isFinite(log.usage?.credits) || chat.credits>log.usage.credits)
    ? {...log.usage,credits:chat.credits,timestamp:undefined} : log.usage;
  return { id, title: chat?.title || log.title || `Økt ${id.slice(0,6)}`,
    folderKey: folder.toLowerCase(), folder, project: path.basename(folder) || 'Uten mappe',
    repository: log.repository, status, time,
    model: chat?.model || (log.model && `${log.model} (sist brukt)`) || 'Ukjent',
    allow, usage, servers: log.servers, linked: !!chat && !chat.localId, localId:chat?.localId };
}

module.exports = { createScanner, statusOf, combine, monthElapsed, localCredits };
