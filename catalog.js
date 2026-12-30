const path = require('node:path');
const fs = require('node:fs/promises');
const { fileURLToPath } = require('node:url');

function query(file, sql) {
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    return db.prepare(sql).all();
  } finally {
    db.close();
  }
}

function approval(chat, config) {
  const mode = chat?.values?.autoApprove ?? config?.effectiveApprovalMode ?? config?.autoApprove;
  switch (mode) {
    case 'autoApprove': return 'På';
    case 'assisted': return 'Av · Assistert';
    case 'default': return 'Av';
    default: return 'Ukjent';
  }
}

function catalog(code, errors) {
  const chats = new Map();
  const records = query(path.join(code, 'User', 'globalStorage', 'agent-host.db'), `
    SELECT owner_session_uri, provider_data, metadata, payload, archived
    FROM chats_v2 JOIN sessions_v2 ON session_uri = owner_session_uri
    WHERE tombstoned = 0 AND parent_chat IS NULL AND provider = 'copilotcli'`);
  for (const record of records) {
    const id = /^copilotcli:\/([\da-f-]{36})$/i.exec(record.owner_session_uri)?.[1];
    if (!id) continue;
    const provider = JSON.parse(record.provider_data || '{}');
    const session = JSON.parse(record.payload).data;
    const chat = JSON.parse(record.metadata || '{}').data;
    const uri = session.workingDirectories?.[0];
    const directory = uri?.startsWith('file:') ? fileURLToPath(uri) : '';
    const item = {
      id, directory, archived: !!(record.archived || session.isArchived),
      title: chat?.summary || session.summary, model: provider.model?.id,
      time: Number(session.modifiedTime) || 0, allow: 'Ukjent'
    };
    chats.set(provider.sdkSessionId || id, item);
    if (item.archived) continue;
    try {
      const values = query(path.join(code, 'agentSessionData', id, 'session.db'), `
        SELECT key,value FROM session_metadata WHERE key IN
        ('agentHost.chatConfigValues','configValues','copilot.model','customTitle')`);
      const m = Object.fromEntries(values.map(({ key, value }) => [key, value]));
      item.allow = approval(JSON.parse(m['agentHost.chatConfigValues'] || '{}'), JSON.parse(m.configValues || '{}'));
      item.model ||= JSON.parse(m['copilot.model'] || '{}')?.id;
      item.title = m.customTitle || item.title;
    } catch (error) {
      errors.push(`${id.slice(0,6)}: Kan ikke lese chatvalg (${error.code || error.name})`);
    }
    try {
      const [turn]=query(path.join(code,'agentSessionData',id,'session.db'),`
        SELECT u.usage,t.event_id FROM turn_usage u LEFT JOIN turns t ON t.id=u.turn_id
        ORDER BY u.rowid DESC LIMIT 1`);
      if(turn) {
        const meta=JSON.parse(turn.usage)?._meta;
        const usage=meta?.copilotUsage;
        if(usage?.sessionAiCreditsStatus==='complete' && Number.isSafeInteger(usage.sessionTotalNanoAiu) &&
            usage.sessionTotalNanoAiu>=0) {
          item.credits=usage.sessionTotalNanoAiu/1e9;
          item.creditEvent=turn.event_id;
        }
        if(item.model==='auto' && typeof meta?.autoModeResolved?.chosenModel==='string')
          item.model=`Copilot Fusion · ${meta.autoModeResolved.chosenModel}`;
      }
    } catch (error) {
      if(!error.message.includes('no such table: turn_usage'))
        errors.push(`${id.slice(0,6)}: Kan ikke lese forbruk (${error.code || error.name})`);
    }
  }
  if (records.length && !chats.size) throw new Error('Ukjent format på chat-ID');
  return chats;
}

async function localChats(code, errors, cache = new Map()) {
  const root = path.join(code, 'User', 'workspaceStorage');
  const chats = new Map();
  const folders = await fs.readdir(root).catch(error => {
    if (error.code !== 'ENOENT') errors.push(`Lokale chatter: ${error.code}`);
    return [];
  });
  for (const folder of folders) {
    if (!/^[a-f0-9]{32}$/i.test(folder)) continue;
    const base = path.join(root, folder);
    const db = path.join(base, 'state.vscdb');
    const workspace = path.join(base, 'workspace.json');
    try {
      const files = await fs.readdir(path.join(base, 'chatSessions'));
      const wal = await fs.stat(db + '-wal').catch(error => {
        if (error.code !== 'ENOENT') throw error;
      });
      const stamp = `${(await fs.stat(db)).mtimeMs}:${wal?.mtimeMs}:${(await fs.stat(workspace)).mtimeMs}`;
      let data = cache.get(folder);
      if (data?.stamp !== stamp) {
        const uri = JSON.parse(await fs.readFile(workspace, 'utf8')).folder;
        if (!uri?.startsWith('file:')) continue;
        const [record] = query(db, `SELECT CAST(value AS TEXT) AS value FROM ItemTable
          WHERE key = 'chat.ChatSessionStore.index'`);
        const entries = record ? Object.values(JSON.parse(record.value).entries) : [];
        data = { stamp, directory:fileURLToPath(uri), entries:entries.map(
          ({sessionId, title, lastMessageDate, timing, lastResponseState, isExternal, isEmpty, isArchived}) =>
            ({sessionId, title, lastMessageDate, timing, lastResponseState, isExternal, isEmpty, isArchived})) };
        cache.set(folder, data);
      }
      for (const entry of data.entries) {
        const { sessionId:id, timing, lastResponseState:state } = entry;
        if (entry.isExternal || entry.isEmpty || entry.isArchived || !/^[\da-f-]{36}$/i.test(id)) continue;
        const file = files.find(name => name === `${id}.jsonl` || name === `${id}.json`);
        if (!file) continue;
        let time = Math.max(entry.lastMessageDate || 0, timing?.lastRequestEnded || 0);
        let status = ['busy','done','idle','error','help'][state] || 'unknown';
        // VS Code persists unfinished local responses as interrupted until the final update.
        if (state === 2 && timing?.lastRequestStarted && timing.lastRequestStarted === timing.lastRequestEnded) {
          time = Math.max(time, (await fs.stat(path.join(base,'chatSessions',file))).mtimeMs);
          status = 'busy';
        }
        if (['busy','help'].includes(status) && Date.now()-time > 1800000) status = 'unknown';
        chats.set(`local:${folder}:${id}`, {
          id:`local:${folder}:${id}`, localId:id, directory:data.directory, title:entry.title, time, status,
          file:path.join(base,'chatSessions',file)
        });
      }
    } catch (error) {
      if (error.code !== 'ENOENT') errors.push(`Lokal chatindeks ${folder.slice(0,6)}: ${error.code || error.name}`);
    }
  }
  return chats;
}

module.exports = { catalog, approval, localChats };
