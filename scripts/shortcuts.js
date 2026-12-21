import {MODULE_ID,COMBAT_MANEUVERS} from "./config.js";
export const SHORTCUT_SLOTS=10;
const valid=(s)=>s&&typeof s.id==="string"&&s.id.length>0&&(
  (s.verb==="attack"&&(s.kind==="item"||s.kind==="verb"&&COMBAT_MANEUVERS.some(v=>v.id===s.id)))||
  (s.verb==="power"&&s.kind==="power")||
  (["abilities","inventory"].includes(s.verb)&&s.kind==="edgeAbility"));
export function shortcutSlots(actor){
  const saved=actor?.getFlag?.(MODULE_ID,"shortcuts");
  return Array.from({length:SHORTCUT_SLOTS},(_,i)=>valid(saved?.[i])?saved[i]:null);
}
export function shortcutFromSelection(verb,button){
  for(const kind of ["item","verb","power","edgeAbility"]){
    const id=button?.dataset?.[kind];
    if(!id)continue;
    const entry={verb,kind,id,label:button.textContent.trim(),img:button.querySelector("img")?.getAttribute("src")??null,
      icon:button.querySelector("i")?.className??null};
    if(valid(entry))return entry;
  }
  return null;
}
export function putShortcut(slots,index,entry,from=null){
  if(!Number.isInteger(index)||index<0||index>=SHORTCUT_SLOTS)return slots;
  const next=slots.slice();
  if(from!==null){
    if(!Number.isInteger(from)||from<0||from>=SHORTCUT_SLOTS||!valid(next[from]))return next;
    [next[index],next[from]]=[next[from],next[index]];
  }else if(entry===null){
    next[index]=null;
  }else if(valid(entry)){
    // Each selection needs only one slot; moving a duplicate does not create another.
    const old=next.findIndex(s=>s&&s.verb===entry.verb&&s.kind===entry.kind&&s.id===entry.id);
    if(old!==-1)next[old]=null;
    next[index]=entry;
  }
  return next;
}
export function sameSelection(entry,button){
  return valid(entry)&&button?.dataset?.[entry.kind]===entry.id;
}
/** Two consecutive right presses on the same actor, slot and entry. */
export function shortcutRemovalClick(previous,actorUuid,index,entry,at){
  if(!actorUuid||!valid(entry))return {remove:false,pending:null};
  const key=JSON.stringify([actorUuid,index,entry.verb,entry.kind,entry.id]);
  const remove=previous?.key===key&&at>=previous.at&&at-previous.at<=500;
  return {remove,pending:remove?null:{key,at}};
}
