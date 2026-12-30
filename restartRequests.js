const path=require('node:path');
const {createHash}=require('node:crypto');

const direct=/^(?:(?:kan|må|bør|skal|vil) (?:du|jeg|vi) (?:nå )?|du (?:må|bør|kan) |(?:can|could|should) (?:you|i|we) |(?:please|vennligst) )?(?:restart(?:e)?|start(?:e)?\s+(?:om|på nytt)|start(?:e)?\b.{0,60}\bpå nytt)\b/i;
const passive=/\b(?:må|bør|skal)\s+(?:restartes|startes på nytt)|\bneeds? (?:a restart|to be restarted)\b/i;

function restartRequests(text,time) {
  if(typeof text!=='string' || !Number.isFinite(time)) return [];
  const ports=new Set();
  const plain=text.replace(/```[\s\S]*?(?:```|$)/g,'').replace(/[*_`]/g,'');
  for(const line of plain.split(/\r?\n|(?<=[.!?])\s+/)) {
    if(/^\s*>|\b(?:ikke|aldri|allerede|eksempel|never|already|example|don't|do not|no need|without)\b/i.test(line)) continue;
    const clean=line.replace(/^\s*(?:[-•]|\d+[.)])?\s*/,'');
    const fixed=/^servervakten:\s*restart\s+(?:port\s*)?(\d{1,5})\b/i.test(clean);
    if(!fixed && (!(direct.test(clean) || passive.test(clean)) ||
      !/\b(?:server\w*|backend\w*|frontend\w*|vite|dev-server\w*|port|localhost|api)\b/i.test(clean))) continue;
    const find=pattern=>[...clean.matchAll(pattern)].flatMap(m=>m[1].match(/\d+/g));
    // "restart 1 – Backend (port 5011)" names a list item first. A stated port wins.
    let numbers=find(/(?:\bport(?:en|ene|er|s)?\s*[:#]?\s*|:)(\d{1,5}\b(?:\s*(?:,|og|and)\s*\d{1,5}\b)*)/gi);
    if(!numbers.length) numbers=find(/\b(?:restart|server|backend|frontend|vite)\s+(\d{2,5}\b(?:\s*(?:,|og|and)\s*\d{2,5}\b)*)/gi);
    if(!numbers.length) ports.add(null);
    for(const n of numbers) if(+n>0 && +n<=65535) ports.add(+n);
  }
  return [...ports].map(port=>({port,time}));
}

function pendingRestarts(rows,controls,handled,now=Date.now()) {
  const requests=[];
  for(const row of rows) {
    for(const {port,time} of row.restarts || []) {
      if(time>now || now-time>=86400000) continue;
      const id=createHash('sha256').update(JSON.stringify([row.id,time,port])).digest('hex');
      if(handled[id]>now) continue;
      const targets=controls.filter(s=>!s.stopped && s.host && s.started && s.pid!==s.serverPid &&
        s.trusted!==false && row.folder && s.folder && path.relative(row.folder,s.folder)==='' && (!port || s.port===port));
      // A server started after the message has already been restarted.
      const waiting=targets.filter(s=>s.started<=time);
      if(targets.length && !waiting.length) continue;
      const other=port && !targets.length && controls.find(s=>!s.stopped && s.port===port && s.folder &&
        path.relative(row.folder || '',s.folder)!=='');
      requests.push({id,agent:row.id,title:row.title,folder:row.folder,project:row.project,port,time,targets:waiting,
        ...(other?{takenBy:path.basename(other.folder)}:{})});
    }
  }
  return requests.sort((a,b)=>b.time-a.time);
}

module.exports={restartRequests,pendingRestarts};
