// Single dispatch per combat event. Domain handlers retain their existing
// ownership checks, execution order, and flags. Errors are isolated so a
// failed cleanup cannot prevent the others from running.
const handlers=new Map(),queues=new Map();
export function onCombatEvent(event,fn){
  if(!handlers.has(event)){
    handlers.set(event,[]);
    Hooks.on(event,(doc,...args)=>{
      const combat=event==="createCombatant"?doc.parent:doc;
      const key=combat?.id??"none";
      const route=[...handlers.get(event)];
      const prior=queues.get(key)??Promise.resolve();
      const job=prior.catch(()=>{}).then(async()=>{
        for(const handler of route){
          try{await handler(doc,...args);}catch(e){console.error("SWADE Action Bar | "+event,e);}
        }
      });
      queues.set(key,job);
      job.finally(()=>{if(queues.get(key)===job)queues.delete(key);});
    });
  }
  handlers.get(event).push(fn);
}
