const test = require('node:test');
const assert = require('node:assert/strict');
const { statusOf } = require('./sessions');
const { combine, monthElapsed, localCredits, agentReport, localReport } = require('./sessions');
const { dismiss } = require('./project');
const { approval } = require('./catalog');
const { observe } = require('./servers');
const { restartRequests, pendingRestarts } = require('./restartRequests');
const { selectChat, openProject, startWindowFocus, renameChat } = require('./project');
const path = require('node:path');
test('fokus går bare til hovedvinduet med valgt arbeidskopi, også ved nytt klikk',async t=>{
  const fs=require('node:fs/promises');
  const dir=await fs.mkdtemp(path.join(require('node:os').tmpdir(),'office-focus-'));
  const context={globalStorageUri:{fsPath:dir},subscriptions:[]};
  t.after(async()=>{
    for(const sub of context.subscriptions) sub.dispose();
    await fs.rm(dir,{recursive:true,force:true});
  });
  const calls=[];
  const local=path.join(dir,'Prosjekt');
  const listen=(folder,file)=>startWindowFocus({
    workspace:{workspaceFile:file && {scheme:'file',fsPath:file},workspaceFolders:[{uri:{scheme:'file',fsPath:folder}}]},
    commands:{executeCommand:command=>calls.push([file || folder,command])}
  },context);
  const focus=await listen(path.join(dir,'OneDrive','Prosjekt'));
  await listen(local);
  const first=path.join(dir,'one.code-workspace'), second=path.join(dir,'two.code-workspace');
  await listen(local,first);
  await listen(local,second);
  for(let i=1;i<=2;i++) {
    await focus(local);
    for(let n=0;n<50 && calls.length<i;n++) await new Promise(resolve=>setTimeout(resolve,20));
    assert.equal(calls.length,i);
    assert.deepEqual(calls[i-1],[local,'workbench.action.switchToMainWindow']);
  }
  for(const file of [first,second,first]) {
    const count=calls.length;
    await focus(local,file);
    for(let n=0;n<50 && calls.length===count;n++) await new Promise(resolve=>setTimeout(resolve,20));
    assert.deepEqual(calls.slice(count),[[file,'workbench.action.switchToMainWindow']]);
  }
});
const { projectFolder, startTerminals, groupListeners, portRange, checkPort, guardReport, controlServer, restartServer } = require('./terminals');
const { parseTcpListeners } = require('./servers');
const { serverStarts, suggestStarts, parseStart } = require('./serverStarts');
const { serverPrompts } = require('./serverPrompts');

test('ubesvart bekreftelse i Office erstattes av nytt klikk uten å stoppe serveren',async()=>{
  const {server,starts,calls,secrets,run}=manualFixture();
  const sent=[];
  const prompts=serverPrompts(m=>sent.push(m));
  const next=async(type,count)=>{
    for(let i=0;i<200 && sent.filter(m=>m.type===type).length<count;i++) await new Promise(resolve=>setTimeout(resolve,10));
    return sent.filter(m=>m.type===type).at(-1);
  };
  const click=()=>prompts.run('Restart av port 3000',()=>run(server,[],prompts.window));
  const first=click();
  const old=await next('serverPrompt',1);
  const second=click();
  assert.match(await first,/Avbrutt/);
  const input=await next('serverPrompt',2);
  const [save]=input.buttons;
  assert.match(input.detail,/PID 90/);
  prompts.answer({id:old.id,value:{value:'npm run feil',button:save}});
  prompts.answer({id:input.id,value:{value:'',button:save}});
  assert.match(sent.at(-1).error,/startkommando/);
  assert.deepEqual(calls,[]);
  assert.equal(secrets.size,0);
  await starts.markCommands([server]);
  assert.equal(server.needsCommand,true);
  prompts.answer({id:input.id,value:{value:'npm run dev',button:save}});
  assert.match(await second,/Kontrollerer oppstart/);
  assert.deepEqual(calls,[90,[__dirname,'npm run dev']]);
  await starts.markCommands([server]);
  assert.equal(server.needsCommand,false);
  let release;
  const busy=prompts.run('Restart av port 3000',()=>new Promise(resolve=>{release=resolve;}));
  await new Promise(setImmediate);
  await assert.rejects(prompts.run('Stopp',()=>{}),/Restart av port 3000 pågår/);
  release('ok');
  assert.equal(await busy,'ok');
});

test('Set-Location etterfulgt av python i venv godtas, men bare innenfor prosjektet',()=>{
  const folder=path.join(__dirname,'Prosjekt');
  const api=path.join(folder,'backend','api');
  const python=`& "${path.join(folder,'.venv','python.exe')}" -m uvicorn api.main:app --reload --port 8000`;
  for(const separator of ['\n','\r\n','; ',' && ',''])
    assert.deepEqual(parseStart(`Set-Location "${api}"${separator}${python}`,folder),{cwd:api,command:python});
  assert.deepEqual(parseStart('cd backend; python app.py',folder),{cwd:path.join(folder,'backend'),command:'python app.py'});
  assert.deepEqual(parseStart(python,folder),{cwd:folder,command:python});
  assert.match(parseStart('cd backend python app.py',folder).error,/Mangler startkommando/);
  assert.match(parseStart('cd backend\nnpm start\nnpm test',folder).error,/én linje/);
  assert.match(parseStart(`cd "${__dirname}"; python app.py`,folder).error,/i prosjektet/);
});

test('forslag hentes fra package.json i prosjektet og undermapper, med riktig port først',async t=>{
  const fs=require('node:fs/promises');
  const dir=await fs.mkdtemp(path.join(require('node:os').tmpdir(),'office-suggest-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  for(const [name,scripts] of [['',{dev:'vite',build:'vite build'}],['backend',{'dev:nodemon':'nodemon --port 3000','start&calc':'x'}],['node_modules',{dev:'x'}]]) {
    await fs.mkdir(path.join(dir,name),{recursive:true});
    await fs.writeFile(path.join(dir,name,'package.json'),JSON.stringify({scripts}));
  }
  assert.deepEqual(await suggestStarts(dir,3000),['cd backend; npm run dev:nodemon','npm run dev']);
  assert.deepEqual(await suggestStarts(path.join(dir,'mangler'),3000),[]);
});

test('prislogg med U+2028 leses, og en halvskrevet linje tas med neste gang',async t=>{
  const fs=require('node:fs/promises');
  const { readPrices } = require('./sessions');
  const dir=await fs.mkdtemp(path.join(require('node:os').tmpdir(),'office-price-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const file=path.join(dir,'chat.jsonl');
  const full=JSON.stringify({type:'user.message',data:{content:'a\u2028ø'}})+'\n';
  const rest=JSON.stringify({type:'user.message',data:{content:'b'}})+'\n';
  await fs.writeFile(file,full+rest.slice(0,9));
  const seen=[];
  const report={accept:e=>seen.push(e.data.content)};
  const offset=await readPrices(file,false,(await fs.stat(file)).size,0,report);
  assert.equal(offset,Buffer.byteLength(full));
  await fs.appendFile(file,rest.slice(9));
  await readPrices(file,false,(await fs.stat(file)).size,offset,report);
  assert.deepEqual(seen,['a\u2028ø','b']);
});

function manualFixture() {
  const calls=[], secrets=new Map(), state=new Map();
  const server={name:'node',folder:__dirname,port:3000,pid:41,serverPid:90,started:123,action:'restart'};
  const context={globalState:{get:(k,d)=>state.get(k)||d,update:(k,v)=>state.set(k,v)},
    secrets:{get:k=>secrets.get(k),store:(k,v)=>secrets.set(k,v),delete:k=>secrets.delete(k)}};
  const vscode={workspace:{isTrusted:true},env:{},window:{
    showInputBox:async()=>{calls.push('input');return 'npm run dev';},
    askCommand:async options=>{
      const value=await vscode.window.showInputBox(options);
      return value===undefined?undefined:{value,button:options.buttons.at(vscode.once?-1:0)};
    },
    showWarningMessage:async(_,options,button)=>button,
    createTerminal:({cwd})=>({processId:42,sendText:cmd=>calls.push([cwd,cmd]),dispose:()=>calls.push('dispose')})
  }};
  let listeners=[server];
  const probe=async ids=>new Map([[ids.length?41:0,listeners]]);
  const starts=serverStarts(vscode,context,probe);
  const run=(request=server,after=[],window=vscode.window)=>controlServer({workspace:vscode.workspace,window},request,assert.fail,probe,
    async pid=>{calls.push(pid);listeners=after;},starts);
  return {calls,vscode,server,run,starts,state,secrets};
}

test('ukjent kommando etterspørres før stopp og huskes per mappe og port for ny start',async()=>{
  const {calls,run,server,starts,state,vscode}=manualFixture();
  await run();
  assert.deepEqual(calls,['input',90,[__dirname,'npm run dev']]);
  assert.doesNotMatch(JSON.stringify([...state]),/npm run dev/);
  assert.deepEqual(starts.stopped({servers:[],unmatched:[]}),[]);
  const checked=Date.now()+5000;
  const [failure]=starts.status({checked,servers:[]},[{pid:42,state:'Ledig'}],checked);
  assert.equal(failure.state,'failed');
  assert.match(failure.text,/3000.*avsluttet/);
  const [stopped]=starts.stopped({servers:[],unmatched:[]});
  assert.equal(stopped.port,3000);
  assert.equal(starts.stopped({servers:[],unmatched:[{port:3000}]})[0].occupied,true);
  await run({...stopped,action:'start'});
  assert.deepEqual(calls.slice(3),[[__dirname,'npm run dev']]);
  vscode.window.showInputBox=async()=>undefined;
  for(const change of [{port:3001},{folder:path.join(__dirname,'copy')}])
    assert.match(await run({...server,...change,action:'edit'}),/Avbrutt/);
  vscode.window.showInputBox=async()=> 'npm start';
  await run({...stopped,action:'edit'});
  await run({...stopped,action:'start'});
  assert.deepEqual(calls.at(-1),[__dirname,'npm start']);
});

test('Set-Location og npm åpner riktig undermappe også når inndatafeltet fjerner linjeskift',async()=>{
  const folder=path.dirname(__dirname);
  for(const separator of ['\r\n','','; ']) {
    const {run,vscode,server,calls}=manualFixture();
    vscode.window.showInputBox=async()=>`Set-Location "${__dirname}"${separator}npm run dev:nodemon`;
    await run({...server,folder});
    assert.deepEqual(calls,[90,[__dirname,'npm run dev:nodemon']]);
  }
  const {run,vscode,calls}=manualFixture();
  vscode.window.showInputBox=async()=>`Set-Location "${__dirname}"`;
  await assert.rejects(run(),/Mangler startkommando/);
  assert.deepEqual(calls,[]);
});

test('oppstart krever fersk lytter i riktig terminal og tidsavbrudd gir synlig feil',()=>{
  const {starts}=manualFixture();
  const target={port:3000,pid:42,name:'Office · Test :3000'};
  starts.track(target,100);
  const guard={checked:99,servers:[{...target,serverPid:99}],unmatched:[]};
  assert.equal(starts.status(guard,[],200)[0].state,'waiting');
  guard.checked=200;
  guard.servers[0].pid=43;
  assert.equal(starts.status(guard,[],5000)[0].state,'waiting');
  guard.servers[0].pid=42;
  const [ok]=starts.status(guard,[],6000);
  assert.equal(ok.state,'running');
  assert.match(ok.text,/3000.*PID 99/);
  starts.track(target,7000);
  guard.checked=66999;
  guard.servers=[];
  assert.equal(starts.status(guard,[],66999)[0].state,'waiting');
  assert.equal(starts.status(guard,[],67000)[0].state,'failed');
  assert.equal(starts.pending(),false);
});

test('serverarkivet følger ferske målinger per arbeidskopi og utløper etter en kalendermåned',async()=>{
  const {starts,server,state}=manualFixture();
  const first=new Date(2026,0,31,12).getTime();
  const end=new Date(2026,1,28,12).getTime();
  const second={...server,folder:path.join(__dirname,'copy')};
  const empty={servers:[],unmatched:[]};
  await starts.record({checked:first,servers:[server,server,{...server,port:1234,trusted:false}]},first);
  assert.equal(starts.stopped({...empty,servers:[server]},first).length,0);
  await starts.record({checked:first+100000,servers:[second]},first+100000);
  const [busy]=starts.stopped({...empty,servers:[second]},first+100000);
  assert.equal(busy.folder,server.folder);
  assert.equal(busy.occupied,true);
  await starts.record({checked:0,servers:[server]},end-1);
  assert.deepEqual(starts.stopped(empty,end-1).map(p=>p.lastSeen),[first+100000,first]);
  await starts.record({...empty,checked:end},end);
  assert.deepEqual(starts.stopped(empty,end).map(p=>p.folder),[second.folder]);
  assert.equal(state.get('officeServerProfiles').length,1);
});

test('feil lytteport varsles med begge portnumre uten å stoppe den andre serveren',()=>{
  const {starts,calls}=manualFixture();
  starts.track({port:5173,pid:42,name:'Office · Test :5173'},100);
  const guard={checked:5100,servers:[{pid:42,port:3000,serverPid:91}],unmatched:[]};
  const [result]=starts.status(guard,[],5100);
  assert.equal(result.state,'failed');
  assert.match(result.text,/5173.*3000/);
  assert.equal(starts.pending(),false);
  assert.deepEqual(calls,[]);
});

test('avbrutt eller ugyldig kommando stopper ingenting, og opptatt port hindrer ny start',async()=>{
  const {vscode,calls,run,secrets}=manualFixture();
  vscode.window.showInputBox=async()=>undefined;
  assert.match(await run(),/Avbrutt/);
  vscode.window.showInputBox=async()=> 'npm start\nnpm test';
  await assert.rejects(run(),/én linje/);
  assert.deepEqual(calls,[]);
  vscode.window.showInputBox=async()=> 'npm start';
  vscode.once=true;
  await assert.rejects(run(undefined,[{port:3000,serverPid:91}]),/opptatt/);
  assert.deepEqual(calls,[90,'dispose']);
  assert.equal(secrets.size,0);
});

test('kun valgt PID stoppes, og bekreftet restart bruker opprinnelig terminal og kommando',async()=>{
  const calls=[];
  const cwd={scheme:'file',fsPath:__dirname};
  const terminal={name:'Node',processId:41,shellIntegration:{cwd,executeCommand:cmd=>calls.push(cmd)}};
  const executions=new Map();
  const execution={cwd,commandLine:{value:'npm run dev',isTrusted:true}};
  const office={workspace:{isTrusted:true},window:{showWarningMessage:async(_,options,button)=>button}};
  const owner={workspace:{isTrusted:true},window:{terminals:[terminal]}};
  const server={pid:41,serverPid:90,port:3000,started:123};
  const probe=async ids=>ids.length?new Map([[41,[server]]]):new Map();
  const stop=async pid=>{calls.push(pid);executions.set(terminal,null);};
  const run=action=>controlServer(office,{...server,action},ports=>
    restartServer(owner,executions,{...server,action,ports,time:Date.now()},probe,stop),probe,stop);
  await assert.rejects(run('restart'),/Ukjent startkommando/);
  assert.deepEqual(calls,[]);
  await run('kill');
  assert.deepEqual(calls,[90]);
  executions.set(terminal,execution);
  server.canRestart=true;
  await run('restart');
  assert.deepEqual(calls,[90,90,'npm run dev']);
});

test('stopp i Office avbrytes ved avslag, gjenbrukt PID eller nye porter',async()=>{
  const vscode={workspace:{isTrusted:true},window:{showWarningMessage:async()=>undefined}};
  const server={pid:41,serverPid:90,port:3000,started:123,action:'kill'};
  const listener={...server};
  const listeners=[listener];
  const run=()=>controlServer(vscode,server,assert.fail,async()=>new Map([[41,listeners]]),()=>assert.fail('Skal ikke stoppe'));
  assert.match(await run(),/Avbrutt/);
  vscode.window.showWarningMessage=async(_,options,button)=>{listener.started++;return button;};
  await assert.rejects(run(),/endret/);
  listener.started=123;
  vscode.window.showWarningMessage=async(_,options,button)=>{listeners.push({...listener,port:3001});return button;};
  await assert.rejects(run(),/nye porter/);
});

test('servervakten skiller kopier, ukjente lyttere og andre prosjekters reservasjoner',()=>{
  const local='C:\\Scripts\\Prosjekt', cloud='C:\\OneDrive\\Prosjekt';
  const ranges=[{folder:local,...portRange('5200-5299')}];
  const terminals=[{folder:local.toLowerCase(),name:'Node',pid:12,ports:[{port:5200,serverPid:23}]}];
  const unmatched=[{serverPid:45,port:5201}];
  const report=guardReport(terminals,unmatched,ranges);
  assert.equal(report.servers.length,1);
  assert.equal(report.alerts.length,1);
  assert.match(report.alerts[0],/5201.*45/);
  const listeners=[...unmatched,...report.servers];
  assert.match(checkPort(5200,local,listeners,ranges),/opptatt.*5202/);
  assert.match(checkPort(5202,cloud,listeners,ranges),/reservert.*5300/);
  assert.match(checkPort(5202,local,listeners,ranges),/ingen TCP-lytter/);
  assert.throws(()=>portRange('5300-5200'));
  assert.throws(()=>portRange('65536'));
  assert.throws(()=>portRange('0'));
  assert.throws(()=>portRange('5173x'));
});

test('servervakten varsler om samme port i to prosjektmapper uten reservasjon',()=>{
  const servers=['C:\\A','C:\\B'].map((folder,i)=>({folder,ports:[{port:5173,serverPid:20+i}]}));
  assert.match(guardReport(servers,[],[]).alerts[0],/5173.*flere prosjekter/);
});

test('server-PID holdes adskilt fra terminal-PID og doble lyttere samles',()=>{
  const sockets=parseTcpListeners(`  TCP   0.0.0.0:3000  0.0.0.0:0   LISTENING  90
    TCP   [::]:3000      [::]:0      LISTENING  90
    TCP   [::1]:8000     [::]:0      LISTENING  91
    TCP   127.0.0.1:3001 0.0.0.0:0   LISTENING  42
    TCP   127.0.0.1:5012 127.0.0.1:3000 ESTABLISHED 90
    UDP   0.0.0.0:123    *:*         90`);
  const ports=groupListeners(sockets,new Set([41,42]),new Map([
    [41,{started:10}],[89,{parent:41,started:11}],[90,{parent:89,started:12}],[91,{parent:41,started:13}]
  ]));
  assert.deepEqual(ports.get(41),[{port:3000,serverPid:90,started:12},{port:8000,serverPid:91,started:13}]);
  assert.deepEqual(ports.get(42),[{port:3001,serverPid:42}]);
  assert.equal(ports.size,2);
  assert.throws(()=>parseTcpListeners(''),/Ingen lesbare/);
});

test('terminaler grupperes etter riktig kopi og ikke likt mappeprefiks',()=>{
  const local=path.join(__dirname,'ByggNodeV2');
  const cloud=path.join(__dirname,'OneDrive','ByggNodeV2');
  const folders=[local,cloud];
  assert.equal(projectFolder(path.join(cloud,'backend'),folders),cloud);
  assert.equal(projectFolder(local+'-test',folders),local+'-test');
  assert.equal(projectFolder('',folders),'');
  assert.equal(projectFolder('',[local]),local);
});

test('terminaloversikten samler vinduer og ignorerer utløpte oppføringer',async t=>{
  const fs=require('node:fs/promises');
  const root=await fs.mkdtemp(path.join(require('node:os').tmpdir(),'office-term-'));
  const dir=path.join(root,'terminals');
  const subs=[];
  t.after(async()=>{
    for(const sub of subs) sub.dispose();
    await fs.rm(root,{recursive:true,force:true});
  });
  const noop=()=>({dispose(){}});
  const read=startTerminals({env:{},workspace:{workspaceFolders:[]},window:{
    terminals:[],onDidOpenTerminal:noop,onDidCloseTerminal:noop,
    onDidStartTerminalShellExecution:noop,onDidEndTerminalShellExecution:noop
  }},{globalStorageUri:{fsPath:root},subscriptions:subs});
  await fs.mkdir(dir,{recursive:true});
  for(let i=0;i<3;i++){
    const file=path.join(dir,String(i).repeat(36)+'.json');
    await fs.writeFile(file,JSON.stringify([{name:`Terminal ${i}`,folder:root}]));
    if(i===2) await fs.utimes(file,1,1);
  }
  const errors=[];
  assert.deepEqual((await read(errors)).map(t=>t.name).sort(),['Terminal 0','Terminal 1']);
  assert.deepEqual(errors,[]);
});

test('restart fra et annet Office-vindu avvises før stopp når startkommandoen mangler',async t=>{
  const fs=require('node:fs/promises');
  const root=await fs.mkdtemp(path.join(require('node:os').tmpdir(),'office-control-'));
  const approvals=new Map();
  const context={globalStorageUri:{fsPath:root},subscriptions:[],secrets:{
    store:(k,v)=>approvals.set(k,v),get:k=>approvals.get(k),delete:k=>approvals.delete(k)
  }};
  t.after(async()=>{
    for(const sub of context.subscriptions) sub.dispose();
    await fs.rm(root,{recursive:true,force:true});
  });
  const noop=()=>({dispose(){}});
  startTerminals({env:{},workspace:{isTrusted:true},window:{
    terminals:[{name:'Test',processId:41,creationOptions:{cwd:root}}],
    onDidOpenTerminal:noop,onDidCloseTerminal:noop,onDidStartTerminalShellExecution:noop,onDidEndTerminalShellExecution:noop
  }},context);
  const server={pid:41,serverPid:90,started:123,port:3000,canRestart:true,name:'Test',folder:root};
  const read=startTerminals({env:{remoteName:'test'},workspace:{isTrusted:true},
    window:{showWarningMessage:async(_,options,button)=>button}},context,async()=>new Map([[41,[server]]]));
  const dir=path.join(root,'terminals');
  await fs.mkdir(dir,{recursive:true});
  let file;
  for(let i=0;i<50 && !file;i++) {
    await new Promise(resolve=>setTimeout(resolve,20));
    file=(await fs.readdir(dir)).find(name=>name.endsWith('.json'));
  }
  assert.ok(file);
  const legacy=await read([]);
  assert.equal(legacy[0].canRestart,false);
  assert.equal(legacy[0].host,path.basename(file,'.json'));
  const result=await read.control({...server,host:path.basename(file,'.json')},'restart');
  assert.match(result,/Ukjent startkommando/);
  assert.equal(approvals.size,0);
  assert.deepEqual(await fs.readdir(dir),[file]);
});

test('agentens startforsøk og rapporterte port er spor, ikke egne terminaler',()=>{
  const details={servers:new Set()};
  statusOf(event('tool.execution_start',{arguments:{command:'npm run dev'}})+
    event('tool.execution_complete',{result:{content:'Local: http://localhost:5173/path'}}),now,details);
  assert.deepEqual([...details.servers],['Agent · startkommando observert','localhost:5173']);
});
const { inspect, githubName, lastPull } = require('./git');

test('Git skiller lokale endringer fra forskjeller i historikk for to kopier', async t => {
  const fs = require('node:fs/promises');
  const run = require('node:util').promisify(require('node:child_process').execFile);
  const root = await fs.mkdtemp(path.join(require('node:os').tmpdir(),'office-git-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const git = async (cwd,...args)=>(await run('git',['-c','user.name=Test','-c','user.email=test@example.invalid',
    '-c','commit.gpgSign=false',...args],{cwd})).stdout.trim();
  const copies = [];
  for (const name of ['lokal','OneDrive']) {
    const dir=path.join(root,name);
    await git(root,'init','-b','main',name);
    await git(dir,'remote','add','origin','https://github.com/example/office.git');
    await git(dir,'commit','--allow-empty','-m','base');
    await git(dir,'update-ref','refs/remotes/origin/main','HEAD');
    copies.push(dir);
  }
  const [a,b]=copies;
  assert.equal((await inspect(a)).state,'Oppdatert');
  await fs.writeFile(path.join(b,'ny fil.txt'),'test');
  assert.equal((await inspect(b)).changes.length,1);
  await git(a,'commit','--allow-empty','-m','local');
  assert.equal((await inspect(a)).state,'Push nødvendig');
  await git(a,'switch','-c','remote','HEAD~1');
  await git(a,'commit','--allow-empty','-m','remote');
  await git(a,'update-ref','refs/remotes/origin/main','HEAD');
  await git(a,'switch','main');
  assert.equal((await inspect(a)).state,'Divergert');
  await git(a,'update-ref','refs/remotes/origin/main','HEAD');
  await git(a,'switch','-c','base','HEAD~1');
  await git(a,'branch','--set-upstream-to=origin/main');
  assert.equal((await inspect(a)).state,'Pull nødvendig');
  assert.equal((await inspect(b)).state,'Lokale endringer');
  assert.equal(await lastPull(a),null);
  const before=Date.now()-1000;
  await git(a,'pull','--ff-only','.', 'main');
  const pulled=await lastPull(a);
  assert.ok(pulled>=before && pulled<=Date.now());
  await git(a,'fetch','.', 'main');
  assert.equal(await lastPull(a),pulled);
  assert.equal(await lastPull(b),null);
});

test('GitHub-navn støtter SSH og avviser andre verter og innebygd innlogging',()=>{
  assert.equal(githubName('git@github.com:example/office.git'),'example/office');
  assert.throws(()=>githubName('https://user@github.com/example/office'));
  assert.throws(()=>githubName('https://github.com.example.org/example/office'));
});

test('sover etter en kalendermåned, også ved månedsslutt, men ikke etter ny aktivitet', () => {
  const start = new Date(2026,0,31,12).getTime();
  const end = new Date(2026,1,28,12).getTime();
  assert.equal(monthElapsed(start,end-1),false);
  assert.equal(monthElapsed(start,end),true);
  assert.equal(monthElapsed(0,end),false);
  const time = Date.now()-60*86400000;
  const log = {id:'test-id',time,status:'done'};
  assert.equal(combine(log).status,'sleep');
  assert.equal(combine(log,{time:Date.now()}).status,'done');
  assert.equal(combine({...log,status:'busy'}).status,'busy');
  assert.equal(combine({...log,status:'help'}).status,'help');
});

test('sletting krever bekreftelse og uendret sovende økt med eksakt ID', async () => {
  const row = { id:'test-id',linked:true,status:'sleep',title:'Test',project:'Test',time:1 };
  const calls = [];
  const vscode = { Uri:{from:value=>value},commands:{executeCommand:(...args)=>calls.push(args)},
    window:{showWarningMessage:()=>undefined} };
  const scan = async () => ({rows:[row],errors:[]});
  await dismiss(vscode,scan,row.id);
  assert.equal(calls.length,0);
  vscode.window.showWarningMessage=(_,options,choice)=>choice;
  let passes=0;
  await assert.rejects(dismiss(vscode,async()=>({rows:[++passes===1?row:{...row,status:'busy'}],errors:[]}),row.id));
  await assert.rejects(dismiss(vscode,scan,'other'));
  assert.equal(calls.length,0);
  await dismiss(vscode,scan,row.id);
  assert.deepEqual(calls,[['agentSession.delete',{providerType:'agent-host-copilotcli',
    resource:{scheme:'agent-host-copilotcli',path:'/test-id'}}]]);
});

test('Local-chat vises i riktig rom og åpnes uten å kobles til agentsletting', async t => {
  const fs = require('node:fs/promises');
  const { DatabaseSync } = require('node:sqlite');
  const { localChats } = require('./catalog');
  const root = await fs.mkdtemp(path.join(require('node:os').tmpdir(),'office-local-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const base = path.join(root,'User','workspaceStorage','a'.repeat(32));
  await fs.mkdir(path.join(base,'chatSessions'),{recursive:true});
  await fs.writeFile(path.join(base,'workspace.json'),JSON.stringify({folder:require('node:url').pathToFileURL(root).href}));
  const id = require('node:crypto').randomUUID();
  const time = Date.now();
  const chat = {sessionId:id,title:'PDF',lastResponseState:2,lastMessageDate:time,
    timing:{lastRequestStarted:time,lastRequestEnded:time}};
  const db = new DatabaseSync(path.join(base,'state.vscdb'));
  try {
    db.exec('CREATE TABLE ItemTable(key TEXT, value TEXT)');
    db.prepare('INSERT INTO ItemTable VALUES (?,?)').run('chat.ChatSessionStore.index',
      JSON.stringify({entries:{chat,missing:{...chat,sessionId:require('node:crypto').randomUUID()}}}));
  } finally { db.close(); }
  await fs.writeFile(path.join(base,'chatSessions',id+'.jsonl'),'');
  const errors = [];
  const chats = await localChats(root,errors);
  assert.deepEqual(errors,[]);
  assert.equal(chats.size,1);
  const local = [...chats.values()][0];
  assert.equal(local.status,'busy');
  assert.equal(combine({status:local.status},local).linked,false);
  const vscode = {Uri:{file:x=>x,from:x=>x},commands:{executeCommand:(_,folders,options)=>{
    assert.equal(folders[0].folderUri,root);
    assert.deepEqual(options.chatSessionToOpen,{scheme:'vscode-chat-session',authority:'local',
      path:'/'+Buffer.from(id).toString('base64url')});
  }}};
  await openProject(vscode,selectChat(chats,{id:local.id}));
});

test('Endre navn bruker valgt VS Code-ressurs selv om chattene har samme navn',async()=>{
  const calls=[];
  const vscode={Uri:{from:uri=>uri},commands:{executeCommand:(...args)=>calls.push(args)}};
  await renameChat(vscode,{id:'owner-2',title:'PDF'});
  await renameChat(vscode,{id:'local:workspace:abc',localId:'abc',title:'PDF'});
  assert.deepEqual(calls,[
    ['agentSession.rename',{label:'PDF',providerType:'agent-host-copilotcli',
      resource:{scheme:'agent-host-copilotcli',path:'/owner-2'}}],
    ['agentSession.rename',{label:'PDF',providerType:'local',
      resource:{scheme:'vscode-chat-session',authority:'local',path:'/YWJj'}}]
  ]);
});

test('hver agent får eget stabilt vindu med hele prosjektmappen og riktig katalog-ID', async t => {
  const fs=require('node:fs/promises');
  const storage=await fs.mkdtemp(path.join(require('node:os').tmpdir(),'office-windows-'));
  t.after(()=>fs.rm(storage,{recursive:true,force:true}));
  const directory = __dirname;
  const chat = { id:'chat-1', directory, title:'Langfuse' };
  const chats = new Map([['sdk-1',chat], ['sdk-2',{ ...chat,id:'chat-2',title:'PDF' }]]);
  const target = { project:path.basename(directory), title:'Langfuse' };
  assert.equal(selectChat(chats,target),chat);
  const calls = [];
  const vscode = { Uri:{file:fsPath=>({fsPath}),from:uri=>uri},
    commands:{executeCommand:(...args)=>calls.push(args)} };
  const first=await openProject(vscode,selectChat(chats,{id:chat.id}),storage);
  assert.deepEqual(calls,[['_files.windowOpen',[{workspaceUri:{fsPath:first}}],
    {forceNewWindow:true,chatSessionToOpen:{scheme:'agent-host-copilotcli',path:'/chat-1'}}]]);
  const workspace=JSON.parse(await fs.readFile(first,'utf8'));
  assert.deepEqual(workspace.folders,[{path:directory}]);
  assert.match(workspace.settings['window.title'],/^Langfuse/);
  assert.notEqual(await openProject(vscode,chats.get('sdk-2'),storage),first);
  await fs.appendFile(first,'\n// Min kommentar');
  assert.equal(await openProject(vscode,{...chat,title:'Nytt navn'},storage),first);
  assert.match(await fs.readFile(first,'utf8'),/"window.title": "Nytt navn .*[\s\S]*Min kommentar$/);
  chats.set('sdk-3',{...chat,id:'chat-3'});
  assert.throws(()=>selectChat(chats,target),/Flere chatter/);
  assert.equal(selectChat(chats,{id:'chat-1'}),chat);
  assert.throws(()=>selectChat(chats,{id:'sdk-1'}),/Fant ikke/);
  assert.throws(()=>selectChat(chats,{...target,project:'annet'}),/Fant ikke/);
});
const now = Date.now();
const event = (type, data = {}, age = 4000) =>
  JSON.stringify({ type, data, timestamp: new Date(now - age).toISOString() }) + '\n';

test('Servervakten gjenkjenner omstart, men ikke eksempler, negasjoner eller fullført arbeid',()=>{
  for(const text of ['Servervakten: restart 3000','Kan du restarte backend på port 3000?',
    'Start serveren på nytt på localhost:3000','Backend på port 3000 må restartes.'])
    assert.deepEqual(restartRequests(text,now),[{port:3000,time:now}]);
  for(const text of ['Ikke restart serveren','Serveren er restartet','Restart VS Code',
    '```\nServervakten: restart 3000\n```','Servervakten: restart 70000','Du må ikke restarte backend'])
    assert.deepEqual(restartRequests(text,now),[]);
  assert.deepEqual(restartRequests('Restart serverne på port 3000 og 5173',now).map(r=>r.port),[3000,5173]);
});

test('nyere installert versjon oppdages, også fra 0.9 til 0.10, men ikke halvferdige eller eldre',async t=>{
  const fs=require('node:fs/promises');
  const { newerVersion } = require('./version');
  const dir=await fs.mkdtemp(path.join(require('node:os').tmpdir(),'office-version-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const at=v=>path.join(dir,`byggnode.byggnode-office-${v}`);
  for(const v of ['0.8.0','0.9.0','0.10.0','0.11.0']) await fs.mkdir(at(v));
  for(const v of ['0.8.0','0.9.0','0.10.0']) await fs.writeFile(path.join(at(v),'package.json'),'{}');
  assert.deepEqual(await newerVersion(at('0.9.0')),{running:'0.9.0',installed:'0.10.0'});
  assert.equal(await newerVersion(at('0.10.0')),undefined);
  assert.equal(await newerVersion(dir),undefined);
});

test('agent som fullfører med oppsummering, er ferdig og kan be om omstart uten å treffe andre prosjekter',()=>{
  const summary='For å se det lokalt:\n\n- restart 1 – Backend (port 5011)\n- restart web – Vite (port 5174)';
  const details={servers:new Set()};
  const log=event('tool.execution_start',{toolName:'task_complete',toolCallId:'t'})+
    event('session.task_complete',{summary,success:true})+event('assistant.turn_end')+event('session.shutdown');
  assert.equal(statusOf(log,now,details),'done');
  assert.deepEqual(details.restarts.map(r=>r.port),[5011,5174]);
  assert.equal(restartRequests('restart 1 – Backend',now)[0].port,null);
  const folder=path.join(__dirname,'PrisMat');
  const server={folder,port:5011,host:'h',pid:1,serverPid:2,started:123};
  const foreign={...server,folder:path.join(__dirname,'ByggNodeV2'),port:5174};
  const found=pendingRestarts([{id:'a',folder,...details}],[server,foreign],{},now);
  assert.deepEqual(found.map(r=>[r.port,r.targets.length,r.takenBy]),[[5011,1,undefined],[5174,0,'ByggNodeV2']]);
});

test('bare agentens siste svar eller ventende spørsmål ber om omstart',()=>{
  const content='Restart backend på port 3000';
  const read=text=>{
    const details={servers:new Set()};
    statusOf(text,now,details);
    return details.restarts || [];
  };
  const answer=event('assistant.message',{content,phase:'final_answer'});
  assert.equal(read(answer)[0].port,3000);
  assert.deepEqual(read(answer+event('user.message',{content})),[]);
  assert.deepEqual(read(event('assistant.message',{content,toolRequests:[{}]})),[]);
  const question=event('tool.execution_start',{toolName:'ask_user',toolCallId:'q',arguments:{message:content}});
  assert.equal(read(question)[0].port,3000);
  assert.deepEqual(read(question+event('tool.execution_complete',{toolCallId:'q'})),[]);
  const local=localReport();
  local.accept({kind:0,v:{requests:[{timestamp:now,response:[{kind:'thinking',value:content}]}]}});
  assert.equal(local.result().restarts,undefined);
  local.accept({kind:2,k:['requests',0,'response'],v:[{value:content}]});
  assert.equal(local.result().restarts[0].port,3000);
});

test('forespørsler bindes til nøyaktig arbeidsmappe, port og gyldig server',()=>{
  const folder=path.join(__dirname,'Prosjekt');
  const row={id:'agent',folder,restarts:restartRequests('Restart serveren på port 3000',now)};
  const server={folder,port:3000,host:'owner',pid:1,serverPid:2,started:123};
  const other={...server,port:5173};
  const targets=[server,other,{...server,folder:path.join(__dirname,'copy','Prosjekt')},
    {...server,trusted:false},{...server,stopped:true}];
  const [r]=pendingRestarts([row],targets,{},now);
  assert.deepEqual(r.targets,[server]);
  assert.deepEqual(pendingRestarts([row],targets,{[r.id]:now+600000},now),[]);
  assert.equal(pendingRestarts([row],targets,{[r.id]:now+600000},now+600001).length,1);
  assert.deepEqual(pendingRestarts([row],targets,{},now+86400000),[]);
  assert.deepEqual(pendingRestarts([row],[{...server,started:now+1}],{},now+2),[]);
  row.restarts=restartRequests('Restart backend',now);
  assert.deepEqual(pendingRestarts([row],targets,{},now)[0].targets,[server,other]);
});

test('Implement Plan venter på brukeren til riktig plan er besvart eller avbrutt',()=>{
  const plan=event('tool.execution_start',{toolName:'exit_plan_mode',toolCallId:'plan'},0);
  const details={servers:new Set()};
  assert.equal(statusOf(plan,now,details),'help');
  assert.equal(combine({...details,status:'help',id:'test'}).planApproval,true);
  assert.equal(statusOf(plan+event('tool.execution_complete',{toolCallId:'other'}),now+3600000,details),'help');
  assert.equal(statusOf(plan+event('human_response.recorded',{requestId:'different',toolCallId:'plan'}),now,details),'busy');
  assert.equal(details.planApproval,false);
  assert.equal(statusOf(plan+event('tool.execution_complete',{toolCallId:'plan'}),now,details),'busy');
  assert.equal(statusOf(plan+event('abort'),now,details),'idle');
  assert.equal(details.planApproval,false);
});

test('automatiske godkjenninger varsles ikke', () => {
  const request = event('permission.requested', { requestId: 'a' }, 1000);
  assert.equal(statusOf(request, now), 'busy');
  assert.equal(statusOf(request, now + 1500), 'help');
  assert.equal(statusOf(request + event('permission.completed', { requestId: 'a' }), now), 'busy');
});

test('venter på riktig spørsmål selv når andre verktøy blir ferdige', () => {
  const log = event('tool.execution_start', { toolName: 'ask_user', toolCallId: 'q' }) +
    event('tool.execution_complete', { toolCallId: 'other' });
  assert.equal(statusOf(log, now), 'help');
  assert.equal(statusOf(log + event('tool.execution_complete', { toolCallId: 'q' }), now), 'busy');
});

test('skiller mellom verktøyrunde, sluttsvar, ny melding og feil', () => {
  const log = event('assistant.message', { toolRequests: [{}] }) + event('assistant.turn_end');
  assert.equal(statusOf(log, now), 'busy');
  const final = log + event('assistant.message', { phase: 'final_answer' }) + event('assistant.turn_end');
  assert.equal(statusOf(final, now), 'done');
  assert.equal(statusOf(final + event('user.message'), now), 'busy');
  assert.equal(statusOf(final + event('session.error'), now), 'error');
});

test('viser ikke gammel aktivitet som pågående', () => {
  assert.equal(statusOf(event('assistant.turn_start', {}, 1800001), now), 'unknown');
});

test('Fusion med bare underagentaktivitet jobber, men underagenten avslutter ikke hovedchatten',()=>{
  const child=JSON.stringify({agentId:'child',type:'assistant.message',data:{phase:'final_answer'},
    timestamp:new Date(now-1000).toISOString()})+'\n';
  assert.equal(statusOf(child,now),'busy');
  assert.equal(statusOf(child,now+1800000),'unknown');
  assert.equal(statusOf(child+event('assistant.message',{phase:'final_answer'}),now),'done');
  assert.equal(statusOf(event('user_input.requested',{requestId:'ask'})+child,now),'help');
});

test('daglig pris bruker lokale døgn, ikke doble sluttrapporter eller underagentenes summer',()=>{
  const report=agentReport();
  const first=new Date(2026,11,15,23,59).toISOString();
  const second=new Date(2026,11,16,0,1).toISOString();
  const add=(timestamp,amount,agentId)=>report.accept({timestamp,agentId,type:'session.usage_checkpoint',
    data:{accountingSnapshot:{totalNanoAiu:amount*1e9}}});
  add(first,12);
  report.accept({type:'session.shutdown',timestamp:second,data:{totalNanoAiu:12e9}});
  add(second,100,'child');
  add(second,16);
  report.accept({type:'user.message',id:'last',timestamp:second});
  assert.deepEqual(report.result({creditEvent:'last',credits:20}).days,{'2026-12-15':12,'2026-12-16':8});
  assert.equal(report.result({creditEvent:'missing',credits:20}).partial,true);
  add(second,20);
  add(second,15);
  assert.deepEqual(report.result().days,{'2026-12-15':12,'2026-12-16':8});
});

test('lokal pris fordeles per forespørsel etter rettelser og manglende beløp markeres',()=>{
  const report=localReport();
  const a=new Date(2026,11,15,23,55).getTime(),b=new Date(2026,11,16,0,1).getTime();
  report.accept({kind:0,v:{requests:[{timestamp:a,copilotCredits:1}]}});
  report.accept({kind:2,k:['requests'],v:[{timestamp:b,copilotCredits:2},{timestamp:b}]});
  report.accept({kind:1,k:['requests',1,'copilotCredits'],v:3.5});
  assert.deepEqual(report.result(),{credits:null,days:{'2026-12-15':1,'2026-12-16':3.5},partial:true});
  report.accept({kind:2,k:['requests'],i:2,v:[]});
  assert.equal(report.result().credits,4.5);
});

test('lokale kreditter erstattes per forespørsel og ufullstendige summer er ukjente',()=>{
  const lines=[{kind:0,v:{requests:[{copilotCredits:1.25}]}},
    {kind:2,k:['requests'],v:[{}]}].map(r=>JSON.stringify(r));
  assert.equal(localCredits(lines),null);
  for(const v of [2,3]) lines.push(JSON.stringify({kind:1,k:['requests',1,'copilotCredits'],v}));
  assert.equal(localCredits(lines),4.25);
});

test('VS Code og loggen gir én kumulativ kredittsum uten å miste tokenrapporten',()=>{
  const log={id:'sdk',usage:{input:42,credits:10}};
  assert.equal(combine(log,{credits:13}).usage.credits,13);
  assert.equal(combine(log,{credits:13}).usage.input,42);
  assert.equal(combine(log,{credits:7}).usage.credits,10);
  assert.equal(combine({id:'sdk'},{credits:0}).usage.credits,0);
});

test('siste rapport erstatter tidligere tall uten dobbelttelling av cache eller modeller', () => {
  const details = {};
  const metrics = { usage: {inputTokens:100,outputTokens:15,cacheReadTokens:80,reasoningTokens:4} };
  const legacy = event('session.shutdown',{modelMetrics:{one:metrics},totalNanoAiu:1e9});
  statusOf(legacy, now, details);
  assert.equal(details.usage.input,100);
  assert.equal(details.usage.credits,1);
  const report = {providerModelMetrics:[{metrics},{metrics}],modelMetrics:{one:metrics},
    accountingSnapshot:{aiCreditsStatus:'complete',totalNanoAiu:125e9}};
  statusOf(legacy + event('session.usage_checkpoint',report), now, details);
  assert.equal(details.usage.input,200);
  assert.equal(details.usage.output,30);
  assert.equal(combine({id:'sdk',usage:details.usage}).usage.credits,125);
});

test('ufullstendige kredittall vises ikke som null', () => {
  const details = {};
  statusOf(event('session.usage_checkpoint',{modelMetrics:{m:{usage:{inputTokens:10,outputTokens:0}}},
    accountingSnapshot:{aiCreditsStatus:'partial',totalNanoAiu:0}}),now,details);
  assert.equal(details.usage.credits,null);
  assert.equal(details.usage.output,0);
});

test('chatvalg overstyrer standard, og manglende valg er ukjent', () => {
  assert.equal(approval({ values:{ autoApprove:'autoApprove' } }, { effectiveApprovalMode:'default' }), 'På');
  assert.equal(approval({ values:{ autoApprove:'assisted' } }, { autoApprove:'autoApprove' }), 'Av · Assistert');
  assert.equal(approval(null, { effectiveApprovalMode:'default' }), 'Av');
  assert.equal(approval(null, {}), 'Ukjent');
});

test('to chatter i samme prosjekt beholder egne navn, modeller og VS Code-ID-er', () => {
  const log = { id:'sdk', directory:'Prosjekt', model:'gammel', servers:[] };
  const items = ['Langfuse','PDF'].map((title,i) => combine(log, { title, id:`chat${i}`, model:`modell${i}` }));
  assert.deepEqual(items.map(r => [r.project,r.title,r.id,r.model]), [
    ['Prosjekt','Langfuse','chat0','modell0'], ['Prosjekt','PDF','chat1','modell1']
  ]);
});

test('viser kun servernavn og lokale porter, ikke parametere', () => {
  const servers = new Set();
  observe({toolName:'github-mcp-server-get_file_contents'},servers);
  observe({arguments:{command:'ssh kari@demo.example'}},servers);
  observe({arguments:{url:'https://demo.azurewebsites.net/path?test=1'}},servers);
  observe({arguments:{command:'curl http://localhost:3000/api http://localhost:99999'}},servers);
  assert.deepEqual([...servers],['MCP · github-mcp-server','SSH · demo.example','Azure · demo.azurewebsites.net','localhost:3000']);
});
