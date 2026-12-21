// SWPF's Action Card procedure on the same map-targeting UI as the other abilities.
// Draw with SWADE's deck; recipients accept or decline on a normal HUD chat card.
import {commandEligible} from "./leadership.js";
import {MODULE_ID} from "./config.js";
import {hasEdge} from "./swade.js";
import {heading,portraitOf,resultLine,cardHtml} from "./view.js";
import {esc} from "./extras.js";
import {request} from "./turns.js";

function fightFor(a){
  const c=game.combat;
  return a&&c?.started&&c.combatants.some(x=>x.actor?.uuid===a.uuid)?c:null;
}
export function tacticianCards(a){
  const c=fightFor(a), f=a.getFlag(MODULE_ID,"tactician");
  return c&&f?.combat===c.id&&f.round===c.round?f.cards:null;
}
export function tacticianTracked(a){return !!fightFor(a);}
function qualifies(source,target){
  return commandEligible(source,target,{checkRange:false});
}
function content(a,t,label,status,old=""){
  const controls=status==="pending"?'<button class="sch-btn" data-tactician-answer="accept">Accept</button><button class="sch-btn" data-tactician-answer="decline">Decline</button>':"";
  return cardHtml(heading("Tactician",a.name+(t?" → "+t.name:""),portraitOf(a)),resultLine(esc(label+(old?" · replaces "+old:"")),controls),status==="pending"?"":resultLine(esc(status)));
}
async function post(a,label,status,t=null,offer=null){
  return ChatMessage.implementation.create({speaker:ChatMessage.implementation.getSpeaker({actor:a,token:a.token}),content:content(a,t,label,status,offer?.old),...(offer?{flags:{[MODULE_ID]:{tacticianOffer:offer}}}: {})});
}
export function tacticianRequest(a,token,op,{card,target}={}){
  return request({tactician:true,op,source:token.document.uuid,card,target:target?.document.uuid},handleTactician);
}
export async function handleTactician(req,user){
  if(req.op==="accept"||req.op==="decline"){
    const msg=game.messages.get(req.mid),f=msg?.getFlag(MODULE_ID,"tacticianOffer");
    const c=game.combat,t=c?.combatants.get(f?.recipient),a=f?fromUuidSync(f.source)?.actor:null;
    if(!f||f.status!=="pending"||!t?.actor||!a||!t.actor.testUserPermission(user,"OWNER"))throw Error("Offer is no longer available.");
    if(c.id!==f.combat||c.round!==f.round)throw Error("This offer belonged to an earlier round.");
    if(req.op==="accept")await t.assignNewActionCard(f.card);
    const status=req.op==="accept"?"Accepted":"Declined";
    await msg.update({content:content(a,t,f.label,status),[`flags.${MODULE_ID}.tacticianOffer.status`]:status});
    return;
  }
  const source=fromUuidSync(req.source)?.object,a=source?.actor,c=fightFor(a);
  if(!a||!a.testUserPermission(user,"OWNER")||!hasEdge(a,"tactician")||!c)throw Error("No tracked encounter for Tactician.");
  const old=tacticianCards(a);
  if(req.op==="draw"){
    if(old)throw Error("Extra Action Cards were already drawn this round.");
    const cards=await c.drawCard(hasEdge(a,"master-tactician")?2:1);
    if(!cards?.length)throw Error("No Action Cards drawn.");
    const list=cards.map(card=>({id:card.id,label:card.description||card.name}));
    await a.setFlag(MODULE_ID,"tactician",{combat:c.id,round:c.round,cards:list});
    await post(a,list.map(x=>x.label).join(", "),"Drawn");
    return;
  }
  const card=old?.find(x=>x.id===req.card);
  if(!card||card.used)throw Error("Choose an available Action Card.");
  if(req.op==="discard"){
    await a.setFlag(MODULE_ID,"tactician",{combat:c.id,round:c.round,cards:old.map(x=>x.id===card.id?{...x,used:true}:x)});
    await post(a,card.label,"Discarded");return;
  }
  if(req.op!=="offer")throw Error("Invalid Tactician action.");
  const target=fromUuidSync(req.target)?.object,t=target?.combatant;
  if(!qualifies(source,target)||!t||t.parent!==c||(!user.isGM&&target.document.hidden))throw Error("Choose an eligible ally in the encounter.");
  await a.setFlag(MODULE_ID,"tactician",{combat:c.id,round:c.round,cards:old.map(x=>x.id===card.id?{...x,used:true}:x)});
  await post(a,card.label,"pending",target,{recipient:t.id,source:source.document.uuid,combat:c.id,round:c.round,card:card.id,label:card.label,old:t.system.cardString??"",status:"pending"});
}
export function renderTactician(msg,html){
  const f=msg.getFlag(MODULE_ID,"tacticianOffer");
  if(!f)return;
  html.classList.add("sch-message");
  const t=game.combat?.combatants.get(f.recipient);
  html.querySelectorAll("[data-tactician-answer]").forEach(b=>{
    if(!t?.actor?.isOwner||f.combat!==game.combat.id||f.round!==game.combat.round)return b.remove();
    b.onclick=async()=>{
      b.disabled=true;
      try{await request({tactician:true,op:b.dataset.tacticianAnswer,mid:msg.id},handleTactician);}
      catch(e){ui.notifications.warn(e.message);}
      finally{if(b.isConnected)b.disabled=false;}
    };
  });
}
