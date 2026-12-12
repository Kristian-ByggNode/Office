const path = require('node:path');
const { stat } = require('node:fs/promises');

function selectChat(chats, target) {
  const matches = [...chats.values()].filter(chat => {
    if (chat.archived) return false;
    if (target.id) return chat.id === target.id;
    return target.project && target.title && chat.title === target.title &&
      path.basename(chat.directory) === target.project;
  });
  if (!matches.length) throw new Error('Fant ikke en aktiv chat med denne ID-en eller dette prosjektet og navnet.');
  if (matches.length > 1) throw new Error('Flere chatter har samme navn. Velg riktig medarbeider i VS Code-kontoret.');
  const chat = matches[0];
  if (!path.isAbsolute(chat.directory)) throw new Error('Chatten mangler en lokal prosjektmappe.');
  return chat;
}

async function openProject(vscode, chat) {
  if (!(await stat(chat.directory)).isDirectory()) throw new Error('Prosjektmappen er ikke tilgjengelig.');
  // Send both resources together so the destination window, not Office, selects the chat.
  await vscode.commands.executeCommand('_files.windowOpen',
    [{ folderUri: vscode.Uri.file(chat.directory) }],
    { forceNewWindow: true, chatSessionToOpen: vscode.Uri.from({
      scheme: 'agent-host-copilotcli', path: `/${chat.id}`
    }) });
}

async function dismiss(vscode, scan, id) {
  async function sleeping() {
    const { rows, errors } = await scan();
    const matches = rows.filter(r => r.id === id && r.linked && r.status === 'sleep');
    if (errors.length || matches.length !== 1)
      throw new Error('Kan ikke bekrefte at chatten fortsatt sover. Sletting avbrutt.');
    return matches[0];
  }
  const row = await sleeping();
  const choice = await vscode.window.showWarningMessage(`Slette chatten «${row.title}»?`, {
    modal:true,
    detail:`${row.project} · ${row.id}\nSist aktiv: ${new Date(row.time).toLocaleString('nb-NO')}\nDu kan miste hele samtalehistorikken. VS Code vil be om endelig bekreftelse.`
  }, 'Fortsett til sletting');
  if (choice !== 'Fortsett til sletting') return;
  const current = await sleeping();
  if (row.title !== current.title || row.time !== current.time || row.group !== current.group)
    throw new Error('Chatten har endret seg. Sletting avbrutt.');
  const providerType = 'agent-host-copilotcli';
  await vscode.commands.executeCommand('agentSession.delete', {
    providerType, resource:vscode.Uri.from({ scheme:providerType, path:`/${row.id}` })
  });
}

module.exports = { selectChat, openProject, dismiss };
