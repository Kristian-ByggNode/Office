const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const path = require('node:path');
const fs = require('node:fs/promises');

async function git(cwd, ...args) {
  try {
    const { stdout } = await promisify(execFile)('git', ['--no-pager', ...args], {
      cwd, windowsHide:true, timeout:120000, maxBuffer:8*1024*1024,
      env:{...process.env,GIT_TERMINAL_PROMPT:'0',GCM_INTERACTIVE:'never',
        ...(args[0]==='merge' ? {GIT_REFLOG_ACTION:'pull (ByggNode Office)'} : {})}
    });
    return stdout.trimEnd();
  } catch (err) {
    const reason = err.killed ? 'Tidsavbrudd' : err.code === 'ENOENT' ? 'Mangler Git eller mappe' :
      /authentication|permission denied/i.test(err.stderr) ? 'Sjekk Git-tilgangen' :
      /not a git repository/i.test(err.stderr) ? 'Ikke et Git-repo' : `Feilkode ${err.code}`;
    throw new Error(`Git ${args[0]}: ${reason}. Kontroller mappen og tilkoblingen i VS Code.`);
  }
}

function githubName(url) {
  const match = /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/i.exec(url);
  if (!match || match[1].split('/').some(part => ['.','..'].includes(part)))
    throw new Error('Forventer en GitHub-adresse uten innebygde innloggingsopplysninger.');
  return match[1];
}

async function lastPull(folder) {
  const entry=await git(folder,'reflog','show','HEAD','-1','--date=iso-strict','--format=%gD',
    '--extended-regexp','--grep-reflog=^pull([ :]|$)');
  if (!entry) return null;
  const time=Date.parse(entry.match(/@\{(.+)\}$/)?.[1]);
  if (!Number.isFinite(time)) throw new Error('Ukjent tidspunkt i Git-loggen.');
  return time;
}

async function inspect(folder, fetchRemote = false) {
  const root = path.normalize(await git(folder,'rev-parse','--show-toplevel'));
  if (path.relative(root,folder)) throw new Error(`Velg rotmappen: ${root}`);
  const repo = githubName(await git(folder,'remote','get-url','origin'));
  const branch = await git(folder,'branch','--show-current');
  if (!branch) throw new Error('Ingen aktiv gren (detached HEAD).');
  const upstream = await git(folder,'for-each-ref','--format=%(upstream:short)',`refs/heads/${branch}`);
  if (upstream && !upstream.startsWith('origin/')) throw new Error('Grenen følger ikke origin.');
  const remote = upstream.slice(7) || branch;
  if (fetchRemote) await git(folder,'fetch','--no-tags','--no-recurse-submodules','origin',
    `+refs/heads/${remote}:refs/remotes/origin/${remote}`);
  const ref = `refs/remotes/origin/${remote}`;
  const commit = async name => (await git(folder,'log','-1','--format=%H %ct',name,'--')).split(' ');
  const [head,localTime] = await commit('HEAD');
  const [tip,remoteTime] = await commit(ref);
  const [ahead,behind] = (await git(folder,'rev-list','--left-right','--count',`${head}...${tip}`)).split(/\s+/).map(Number);
  const changes = (await git(folder,'status','--porcelain=v1','--no-renames','--untracked-files=all'))
    .split('\n').filter(Boolean);
  const state = ahead && behind ? 'Divergert' : behind ? 'Pull nødvendig' : ahead ? 'Push nødvendig' :
    changes.length ? 'Lokale endringer' : 'Oppdatert';
  return {folder,repo,branch,remote,head,tip,localTime:Number(localTime)*1000,remoteTime:Number(remoteTime)*1000,
    ahead,behind,changes,state,checked:Date.now(),lastPull:await lastPull(folder)};
}

async function sync(item, action) {
  const current = await inspect(item.folder,true);
  if (['repo','branch','remote','head','tip'].some(k=>item[k]!==current[k]))
    throw new Error('Gren eller commit er endret. Se ny status før du prøver igjen.');
  if (action==='pull' && current.behind && !current.ahead && !current.changes.length) {
    await git(item.folder,'merge','--ff-only',current.tip);
  } else if (action==='push' && current.ahead && !current.behind) {
    const urls = await git(item.folder,'remote','get-url','--push','--all','origin');
    if (githubName(urls)!==current.repo) throw new Error('Push-adressen er forskjellig fra origin.');
    await git(item.folder,'push','--no-follow-tags','origin',`${current.head}:refs/heads/${current.remote}`);
  } else throw new Error('Kan ikke synkronisere automatisk med denne Git-statusen.');
}

async function listRepos(session) {
  const repos = [];
  for (let page=1;;page++) {
    const response = await fetch(`https://api.github.com/user/repos?per_page=100&sort=pushed&page=${page}`,{
      headers:{Authorization:`Bearer ${session.accessToken}`,'User-Agent':'ByggNode-Office'},
      redirect:'error',signal:AbortSignal.timeout(20000)
    });
    if (!response.ok) throw new Error(`GitHub svarte med HTTP ${response.status}.`);
    const batch = await response.json();
    for (const repo of batch) repos.push({repo:githubName(repo.html_url),pushed:Date.parse(repo.pushed_at)});
    if (batch.length<100) return repos;
  }
}

function startGit(vscode,context,panel,activity) {
  const key = 'officeFolders';
  let extra = context.globalState.get(key,[]);
  let entries = [], repos = [], loaded=false, running=false, closed=false;
  const publicRows = () => entries.map(({changes,head,tip,...rest})=>({...rest,count:changes?.length}));
  const send = (message='') => !closed && panel.webview.postMessage({
    type:'git',entries:publicRows(),repos,loaded,running,message
  });
  const folders = () => {
    const workspace = (vscode.workspace.workspaceFolders || []).filter(f=>f.uri.scheme==='file').map(f=>f.uri.fsPath);
    const paths=[...workspace,...extra].map(f=>path.resolve(f));
    return paths.filter((f,i)=>paths.findIndex(other=>!path.relative(f,other))===i);
  };
  async function refresh() {
    const next=[];
    for (const folder of folders()) {
      if (closed) return;
      const removable=extra.includes(folder);
      try {
        next.push({...await inspect(folder,true),removable});
      } catch(error) {
        const failed={folder,removable,error:error.message};
        try { failed.lastPull=await lastPull(folder); }
        catch (historyError) { failed.error+=` Siste Pull utilgjengelig: ${historyError.message}`; }
        next.push(failed);
      }
    }
    entries=next;
  }
  async function save(paths) {
    await context.globalState.update(key,paths);
    extra=paths;
  }
  async function chooseFolder(label) {
    const chosen=await vscode.window.showOpenDialog({canSelectFolders:true,canSelectFiles:false,
      canSelectMany:false,openLabel:label});
    if (!chosen) return;
    if (chosen[0].scheme!=='file') throw new Error('Velg en lokal mappe.');
    return chosen[0].fsPath;
  }
  async function handle({action,index,folder,name}) {
    if (closed || running) return;
    if (!vscode.workspace.isTrusted) return send('Git krever et klarert arbeidsområde.');
    running=true;
    send('Kontrollerer Git …');
    let message='';
    try {
      const item=entries[index];
      if (action==='github') {
        const session=await vscode.authentication.getSession('github',['repo'],{createIfNone:true});
        repos=await listRepos(session);
        loaded=true;
      } else if (action==='add' || action==='clone') {
        const clone=action==='clone';
        if (clone && !repos.some(r=>r.repo===name)) throw new Error('Velg et repo i GitHub-listen.');
        const parent=await chooseFolder(clone?'Velg overordnet mappe':'Legg til Git-rot for automatisk Fetch');
        if (!parent) return;
        const target=clone ? path.join(parent,name.split('/')[1]) : parent;
        if (clone) {
          const ok=await vscode.window.showInformationMessage(`Klone ${name}?`,{modal:true,detail:target},'Clone');
          if (ok!=='Clone' || closed) return;
          await fs.mkdir(target);
          await git(parent,'clone','--',`https://github.com/${name}.git`,target);
        }
        if (!folders().some(f=>!path.relative(f,target))) await save([...extra,target]);
        await refresh();
      } else if (action==='refresh') {
        await refresh();
      } else {
        if (!item || item.folder!==folder) throw new Error('Velg arbeidsmappen på nytt.');
        if (action==='remove' && item.removable) {
          await save(extra.filter(f=>f!==folder));
          await refresh();
        } else if (action==='changes' && item.repo) {
          const commits=await git(folder,'log','--left-right','--oneline','-100',`${item.head}...${item.tip}`,'--');
          const content=[folder,'','Lokale filer:',...item.changes,'','Commits (< lokalt, > GitHub, maks 100):',commits].join('\n');
          await vscode.window.showTextDocument(await vscode.workspace.openTextDocument({content}));
        } else if (['pull','push'].includes(action) && item.repo) {
          const label=action==='pull'?'Pull':'Push';
          const active=activity(item);
          const detail=[folder,`${item.branch} · origin/${item.remote}`,`${item.behind} bak · ${item.ahead} foran`,
            active.length ? `Advarsel! Mulig aktivt arbeid: ${active.join(', ')}` : 'Andre programmer kan også jobbe her.',
            action==='pull'?'Oppdaterer arbeidsfilene uten merge-commit.':'Publiserer kun eksisterende commits.'].join('\n');
          const ok=await vscode.window.showWarningMessage(`${label} · ${item.repo}?`,{modal:true,detail},label);
          if (ok!==label || closed) return;
          try {
            await sync(item,action);
            message=`${label} fullført: ${item.repo}`;
          } finally { await refresh(); }
        } else throw new Error('Ugyldig Git-handling.');
      }
    } catch(error) {
      message=error.message;
      vscode.window.showErrorMessage(`Office Git: ${message}`);
    } finally {
      running=false;
      send(message);
    }
  }
  const timer=setInterval(()=>handle({action:'refresh'}),300000);
  panel.onDidDispose(()=>{closed=true;clearInterval(timer);});
  return handle;
}

module.exports={startGit,githubName,inspect,sync,listRepos,lastPull};
