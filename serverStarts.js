const path=require('node:path');
const fs=require('node:fs/promises');
const {createHash}=require('node:crypto');
const {monthElapsed}=require('./sessions');

function profileId({folder,port}) {
  return createHash('sha256').update(`${path.normalize(folder).toLowerCase()}\n${port}`).digest('hex');
}

function parseStart(text,folder) {
  const value=text.trim();
  const move=/^(?:Set-Location|cd)\s+(?:-(?:Literal)?Path\s+)?(?:"([^"]+)"|'([^']+)'|([^\s;]+))/i.exec(value);
  let command=value,cwd=folder;
  if(move) {
    const rest=value.slice(move[0].length);
    const separator=/^[ \t]*(?:;|&&|\r?\n)\s*/.exec(rest);
    command=rest.slice(separator?separator[0].length:0).trim();
    // Pasting can drop the newline. A closing quote still shows where the folder ends.
    const clear=separator || !move[3] || /^(?:npm|npm\.cmd|pnpm|yarn)\s/i.test(command);
    if(!command || !clear)
      return {error:'Mangler startkommando etter mappevalget. Eksempel: cd backend; npm run dev:nodemon'};
    cwd=path.resolve(folder,move[1] || move[2] || move[3]);
  }
  if(!command || /[\x00-\x1f\x7f]/.test(command))
    return {error:'Skriv startkommandoen på én linje. Set-Location kan stå på linjen før.'};
  const relative=path.relative(folder,cwd);
  if(path.isAbsolute(relative) || relative==='..' || relative.startsWith(`..${path.sep}`))
    return {error:'Velg en startmappe i prosjektet.'};
  return {cwd,command};
}

// Suggestions only fill the field. Nothing runs until the user confirms.
async function suggestStarts(folder,port) {
  const found=[];
  const entries=await fs.readdir(folder,{withFileTypes:true}).catch(()=>[]);
  const dirs=entries.filter(e=>e.isDirectory() && e.name!=='node_modules' && /^\w[\w.-]*$/.test(e.name)).map(e=>e.name);
  for(const dir of ['',...dirs.slice(0,40)]) {
    const base=path.join(folder,dir);
    let scripts;
    try { scripts=JSON.parse(await fs.readFile(path.join(base,'package.json'),'utf8')).scripts; }
    catch { continue; }
    const has=file=>fs.access(path.join(base,file)).then(()=>true,()=>false);
    const tool=await has('pnpm-lock.yaml')?'pnpm':await has('yarn.lock')?'yarn':'npm';
    for(const [name,script] of Object.entries(scripts || {})) {
      if(!/^(?:dev|start|serve)(?:[:.-][\w:.-]+)?$/.test(name)) continue;
      found.push({text:`${dir?`cd ${dir}; `:''}${tool} run ${name}`,rank:(String(script).includes(String(port))?0:2)+(name.startsWith('dev')?0:1)});
    }
  }
  return found.sort((a,b)=>a.rank-b.rank).slice(0,16).map(s=>s.text);
}

function serverStarts(vscode,context,probe) {
  const saved=new Map();
  context.secrets?.onDidChange?.(()=>saved.clear());
  async function markCommands(servers) {
    for(const server of servers) {
      if(!server.folder) continue;
      const id=profileId(server);
      if(!saved.has(id)) {
        const command=await context.secrets.get(`office.start.${id}`);
        saved.set(id,!!command && !parseStart(command,server.folder).error);
      }
      server.needsCommand=!server.canRestart && !saved.get(id);
    }
  }
  const projects=new WeakMap();
  const attempts=new Map();
  function track({port,pid,name,requestId},now=Date.now()) {
    attempts.set(port,{port,pid,name,requestId,time:now});
  }
  function status(guard,terminals,now=Date.now()) {
    const messages=[];
    for(const [port,attempt] of attempts) {
      const {pid,name,time}=attempt;
      const fresh=guard.checked>=time;
      const listener=fresh && guard.servers.find(s=>s.pid===pid && s.port===port);
      const other=fresh && guard.servers.find(s=>s.pid===pid && s.port!==port);
      const terminal=terminals.find(t=>t.pid===pid);
      if(listener) {
        messages.push({state:'running',text:`Port ${port} · Lytter · PID ${listener.serverPid} · ${name}`});
        attempts.delete(port);
      } else if(other && guard.checked-time>=4000) {
        messages.push({state:'failed',text:`Forventet port ${port}, men terminalen lytter på ${other.port}. Sjekk ⚙ på port ${port}. Ingen server ble stoppet av portkontrollen.`});
        attempts.delete(port);
      } else if(now-time>=60000 || (fresh && guard.checked-time>=4000 && terminal?.state==='Ledig')) {
        const reason=!fresh?'Portstatus ukjent':terminal?.state==='Ledig'?'Kommandoen er avsluttet uten at serveren lytter':'Oppstart ikke bekreftet etter 60 sekunder';
        messages.push({state:'failed',text:`Port ${port} · ${reason}. Sjekk terminalen «${name}» og ⚙ startkommando.`});
        attempts.delete(port);
      } else {
        messages.push({state:'waiting',text:`Port ${port} · Starter … ${Math.floor((now-time)/1000)} s`});
      }
      if(attempt.requestId) messages.at(-1).requestId=attempt.requestId;
    }
    return messages;
  }
  const profiles=()=>context.globalState.get('officeServerProfiles',[]);
  async function remember(server,command) {
    const {folder,port}=server;
    const id=profileId(server);
    if(command) {
      await context.secrets.store(`office.start.${id}`,command);
      saved.clear();
    }
    if(!profiles().some(p=>p.id===id))
      await context.globalState.update('officeServerProfiles',[...profiles(),{id,folder,port,added:Date.now()}]);
  }
  async function record(guard,now=Date.now()) {
    if(!guard.checked) return;
    const known=new Map(profiles().map(p=>[p.id,p]));
    let changed=false;
    for(const {folder,port,name,trusted} of guard.servers) {
      if(!folder || !path.isAbsolute(folder) || trusted===false) continue;
      const id=profileId({folder,port});
      const old=known.get(id);
      if(old?.lastSeen && guard.checked-old.lastSeen<60000 && old.name===name) continue;
      known.set(id,{id,folder,port,name,lastSeen:guard.checked});
      changed=true;
    }
    for(const [id,p] of known) {
      if(!p.lastSeen && !p.added) {
        known.set(id,{...p,added:now});
        changed=true;
      } else if(monthElapsed(p.lastSeen || p.added,now)) {
        known.delete(id);
        changed=true;
      }
    }
    if(changed) await context.globalState.update('officeServerProfiles',[...known.values()]);
  }
  function stopped(guard,now=Date.now()) {
    const used=new Set([...guard.servers,...guard.unmatched].map(s=>s.port));
    const active=new Set(guard.servers.filter(s=>s.folder).map(profileId));
    return profiles().filter(p=>!active.has(p.id) && !attempts.has(p.port) && !monthElapsed(p.lastSeen || p.added,now))
      .map(p=>({...p,stopped:true,occupied:used.has(p.port)}))
      .sort((a,b)=>(b.lastSeen || 0)-(a.lastSeen || 0));
  }
  async function prepare(server,action,window,{verb,facts}={}) {
    const {folder,port}=server;
    if(!folder || !path.isAbsolute(folder) || !vscode.workspace.isTrusted || server.trusted===false)
      throw new Error('Krever en kjent lokal prosjektmappe og et klarert vindu.');
    const key=`office.start.${profileId(server)}`;
    const old=await context.secrets.get(key);
    if(action==='restart' && !old && server.canRestart) return {};
    if(vscode.env.remoteName) throw new Error('Start i Office-terminal krever et lokalt Office-vindu.');
    const edit=action==='edit';
    let command=old,save=false,confirmed=false;
    if(edit || !old || parseStart(old,folder).error) {
      const buttons=edit?['Lagre']:[`Lagre og ${verb.toLowerCase()}`,`${verb} bare nå`];
      const reply=await window.askCommand({
        title:`${edit?'Startkommando':verb} · ${path.basename(folder)} · Port ${port}`,
        detail:`Hvordan startes serveren? Velg et forslag eller lim inn kommandoen.\nMappe: ${folder}${facts || ''}`+
          (edit && old?'\nTøm feltet for å glemme kommandoen.':''),
        placeHolder:'cd backend; npm run dev:nodemon',value:old || '',buttons,
        suggestions:await suggestStarts(folder,port),
        validate:text=>edit && old && !text ? undefined : parseStart(text,folder).error
      });
      if(!reply) return {result:'Avbrutt. Ingen server endret.'};
      command=reply.value;
      save=reply.button===buttons[0];
      confirmed=true;
      if(edit && old && !command) {
        await context.secrets.delete(key);
        saved.clear();
        return {result:`Startkommando glemt · port ${port}.`};
      }
    }
    const {error,cwd,command:run}=parseStart(command,folder);
    if(error) throw new Error(error);
    if(!(await fs.stat(cwd)).isDirectory()) throw new Error('Ugyldig startmappe.');
    if(edit) {
      await remember(server,command);
      return {result:`Startkommando lagret · port ${port}. Ingen server endret.`};
    }
    return {command:run,cwd,source:command,save,confirmed};
  }
  async function launch(server,plan,ports,stop) {
    const {folder,port}=server;
    const ready=async allowCurrent=>{
      const listeners=(await probe([])).get(0)||[];
      if(listeners.some(p=>ports.includes(p.port) && (!allowCurrent || p.serverPid!==server.serverPid)))
        throw new Error('Porten er opptatt. Ingen startkommando sendt.');
    };
    await ready(!!stop);
    const name=`Office · ${path.basename(folder)} :${port}`;
    const terminal=vscode.window.createTerminal({name,cwd:plan.cwd});
    projects.set(terminal,folder);
    let sent=false,stopped=false;
    try {
      const pid=await terminal.processId;
      if(!pid || !vscode.workspace.isTrusted || terminal.exitStatus)
        throw new Error('Kunne ikke klargjøre Office-terminalen.');
      if(plan.save) await remember(server,plan.source);
      if(stop) {
        await stop();
        stopped=true;
      }
      await ready(false);
      if(terminal.exitStatus || !vscode.workspace.isTrusted) throw new Error('Terminalen er ikke klar.');
      terminal.sendText(plan.command,true);
      sent=true;
      track({port,pid,name,requestId:server.requestId});
      return `Port ${port} · Kontrollerer oppstart …`;
    } catch(error) {
      if(stopped) throw new Error(`Serveren ble stoppet, men ikke startet på nytt. ${error.message}`);
      throw error;
    } finally {
      if(!sent) terminal.dispose();
    }
  }
  return {prepare,launch,remember,markCommands,record,stopped,status,track,projects,pending:()=>attempts.size>0,
    isRestarting:id=>[...attempts.values()].some(a=>a.requestId===id)};
}

module.exports={serverStarts,suggestStarts,parseStart};
