const fs = require('node:fs/promises');
const { createReadStream } = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createHash } = require('node:crypto');
const { catalog, localChats } = require('./catalog');
const { observe, observeOutput, createMonitor } = require('./servers');
const { restartRequests } = require('./restartRequests');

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
  const questions = new Map();
  const plans = new Set();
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
        questions.clear();
        plans.clear();
        details.restarts=[];
        status = 'busy';
        break;
      case 'assistant.turn_start':
      case 'assistant.turn_end':
        if (status !== 'done' || type === 'assistant.turn_start') status = 'busy';
        break;
      case 'assistant.message':
        status = data.phase === 'final_answer' || (!data.phase && data.toolRequests?.length === 0)
          ? 'done' : 'busy';
        if (status === 'done') {
          pending.clear();
          questions.clear();
          plans.clear();
          details.restarts=restartRequests(data.content,at);
        }
        break;
      case 'session.task_complete':
        // Autopilot puts its final answer here instead of in an assistant message.
        pending.clear();
        questions.clear();
        plans.clear();
        status='done';
        details.restarts=restartRequests(data.summary,at);
        break;
      case 'tool.execution_start':
        if(data.toolName==='exit_plan_mode' && data.toolCallId) plans.add(data.toolCallId);
        if (['ask_user', 'vscode_askQuestions'].includes(data.toolName)) {
          pending.set(key, at);
          const prompt=data.arguments?.message ?? data.arguments?.questions?.map?.(q=>q.question).join('\n');
          questions.set(key,restartRequests(prompt,at));
        }
        status = 'busy';
        break;
      case 'permission.requested':
      case 'user_input.requested':
        pending.set(key, at);
        if(type==='user_input.requested') questions.set(key,restartRequests(data.question || data.message,at));
        status = 'busy';
        break;
      case 'human_response.recorded':
        plans.delete(data.toolCallId);
        continue;
      case 'permission.completed':
      case 'user_input.completed':
      case 'tool.execution_complete':
        if(type==='tool.execution_complete') plans.delete(data.toolCallId);
        pending.delete(key);
        questions.delete(key);
        status = 'busy';
        break;
      case 'session.error':
      case 'abort':
      case 'session.shutdown':
        pending.clear();
        questions.clear();
        plans.clear();
        if (type !== 'session.shutdown' || status !== 'done')
          status = type === 'session.error' ? 'error' : 'idle';
        break;
      default: continue;
    }
    time = at;
  }
  if(questions.size) details.restarts=[...new Map([...questions.values()].flat().map(r=>[r.port,r])).values()];
  details.planApproval=plans.size>0;
  if(details.planApproval) return 'help';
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

function addDay(days,time,amount) {
  const d=new Date(time);
  if(!Number.isFinite(d.getTime()) || d.getTime()<=0) return false;
  const key=`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
  days[key]=(days[key] || 0)+amount;
  return true;
}

function localReport() {
  let requests;
  function responseRequests(parts,time) {
    if(!Array.isArray(parts) || time<Date.now()-86400000) return [];
    return restartRequests(parts.filter(p=>p && !p.kind && typeof p.value==='string').map(p=>p.value).join('\n'),time);
  }
  const entry=({timestamp,copilotCredits,response})=>({timestamp,copilotCredits,restarts:responseRequests(response,timestamp)});
  function accept({kind,k,v,i}) {
    if(kind===0) requests=v.requests?.map(entry);
    else if(k?.[0]==='requests' && requests) {
      if(k.length===1 && kind===2 && Array.isArray(v)) {
        if(i!==undefined) requests.length=i;
        requests.push(...v.map(entry));
      } else if(k.length===2 && kind===1) requests[k[1]]=entry(v);
      else if(k.length===3 && k[2]==='response' && requests[k[1]]) {
        const request=requests[k[1]];
        const found=responseRequests(v,request.timestamp);
        if(found.length || kind===1) request.restarts=found;
      }
      else if(k.length===3 && ['timestamp','copilotCredits'].includes(k[2]) && requests[k[1]])
        requests[k[1]][k[2]]=kind===1?v:undefined;
      else if(k.length<=2 || ['timestamp','copilotCredits'].includes(k[2])) requests=undefined;
    }
  }
  function result() {
    const days={};
    let credits=0,missing=0,undated=0;
    for(const request of requests || []) {
      const amount=request?.copilotCredits;
      if(!Number.isFinite(amount) || amount<0) { missing++; continue; }
      credits+=amount;
      if(!addDay(days,request.timestamp,amount)) undated++;
    }
    const restarts=requests?.at(-1)?.restarts;
    return {days,credits:requests?.length && !missing?credits:null,partial:!!(missing || undated),
      ...(restarts?.length?{restarts}:{})};
  }
  return {accept,result};
}

function localCredits(lines) {
  const report=localReport();
  for(const line of lines) if(line.trim()) report.accept(JSON.parse(line));
  return report.result().credits;
}

function agentReport() {
  const days={};
  const times=new Map();
  let previous=null,partial=false;
  function accept({id,type,timestamp,data,agentId}) {
    if(type==='user.message' && id && !agentId) times.set(id,timestamp);
    if(agentId || !['session.usage_checkpoint','session.shutdown'].includes(type)) return;
    const {credits}=usageSnapshot(data,timestamp);
    if(credits===null) return;
    // Checkpoints and shutdown can repeat the same lifetime total across midnight.
    if(previous!==null && credits<previous) { partial=true; return; }
    if(credits!==previous && !addDay(days,timestamp,credits-(previous ?? 0))) partial=true;
    previous=credits;
  }
  function result(chat) {
    const dated={...days};
    const extra=(chat?.credits ?? 0)-(previous ?? 0);
    if(extra>0 && addDay(dated,times.get(chat.creditEvent),extra))
      return {days:dated,credits:chat.credits,partial};
    return {days:dated,credits:previous,partial:partial || extra>0};
  }
  return {accept,result};
}

async function readPrices(file,local,size,start,report) {
  if(!size) return 0;
  const input=createReadStream(file,{start,end:size-1,highWaterMark:256*1024});
  let offset=start,parts=[];
  function accept(line) {
    if(!line.trim()) return;
    if(local) {
      if(/^\{"kind":[12],"k":\["requests",\d+,"(?!timestamp"|copilotCredits")/.test(line) &&
        !(/"response"\]/.test(line.slice(0,100)) && /restart|start|nytt/i.test(line))) return;
    } else if(!line.includes('session.usage_checkpoint') && !line.includes('session.shutdown') && !line.includes('"user.message"')) return;
    report.accept(JSON.parse(line));
  }
  try {
    // Split on LF only: readline also splits on U+2028, which is valid inside JSON strings.
    for await(const chunk of input) {
      let from=0,at;
      while((at=chunk.indexOf(10,from))>=0) {
        parts.push(chunk.subarray(from,at));
        const line=Buffer.concat(parts);
        parts=[];
        from=at+1;
        offset+=line.length+1;
        accept(line.toString('utf8'));
      }
      parts.push(chunk.subarray(from));
    }
  } finally { input.destroy(); }
  // An unterminated last line is still being written and is read next time.
  return offset;
}

function priceIndex() {
  const cache=new Map();
  let queue=Promise.resolve();
  return (row,file,stat,errors,chat)=>{
    const local=!!row.localId;
    const {size,mtimeMs}=stat;
    const stamp=`${size}:${mtimeMs}`;
    let item=cache.get(file);
    if(!item?.loading && item?.stamp!==stamp) {
      const append=!local && item?.offset && size>item.offset && item.ino===stat.ino;
      item={stamp,ino:stat.ino,loading:true,summary:item?.summary,
        report:append?item.report:local?localReport():agentReport(),offset:append?item.offset:0};
      cache.set(file,item);
      // Index one log at a time so large historical chats do not block the dashboard.
      queue=queue.then(async()=>{
        try {
          item.offset=await readPrices(file,local,size,item.offset,item.report);
          item.summary=item.report.result();
          if(local) delete item.report;
        } catch(error) {
          item.offset=0;
          item.error=error.code || error.name;
        } finally { item.loading=false; }
      });
    }
    if(item.error) errors.push(`${row.id.slice(-6)}: Kan ikke lese prishistorikk (${item.error})`);
    const summary=local || item.loading || item.error ? item.summary : item.report.result(chat);
    if(local && !item.loading && !item.error) row.restarts=summary?.restarts;
    if(Number.isFinite(summary?.credits) && summary.credits>(row.usage?.credits ?? -1))
      row.usage={...row.usage,credits:summary.credits};
    row.prices={days:summary?.days || {},loading:item.loading,
      partial:!!(item.error || summary?.partial || (row.usage?.credits ?? 0)>(summary?.credits ?? 0)+1e-8)};
  };
}

function createScanner(root = path.join(os.homedir(), '.copilot', 'session-state'),
                       code = path.join(process.env.APPDATA, 'Code')) {
  const cache = new Map();
  const localCache = new Map();
  const indexPrices=priceIndex();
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
        const stat=await fs.stat(file);
        const { size, mtimeMs } = stat;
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
            servers: [...details.servers], model: details.model, allow: details.allow, restarts:details.restarts,
            planApproval:details.planApproval } };
          cache.set(id, row);
        }
        const chat = chats.get(id);
        chats.delete(id);
        if (!chat?.archived) {
          const combined=combine(row.item,chat);
          indexPrices(combined,file,stat,errors,chat);
          rows.push(combined);
        }
      } catch (error) {
        if (error.code !== 'ENOENT') errors.push(`${id.slice(0, 6)}: ${error.code || 'Ukjent loggformat'}`);
      }
    }
    for (const chat of chats.values()) {
      // VS Code also lists chats that were opened but never used. They have no title and no log.
      if (!chat.archived && chat.title) rows.push(combine({ status:'unknown', servers:[] }, chat));
    }
    for (const chat of local.values()) {
      const row=combine({ status:chat.status, servers:[] }, chat);
      if(chat.file.endsWith('.jsonl')) {
        try {
          indexPrices(row,chat.file,await fs.stat(chat.file),errors);
        } catch(error) {
          errors.push(`${chat.localId.slice(0,6)}: Kan ikke lese lokal kredittbruk (${error.code || error.name})`);
        }
      }
      rows.push(row);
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
    repository: log.repository, status, time, planApproval:log.planApproval,
    model: chat?.model || (log.model && `${log.model} (sist brukt)`) || 'Ukjent',
    allow, usage, servers: log.servers, restarts:log.restarts, linked: !!chat && !chat.localId, localId:chat?.localId };
}

module.exports = { createScanner, statusOf, combine, monthElapsed, localCredits, agentReport, localReport, readPrices };
