const path = require('node:path');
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
  }
  if (records.length && !chats.size) throw new Error('Ukjent format på chat-ID');
  return chats;
}

module.exports = { catalog, approval };
