const test = require('node:test');
const assert = require('node:assert/strict');
const { statusOf } = require('./sessions');
const { combine, monthElapsed } = require('./sessions');
const { dismiss } = require('./project');
const { approval } = require('./catalog');
const { observe } = require('./servers');
const { selectChat, openProject } = require('./project');
const path = require('node:path');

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

test('Langfuse åpnes med hele prosjektmappen og katalog-ID, ikke SDK-ID eller PDF-chat', async () => {
  const directory = __dirname;
  const chat = { id:'chat-1', directory, title:'Langfuse' };
  const chats = new Map([['sdk-1',chat], ['sdk-2',{ ...chat,id:'chat-2',title:'PDF' }]]);
  const target = { project:path.basename(directory), title:'Langfuse' };
  assert.equal(selectChat(chats,target),chat);
  const calls = [];
  const vscode = { Uri:{file:fsPath=>({fsPath}),from:uri=>uri},
    commands:{executeCommand:(...args)=>calls.push(args)} };
  await openProject(vscode,selectChat(chats,{id:chat.id}));
  assert.deepEqual(calls,[['_files.windowOpen',[{folderUri:{fsPath:directory}}],
    {forceNewWindow:true,chatSessionToOpen:{scheme:'agent-host-copilotcli',path:'/chat-1'}}]]);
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
