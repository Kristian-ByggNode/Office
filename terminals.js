const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

function projectFolder(cwd, folders) {
  if (!cwd) return folders.length === 1 ? folders[0] : '';
  return folders.filter(folder => {
    const relative = path.relative(folder,cwd);
    return !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`);
  }).sort((a,b)=>b.length-a.length)[0] || cwd;
}

function startTerminals(vscode, context) {
  const dir = path.join(context.globalStorageUri.fsPath,'terminals');
  const file = path.join(dir,`${randomUUID()}.json`);
  const executions = new Map();
  let disposed=false, writing=false, warning='';
  async function publish() {
    if (writing || disposed) return;
    writing=true;
    try {
      await fs.mkdir(dir,{recursive:true});
      const folders=(vscode.workspace.workspaceFolders || []).filter(f=>f.uri.scheme==='file').map(f=>f.uri.fsPath);
      const terminals=await Promise.all(vscode.window.terminals.map(async terminal=>{
        const current=executions.get(terminal);
        const cwd=current?.cwd || terminal.shellIntegration?.cwd || terminal.creationOptions.cwd;
        const local=typeof cwd==='string' ? cwd : cwd?.scheme==='file' ? cwd.fsPath : '';
        const pid=await terminal.processId;
        return {folder:projectFolder(local,folders), pid, name:terminal.name,
          state:current ? 'Kjører' : executions.has(terminal) ? 'Ledig' : 'Åpen'};
      }));
      if (disposed) return;
      await fs.writeFile(file+'.tmp',JSON.stringify(terminals));
      await fs.rename(file+'.tmp',file);
      warning='';
    } catch(error) {
      if (warning!==error.message) console.error('ByggNode Office: terminalstatus',error);
      warning=error.message;
    } finally {
      writing=false;
      if(disposed) await fs.rm(file,{force:true});
    }
  }
  if (!vscode.env.remoteName) {
    const timer=setInterval(publish,5000);
    context.subscriptions.push(
      vscode.window.onDidOpenTerminal(publish),
      vscode.window.onDidCloseTerminal(t=>{executions.delete(t);publish();}),
      vscode.window.onDidStartTerminalShellExecution(e=>{executions.set(e.terminal,e.execution);publish();}),
      vscode.window.onDidEndTerminalShellExecution(e=>{
        if (!executions.get(e.terminal) || executions.get(e.terminal)===e.execution) executions.set(e.terminal,null);
        publish();
      }),
      {dispose(){
        disposed=true;
        clearInterval(timer);
        fs.rm(file,{force:true}).catch(error=>console.error('ByggNode Office: terminalopprydding',error));
      }}
    );
    void publish();
  }
  let checked=0, roots='', ports=new Map(), portError='';
  return async function read(errors, guard) {
    await fs.mkdir(dir,{recursive:true});
    if (warning) errors.push(`Terminalstatus: ${warning}`);
    const terminals=[];
    for (const filename of await fs.readdir(dir)) {
      if (!/^[a-f0-9-]{36}\.json$/.test(filename)) continue;
      const source=path.join(dir,filename);
      try {
        const age=Date.now()-(await fs.stat(source)).mtimeMs;
        if(age>15000) continue;
        terminals.push(...JSON.parse(await fs.readFile(source,'utf8')));
      } catch(error) {
        if(error.code!=='ENOENT') errors.push(`Kan ikke lese terminalstatus: ${error.message}`);
      }
    }
    const ids=terminals.map(t=>t.pid).filter(pid=>Number.isSafeInteger(pid) && pid>0);
    const key=ids.sort((a,b)=>a-b).join(',');
    if((ids.length || guard) && (key!==roots || Date.now()-checked>=(portError?3000:15000))) {
      roots=key;
      checked=Date.now();
      try {
        ports=await terminalPorts(ids);
        portError='';
      } catch(error) {
        portError=`Portkobling utilgjengelig (${error.killed?'tidsavbrudd':error.code || error.message.split('\n')[0]})`;
      }
    }
    if(portError) errors.push(portError);
    if(guard) {
      guard.unmatched=ports.get(0)||[];
      guard.checked=portError ? 0 : checked;
    }
    return terminals.map(t=>({...t,ports:ports.get(t.pid)||[]}));
  };
}

async function terminalPorts(ids) {
  if(!ids.every(id=>Number.isSafeInteger(id) && id>0)) throw new Error('Ugyldig terminal-ID');
  const shell=path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
  // PID 0 groups listeners without a known VS Code terminal.
  const script=`$ErrorActionPreference='Stop'
    $roots=@(${ids.join(',')})
    $parents=@{}
    Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId | ForEach-Object {
      $parents[[int]$_.ProcessId]=[int]$_.ParentProcessId
    }
    Get-NetTCPConnection -State Listen | ForEach-Object {
      $server=[int]$_.OwningProcess
      $owner=$server
      for($i=0;$i -lt 32 -and $owner;$i++){
        if($roots -contains $owner){ break }
        $owner=$parents[$owner]
      }
      if($roots -notcontains $owner){ $owner=0 }
      "$owner $server $($_.LocalPort)"
    }`;
  const {stdout}=await promisify(execFile)(shell,['-NoProfile','-NonInteractive','-Command',script],
    {windowsHide:true,timeout:15000});
  if(!stdout.trim()) throw new Error('Tomt svar fra Windows');
  return parseListeners(stdout);
}

function parseListeners(stdout) {
  const ports=new Map();
  for(const line of stdout.trim().split(/\r?\n/)) {
    if(!line) continue;
    const [pid,serverPid,port]=line.split(' ').map(Number);
    if(!ports.has(pid)) ports.set(pid,[]);
    const listeners=ports.get(pid);
    if(!listeners.some(item=>item.port===port && item.serverPid===serverPid))
      listeners.push({port,serverPid});
  }
  return ports;
}

function portRange(text) {
  const match=/^(\d{1,5})(?:-(\d{1,5}))?$/.exec(text.trim());
  if(!match) throw new Error('Skriv en TCP-port eller et område, f.eks. 5200-5299.');
  const from=Number(match[1]), to=Number(match[2] || match[1]);
  if(from<1 || to>65535 || from>to) throw new Error('Bruk porter fra 1 til 65535 i stigende rekkefølge.');
  return {from,to};
}

function guardReport(terminals,unmatched,ranges) {
  const servers=terminals.flatMap(t=>t.ports.map(p=>({...p,folder:t.folder,name:t.name,pid:t.pid})));
  const alerts=[];
  for(const server of [...servers,...unmatched]) {
    const reservation=ranges.find(r=>r.from<=server.port && server.port<=r.to);
    const shared=servers.some(other=>other.port===server.port && other.folder && server.folder &&
      other.folder.toLowerCase()!==server.folder.toLowerCase());
    if(shared || (reservation && reservation.folder.toLowerCase()!==server.folder?.toLowerCase())) {
      const reason=shared ? 'flere prosjekter lytter' : `reservert for ${reservation.folder}`;
      alerts.push(`Port ${server.port} · PID ${server.serverPid} · ${reason}`);
    }
  }
  return {servers,alerts};
}

function checkPort(port,folder,listeners,ranges) {
  const used=new Set(listeners.map(item=>item.port));
  const owner=n=>ranges.find(r=>r.from<=n && n<=r.to);
  const mine=r=>folder && r.folder.toLowerCase()===folder.toLowerCase();
  const reserved=owner(port);
  const blocked=used.has(port) || (reserved && !mine(reserved));
  if(!blocked) return `Port ${port}: ingen TCP-lytter nå${reserved?' · reservert for valgt prosjekt':''}.`;
  const reason=used.has(port) ? `opptatt · PID ${listeners.find(item=>item.port===port).serverPid}` : 'reservert';
  let alternative;
  for(const range of ranges.filter(mine)) {
    for(let n=range.from;n<=range.to;n++) if(!used.has(n)) { alternative=n; break; }
    if(alternative) break;
  }
  if(!alternative) {
    for(let n=Math.max(1024,port+1);n<=65535;n++) {
      if(!used.has(n) && !owner(n)) { alternative=n; break; }
    }
  }
  return `Port ${port} er ${reason}${reserved?` · reservasjon: ${reserved.folder}`:''}. `+
    (alternative?`Forslag: ${alternative}.`:'Fant ingen alternativ port.');
}

module.exports={startTerminals,projectFolder,terminalPorts,parseListeners,portRange,guardReport,checkPort};
