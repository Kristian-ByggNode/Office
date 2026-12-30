const fs=require('node:fs/promises');
const path=require('node:path');

// An installed update has no effect until the window reloads. Installed versions are sibling folders.
async function newerVersion(dir=__dirname) {
  const pattern=/^(byggnode\.byggnode-office)-(\d+)\.(\d+)\.(\d+)$/;
  const running=pattern.exec(path.basename(dir));
  if(!running) return;
  const parts=match=>match.slice(2).map(Number);
  const newer=(a,b)=>{const i=a.findIndex((n,k)=>n!==b[k]);return i>=0 && a[i]>b[i];};
  let best=parts(running);
  for(const name of await fs.readdir(path.dirname(dir)).catch(()=>[])) {
    const match=pattern.exec(name);
    if(!match || !newer(parts(match),best)) continue;
    const complete=await fs.access(path.join(path.dirname(dir),name,'package.json')).then(()=>true,()=>false);
    if(complete) best=parts(match);
  }
  const running3=parts(running);
  if(newer(best,running3)) return {running:running3.join('.'),installed:best.join('.')};
}

module.exports={newerVersion};
