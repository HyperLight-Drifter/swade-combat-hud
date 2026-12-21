import {actorRank,ruleItem} from "./native-data.js";
// Native SWADE charge records are the counters. The small Core setup table
// supplies only missing data that the shipped rules items do not configure.
// All general display, spending and recharge use native charge records.
import {MODULE_ID} from "./config.js";

export const HERO_ACT="schIHero", HERO_POOL="schInspT", SMITE="schSmEvt", FLEX="schFlexU";
const specialIds=new Set([HERO_ACT,HERO_POOL,SMITE,FLEX]);
const specialLabels={
  [HERO_ACT]:["Activation","encounter"],[HERO_POOL]:["Inspiration","manual"],
  [SMITE]:["Smite Evil","encounter"],[FLEX]:["Martial Flexibility","encounter"]
};
export const currentEncounter=a=>globalThis.game?.combat?.started&&game.combat.combatants.some(c=>c.actor?.uuid===a.uuid)?game.combat.id:null;
const own=(a,swid)=>!!ruleItem(a,swid,{types:["edge","ability"]});
const rank=actorRank;
const plain=c=>c.toObject?.()??{...c};
const charges=i=>i?.system?.charges?.hasCharges?Array.from(i.system.charges.charges??[]):[];
export const chargeOf=(i,id)=>charges(i).find(c=>c.id===id);
export const encounterCharges=i=>charges(i).filter(c=>c.rechargeType==="encounter");
export const manualEncounterCharges=i=>encounterCharges(i).filter(c=>!isSpecialCharge(i,c));
const legacy=(a,id)=>a.getFlag?.(MODULE_ID,id);
const definition=(id,name,max=1,initial=max,rechargeType="encounter")=>({id,name,max,value:Math.max(0,Math.min(max,initial)),rechargeType,rechargeAmount:"",sort:0});
const coreDefaults={
  "arcane-archer-ii":[definition("schPhase","Phase Arrow"),definition("schHailA","Hail of Arrows")],
  "dragon-disciple":[definition("schBreth","Breath Attack")],
  "arcane-trickster":[definition("schImprA","Impromptu Attack")],
  "scavenger":[definition("schScavg","Scavenger")],
  "elemental-bloodline":[definition("schAdvFm","Advanced Form")],
  "banded-mail-of-luck":[definition("schLuckM","Banded Mail of Luck")],
  "holy-avenger":[definition("schHAvDi","Dispel",3)],
};
const coreTypes={"arcane-archer-ii":"edge","dragon-disciple":"edge","arcane-trickster":"edge",scavenger:"edge","elemental-bloodline":"ability","banded-mail-of-luck":"armor","holy-avenger":"weapon"};
const specialItems={
  "inspire-heroics":{swids:["inspire-heroics"],ids:[HERO_ACT,HERO_POOL]},
  "smite-evil":{swids:["smite-evil","paladin"],ids:[SMITE]},
  "martial-flexibility":{swids:["martial-flexibility","fighter"],ids:[FLEX]},
};
function specialMatch(i,id){
  const [name,type]=specialLabels[id]??[];
  const swid=i?.system?.swid;
  if(!Object.values(specialItems).some(cfg=>cfg.ids.includes(id)&&cfg.swids.includes(swid)))return null;
  return chargeOf(i,id)??charges(i).find(c=>c.name===name&&c.rechargeType===type)??null;
}
function isSpecialCharge(i,c){return [...specialIds].some(id=>specialMatch(i,id)?.id===c.id);}
export function specialItem(a,key){
  const cfg=specialItems[key];
  if(!cfg)return null;
  const list=cfg.swids.flatMap(swid=>[...a.items??[]].filter(i=>["edge","ability"].includes(i.type)&&i.system?.swid===swid));
  // Once assigned, keep the same carrier even if a duplicate granted ability
  // is later imported. Never seed a second pool on the parent class Edge.
  return list.find(i=>cfg.ids.some(id=>specialMatch(i,id)))??list[0]??null;
}
export function specialCharge(a,key,id){return specialMatch(specialItem(a,key),id);}
export function specialRemaining(a,key,id,fallback=0){
  return Number(specialCharge(a,key,id)?.value??fallback);
}
function defaultsFor(a,key){
  const old=legacy(a,key),f=old&&(old.combat===null||old.combat===currentEncounter(a)||game.combats?.get(old.combat)?.started)?old:null;
  if(key==="inspire-heroics")return [definition(HERO_ACT,"Activation",1,f?0:1),definition(HERO_POOL,"Inspiration",5,f?.left??0,"manual")];
  if(key==="smite-evil"){const max=rank(a)+1;return [definition(SMITE,"Smite Evil",max,max-(f?.targets?.length??0))];}
  const max=own(a,"martial-flexibility-improved")?2:1;
  return [definition(FLEX,"Martial Flexibility",max,max-Math.max(f?.used??0,[...a.effects??[]].filter(e=>e.getFlag?.(MODULE_ID,"flexItem")).length))];
}
function setupItem(item,defs,{resize=false}={}){
  const enabled=item.system?.charges?.hasCharges;
  // An unchecked system default is a placeholder, not a real use counter.
  const stored=Array.from(item.system?.charges?.charges??[]).map(plain);
  const placeholder=!enabled&&stored.length===1&&stored[0].rechargeType==="finite"&&stored[0].max===1&&stored[0].value===1&&!stored[0].rechargeAmount;
  const next=placeholder?[]:stored;
  let changed=!enabled;
  for(const d of defs){
    const c=next.find(c=>c.id===d.id)||next.find(c=>c.name===d.name&&c.rechargeType===d.rechargeType);
    // Keep existing native IDs, since other macros may reference them.
    if(!c){next.push({...d,sort:(next.length+1)*1000});changed=true;}
    else if(resize&&c.max!==d.max){
      const spent=Math.max(0,Number(c.max)-Number(c.value));c.max=d.max;c.value=Math.max(0,d.max-spent);changed=true;
    }
  }
  return changed?{_id:item.id,"system.charges.hasCharges":true,"system.charges.charges":next}:null;
}
const setupJobs=new WeakMap();
export async function ensureEncounterCharges(a){
  if(!a)return;
  const old=setupJobs.get(a);if(old)await old.catch(()=>{});
  const job=setupEncounterCharges(a);setupJobs.set(a,job);
  try{await job;}finally{if(setupJobs.get(a)===job)setupJobs.delete(a);}
}
async function setupEncounterCharges(a){
  if(!a?.isOwner||!game.modules.get("swpf-core-rules")?.active)return;
  const updates=[];
  for(const key of Object.keys(specialItems)){
    const i=specialItem(a,key);
    if(i&&i.system?.charges){
      const u=setupItem(i,defaultsFor(a,key),{resize:key!=="inspire-heroics"});
      if(u)updates.push(u);
    }
  }
  for(const i of a.items??[]){
    const swid=i.system?.swid,defs=coreDefaults[swid];
    if(!defs||i.type!==coreTypes[swid]||!i.system?.charges)continue;
    const source=i._stats?.compendiumSource??i.flags?.core?.sourceId;
    if(source?.startsWith("Compendium.")&&!source.startsWith("Compendium.swpf-core-rules."))continue;
    if(swid==="elemental-bloodline"&&!own(a,"advanced-bloodline"))continue;
    if(swid==="holy-avenger"&&!own(a,"paladin"))continue;
    const u=setupItem(i,defs);
    if(u)updates.push(u);
  }
  if(updates.length)await a.updateEmbeddedDocuments("Item",updates,{renderSheet:false});
}
export async function setCharges(item,values){
  if(!item?.isOwner)throw Error("Charge item unavailable.");
  const list=charges(item).map(plain);
  for(const [id,value] of Object.entries(values)){
    const c=list.find(c=>c.id===id);
    if(!c||!Number.isInteger(value)||value<0||value>c.max)throw Error("Invalid charge value.");
    c.value=value;
  }
  await item.update({"system.charges.charges":list});
}
export async function setSpecialCharges(a,key,values){
  await ensureEncounterCharges(a);
  const item=specialItem(a,key),mapped={};
  for(const [id,value] of Object.entries(values)){
    const c=specialMatch(item,id);
    if(!c)throw Error("Native ability charges are not configured.");
    mapped[c.id]=value;
  }
  await setCharges(item,mapped);
}
export async function spendEncounterCharge(item,id){
  const c=manualEncounterCharges(item).find(c=>c.id===id);
  if(!c||c.value<1)throw Error("No use remaining.");
  const result={name:c.name,left:c.value-1,max:c.max};
  await setCharges(item,{[id]:result.left});
  return result;
}
// No automatic recharge rolls. A blank amount is SWADE's full recharge;
// numeric amounts are deterministic. Dice/formulas remain the sheet's manual
// recharge action, so this never makes a roll without a click.
export async function rechargeEncounterItem(item,{specialOnly=false,manualOnly=false}={}){
  let changed=false;
  for(const c of encounterCharges(item)){
    if(specialOnly&&!isSpecialCharge(item,c)||manualOnly&&isSpecialCharge(item,c))continue;
    if(c.value>=c.max)continue;
    const formula=String(c.rechargeAmount??"").trim();
    if(formula&&!/^\+?\d+$/.test(formula))continue;
    const current=chargeOf(item,c.id);
    if(!current)continue;
    await item.rechargeCharge(current);changed=true;
  }
  const pool=specialMatch(item,HERO_POOL);
  if(!manualOnly&&pool&&pool.value!==0){await setCharges(item,{[pool.id]:0});changed=true;}
  return changed;
}
export async function resetSpecialEncounter(a,key){
  const item=specialItem(a,key);
  if(item)await rechargeEncounterItem(item,{specialOnly:true});
}
export const chargeOwner=a=>game.users.activeGM??game.users.find(u=>u.active&&a.testUserPermission(u,"OWNER"));
const managed=a=>[...a.items??[]].some(i=>encounterCharges(i).length||specialMatch(i,HERO_POOL));
export async function prepareEncounterActor(a,combat=null){
  if(!a||game.user!==chargeOwner(a))return;
  await ensureEncounterCharges(a);
  if(combat&&managed(a)&&a.getFlag(MODULE_ID,"nativeEncounter")!==combat.id)await a.setFlag(MODULE_ID,"nativeEncounter",combat.id);
}
export async function finishEncounterCharges(a,combat){
  if(!a?.isOwner)return;
  const match=a.getFlag(MODULE_ID,"nativeEncounter")===combat.id||Object.keys(specialItems).some(key=>legacy(a,key)?.combat===combat.id)||Array.from(combat.combatants??[]).some(c=>c.actor?.uuid===a.uuid);
  if(!match)return;
  await ensureEncounterCharges(a);
  for(const i of a.items??[])if(encounterCharges(i).length||specialMatch(i,HERO_POOL))await rechargeEncounterItem(i);
  if(a.getFlag(MODULE_ID,"nativeEncounter")===combat.id)await a.unsetFlag(MODULE_ID,"nativeEncounter");
}
