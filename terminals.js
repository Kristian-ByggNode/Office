const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { setTimeout: delay } = require('node:timers/promises');
const { tcpListeners } = require('./servers');
const { serverStarts } = require('./serverStarts');

function projectFolder(cwd, folders) {
  if (!cwd) return folders.length === 1 ? folders[0] : '';
  return folders.filter(folder => {
    const relative = path.relative(folder,cwd);
    return !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`);
  }).sort((a,b)=>b.length-a.length)[0] || cwd;
}

function restartCommand(terminal,execution) {
  const line=execution?.commandLine;
  const cwd=execution?.cwd;
  const shell=terminal.shellIntegration;
  if(!line?.isTrusted || !line.value.trim() || /[\r\n]/.test(line.value) ||
    cwd?.scheme!=='file' || shell?.cwd?.scheme!=='file' || path.relative(cwd.fsPath,shell.cwd.fsPath)!=='') return;
  return line.value;
}

async function verifyServer(request,probe) {
  const {pid,serverPid,port,started,action}=request;
  if(!['kill','restart'].includes(action) || ![pid,serverPid,port,started].every(n=>Number.isSafeInteger(n)&&n>0) ||
    pid===serverPid || port>65535) throw new Error('Ugyldig servervalg.');
  const ports=(await probe([pid])).get(pid)||[];
  if(!ports.some(p=>p.serverPid===serverPid && p.port===port && p.started===started))
    throw new Error('Serveren eller terminalen er endret. Velg på nytt.');
  if(action==='restart' && ports.some(p=>p.serverPid!==serverPid))
    throw new Error('Flere servere i samme terminal. Ingen prosess stoppet.');
  const affected=ports.filter(p=>p.serverPid===serverPid).map(p=>p.port);
  if(request.ports && affected.some(p=>!request.ports.includes(p)))
    throw new Error('Serveren har fått nye porter. Velg på nytt.');
  return affected;
}

async function controlServer(vscode,request,restart,probe=terminalPorts,stop=stopServer,starts) {
  const {pid,serverPid,started,action,name,folder}=request;
  if(!vscode.workspace.isTrusted || request.trusted===false) throw new Error('Vinduet er ikke klarert.');
  const start=action==='start';
  const verb=action==='kill'?'Avslutt prosess':start?'Start':'Start på nytt';
  const ports=start || action==='edit'?[request.port]:await verifyServer(request,probe);
  const facts=start || action==='edit'?'':
    `\n${name} · PID ${serverPid} · Terminal-PID ${pid} · Port ${ports.join(', ')}\nProsessen tvangsavsluttes. Terminalen beholdes.`;
  const plan=starts && action!=='kill' ? await starts.prepare(request,action,vscode.window,{verb,facts}) : {};
  if(plan.result) return plan.result;
  if(action==='restart' && !request.canRestart && !plan.command) throw new Error('Ukjent startkommando. Serveren er ikke stoppet.');
  if(!plan.confirmed) {
    const time=Date.now();
    const choice=await vscode.window.showWarningMessage(`${verb} · Port ${request.port}?`,{
      modal:true,detail:`${plan.cwd || folder || ''}${facts}`+
        (plan.command?`\nNy Office-terminal:\n${plan.command}`:action==='restart'?'\nOpprinnelig kommando kjøres på nytt i samme terminal.':'')
    },verb);
    if(choice!==verb) return 'Avbrutt. Ingen server endret.';
    if(Date.now()-time>=120000) throw new Error('Bekreftelsen utløp. Ingen server stoppet.');
  }
  if(!vscode.workspace.isTrusted) throw new Error('Vinduet er ikke klarert. Ingen server stoppet.');
  if(action==='restart' && !plan.command) return restart(ports);
  const end=async()=>{
    await verifyServer({...request,ports},probe);
    await stop(serverPid,started);
  };
  if(plan.command) return starts.launch(request,plan,ports,start?undefined:end);
  await end();
  if(starts && folder) {
    try { await starts.remember(request); }
    catch(error) { throw new Error(`Avsluttet PID ${serverPid}, men kunne ikke lagre serverkortet: ${error.message}`); }
  }
  return `Avsluttet PID ${serverPid}.`;
}

async function restartServer(vscode,executions,request,probe=terminalPorts,stop=stopServer) {
  const {pid,serverPid,port,started}=request;
  const matches=[];
  for(const terminal of vscode.window.terminals) if(await terminal.processId===pid) matches.push(terminal);
  if(matches.length!==1 || !vscode.workspace.isTrusted) throw new Error('Fant ikke en entydig terminal i et klarert vindu.');
  const terminal=matches[0], execution=executions.get(terminal);
  const command=restartCommand(terminal,execution);
  if(!command) throw new Error('Ukjent startkommando eller endret mappe. Serveren er ikke stoppet.');
  const ports=await verifyServer(request,probe);
  if(!vscode.workspace.isTrusted || !vscode.window.terminals.includes(terminal) || executions.get(terminal)!==execution ||
    restartCommand(terminal,execution)!==command || executionStarted.get(execution)>started || Date.now()-request.time>=120000)
    throw new Error('Serveren eller terminalen er endret. Velg på nytt.');
  await stop(serverPid,started);
  for(let n=0;n<50 && executions.get(terminal)===execution;n++) await delay(200);
  const listeners=(await probe([])).get(0)||[];
  if(!vscode.workspace.isTrusted || !vscode.window.terminals.includes(terminal) || executions.get(terminal)!==null ||
    restartCommand(terminal,execution)!==command || listeners.some(p=>ports.includes(p.port)))
    throw new Error('Prosessen ble avsluttet, men terminalen eller porten er ikke klar. Sjekk terminalen før manuell start.');
  terminal.shellIntegration.executeCommand(command);
  return {port,pid,name:terminal.name};
}

const executionStarted=new WeakMap();
async function stopServer(pid,started) {
  const script=`$ErrorActionPreference='Stop'
    $process=Get-Process -Id ${pid}
    $null=$process.Handle
    if(([DateTimeOffset]$process.StartTime).ToUnixTimeMilliseconds() -ne ${started}){throw 'PID changed'}
    Stop-Process -Id ${pid} -Force
    if(-not $process.WaitForExit(5000)){throw 'Timeout'}`;
  await promisify(execFile)(powershell,['-NoProfile','-NonInteractive','-Command',script],{windowsHide:true,timeout:10000});
}

function startTerminals(vscode, context, probe=terminalPorts) {
  const starts=serverStarts(vscode,context,probe);
  const dir = path.join(context.globalStorageUri.fsPath,'terminals');
  const host=randomUUID();
  const file = path.join(dir,`${host}.json`);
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
        return {folder:starts.projects.get(terminal) || projectFolder(local,folders), pid, name:terminal.name,host,
          trusted:vscode.workspace.isTrusted,officeRestart:!!restartCommand(terminal,current),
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
  let processing=false;
  async function receive() {
    if(processing || disposed) return;
    processing=true;
    const inbox=path.join(dir,`${host}.restart`);
    try {
      const raw=await fs.readFile(inbox,'utf8').catch(error=>{
        if(error.code!=='ENOENT') throw error;
      });
      if(raw===undefined) return;
      await fs.unlink(inbox);
      const {id}=JSON.parse(raw);
      if(!/^[a-f0-9-]{36}$/.test(id)) return;
      // Only Office can issue a one-time approval. The inbox carries no executable instructions.
      const key=`office.restart.${id}`;
      const approval=await context.secrets.get(key);
      if(!approval) throw new Error('Mangler bekreftelse fra Office.');
      const request=JSON.parse(approval);
      if(request.host!==host || request.action!=='restart' || Math.abs(Date.now()-request.time)>10000)
        throw new Error('Ugyldig eller utløpt bekreftelse fra Office.');
      await context.secrets.delete(key);
      let result;
      try { result=await restartServer(vscode,executions,request,probe); }
      catch(error) { result=`Servervakten: ${error.code ? `Kontroll av server mislyktes (${error.code}). Sjekk terminalen.` : error.message.split('\n')[0]}`; }
      const out=path.join(dir,`${id}.reply`);
      await fs.writeFile(out+'.tmp',typeof result==='string'?result:JSON.stringify(result));
      await fs.rename(out+'.tmp',out);
    } catch(error) {
      console.error('ByggNode Office: serverhandling',error);
    } finally { processing=false; }
  }
  if (!vscode.env.remoteName) {
    const timer=setInterval(publish,5000);
    const actions=setInterval(receive,750);
    context.subscriptions.push(
      vscode.window.onDidOpenTerminal(publish),
      vscode.window.onDidCloseTerminal(t=>{executions.delete(t);publish();}),
      vscode.window.onDidStartTerminalShellExecution(e=>{
        executionStarted.set(e.execution,Date.now());
        executions.set(e.terminal,e.execution);
        publish();
      }),
      vscode.window.onDidEndTerminalShellExecution(e=>{
        if (!executions.get(e.terminal) || executions.get(e.terminal)===e.execution) executions.set(e.terminal,null);
        publish();
      }),
      {dispose(){
        disposed=true;
        clearInterval(timer);
        clearInterval(actions);
        fs.rm(file,{force:true}).catch(error=>console.error('ByggNode Office: terminalopprydding',error));
      }}
    );
    void publish();
  }
  let checked=0, measured=0, roots='', ports=new Map(), portError='';
  async function read(errors, guard) {
    await fs.mkdir(dir,{recursive:true});
    if (warning) errors.push(`Terminalstatus: ${warning}`);
    const terminals=[];
    for (const filename of await fs.readdir(dir)) {
      if (!/^[a-f0-9-]{36}\.json$/.test(filename)) continue;
      const source=path.join(dir,filename);
      try {
        const age=Date.now()-(await fs.stat(source)).mtimeMs;
        if(age>15000) continue;
        for(const t of JSON.parse(await fs.readFile(source,'utf8')))
          terminals.push({...t,host:path.basename(filename,'.json'),canRestart:!!t.officeRestart && filename===`${t.host}.json`});
      } catch(error) {
        if(error.code!=='ENOENT') errors.push(`Kan ikke lese terminalstatus: ${error.message}`);
      }
    }
    const ids=terminals.map(t=>t.pid).filter(pid=>Number.isSafeInteger(pid) && pid>0);
    const key=ids.sort((a,b)=>a-b).join(',');
    if((ids.length || guard) && (key!==roots || Date.now()-checked>=(starts.pending()?1500:portError?3000:15000))) {
      roots=key;
      const sampled=Date.now();
      try {
        ports=await probe(ids);
        measured=sampled;
        portError='';
      } catch(error) {
        portError=`Portkobling utilgjengelig (${error.killed?'tidsavbrudd':error.code || error.message.split('\n')[0]})`;
        if(ids.length && !ports.size) {
          try { ports=await probe([]); }
          catch(fallback) { portError+=` · Portliste utilgjengelig (${fallback.killed?'tidsavbrudd':fallback.code || fallback.message})`; }
        }
      }
      checked=sampled;
    }
    if(portError) errors.push(portError);
    if(guard) {
      guard.unmatched=ports.get(0)||[];
      guard.checked=portError ? 0 : checked;
      // Every action measures again, so a brief outage need not disable the buttons.
      guard.usable=Date.now()-measured<60000;
    }
    return terminals.map(t=>({...t,ports:ports.get(t.pid)||[]}));
  }
  read.stopped=starts.stopped;
  read.record=starts.record;
  read.markCommands=starts.markCommands;
  read.startStatus=starts.status;
  read.isRestarting=starts.isRestarting;
  read.control=async (server,action,requestId,window=vscode.window)=>{
    if(!server.stopped && !/^[a-f0-9-]{36}$/.test(server.host)) throw new Error('Ukjent terminalvindu.');
    const currentPorts=async ids=>{
      const result=await probe(ids);
      const file=path.join(dir,`${server.host}.json`);
      const reports=JSON.parse(await fs.readFile(file,'utf8'));
      const matches=reports.filter(t=>t.pid===server.pid && t.name===server.name && t.folder===server.folder);
      if(Date.now()-(await fs.stat(file)).mtimeMs>15000 || matches.length!==1 ||
        matches[0].trusted===false || !vscode.workspace.isTrusted)
        throw new Error('Terminalrapporten er endret eller utløpt. Velg på nytt.');
      return result;
    };
    try { return await controlServer({workspace:vscode.workspace,window},{...server,action,requestId},ports=>sendRestart(server,ports,requestId),currentPorts,stopServer,starts); }
    finally { checked=0; }
  };
  async function sendRestart(server,ports,requestId) {
    const id=randomUUID(), inbox=path.join(dir,`${server.host}.restart`), reply=path.join(dir,`${id}.reply`);
    const {pid,serverPid,port,started}=server;
    const temp=path.join(dir,`${id}.tmp`);
    const pending=async()=>{
      try { return JSON.parse(await fs.readFile(inbox,'utf8')).id===id; }
      catch(error) { if(error.code!=='ENOENT') throw error; return false; }
    };
    try {
      await context.secrets.store(`office.restart.${id}`,JSON.stringify({
        host:server.host,pid,serverPid,port,ports,started,action:'restart',time:Date.now()
      }));
      await fs.writeFile(temp,JSON.stringify({id}));
      await fs.link(temp,inbox);
      for(let i=0;i<240;i++) {
        await delay(500);
        if(i===20 && await pending()) throw new Error('Prosjektvinduet svarer ikke. Last det inn på nytt.');
        try {
          const result=await fs.readFile(reply,'utf8');
          if(!result.startsWith('{')) return result;
          const started=JSON.parse(result);
          if(started.port!==port || started.pid!==pid) throw new Error('Uventet svar fra terminalen.');
          starts.track({port,pid,name:server.name,requestId});
          return `Port ${port} · Kontrollerer oppstart …`;
        }
        catch(error) { if(error.code!=='ENOENT') throw error; }
      }
      throw new Error('Mangler svar. Sjekk serverstatus før du prøver igjen.');
    } finally {
      await context.secrets.delete(`office.restart.${id}`);
      if(await pending()) await fs.rm(inbox,{force:true});
      await fs.rm(temp,{force:true});
      await fs.rm(reply,{force:true});
    }
  }
  return read;
}

const powershell=path.join(process.env.SystemRoot || 'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
async function terminalPorts(ids) {
  if(!ids.every(id=>Number.isSafeInteger(id) && id>0)) throw new Error('Ugyldig terminal-ID');
  const processes=new Map();
  if(ids.length) {
    const scriptHost=path.join(process.env.SystemRoot || 'C:\\Windows','System32','cscript.exe');
    const {stdout}=await promisify(execFile)(scriptHost,['//Nologo','//B',path.join(__dirname,'process-tree.js')],
      {windowsHide:true,timeout:15000});
    if(!stdout.trim()) throw new Error('Tom prosessliste fra Windows');
    for(const line of stdout.trim().split(/\r?\n/)) {
      if(!/^\d+ \d+ \d+$/.test(line)) throw new Error('Ugyldig prosessliste fra Windows');
      const [pid,parent,started]=line.split(' ').map(Number);
      processes.set(pid,{parent,started});
    }
  }
  return groupListeners(await tcpListeners(),new Set(ids),processes);
}

function groupListeners(listeners,roots,processes) {
  const ports=new Map();
  for(const {serverPid,port} of listeners) {
    const started=processes.get(serverPid)?.started;
    let pid=serverPid;
    for(let i=0;i<32 && pid && !roots.has(pid);i++) {
      const child=processes.get(pid);
      const parent=processes.get(child?.parent);
      pid=parent && !(parent.started>child.started) ? child.parent : 0;
    }
    if(!roots.has(pid)) pid=0;
    if(!ports.has(pid)) ports.set(pid,[]);
    const listeners=ports.get(pid);
    if(!listeners.some(item=>item.port===port && item.serverPid===serverPid))
      listeners.push(started?{port,serverPid,started}:{port,serverPid});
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
  const servers=terminals.flatMap(t=>t.ports.map(p=>({...p,folder:t.folder,name:t.name,pid:t.pid,
    host:t.host,trusted:t.trusted,canRestart:t.canRestart})));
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

module.exports={startTerminals,projectFolder,terminalPorts,groupListeners,portRange,guardReport,checkPort,controlServer,restartServer};
