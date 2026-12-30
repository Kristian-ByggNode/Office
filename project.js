const path = require('node:path');
const { watch } = require('node:fs');
const { mkdir, readFile, rename, rm, stat, writeFile } = require('node:fs/promises');
const { createHash, randomUUID } = require('node:crypto');

async function startWindowFocus(vscode, context, renameLocal) {
  const dir = context.globalStorageUri.fsPath;
  await mkdir(dir, { recursive:true });
  const name = 'office-focus.json';
  const file = path.join(dir,name);
  const started = Date.now();
  let last, disposed=false;
  async function receive(initial=false) {
    let raw;
    try { raw=await readFile(file,'utf8'); }
    catch(error) { if(error.code==='ENOENT') return; throw error; }
    const request = JSON.parse(raw);
    const renameId=request.renameLocal;
    if(initial && !renameId) return;
    const folders = vscode.workspace.workspaceFolders;
    const workspace = vscode.workspace.workspaceFile;
    if (disposed || request.id===last || !Number.isFinite(request.time) ||
        (!renameId && request.time<started) || Math.abs(Date.now()-request.time)>(renameId?30000:2000) ||
        (workspace ? workspace.scheme!=='file' || !request.workspaceFile ||
          path.relative(workspace.fsPath,request.workspaceFile)!=='' : !!request.workspaceFile) ||
        folders?.length!==1 || folders[0].uri.scheme!=='file' ||
        path.relative(folders[0].uri.fsPath,request.directory)!=='') return;
    last=request.id;
    if(renameId) {
      if(!renameLocal || typeof renameId!=='string' || !renameId.startsWith('local:')) return;
      try {
        if(context.workspaceState.get('lastLocalRename')===request.id) return;
        await context.workspaceState.update('lastLocalRename',request.id);
        await renameLocal(renameId,folders[0].uri.fsPath);
      }
      catch(error) { vscode.window.showErrorMessage(`Kan ikke endre chatnavn: ${error.message}`); }
      return;
    }
    await vscode.commands.executeCommand('workbench.action.switchToMainWindow');
  }
  const watcher=watch(dir,(_event,filename)=>{
    if(filename!==name) return;
    receive().catch(error=>console.error('ByggNode Office: vindusfokus',error));
  });
  watcher.on('error',error=>console.error('ByggNode Office: vindusovervåking',error));
  context.subscriptions.push({dispose(){disposed=true;watcher.close();}});
  if(renameLocal) void receive(true).catch(error=>console.error('ByggNode Office: lokal chat',error));
  return async (directory,workspaceFile,renameLocal)=>{
    const id=randomUUID();
    const temp=path.join(dir,`${id}.tmp`);
    try {
      await writeFile(temp,JSON.stringify({id,directory,workspaceFile,renameLocal,time:Date.now()}));
      await rename(temp,file);
    } finally {
      await rm(temp,{force:true});
    }
  };
}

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

function workspacePath(storage,chat) {
  // VS Code keys window layout and editor history by workspace URI, not chat title.
  const key=createHash('sha256').update(JSON.stringify([path.resolve(chat.directory).toLowerCase(),chat.id])).digest('hex');
  return path.join(storage,'agent-windows',`${key}.code-workspace`);
}

function windowTitle(chat) {
  const title=`${chat.title || chat.id} · ${path.basename(chat.directory)}`.replaceAll('${','$ {');
  return `${title} · \${dirty}\${activeEditorShort}\${separator}\${appName}`;
}

async function syncWindowTitle(storage,chat) {
  const file=workspacePath(storage,chat);
  let raw;
  try { raw=await readFile(file,'utf8'); }
  catch(error) { if(error.code==='ENOENT') return; throw error; }
  // Preserve comments and custom settings in the generated JSONC workspace.
  const field=/^(\s*"window\.title"\s*:\s*)("(?:[^"\\]|\\.)*")/m.exec(raw);
  if(!field || !JSON.parse(field[2]).endsWith(' · ${dirty}${activeEditorShort}${separator}${appName}')) return;
  const title=JSON.stringify(windowTitle(chat));
  if(field[2]!==title)
    await writeFile(file,raw.slice(0,field.index)+field[1]+title+raw.slice(field.index+field[0].length));
}

async function agentWorkspace(storage,chat) {
  const file=workspacePath(storage,chat);
  await mkdir(path.dirname(file),{recursive:true});
  const contents=JSON.stringify({
    folders:[{path:chat.directory}],
    settings:{'window.title':windowTitle(chat)}
  },null,2);
  try {
    await writeFile(file,contents,{flag:'wx'});
  } catch(error) {
    if(error.code!=='EEXIST') throw error;
    await syncWindowTitle(storage,chat);
  }
  return file;
}

function chatResource(vscode,chat) {
  return vscode.Uri.from(chat.localId ? {
    scheme:'vscode-chat-session', authority:'local', path:`/${Buffer.from(chat.localId).toString('base64url')}`
  } : {
    scheme:'agent-host-copilotcli', path:`/${chat.id}`
  });
}

async function renameChat(vscode,chat) {
  const resource=chatResource(vscode,chat);
  await vscode.commands.executeCommand('agentSession.rename',{
    resource,providerType:chat.localId?'local':resource.scheme,label:chat.title || chat.id
  });
}

async function openProject(vscode, chat, storage) {
  if (!(await stat(chat.directory)).isDirectory()) throw new Error('Prosjektmappen er ikke tilgjengelig.');
  // Local chat history belongs to the original folder's workspaceStorage.
  const workspaceFile=chat.localId ? undefined : await agentWorkspace(storage,chat);
  const target=workspaceFile ? {workspaceUri:vscode.Uri.file(workspaceFile)} : {folderUri:vscode.Uri.file(chat.directory)};
  // Send both resources together so the destination window, not Office, selects the chat.
  await vscode.commands.executeCommand('_files.windowOpen',
    [target],
    { forceNewWindow: true, chatSessionToOpen: chatResource(vscode,chat) });
  return workspaceFile;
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

module.exports = { selectChat, openProject, dismiss, startWindowFocus, renameChat, syncWindowTitle };
