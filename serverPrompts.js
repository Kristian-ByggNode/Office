const {randomUUID}=require('node:crypto');

// Confirmations live in the Office webview. Native dialogs open in the main VS Code
// window, where they can stay hidden and block every later server action.
function serverPrompts(post) {
  let active,current;
  function ask(prompt,validate,timeout) {
    active?.finish();
    return new Promise(resolve=>{
      const id=randomUUID();
      const item={id,prompt,validate,finish(value) {
        if(active!==item) return;
        clearTimeout(timer);
        active=undefined;
        post({type:'serverPromptClose',id});
        resolve(value);
      }};
      const timer=setTimeout(()=>item.finish(),timeout);
      active=item;
      post({type:'serverPrompt',id,...prompt});
    });
  }
  const window={
    showWarningMessage:(title,{detail}={},...buttons)=>ask({title,detail,buttons},
      value=>buttons.includes(value)?undefined:'Ugyldig valg.',110000),
    // One step: the command and what to do with it are answered together.
    askCommand:({title,detail,value,placeHolder,suggestions,buttons,validate})=>ask(
      {title,detail,input:{value:value || '',placeHolder,suggestions},buttons},
      reply=>typeof reply?.value!=='string' || !buttons.includes(reply.button)?'Ugyldig valg.':validate(reply.value),600000)
  };
  function answer({id,value}) {
    if(!active || active.id!==id) return;
    if(value===undefined || value===null) return active.finish();
    const error=active.validate(value);
    if(error) return post({type:'serverPrompt',id,...active.prompt,error});
    active.finish(value);
  }
  async function run(label,action) {
    while(current) {
      if(!active) throw new Error(`${current.label} pågår. Vent til den er ferdig.`);
      active.finish();
      await current.done;
    }
    const work=Promise.resolve().then(action);
    const job={label};
    job.done=work.then(()=>{},()=>{}).then(()=>{current=undefined;});
    current=job;
    await job.done;
    return work;
  }
  return {window,answer,run,cancel:()=>active?.finish()};
}

module.exports={serverPrompts};
