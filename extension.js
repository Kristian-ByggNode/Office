const vscode = require('vscode');
const { randomBytes } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join, basename } = require('node:path');
const { createScanner } = require('./sessions');
const { catalog, localChats } = require('./catalog');
const { selectChat, openProject, dismiss, startWindowFocus } = require('./project');
const { startGit } = require('./git');
const { startTerminals, terminalPorts, portRange, guardReport, checkPort } = require('./terminals');

function activate(context) {
  let office;
  const readTerminals=startTerminals(vscode,context);
  const focusReady=startWindowFocus(vscode,context).catch(error=>{
    vscode.window.showWarningMessage(`Office: ekstra vindusfokus er utilgjengelig: ${error.message}`);
  });
  const code = join(context.globalStorageUri.fsPath, '..', '..', '..');
  async function launch(target) {
    try {
      const errors = [];
      const chats = target.id?.startsWith('local:') ? await localChats(code, errors) : catalog(code, errors);
      if (!chats.has(target.id) && target.id?.startsWith('local:') && errors.length) throw new Error(errors.join(' · '));
      const chat = selectChat(chats, target);
      if (!target.id) {
        const choice = await vscode.window.showInformationMessage(
          `Åpne «${chat.title}» i VS Code?`, { modal:true, detail: chat.directory }, 'Åpne prosjekt');
        if (choice !== 'Åpne prosjekt') return;
      }
      const workspaceFile=await openProject(vscode, chat, context.globalStorageUri.fsPath);
      const focus=await focusReady;
      if(focus) await focus(chat.directory,workspaceFile).catch(error=>
        vscode.window.showWarningMessage(`Chatten ble sendt, men vinduet kunne ikke hentes frem: ${error.message}`));
    } catch (error) {
      vscode.window.showErrorMessage(`Kunne ikke åpne prosjekt og chat: ${error.message}`);
    }
  }
  context.subscriptions.push(vscode.window.registerUriHandler({
    handleUri(uri) {
      const params = new URLSearchParams(uri.query);
      if (uri.path !== '/open' || !params.get('project') || !params.get('title'))
        return vscode.window.showErrorMessage('Ugyldig lenke til ByggNode Office.');
      return launch({ project: params.get('project'), title: params.get('title') });
    }
  }));
  context.subscriptions.push(vscode.commands.registerCommand('byggnode.office', async () => {
    if (office) return office.reveal();
    const template = readFileSync(join(__dirname, 'office.html'), 'utf8');
    const panel = vscode.window.createWebviewPanel('byggnodeOffice', 'ByggNode Office',
      vscode.ViewColumn.Active, { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [] });
    office = panel;
    const scan = createScanner(undefined, code);
    let latest = [];
    const seatOrder=new Map(context.globalState.get('officeSeats',[]).map((id,i)=>[id,i]));
    const archiveKey=id=>`officeArchive:${id}`;
    const projectKey=group=>`officeProjectArchive:${group}`;
    function archiveState(row) {
      const choice=context.globalState.get(archiveKey(row.id));
      return choice===true || (row.status==='sleep' && choice!==row.time);
    }
    function archiveSnapshot() {
      const groups=[...new Set(latest.map(row=>row.group))];
      return {ids:latest.filter(archiveState).map(row=>row.id),
        hiddenProjects:groups.filter(group=>context.globalState.get(projectKey(group),false))};
    }
    const git = startGit(vscode,context,panel,item=>latest.filter(row=>
      ['busy','help'].includes(row.status) && (row.repository?.toLowerCase()===item.repo.toLowerCase() ||
        row.project.toLowerCase()===basename(item.folder).toLowerCase())
    ).map(row=>row.title));
    let previous;
    let timer;
    let started = false;
    let notify = true;
    let readingTerminals=false;
    let lastAlerts='';
    const reservations=()=>context.globalState.get('serverReservations',[]);
    async function serverAction(message) {
      const ranges=reservations();
      if(message.action==='rules') {
        const rules=[
          'Start, restart eller stopp aldri en server uten at brukeren har bedt om det.',
          'Før oppstart: sjekk den lokale TCP-porten og reservasjonene nedenfor for nøyaktig prosjektmappe.',
          'Ved opptatt port, annen eier eller ukjent status: avbryt oppstarten, foreslå en ledig port og vent på godkjenning.',
          'Ikke avslutt en annen prosess for å frigjøre en port.',
          `Office-reservasjoner per ${new Date().toLocaleDateString('nb-NO')} (sjekk endringer i Servervakten):`,
          ...ranges.map(r=>`- ${r.from}–${r.to}: ${r.folder}`)
        ];
        if(!ranges.length) rules.push('Ingen reservasjoner registrert.');
        await vscode.env.clipboard.writeText(rules.join('\n'));
        return 'Kopiert. Lim inn i agentchatten. Oppdater etter endringer i reservasjonene.';
      }
      if(message.action==='check') {
        const {from,to}=portRange(message.port);
        if(from!==to) throw new Error('Sjekk én port om gangen.');
        const listeners=(await terminalPorts([])).get(0)||[];
        return `${new Date().toLocaleTimeString('nb-NO')} · ${checkPort(from,message.folder,listeners,ranges)}`;
      }
      if(message.action==='reserve') {
        const selected=await vscode.window.showOpenDialog({canSelectFolders:true,canSelectFiles:false,
          canSelectMany:false,openLabel:'Velg prosjektmappe'});
        if(!selected) return;
        if(selected[0].scheme!=='file') throw new Error('Velg en lokal mappe.');
        const folder=selected[0].fsPath;
        const text=await vscode.window.showInputBox({title:`Reserver i Office · ${folder}`,
          prompt:'Én port eller et område, f.eks. 5200-5299. Endrer ikke serverinnstillinger.'});
        if(text===undefined) return;
        const {from,to}=portRange(text);
        const current=reservations();
        const overlap=current.find(r=>from<=r.to && to>=r.from);
        if(overlap) throw new Error(`Overlapper ${overlap.from}–${overlap.to} for ${overlap.folder}.`);
        await context.globalState.update('serverReservations',[...current,{folder,from,to}]);
        return `Reservert i Office: ${text} · ${folder}`;
      }
      if(message.action==='remove') {
        const item=ranges.find(r=>r.from===message.from && r.to===message.to && r.folder===message.folder);
        if(!item) throw new Error('Reservasjonen finnes ikke lenger.');
        const choice=await vscode.window.showWarningMessage(`Fjern reservasjon ${item.from}–${item.to}?`,
          {modal:true,detail:item.folder},'Fjern reservasjon');
        if(!choice) return;
        await context.globalState.update('serverReservations',reservations().filter(r=>
          r.from!==item.from || r.to!==item.to || r.folder!==item.folder));
        return 'Reservasjonen er fjernet. Ingen server er stoppet.';
      }
      throw new Error('Ukjent handling for servervakten.');
    }
    let confirming = false;
    panel.onDidDispose(() => {
      office = undefined;
      clearTimeout(timer);
    });

    async function open(id) {
      if (office !== panel || !previous?.has(id))
        return vscode.window.showWarningMessage('Chatten vises ikke lenger i kontoret. Velg den på nytt.');
      return launch({ id });
    }

    async function update() {
      try {
        const { rows, errors } = await scan();
        if (office !== panel) return;
        latest = rows;
        const count=seatOrder.size;
        for(const row of rows) {
          if(!seatOrder.has(row.id)) seatOrder.set(row.id,seatOrder.size);
          row.seat=seatOrder.get(row.id);
        }
        if(count!==seatOrder.size) {
          await context.globalState.update('officeSeats',[...seatOrder.keys()]).catch(error=>
            errors.push(`Kunne ikke lagre plassene: ${error.message}`));
        }
        if (!readingTerminals) {
          readingTerminals=true;
          const warnings=[];
          const guard={};
          readTerminals(warnings,guard).then(terminals=>{
            if(office!==panel) return;
            guard.ranges=reservations();
            Object.assign(guard,guardReport(terminals,guard.unmatched,guard.ranges));
            const alerts=guard.alerts.join('\n');
            if(notify && guard.checked && alerts && alerts!==lastAlerts)
              vscode.window.showWarningMessage(`Servervakten · Mulig portkonflikt: ${guard.alerts[0]}`);
            if(guard.checked) lastAlerts=alerts;
            return panel.webview.postMessage({type:'terminals',terminals,warnings,guard});
          }).catch(error=>{
            if(office===panel) return panel.webview.postMessage({type:'terminals',terminals:[],warnings:[error.message]});
          }).finally(()=>{readingTerminals=false;});
        }
        for (const row of rows) {
          const old = previous?.get(row.id);
          if (notify && previous && old !== row.status &&
              (row.status === 'help' || row.status === 'error' || (old && row.status === 'done'))) {
            const message = { help: 'Trenger svar', done: 'Svar klart', error: 'Feil' }[row.status];
            vscode.window.showInformationMessage(`${row.project} · ${message}: ${row.title}`, 'Åpne')
              .then(choice => { if (choice) return open(row.id); });
          }
        }
        previous = new Map(rows.map(row => [row.id, row.status]));
        await panel.webview.postMessage({ rows, errors, ...archiveSnapshot() });
      } catch (error) {
        if (office === panel) await panel.webview.postMessage({
          rows: [], errors: [`Kunne ikke lese lokale Copilot-økter (${error.code || error.message}).`]
        });
      } finally {
        if (office === panel) timer = setTimeout(update, 2000);
      }
    }
    panel.webview.onDidReceiveMessage(async message => {
      if (message.type === 'ready' && !started) {
        started = true;
        void git({action:'refresh'});
        return update();
      }
      if (message.type === 'git') return git(message);
      if (message.type === 'guard') {
        return serverAction(message).then(result=>panel.webview.postMessage({type:'guardResult',result}))
          .catch(error=>panel.webview.postMessage({type:'guardResult',result:`Servervakten: ${error.message}`}));
      }
      if (message.type === 'open') return open(message.id);
      if (message.type === 'archive' || message.type === 'archiveProject') {
        const project=message.type==='archiveProject';
        const row=latest.find(item=>project ? item.group===message.group : item.id===message.id);
        if(office!==panel || !row || typeof message.hidden!=='boolean')
          return vscode.window.showWarningMessage('Oversikten er endret. Prøv på nytt.');
        const hidden=context.globalState.get(projectKey(row.group),false);
        if(project ? hidden===message.hidden : hidden || archiveState(row)===message.hidden)
          return vscode.window.showWarningMessage('Arkivstatus er endret. Velg på nytt.');
        // A restored sleeper stays upstairs only for this period of inactivity.
        const choice=message.hidden ? true : !project && row.status==='sleep' ? row.time : undefined;
        try {
          await context.globalState.update(project?projectKey(row.group):archiveKey(row.id),choice);
          if(office===panel) await panel.webview.postMessage({type:'archive',...archiveSnapshot()});
        } catch(error) {
          vscode.window.showErrorMessage(`Kunne ikke oppdatere personalarkivet: ${error.message}`);
        }
        return;
      }
      if (message.type === 'dismiss') {
        if (confirming || office !== panel || previous?.get(message.id) !== 'sleep')
          return vscode.window.showWarningMessage('Velg én sovende chat om gangen.');
        confirming = true;
        return dismiss(vscode, scan, message.id)
          .catch(error => vscode.window.showErrorMessage(`Kan ikke slette: ${error.message}`))
          .finally(() => { confirming = false; });
      }
      if (message.type === 'notify') notify = message.enabled === true;
    });
    panel.webview.html = template.replaceAll('NONCE_VALUE', randomBytes(18).toString('hex'));
    try {
      await vscode.commands.executeCommand('workbench.action.moveEditorToNewWindow');
    } catch (error) {
      vscode.window.showWarningMessage(`Kontoret vises i en fane. Kunne ikke flytte vinduet: ${error.message}`);
    }
  }));
}

module.exports = { activate };
