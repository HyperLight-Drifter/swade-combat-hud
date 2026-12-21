// Native document pools and spend APIs remain the only resource authority.
const jobs=new WeakMap();
export function serializeFor(owner,task) {
  if(!owner)return Promise.resolve().then(task);
  const prior=jobs.get(owner)??Promise.resolve();
  const job=prior.catch(()=>{}).then(task);
  jobs.set(owner,job);
  return job.finally(()=>{if(jobs.get(owner)===job)jobs.delete(owner);});
}
export function payer(actor,{allowGM=true}={}) {
  if(!actor)return null;
  if(Number(actor.bennies)>0)return actor;
  if(allowGM&&!actor.hasPlayerOwner&&actor.type!=="character"&&game.user.isGM&&Number(game.user.bennies)>0)return game.user;
  return null;
}
export async function spendBennyFor(actor,options={}) {
  const source=payer(actor,options);
  if(source&&(await serializeFor(source,()=>source.spendBenny()))===true)return true;
  ui.notifications.warn("SWADE.NoBennies",{localize:true});
  return false;
}
export function poolOf(actor,key="general") {
  const pools=actor?.system?.powerPoints??{};
  const k=key&&Object.hasOwn(pools,key)?key:"general";
  return {key:k,value:Number(pools[k]?.value)||0,max:Number(pools[k]?.max)||0};
}
/** A single ordinary background with a matching named pool and an equal-capacity
 * general pool identifies the duplicate layout in the official SWPF pregens.
 * Never infer identity from PP balances alone or modify actor/item data. */
export function duplicateClassPool(actor) {
  const pools=actor?.system?.powerPoints??{};
  const named=Object.keys(pools).filter(k=>k!=="general"&&Number(pools[k]?.max)>0);
  const items=Array.from(actor?.items??[]);
  const edges=actor?.itemTypes?.edge??items.filter(i=>i.type==="edge");
  const backgrounds=edges.filter(i=>String(i.system?.swid??"").startsWith("arcane-background-"));
  const powers=actor?.itemTypes?.power??items.filter(i=>i.type==="power");
  if(edges.some(i=>String(i.system?.swid??"").startsWith("mystic-powers-"))||
     powers.some(p=>!!p.system?.arcane&&p.system.arcane!==named[0]))return null;
  if(named.length!==1||backgrounds.length!==1||Number(pools.general?.max)<=0||Number(pools.general?.max)!==Number(pools[named[0]].max))return null;
  const slug=named[0].trim().toLowerCase().replace(/[^a-z0-9]+/g,"-");
  // Magus has its own explicit class-pool handling, including Arcana.
  if(slug==="magus"||backgrounds[0].system.swid!=="arcane-background-"+slug)return null;
  return named[0];
}
export function powerPool(actor,item) {
  const key=item?.system?.arcane||"general";
  if(key!=="general"||item?.system?.innate)return poolOf(actor,key);
  const duplicate=duplicateClassPool(actor);
  const powers=actor?.itemTypes?.power??Array.from(actor?.items??[]).filter(i=>i.type==="power");
  if(duplicate&&powers.some(p=>!p.system?.innate&&p.system?.arcane===duplicate))return poolOf(actor,duplicate);
  return poolOf(actor,key);
}
/** Shared inventory for recharge, draining and Soul Drain. Keep genuine independent pools. */
export function castingPools(actor) {
  const configured=Object.keys(actor?.system?.powerPoints??{}).map(key=>poolOf(actor,key)).filter(p=>p.max>0);
  const duplicate=duplicateClassPool(actor);
  if(!duplicate)return configured;
  const powers=actor?.itemTypes?.power??Array.from(actor?.items??[]).filter(i=>i.type==="power");
  if(powers.some(item=>!item.system?.innate&&item.system?.arcane===duplicate))
    return configured.filter(p=>p.key!=="general");
  return powers.some(item=>!item.system?.innate&&!item.system?.arcane)?configured.filter(p=>p.key!==duplicate):configured;
}
export async function changePP(actor,key,delta,{cap=false,requireFull=false}={}) {
  return serializeFor(actor,async()=>{
    const p=poolOf(actor,key);
    if(requireFull&&p.value+delta<0)throw Error("Not enough Power Points.");
    let value=Math.max(0,p.value+delta);
    if(cap&&p.max>0)value=Math.min(p.max,value);
    if(value!==p.value)await actor.update({["system.powerPoints."+p.key+".value"]:value});
    return {...p,after:value,delta:value-p.value};
  });
}
export async function settlePP(actor,key,want,previous=0) {
  return serializeFor(actor,async()=>{
    const p=poolOf(actor,key);
    const paid=Math.min(Math.max(0,want),p.value+previous);
    const delta=paid-previous;
    if(delta)await actor.update({["system.powerPoints."+p.key+".value"]:p.value-delta});
    return paid;
  });
}
export function castPayable({cost,shorted=0,success,raise,channeling=false,free=false,innate=false}) {
  if(free)return {cost:0,discount:0};
  if(innate)return {cost,discount:0};
  if(!success)return {cost:1,discount:0};
  const base=Math.max(0,cost-shorted),discount=raise&&channeling?Math.min(1,base):0;
  return {cost:base-discount,discount};
}
export function nativePowerCost(item) {
  const raw=Number(item?.system?.pp)||0;
  const prepared=Number(item?.system?.ppModifiers?.cost);
  return Number.isFinite(prepared)?prepared:raw;
}
const rechargeJobs=new WeakMap();
export function rechargePool(actor,key,amount=5){
  const job=(rechargeJobs.get(actor)??Promise.resolve()).catch(()=>{}).then(()=>rechargePoolInternal(actor,key,amount));
  rechargeJobs.set(actor,job);
  return job.finally(()=>{if(rechargeJobs.get(actor)===job)rechargeJobs.delete(actor);});
}
async function rechargePoolInternal(actor,key,amount=5) {
  // Serialize recharge independently from resource operations on this actor to
  // avoid paying twice at a full pool or entering a nested actor lock.
  const p=poolOf(actor,key);
  if(p.max&&p.value>=p.max){ui.notifications.info("Power Points are already full.");return null;}
  if(!await spendBennyFor(actor))return null;
  const result=await changePP(actor,p.key,amount,{cap:true});
  const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  await ChatMessage.implementation.create({speaker:ChatMessage.implementation.getSpeaker({actor}),
    content:`<p>${esc(actor.name)} spends a Benny to regain Power Points: ${result.value} → ${result.after}.</p>`});
  return result;
}

export async function soulDrain(actor,key,cost){
  return serializeFor(actor,async()=>{
    const p=poolOf(actor,key),f=Number(actor.system.fatigue.value)||0,max=Number(actor.system.fatigue.max)||2;
    if(p.key!==key||![1,2].includes(cost)||f+cost>max||p.value>=p.max)throw Error("Soul Drain is unavailable for that pool or Fatigue cost.");
    const gained=Math.min(cost*5,p.max-p.value);
    await actor.update({"system.fatigue.value":f+cost,["system.powerPoints."+key+".value"]:p.value+gained});
    return gained;
  });
}
