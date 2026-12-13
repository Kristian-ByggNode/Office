const test = require('node:test');
const assert = require('node:assert/strict');
const { statusOf } = require('./sessions');
const { combine, monthElapsed, localCredits } = require('./sessions');
const { dismiss } = require('./project');
const { approval } = require('./catalog');
const { observe } = require('./servers');
const { selectChat, openProject, startWindowFocus } = require('./project');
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
const { projectFolder, startTerminals, parseListeners, portRange, checkPort, guardReport } = require('./terminals');

test('servervakten skiller kopier, ukjente lyttere og andre prosjekters reservasjoner',()=>{
  const local='C:\\Scripts\\Prosjekt', cloud='C:\\OneDrive\\Prosjekt';
  const ranges=[{folder:local,...portRange('5200-5299')}];
  const terminals=[{folder:local.toLowerCase(),name:'Node',pid:12,ports:[{port:5200,serverPid:23}]}];
  const unmatched=parseListeners('0 45 5201\n0 45 5201').get(0);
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
  const ports=parseListeners('41 90 3000\r\n41 90 3000\r\n41 91 8000\r\n42 42 3001');
  assert.deepEqual(ports.get(41),[{port:3000,serverPid:90},{port:8000,serverPid:91}]);
  assert.deepEqual(ports.get(42),[{port:3001,serverPid:42}]);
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
  assert.equal(await openProject(vscode,{...chat,title:'Nytt navn'},storage),first);
  chats.set('sdk-3',{...chat,id:'chat-3'});
  assert.throws(()=>selectChat(chats,target),/Flere chatter/);
  assert.equal(selectChat(chats,{id:'chat-1'}),chat);
  assert.throws(()=>selectChat(chats,{id:'sdk-1'}),/Fant ikke/);
  assert.throws(()=>selectChat(chats,{...target,project:'annet'}),/Fant ikke/);
});
const now = Date.now();
const event = (type, data = {}, age = 4000) =>
  JSON.stringify({ type, data, timestamp: new Date(now - age).toISOString() }) + '\n';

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
