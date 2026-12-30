const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const path = require('node:path');

function observe(data, servers) {
  const name = data.toolName || '';
  const mcp = /^([\w.-]+-mcp-server)-/.exec(name)?.[1] ||
    /^mcp__([\w.-]+?)__/.exec(name)?.[1] || data.mcpServerName;
  if (typeof mcp === 'string' && /^[\w.-]{1,100}$/.test(mcp)) servers.add(`MCP · ${mcp}`);
  const args = data.arguments || {};
  const command = typeof args.command === 'string' ? args.command : '';
  const target = typeof args.url === 'string' ? args.url : '';
  const start = /(?:^|[\r\n;&|])\s*(?:npm(?:\.cmd)? (?:run (?:dev|start|serve)|start)|(?:pnpm|yarn) (?:dev|start|serve)|(?:npx )?vite|node(?:\.exe)? [\w.\\/-]*server\.[cm]?js|(?:python -m )?(?:uvicorn|http\.server)|dotnet run)\b([^\r\n;&|]*)/i.exec(command);
  if (start) {
    const port=Number(start[1].match(/(?:--port[= ]| -p |^ )(\d{1,5})\b/)?.[1]);
    servers.add(port && port<=65535 ? `localhost:${port}` : 'Agent · startkommando observert');
  }

  for (const match of `${target} ${command}`.matchAll(/\b(?:localhost|127\.0\.0\.1):(\d{1,5})\b/gi)) {
    const port = Number(match[1]);
    if (port && port <= 65535) servers.add(`localhost:${port}`);
  }
  const host = /^\s*ssh\s+(?:[\w.-]+@)?([a-z0-9][\w.-]*)(?:\s|$)/i.exec(command)?.[1];
  if (host) servers.add(`SSH · ${host}`);
  for (const match of `${target} ${command}`.matchAll(/https?:\/\/([\w.-]+\.(?:azurewebsites\.net|azure\.com|azurecontainerapps\.io|windows\.net))(?=[:/\s?#'"]|$)/gi)) {
    servers.add(`Azure · ${match[1]}`);
  }
}

function observeOutput(data, servers) {
  const content=data.result?.content;
  if(typeof content!=='string') return;
  for(const match of content.matchAll(/(?:listening (?:on|at)|local:|running on|server started (?:at|on))\s*(?:https?:\/\/)?(?:localhost|127\.0\.0\.1|0\.0\.0\.0):(\d{1,5})\b/gi)) {
    const port=Number(match[1]);
    if(port && port<=65535) servers.add(`localhost:${port}`);
  }
}

function parseTcpListeners(stdout) {
  const listeners=[];
  for(const line of stdout.split(/\r?\n/)) {
    const match=/^\s*TCP\s+(\S+):(\d+)\s+(?:0\.0\.0\.0|\[::\]):0\s+\S+\s+(\d+)\s*$/.exec(line);
    if(match) listeners.push({address:match[1],port:Number(match[2]),serverPid:Number(match[3])});
  }
  if(!listeners.length) throw new Error('Ingen lesbare TCP-lyttere fra Windows');
  return listeners;
}

async function tcpListeners() {
  const netstat=path.join(process.env.SystemRoot || 'C:\\Windows','System32','netstat.exe');
  for(let attempt=1;;attempt++) {
    const {stdout}=await promisify(execFile)(netstat,['-ano'],{windowsHide:true,timeout:10000,maxBuffer:8*1024*1024});
    // Windows occasionally returns an empty table while the servers keep running.
    try { return parseTcpListeners(stdout); }
    catch(error) { if(attempt===3) throw error; }
    await new Promise(resolve=>setTimeout(resolve,300));
  }
}

function createMonitor() {
  let next = 0;
  let listening;
  return async (rows, errors) => {
    if (!rows.some(row => row.servers.some(s => s.startsWith('localhost:')))) return;
    if (Date.now() >= next) {
      next = Date.now() + 15000;
      try {
        listening = new Set((await tcpListeners())
          .filter(({address})=>address.startsWith('127.') || ['0.0.0.0','[::]','[::1]'].includes(address))
          .map(({port})=>String(port)));
      } catch (error) {
        listening = undefined;
        next = Date.now()+3000;
        errors.push(`Lokal portstatus utilgjengelig (${error.killed?'tidsavbrudd':error.code || error.message})`);
      }
    }
    for (const row of rows) {
      row.servers = row.servers.map(server => {
        if (!server.startsWith('localhost:')) return server;
        const state = !listening ? 'ukjent' : listening.has(server.split(':')[1]) ? 'lytter' : 'lytter ikke';
        return `${server} · ${state}`;
      });
    }
  };
}

module.exports = { observe, observeOutput, createMonitor, tcpListeners, parseTcpListeners };
