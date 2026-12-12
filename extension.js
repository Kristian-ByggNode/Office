const vscode = require('vscode');
const { randomBytes } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { createScanner } = require('./sessions');
const { catalog } = require('./catalog');
const { selectChat, openProject, dismiss } = require('./project');

function activate(context) {
  let office;
  const code = join(context.globalStorageUri.fsPath, '..', '..', '..');
  async function launch(target) {
    try {
      const errors = [];
      const chat = selectChat(catalog(code, errors), target);
      if (!target.id) {
        const choice = await vscode.window.showInformationMessage(
          `Åpne «${chat.title}» i VS Code?`, { modal:true, detail: chat.directory }, 'Åpne prosjekt');
        if (choice !== 'Åpne prosjekt') return;
      }
      await openProject(vscode, chat);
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
    let previous;
    let timer;
    let started = false;
    let notify = true;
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
        await panel.webview.postMessage({ rows, errors });
      } catch (error) {
        if (office === panel) await panel.webview.postMessage({
          rows: [], errors: [`Kunne ikke lese lokale Copilot-økter (${error.code || error.message}).`]
        });
      } finally {
        if (office === panel) timer = setTimeout(update, 2000);
      }
    }
    panel.webview.onDidReceiveMessage(message => {
      if (message.type === 'ready' && !started) {
        started = true;
        return update();
      }
      if (message.type === 'open') return open(message.id);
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
