import {HERO_ACT,HERO_POOL,specialCharge,setSpecialCharges,currentEncounter} from "./encounter-charges.js";
// Inspiration is a free reroll, not a Benny. It is offered on the receiving roll,
// not handed out in advance. The bard's consent remains a table decision.
import {MODULE_ID} from "./config.js";
import {distanceInSquares,hasEdge} from "./swade.js";
import {request} from "./turns.js";
import {esc} from "./extras.js";

const pool=a=>{
  if(!a)return null;
  const activation=specialCharge(a,"inspire-heroics",HERO_ACT),tokens=specialCharge(a,"inspire-heroics",HERO_POOL);
  const old=a.getFlag(MODULE_ID,"inspire-heroics");
  if(!activation||!tokens)return old??null;
  if(activation.value>0&&tokens.value===0)return null;
  return {combat:currentEncounter(a),left:tokens.value};
};
export const activeInspiration=a=>{const f=pool(a);return f&&f.combat===currentEncounter(a)?f:null;};
function eligible(bard,recipient,user) {
  const b=bard?.actor,r=recipient?.actor,f=pool(b);
  return !!(b&&r&&b.uuid!==r.uuid&&hasEdge(b,"inspire-heroics")&&f?.left>0&&
    f.combat===currentEncounter(b)&&!b.system.status?.isIncapacitated&&!bard.document.hidden&&
    distanceInSquares(bard,recipient)<=Number(b.system.attributes.smarts.die.sides)&&
    (user.isGM||!recipient.document.hidden));
}
function tokenFor(a,uuid) {
  if(!a)return null;
  if(uuid){
    const t=fromUuidSync(uuid)?.object;
    return t?.actor?.uuid===a.uuid?t:null;
  }
  const tokens=(canvas?.tokens?.placeables??[]).filter(t=>t.actor?.uuid===a.uuid);
  return tokens.length===1?tokens[0]:tokens.find(t=>t.controlled)??null;
}
const spent=(a,key)=>!!a?.getFlag(MODULE_ID,"inspirationRolls")?.[key];
export function inspirationContext(actor,tokenUuid,key,message=null,flag="card",revision=null) {
  if(!actor||!key)return null;
  return {actor,tokenUuid,key,message,flag,revision};
}
function options(ctx) {
  if(!ctx||spent(ctx.actor,ctx.key))return [];
  const recipient=tokenFor(ctx.actor,ctx.tokenUuid);
  if(!recipient)return [];
  const seen=new Set();
  return (canvas?.tokens?.placeables??[]).filter(t=>{
    if(!t.visible||seen.has(t.actor?.uuid)||!eligible(t,recipient,game.user))return false;
    seen.add(t.actor.uuid);return true;
  });
}
export const inspirationAvailable=ctx=>options(ctx).length>0;
export function inspirationButtons(ctx){
  return options(ctx).map(t=>`<button type="button" class="sch-btn" data-inspiration="${esc(t.document.uuid)}" title="Use with the bard's permission; no Benny bonuses">Inspiration · ${esc(t.name)} (${pool(t.actor).left})</button>`).join("");
}
export async function useInspiration(ctx,bard) {
  const recipient=tokenFor(ctx.actor,ctx.tokenUuid);
  if(!recipient)throw Error("Recipient token unavailable.");
  await request({inspiration:true,bard,recipient:recipient.document.uuid,key:ctx.key,mid:ctx.message?.id,flag:ctx.flag,rev:ctx.revision},handleInspiration);
}
export async function handleInspiration(req,user) {
  const bard=fromUuidSync(req.bard)?.object,recipient=fromUuidSync(req.recipient)?.object,a=recipient?.actor;
  if(!a||!a.testUserPermission(user,"OWNER")||!eligible(bard,recipient,user))throw Error("Inspiration is no longer available.");
  if(typeof req.key!=="string"||!req.key||req.key.length>150||!/^[-_a-zA-Z0-9]+$/.test(req.key))throw Error("Invalid roll.");
  if(req.mid){
    const msg=game.messages.get(req.mid);
    if(!msg||(!user.isGM&&(msg.blind||msg.whisper?.length&&!msg.whisper.includes(user.id)&&msg.author?.id!==user.id)))throw Error("Roll no longer available.");
    const c=msg.getFlag(MODULE_ID,req.flag);
    if(!c||(req.flag==="check"?c.rev:c.revision??0)!==req.rev||!req.key.startsWith(msg.id+"-"))throw Error("Roll changed. Reopen it.");
  }
  if(spent(a,req.key))throw Error("This roll has already used Inspiration.");
  const f=pool(bard.actor);
  // One per original roll, even when the previous dice are kept or another bard is nearby.
  // Keep the per-roll marker for the lifetime of the roll.
  await a.setFlag(MODULE_ID,"inspirationRolls."+req.key,true);
  try{await setSpecialCharges(bard.actor,"inspire-heroics",{[HERO_POOL]:f.left-1});}
  catch(e){await a.unsetFlag(MODULE_ID,"inspirationRolls."+req.key);throw e;}
}
