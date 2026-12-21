import {onCombatEvent} from "./combat-events.js";
import {payer,spendBennyFor} from "./resources.js";
export {esc} from "./components.js";
import {MODULE_ID} from "./config.js";
import {removeStatus} from "./status.js";
import {showPopup,closePopup} from "./popups.js";
import {heading,bennyIcon} from "./rollui.js";
import {portraitOf} from "./view.js";

export const signed = n => n>0 ? "+"+n : String(n);
export const keyFor = t => typeof t==="string" ? t : t?.system?.swid || t?.name || "unskilled-attempt";
export function enraged(actor) {
  return actor.items.some(i=>i.system?.swid==="barbarian" &&
    i.effects?.some(e=>e.name==="Enraged" && !e.disabled && !e.isSuppressed && e.transfer!==false)) ||
    actor.appliedEffects?.some(e=>e.name==="Enraged" && !e.disabled && !e.isSuppressed);
}

export function supportFor(actor,trait,skip=false) {
  if(skip || !trait) return null;
  const key=keyFor(trait);
  const entries=Object.entries(actor.getFlag?.(MODULE_ID,"support")||{}).filter(([,s])=>s.key===key);
  if(!entries.length) return null;
  let plus=0,minus=0,inspire=0;
  for(const [,s] of entries) if(s.value>0) {if(s.inspire)inspire=Math.max(inspire,s.value);else plus+=s.value;} else minus+=s.value;
  plus=Math.max(plus,inspire);
  return {ids:entries.map(([id])=>id),value:(key==="strength"?plus:Math.min(4,plus))+minus};
}
export async function grantSupport(actor,id,{value,key,inspire=false}){
  await actor.setFlag(MODULE_ID,"support."+id,{value,key,...(inspire?{inspire:true}:{})});
}
export async function revokeSupport(actor,id){
  await actor.unsetFlag(MODULE_ID,id?"support."+id:"support");
}
export async function consumeSupport(actor,support) {
  if(!support) return;
  await actor.update(Object.fromEntries(support.ids.map(id=>["flags."+MODULE_ID+".support.-="+id,null])));
}
export async function clearAim(actor) {
  if(!actor.getFlag?.(MODULE_ID,"aim")) return;
  await removeStatus(actor,"aiming");
  await actor.unsetFlag(MODULE_ID,"aim");
}
export function convAvailable(a) {
  return a?.isWildcard && a.system.details?.conviction && game.settings.get("swade","enableConviction");
}
function controller(actor) {
  const people=Array.from(game.users).filter(u=>u.active && !u.isGM && actor.testUserPermission(u,"OWNER"));
  return people.find(u=>u.character?.uuid===actor.uuid)??people[0]??game.users.activeGM;
}
let panel;
async function maintain(a) {
  if(!convAvailable(a)||!a.system.details.conviction.active) return;
  if(!payer(a)) return a.toggleConviction(false);
  const el=document.createElement("section");
  panel=el;
  el.className="sch-card sch-prompt sch-maintain";
  el.setAttribute("role","dialog");
  el.setAttribute("aria-label","Conviction");
  const gm=payer(a)===game.user?" (GM)":"";
  el.innerHTML=heading(a.name,"Conviction · keep it for another round?",portraitOf(a))+
    `<footer><button class="sch-btn" data-confirm>${bennyIcon()}Maintain${gm}</button><button class="sch-btn">End</button></footer>`;
  el.finish=async keep=>{
    if(panel!==el) return;
    panel=null;closePopup(el);
    if(!a.system.details.conviction.active) return;
    const source=keep && payer(a);
    if(!source || !await spendBennyFor(a)) await a.toggleConviction(false);
  };
  el.querySelectorAll("button").forEach((b,i)=>b.onclick=()=>el.finish(i===0));
  showPopup(el);
}
const previous=new Map();
export function installExpiry() {
  const remember=c=>previous.set(c.id,{actor:c.combatant?.actor,round:c.round,id:c.combatant?.id});
  if(game.combat?.started) remember(game.combat);
  onCombatEvent("combatStart",remember);
  onCombatEvent("updateCombat",async(c,change)=>{
    if(!("turn" in change || "round" in change)) return;
    const old=previous.get(c.id);
    remember(c);
    if(old && old.id===c.combatant?.id && old.round===c.round) return;
    if(panel) await panel.finish(false);
    const a=old?.actor,b=c.combatant?.actor;
    if(a && game.user===(game.users.activeGM??controller(a))) {
      if(a.getFlag(MODULE_ID,"support")) await revokeSupport(a);
      await clearAim(a);
    }
    if(!b || !c.started || c.system?.awaitingNextRound) return;
    if(controller(b)===game.user) await maintain(b);
  });
  onCombatEvent("deleteCombat",async c=>{
    previous.delete(c.id);
    if(panel) await panel.finish(false);
    if(game.user!==game.users.activeGM) return;
    for(const a of new Set(c.combatants.map(t=>t.actor).filter(Boolean))) {
      if(a.getFlag(MODULE_ID,"support")) await revokeSupport(a);
      await clearAim(a);
      if(convAvailable(a)&&a.system.details.conviction.active) await a.toggleConviction(false);
    }
  });
}
