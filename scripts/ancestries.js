import {ruleItem} from "./native-data.js";
// SWPF Core 14.0.2 ancestry abilities. Character creation stats and native
// item effects remain the sheet's responsibility; only roll-time rules here.
import {distanceInSquares} from "./swade.js";
import {MODULE_ID} from "./config.js";
export function ancestry(a,id){
  return !!ruleItem(a,id,{types:["ancestry"]});
}
export function ancestryAbility(a,id){
  return !!ruleItem(a,id,{types:["ability"]});
}
export function knownDistance(source,target){
  if(!source||!target||!canvas?.ready)return null;
  try {
    const d=distanceInSquares(source,target);
    return Number.isFinite(d)?d:null;
  }catch{return null;}
}
// Low Light Vision: Dim and Dark; Darkvision: all illumination, within 10".
// With no measured target, Darkvision distance is the player's judgment.
export function visionPenalty(a,penalty,source=null,target=null){
  const n=Number(penalty);
  if(n!==-2&&n!==-4&&n!==-6)return penalty;
  if(n>=-4&&ancestryAbility(a,"low-light-vision"))return 0;
  const d=knownDistance(source,target);
  if(d!==null&&d<=10.001&&ancestryAbility(a,"darkvision"))return 0;
  const limit=powerValue(a,"darksight");
  return Math.min(0,n+limit);
}
function powerValue(a,key){
  return Math.max(0,...[...a?.effects??[]].filter(e=>!e.disabled&&!e.isSuppressed).map(e=>Number(e.getFlag?.(MODULE_ID,"power")?.[key])||0));
}
export function illuminationMod(a,m,source=null,target=null){
  if(!m)return m;
  const value=visionPenalty(a,m.value,source,target);
  return value===m.value?m:{...m,value,label:m.label+(value?" (Darksight)":" (ignored)")};
}
export function rangePenalty(a,value){
  const level=powerValue(a,"farsight");
  return level===2?0:level===1?Number(value)/2:value;
}
export function invisibilityOffset(a,target,mods){
  if(!powerValue(a,"greaterDarksight")||!target)return null;
  const sourceIds=new Set([...target.effects??[]].filter(e=>{
    if(e.disabled||e.isSuppressed)return false;
    if(e.getFlag?.(MODULE_ID,"power")?.swid==="invisibility")return true;
    try{const item=e.origin?fromUuidSync(e.origin):null;return item?.type==="power"&&item.system.swid==="invisibility";}catch{return false;}
  }).map(e=>e.id));
  const value=Math.min(4,Math.max(0,...mods.filter(m=>sourceIds.has(m.effectID)&&!m.ignore&&Number(m.value)<0).map(m=>-Number(m.value))));
  return value?{label:"Greater Darksight (Invisibility)",value}:null;
}
export function elvenFreeLabel(a,hostile){
  return hostile&&ancestryAbility(a,"elven-magic")?"Free reroll · Elven Magic":"Free reroll";
}
