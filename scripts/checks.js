import {rawRollMods} from "./native-data.js";
import {record,keepTrait} from "./roll-results.js";
export {record} from "./roll-results.js";
import {chip,row as renderRow,panel as renderPanel} from "./components.js";
import {magusMapHint} from "./magus.js";
import {itemTraitModifiers} from "./weapon-mods.js";
import {correctionLog} from "./corrections.js";
import {commandEligible} from "./leadership.js";
import {nativeChoices,nativeTrait,nativeTraitMods} from "./native-actions.js";
import {visionPenalty,illuminationMod} from "./ancestries.js";
import {inspirationContext} from "./inspiration.js";
import { choiceChips,bindEdgeChoices,popupEdgeChoices,majorHindrance,hindranceReminder } from "./edge-mods.js";
import { hasEdge,distanceInSquares } from "./swade.js";
import {heading,portrait,summary,adjustment,bennyIcon,askRoll,flatOf,setFlat,validFlat,prepareReroll} from "./rollui.js";
import {VERBS,COMBAT_MANEUVERS,MODULE_ID,CHIPS,chipMod} from "./config.js";
import {state,runningValue,memoryFor} from "./state.js";
import {traitDieLabel,readiedWeapons,getTrait,traitLabel,traitDice,rollTrait,show3d,confirmExtraCritfail,previewModifiers,rollEvidence,rollSnapshot,recordModifiers} from "./swade.js";
import {esc,signed,supportFor,consumeSupport,keyFor,grantSupport,revokeSupport} from "./extras.js";
import {modeData,spendBennyFor} from "./card.js";
import {request} from "./turns.js";
import {showPopup,closePopup} from "./popups.js";
import {resultLine,notes,cardHtml,rerollPair,portraitOf,modChips,pastRollDetails} from "./view.js";
import {ensureStatus,applyEntangled,escapeEffect,escapeOutcome,applyEscape} from "./status.js";

const verbs={trait:"Trait",test:"Test",support:"Support",push:"Push",grapple:"Grapple","break-free":"Break Free",inspire:"Inspire","native-resist":"Resistance","native-effect":"Effect"};
const opposedCheck=c=>["test","push","grapple"].includes(c.v)||(c.v==="break-free"&&!!c.target);
const nativeCheck=c=>c.v==="native-resist"||c.v==="native-effect";
const checkTitle=c=>c.title??verbs[c.v];
export const isCheck=id=>Object.hasOwn(verbs,id)&&!id.startsWith("native-");
export function counters(attack=false,labels=null) {
  function control(label,key) {
    return `<span class="sch-counter" data-counter="${key}">${label}<button data-step="-1">−</button><button data-step="0" title="Reset">${signed(state[key]||0)}</button><button data-step="1">+</button></span>`;
  }
  const [roll,dmg]=labels??[attack?"Attack":"Modifier","Damage"];
  return control(roll,"flat")+(attack?control(dmg,"flatDamage"):"");
}
function checkModChip(a,id,token,target) {
  const n=id==="ran"?runningValue(a):magusMapHint(a,id,CHIPS[id].attack.value);
  return chip("chip",id,CHIPS[id].text+" "+(CHIPS[id].row==="light"?(visionPenalty(a,n,token,target)===0?"ignored":signed(visionPenalty(a,n,token,target))):signed(n)),state.chips.has(id));
}
export function nativeTraitChips(a,t,token,target) {
  const mod=id=>checkModChip(a,id,token,target);
  return {options:(memoryFor(a).ran?mod("ran"):"")+mod("multi2")+mod("multi3")+
    (!a.isWildcard?chip("option","group","Group Roll",state.group):"")+supportChip(a,t),
    light:["dim","dark","pitch"].map(mod).join("")};
}
export function supportChip(a,t) {
  const s=supportFor(a,t);
  return s?chip("option","skipSupport","Support "+signed(s.value),!state.skipSupport):"";
}
const skills=a=>a.items.filter(i=>i.type==="skill").sort((x,y)=>x.name.localeCompare(y.name));
const attrs=["agility","smarts","spirit","strength","vigor"];
function selected(a) {
  const id=state.trait;
  if(attrs.includes(id)) return id;
  return id==="athletics"?getTrait(id,a):a.items.get(id);
}
export function recipientChoices(token) {
  const t=[...game.user.targets].find(o=>o.actor && o!==token);
  const choices=new Map();
  for(const other of t?[t]:canvas.tokens.placeables??[]) {
    if(other===token || !other.visible || !other.actor || (!game.user.isGM && other.document.hidden)) continue;
    for(const i of skills(other.actor)) choices.set(keyFor(i),i.name);
  }
  choices.set("strength",traitLabel("strength"));
  return [...choices].sort((a,b)=>a[1].localeCompare(b[1]));
}
function shootingWeapons(a,t) {
  if(state.verb!=="test"||keyFor(t)!=="shooting") return [];
  return readiedWeapons(a).filter(w=>getTrait(w.system.actions?.trait,a)?.id===t.id);
}
function shotItem(weapons) {
  return weapons.find(w=>w.id===state.testItem)??(weapons.length===1?weapons[0]:null);
}
export function checkRows(a,token) {
  const v=state.verb;
  const rows=[];
  const row=(name,body)=>{if(body)rows.push(renderRow(name,body));};
  const pick=(key,label)=>chip("trait",key,label,state.trait===key);
  const option=(key,text)=>chip("option",key,text,state[key]);
  const marked=[...game.user.targets], target=v==="trait"?null:marked.length===1?marked[0]:null;
  const mod=id=>checkModChip(a,id,token,target);
  if(["push","grapple","break-free"].includes(v)) {
    row("Roll",(v==="push"?pick("strength",traitLabel("strength")):v==="break-free"?pick("strength","Strength −2"):"")+pick("athletics",getTrait("athletics",a)?.name??"Athletics"));
    if(v==="break-free")row("Escape",target?esc(target.name):"Device / spell (no target)");

  } else {
    if(v==="trait") {
      rows.push(`<div class="sch-row"><div class="sch-rl">Attributes</div><div class="sch-trait-grid sch-attribute-grid">${attrs.map(k=>pick(k,traitLabel(k))).join("")}</div></div>`);
      rows.push(`<div class="sch-row"><div class="sch-rl">Skills</div><div class="sch-trait-grid">${skills(a).map(i=>pick(i.id,i.name)).join("")}</div></div>`);
    } else row("Skills",skills(a).map(i=>pick(i.id,i.name)).join(""));
    if(v==="support"){row("Support",recipientChoices(token).map(([k,n])=>chip("recipient",k,n,k===state.recipientKey)).join(""));
      if(game.user.isGM)row("Manual",[-2,1,2].map(n=>chip("support-manual",n,signed(n),state.supportManual===n)).join(""));}
    if(v==="test") {
      row("Result",["distracted","vulnerable"].map(k=>chip("choice",k,k==="distracted"?"Distracted":"Vulnerable",state.choice===k)).join(""));
      if(state.trait&&keyFor(selected(a))==="unskilled-attempt") row("Resist",attrs.map(k=>chip("defense",k,traitLabel(k),k===state.defense)).join(""));
    }
  }
  const options=()=>(memoryFor(a).ran?mod("ran"):"")+mod("multi2")+mod("multi3")+
    (v==="trait"&&!a.isWildcard?option("group","Group Roll"):"")+
    (v==="push"?option("charge",'Run 2″ +2'):"")+supportChip(a,selected(a));
  if(v!=="trait")row("Options",options());
  if(v==="test"&&keyFor(selected(a))==="shooting") {
    const weapons=shootingWeapons(a,selected(a)), weapon=shotItem(weapons);
    if(weapons.length>1) row("Weapon",weapons.map(w=>chip("test-weapon",w.id,w.name,w===weapon)).join(""));
    const rof=Number(weapon?.system.rof)||1;
    if(rof>1) row("Rate of Fire",Array.from({length:rof},(_,i)=>chip("rate",i+1,i+1,state.rate===i+1)).join(""));
    row("Cover",["coverL","coverM","coverH","coverT"].map(mod).join(""));
  }
  if(v==="test"&&keyFor(selected(a))==="fighting"&&hasEdge(a,"feint")) row("Feint",option("feint","Resist with Smarts"));
  if(state.trait) {
    const t=selected(a),item=shotItem(shootingWeapons(a,t));
    row(v==="trait"?"Contextual":"Edges",choiceChips(a,t,{verb:v,item,source:token,target},state.edgeChoices));
    const reminder=hindranceReminder(a,t);if(reminder)row("Notice",esc(reminder));
  }
  if(v==="trait")row("Options",options());
  row("Illumination",["dim","dark","pitch"].map(mod).join(""));
  return renderPanel(`<span>${verbs[v]}</span>${counters()}`,rows);
}
export function checkBadge(a) {
  return verbs[state.verb]+" · "+esc(state.trait?traitLabel(selected(a)):"Choose skill");
}
function shield(a) {
  return Math.max(0,...(a.itemTypes?.shield??[]).filter(s=>s.isReadied).map(s=>Number(s.system.parry)||0));
}
function gangUp(src,tgt) {
  // SWADE doesn't export getGangUpModifiers. Isolate that contribution using
  // the public helper with and without its melee path, without a weapon roll.
  if(src.disposition*tgt.disposition!==-1) return [];
  const item={actor:src.actor,type:"weapon",range:null};
  const list=melee=>game.swade.util.getDefaultAttackModifiers(src,tgt,item,false,melee).additionalMods;
  const melee=list(true);
  for(const m of [...list(false),...src.actor.system.stats.globalMods.attackMelee??[],...tgt.actor.system.stats.globalMods.targetAttackMelee??[]]) {
    const i=melee.findIndex(x=>x.label===m.label&&x.value===m.value);
    if(i>=0) melee.splice(i,1);
  }
  return melee;
}
async function checkRoll(a,t,mods,mode,group=false,item=null,chosen=null,edgeChoices=null,context={}) {
  const options={additionalMods:mods,groupRoll:group,schEdges:edgeChoices,schContext:context};
  if(item) {
    options.item=item;
    options.rof=state.rate;
    if(!item.canExpendResources(options.rof)) throw Error(game.i18n.localize("SWADE.NotEnoughAmmo"));
    mods.push(...itemTraitModifiers(item));
  }
  const result=await rollTrait(a,t,options,chosen);
  if(!result) throw Error("Roll cancelled.");
  if(item) {
    await item.consume(options.rof);
    game.swade.itemChatCardHelper.callActionHook(a,item,"formula",result.roll);
  }
  return record(a,traitLabel(t),result.roll,result.modifiers,mode);
}
export async function performCheck(a,token,target) {
  const v=state.verb,t=selected(a);
  if(v==="support"&&state.supportManual&&game.user.isGM){
    if(!target?.actor||target===token||!state.recipientKey||!recipientChoices(token).some(([k])=>k===state.recipientKey))throw Error("Choose a recipient and Trait.");
    const n=state.supportManual;if(![-2,1,2].includes(n))throw Error("Invalid Support result.");
    const id=foundry.utils.randomID();await grantSupport(target.actor,id,{value:n,key:state.recipientKey});
    await correctionLog(target.actor,"Support","Manual "+signed(n)+" "+state.recipientKey+" from "+a.name);return;
  }
  if(!state.trait || (!t&&state.trait!=="athletics")) throw Error("Choose a Trait.");
  if(!["trait","break-free"].includes(v) && (!target?.actor||target===token)) throw Error("Choose a recipient.");
  if(v==="break-free"&&target===token)target=null;
  const escape=v==="break-free"?escapeEffect(a,target?.actor?.uuid??null):null;
  if(v==="break-free"&&!escape)throw Error(target?"No matching entanglement. Choose the correct grappler.":"No unlinked entanglement. Select the grappler if held.");
  if(v==="support" && !state.recipientKey) throw Error("Choose the skill to support.");
  const defense=v==="test"?(state.feint&&keyFor(t)==="fighting"&&hasEdge(a,"feint")?"smarts":keyFor(t)==="unskilled-attempt"?state.defense:t?.system?.attribute||state.defense):["grapple","break-free"].includes(v)?"athletics":state.defense;
  if(v==="test"&&!attrs.includes(defense)) throw Error("Choose the linked attribute.");
  if(v!=="trait"&&!game.user.isGM&&!game.users.activeGM) throw Error("An active GM is needed for this action.");
  const mods=[],chosen={actor:a,source:token,target};
  const weapons=shootingWeapons(a,t), item=shotItem(weapons);
  if(weapons.length&&!item) throw Error("Choose a weapon for this Shooting Test.");
  if(item) target.setTarget(true,{releaseOthers:true});
  if(!item && (["test","push","grapple"].includes(v)||v==="break-free"&&target?.actor) && target.actor.statuses.has("vulnerable"))
    mods.push({label:game.i18n.localize("SWADE.TargetVulnerable"),value:2});
  for(const id of state.chips) {
    const def=CHIPS[id];
    if(!def?.attack || (def.row==="cover" && keyFor(t)!=="shooting")) continue;
    const mod=chipMod(def.attack);
    if(id==="ran") mod.value=runningValue(a);
    if(item&&def.nonStacking) chosen[def.nonStacking]=mod;
    else {const m=def.row==="light"?illuminationMod(a,mod,token,target):mod;if(m.value)mods.push(m);}
  }
  if(state.flat) mods.push({label:"Modifier",value:state.flat});
  if(v==="break-free"&&state.trait==="strength")mods.push({label:"Break Free",value:-2});
  if(v==="push") {
    if(shield(a)) mods.push({label:"Shield",value:shield(a)});
    if(state.charge) mods.push({label:"Running start",value:2});
  }
  if(v==="grapple") {
    mods.push(...gangUp(token.document,target.document));
    const difference=Math.abs((a.system.stats.scale||0)-(target.actor.system.stats.scale||0));
    if(difference) mods.push({label:"Scale",value:-difference});
  }
  const support=supportFor(a,t,state.skipSupport);
  if(support) mods.push({label:"Support",value:support.value});
  const mode=modeData();
  const c={v,escape,img:portrait(token.document),src:token.document.uuid,actor:a.uuid,name:token.name,rev:0,defense,incomingTrait:keyFor(t),choice:state.choice,
    target:v==="trait"?null:target?.document?.uuid??null,recipient:v==="trait"?null:target?.name??null,
    key:state.recipientKey,skill:v==="support"?recipientChoices(token).find(([key])=>key===state.recipientKey)?.[1]||state.recipientKey:null,
    first:await checkRoll(a,t,mods,mode,state.group,item,chosen,state.edgeChoices,{verb:v,item,source:token,target}),pending:v!=="trait"&&(v!=="break-free"||!!target)};
  await consumeSupport(a,support);

  const msg=await ChatMessage.implementation.create({...mode,speaker:ChatMessage.implementation.getSpeaker({actor:a,token:token.document}),
    content:render(c),sound:CONFIG.sounds.dice,flags:{[MODULE_ID]:{check:c}}});
  if(c.pending) {
    try { await send(msg,c,"resolve"); } catch(e) {ui.notifications.error(e.message);}
  }
}

/** Native Trait and Resistance actions use the very same record/roll/reroll
 * engine as ordinary Traits. No implicit attack, damage or outcome automation. */
async function nativeRoll(a,item,action,mode,{flat=0,choices={},source=null,target=null,resist=false,extra=[],group=false}={}) {
  const trait=nativeTrait(a,item,action);
  const mods=[...nativeTraitMods(item,action),...extra];
  if(flat)mods.push({label:"Modifier",value:validFlat(flat)});
  const context={verb:resist?"resist-ability":"trait",item,source,target};
  const result=await rollTrait(a,trait,{item,flavour:action.name,rof:action.dice??1,groupRoll:group,additionalMods:mods,schContext:context,schEdges:choices});
  if(!result)throw Error("Roll cancelled.");
  game.swade.itemChatCardHelper.callActionHook(a,item,action.key,result.roll);
  return record(a,traitLabel(trait),result.roll,result.modifiers,mode);
}
export async function postNativeTrait(a,token,target,item,action,options) {
  const mode=modeData(), trait=nativeTrait(a,item,action);
  const support=supportFor(a,trait,state.skipSupport);
  const extra=support?[{label:"Support",value:support.value}]:[];
  for(const id of state.chips){
    const def=CHIPS[id];
    if(!def?.attack||!["ran","multi2","multi3","dim","dark","pitch"].includes(id))continue;
    const mod=chipMod(def.attack);
    if(id==="ran")mod.value=runningValue(a);
    {const m=def.row==="light"?illuminationMod(a,mod,token,target):mod;if(m.value)extra.push(m);}
  }
  const c={v:"trait",title:item.name,actionName:action.name,itemImg:item.img,img:portrait(token.document),src:token.document.uuid,
    actor:a.uuid,name:token.name,rev:0,pending:false,first:await nativeRoll(a,item,action,mode,{...options,source:token,target,extra,group:state.group})};
  await consumeSupport(a,support);
  return ChatMessage.implementation.create({...mode,speaker:ChatMessage.implementation.getSpeaker({actor:a,token:token.document}),
    content:render(c),sound:CONFIG.sounds.dice,flags:{[MODULE_ID]:{check:c}}});
}
/** An explicit target-side action. The receiver or GM must click Roll/Apply.
 * Store only the actual owned item and action IDs; never trust a player-supplied effect payload. */
export async function postNativeTarget(a,token,target,item,action) {
  if(!target?.actor)throw Error("Choose a target token.");
  if(!game.user.isGM&&!game.users.activeGM)throw Error("An active GM is needed for this action.");
  if(action.type==="resist"&&!String(action.override||item.system.actions?.trait||"").trim())
    throw Error("No resistance Trait is configured on this action. Use the normal Trait roll.");
  const mode=modeData(),resist=action.type==="resist";
  const owners=Array.from(game.users).filter(u=>u.active&&!u.isGM&&target.actor.testUserPermission(u,"OWNER")&&!mode.blind&&(!mode.whisper?.length||mode.whisper.includes(u.id)));
  const c={v:resist?"native-resist":"native-effect",title:item.name,actionName:action.name,itemImg:item.img,img:portrait(token.document),
    src:token.document.uuid,actor:a.uuid,name:token.name,target:target.document.uuid,recipient:target.name,rev:0,
    itemId:item.id,nativeAction:action.id,waiting:resist,promptFor:(owners.find(u=>u.character?.uuid===target.actor.uuid)??owners[0]??game.users.activeGM??game.user).id};
  return ChatMessage.implementation.create({...mode,speaker:ChatMessage.implementation.getSpeaker({actor:a,token:token.document}),
    content:render(c),flags:{[MODULE_ID]:{check:c}}});
}

/** Inspire is mass Support, with the same roll card and reroll procedure. */
export function inspireAllies(a,token) {
  return (canvas.tokens.placeables??[]).filter(t=>t.visible&&(game.user.isGM||!t.document.hidden)&&commandEligible(token,t));
}
export async function performInspire(a,token,key,skill,flat,choices){
  const allies=inspireAllies(a,token);
  if(!allies.length||!key||(!attrs.includes(key)&&!allies.some(t=>t.actor.items.some(i=>i.type==="skill"&&i.system.swid===key))))throw Error("Choose a Trait and have an eligible ally in Command Range.");
  if(skill!=="battle"&&!(skill==="performance"&&hasEdge(a,"troubadour")))throw Error("Invalid Inspire skill.");
  if(!game.user.isGM&&!game.users.activeGM)throw Error("An active GM is needed for this action.");
  const trait=getTrait(skill,a),mode=modeData(),mods=flat?[{label:"Modifier",value:validFlat(flat)}]:[];
  const c={v:"inspire",img:portrait(token.document),src:token.document.uuid,actor:a.uuid,name:token.name,rev:0,key,
    skill:key,recipient:allies.map(t=>t.name).join(", "),targets:allies.map(t=>t.document.uuid),pending:true,
    first:await checkRoll(a,trait,mods,mode,false,null,null,choices,{verb:"support",source:token})};
  const msg=await ChatMessage.implementation.create({...mode,speaker:ChatMessage.implementation.getSpeaker({actor:a,token:token.document}),
    content:render(c),sound:CONFIG.sounds.dice,flags:{[MODULE_ID]:{check:c}}});
  await send(msg,c,"resolve");
}
export function outcome(c) {
  const x=c.first;
  if(x.crit||x.total<4) return {text:x.crit?"Critical failure":"Failure",value:x.crit?-2:0};
  const opposed=opposedCheck(c);
  const y=c.second;
  if(opposed && !y) return {text:"Resistance pending"};
  if(opposed&&!y.crit&&y.total>=x.total) return {text:"Resisted"};
  const raise=x.total-(opposed?y.total:4)>=4;
  return {win:true,raise,text:raise?"Raise":"Success",value:raise?2:1};
}
function checkLine(c,k,buttons=true) {
  const r=c[k];
  if(!r) return "";
  const reroll=buttons&&!c.waiting&&!c.pending&&!c.done&&(!r.crit||game.settings.get("swade","dumbLuck"));
  const button=reroll?rerollPair(`<button class="sch-benny" data-check="${k}" title="Reroll ${esc(r.label)} with a Benny">${bennyIcon()}</button>`,`data-check="${k}" data-free="1"`):"";
  let tn=4;
  if(k==="first"&&c.second&&!c.second.crit) tn=Math.max(4,c.second.total+1);
  if(k==="second") tn=c.first.total;
  const name=k==="first"?(c.v==="native-resist"?c.recipient:c.name):k==="second"?c.recipient:"Stay upright";
  const caption=(c.recipient?name+" · ":"")+r.label;
  return summary(r,{caption,button,tn,neutral:c.v==="native-resist",raiseAt:k==="first"&&c.second?c.second.total+4:tn+4});
}
function render(c) {
  const button=(id,label)=>`<button class="sch-btn" data-check="${id}">${esc(label)}</button>`;
  if(nativeCheck(c)){
    const label=c.v==="native-effect"?(c.done?"Applied":esc(c.actionName)):c.first?"Resistance rolled":"Resistance pending";
    const action=c.done?"✓":c.v==="native-effect"?button("native-apply","Apply"):c.first?"":button("native-roll","Resist");
    return cardHtml(heading(checkTitle(c),c.name+" → "+c.recipient,c.img,c.itemImg,{action:c.actionName}),
      checkLine(c,"first"),resultLine(label,action),notes([c.v==="native-resist"&&c.first?"Resolve the rule's outcome manually.":""]));
  }
  const result=outcome(c);
  const varies=c.recipientResults?.some(r=>r.penalty);
  let label=result.text;
  if(c.v==="support"||c.v==="inspire") label+=" · "+esc(c.recipient)+" · "+esc(c.skill)+(c.v==="inspire"&&varies?"":" "+signed(result.value));
  if(c.v==="test"&&result.win) label+=" · "+esc(c.choice)+(result.raise?" + Shaken":"");
  if(c.v==="grapple"&&result.win) label+=c.bound?" · Bound":" · Entangled";
  if(c.v==="break-free"&&result.win)label+=" · "+escapeOutcome(c.escape.bound,result.raise);
  if(c.v==="push"&&result.win) label+=" · "+c.distance+"″"+(c.balance&&(c.balance.crit||c.balance.total<4)?" · Prone":"");
  const apply=result.win&&(c.second||c.v==="break-free"&&!c.target)&&!c.done&&!c.pending;
  return cardHtml(heading(checkTitle(c),c.recipient?c.name+" → "+c.recipient:c.name,c.img,c.itemImg??[...VERBS,...COMBAT_MANEUVERS].find(v=>v.id===c.v)?.img,{action:c.actionName}),
    checkLine(c,"first"),checkLine(c,"second"),checkLine(c,"balance"),pastRollDetails(c.discardedRolls,"Earlier roll"),
    resultLine(label,c.waiting?button("choose","Resist"):c.pending?button("resolve","Resolve"):apply?button("apply","Apply"):c.done?"✓":""),
    ...(varies?c.recipientResults:[]).map(r=>resultLine(esc(r.name+(r.penalty?" · Suspicious −2":"")),`<b>${esc(signed(r.value))}</b>`)),
    notes([c.note,c.v==="push"&&result.win?`Move the target manually up to ${c.distance}″.`:""]));
}
async function send(msg,c,op,flat=0,free=false,edgeChoices={}) {
  const req={check:true,flat,free,edgeChoices,mid:msg.id,rev:c.rev,op};
  if(c.v==="trait"&&msg.canUserModify(game.user,"update")) return handleCheck(req,game.user);
  return request(req,handleCheck);
}
export function renderCheck(msg,html) {
  const c=msg.getFlag(MODULE_ID,"check");
  if(!c||(!c.first&&!nativeCheck(c))) return;
  html.classList.add("sch-message");
  html.querySelectorAll("[data-check]").forEach(b=>{
    const op=b.dataset.check;
    const onTarget=nativeCheck(c)||["second","balance","choose"].includes(op);
    const a=fromUuidSync(onTarget?c.target:c.src)?.actor;
    if(!game.user.isGM&&!a?.isOwner) return b.remove();
    if(op==="first"&&c.v==="support"&&c.first.awarded&&fromUuidSync(c.target)?.actor?.isOwner&&!fromUuidSync(c.target).actor.getFlag(MODULE_ID,"support")?.[msg.id]) return b.remove();
    if(op==="choose") { b.onclick=()=>openDefense(msg,c); return; }
    if(op==="native-roll") { b.onclick=()=>openNativeResistance(msg,c); return; }
    b.onclick=async()=>{
      b.disabled=true;
      try {
        let flat=0,free=false;
        if(["first","second","balance"].includes(op)) {
          const r=c[op];
          const answer=await askRoll({inspiration:inspirationContext(a,onTarget?c.target:c.src,msg.id+"-"+op,msg,"check",c.rev),benny:b.dataset.free===undefined,title:checkTitle(c)+" · Reroll",subtitle:(onTarget?c.recipient:c.name)+" · "+r.label,img:portraitOf(a),
            body:checkLine(c,"first",false)+checkLine(c,"second",false)+checkLine(c,"balance",false),
            initial:flatOf(r),mods:r.mods,mid:msg.id});
          if(!answer) return;
          ({flat,free}=answer);
        }
        await send(msg,c,op,flat,free);
      } catch(e){ui.notifications.error(e.message);}
      finally {b.disabled=false;}
    };
  });
}
export async function reroll(a,old,msg,flat,free=false) {
  if(old.crit&&!game.settings.get("swade","dumbLuck")) return old;
  const roll=Roll.fromData(old.roll);
  setFlat(roll,old,flat??flatOf(old));
  if(!free&&!await spendBennyFor(a)) return old;
  prepareReroll(roll,a,free);
  const nr=await roll.reroll();
  const next=await record(a,old.label,nr,rawRollMods(nr,old.mods),msg);
  return keepTrait(old,next);
}
function steps(src,tgt,raise) {
  return (raise?2:1)*(Number(src.system.stats.scale)>Number(tgt.system.stats.scale)?2:1);
}
async function apply(c,src,tgt) {
  const a=tgt?.actor;
  const result=outcome(c);
  if(!result.win||opposedCheck(c)&&!c.second)return;
  if(c.v==="break-free"){
    await applyEscape(src.actor,c.escape,result.raise);
    c.done=true;
    return;
  }
  if(!a||!c.second)return;
  if(c.v==="test") {
    await ensureStatus(a,c.choice==="vulnerable"?"vulnerable":"distracted");
    if(result.raise) await ensureStatus(a,"shaken");
  } else if(c.v==="grapple") {
    c.bound=result.raise||a.statuses.has("entangled")||a.statuses.has("bound");
    await applyEntangled(a,c.bound,{configure:effect=>{
      effect.flags??={};effect.flags[MODULE_ID]={grappler:src.actor.uuid};
    }});
    const hold=a.effects.find(e=>e.statuses.has("bound")&&e.getFlag?.(MODULE_ID,"grappler")===src.actor.uuid);
    if(c.bound && hold) {
      // Link a separate instance to this hold. Ending it must not clear
      // Vulnerable from an independent Wild Attack or a different grapple.
      if(!src.actor.effects.some(e=>e.getFlag?.(MODULE_ID,"hold")===hold.uuid)) {
        const linked=foundry.utils.deepClone(game.swade.util.getStatusEffectDataById("vulnerable"));
        linked._id=foundry.utils.randomID();
        delete linked.duration;
        linked.flags={...linked.flags,[MODULE_ID]:{hold:hold.uuid}};
        await src.actor.toggleActiveEffect(linked,{active:true});
      }
    }
  } else if(c.v==="push"&&c.balance) {
    if(c.balance.crit||c.balance.total<4) await ensureStatus(a,"prone");
    // The card gives the distance; the GM moves the token manually.
  }
  c.done=true;
}
export async function handleCheck(req,user) {
  const msg=game.messages.get(req.mid);
  if(!msg) return;
  const c=foundry.utils.deepClone(msg.getFlag(MODULE_ID,"check"));
  if(!c||(!isCheck(c.v)&&!nativeCheck(c))||c.rev!==req.rev||c.done) return;
  const src=fromUuidSync(c.src),tgt=c.target?fromUuidSync(c.target):null;
  const a=src?.actor,b=tgt?.actor;
  if(!a||a.uuid!==c.actor||(!b&&(!["trait","inspire","break-free"].includes(c.v)||c.v==="break-free"&&c.target))) throw Error("The original token is unavailable.");
  const owns=(u,actor)=>u?.isGM||actor?.testUserPermission(u,"OWNER");
  if(msg.author&&!owns(msg.author,a)) return;
  const op=req.op,defending=op==="second"||op==="balance";
  if(nativeCheck(c)){
    if(!game.user.isGM||!owns(user,b))return;
    if(c.v==="native-resist"&&op==="first"&&c.first&&!c.waiting){
      c.first=await reroll(b,c.first,msg,req.flat,!!req.free);
      return saveCheck(msg,c);
    }
    const item=a.items.get(c.itemId),action=nativeChoices(item).find(x=>x.id===c.nativeAction);
    if(!action)throw Error("The original item action is no longer available.");
    if(c.v==="native-resist"&&op==="native-roll"&&c.waiting&&!c.first&&action.type==="resist"){
      if(!String(action.override||item.system.actions?.trait||"").trim())throw Error("No resistance Trait is configured.");
      c.first=await nativeRoll(b,item,action,msg,{flat:req.flat,choices:req.edgeChoices,source:tgt.object,target:src.object,resist:true});
      c.waiting=false;
      return saveCheck(msg,c);
    }
    if(c.v==="native-effect"&&op==="native-apply"&&!c.done&&action.type==="effect"){
      const effect=action.effect.toObject();
      delete effect._id;
      effect.origin=item.uuid;
      effect.disabled=false; effect.transfer=false;
      // Start the item effect using the system timer. No power marker/maintenance
      // is added to an arbitrary non-power effect.
      effect.start=CONFIG.ActiveEffect.documentClass.getEffectStart();
      effect.start.time??=game.time?.worldTime??0;
      if(effect.duration)effect.duration.expired=false;
      if(effect.flags?.[MODULE_ID])delete effect.flags[MODULE_ID];
      const created=await b.createEmbeddedDocuments("ActiveEffect",[effect]);
      if(!created?.length)throw Error("Effect application was cancelled.");
      c.done=true;
      if(item.type==="consumable"&&(item.system.subtype==="regular"||!item.system.subtype))await item.consume(1);
      return saveCheck(msg,c);
    }
    return;
  }
  const choosing=c.waiting&&resistanceOptions(c,b).includes(op);
  if(c.waiting&&!choosing) return;
  if(!owns(user,defending||choosing?b:a)||(!game.user.isGM&&c.v!=="trait")) return;
  if(c.v==="inspire"){
    if(!hasEdge(a,"inspire"))throw Error("Inspire is no longer available.");
    if(c.pending){
      if(!src.object)throw Error("Source token unavailable.");
      const eligible=new Set(inspireAllies(a,src.object).map(t=>t.document.uuid));
      c.targets=(c.targets??[]).filter(t=>eligible.has(t));
      if(!c.targets.length)throw Error("No eligible allies in Command Range.");
    }
    const actors=[...new Map(c.targets.map(t=>fromUuidSync(t)?.actor).filter(Boolean).map(a=>[a.uuid,a])).values()];
    if(!actors.length)throw Error("No recipients available.");
    if(op==="first"){
      if(c.pending)return;
      if((c.awardedTargets??(c.awarded?actors.map(a=>a.uuid):[])).some(id=>!actors.find(a=>a.uuid===id)?.getFlag(MODULE_ID,"support")?.[msg.id]))throw Error("That Inspire bonus was already used or expired.");
      c.first=await reroll(a,c.first,msg,req.flat,!!req.free);
    }else if(op==="resolve"&&c.pending)c.pending=false;
    else return;
    const oldAwards=c.awardedTargets??(c.awarded?actors.map(a=>a.uuid):[]);
    c.recipientResults=[];c.awardedTargets=[];
    for(const ally of actors){
      const penalty=majorHindrance(ally,"suspicious")?-2:0,total=c.first.total+penalty;
      const value=c.first.crit?-2:total>=8?2:total>=4?1:0;
      if(value){await grantSupport(ally,msg.id,{value,key:c.key,inspire:true});c.awardedTargets.push(ally.uuid);}
      else if(oldAwards.includes(ally.uuid))await revokeSupport(ally,msg.id);
      c.recipientResults.push({name:ally.name,penalty,value});
    }
    c.awarded=c.awardedTargets.length>0;
    return saveCheck(msg,c);
  }
  if(choosing) {c.waiting=false;c.defense=op;} else if(op==="resolve") {
    if(!c.pending) return;
    c.pending=false;
  } else if(op==="apply") {
    if(c.pending) return;
    await apply(c,src,tgt);
  } else {
    if(!["first","second","balance"].includes(op)||!c[op]||c.pending) return;
    if(c.v==="support"&&c.first.awarded&&!b.getFlag(MODULE_ID,"support")?.[msg.id])
      throw Error("That Support was already used or expired.");
    c[op]=await reroll(defending?b:a,c[op],msg,req.flat,!!req.free);
  }
  if(!c.done&&c.v==="support") {
    const value=outcome(c).value;
    if(value) {
      await grantSupport(b,msg.id,{value,key:c.key});
      c.first.awarded=true;
    } else if(c.first.awarded) {
      await revokeSupport(b,msg.id);
      c.first.awarded=false;
    }
  }
  if(!c.done&&opposedCheck(c)&&!c.first.crit&&c.first.total>=4) {
    if(!c.second && !choosing) {
      // MG 2026-12-20: the defender always gets the popup (GM for NPCs), never an automatic roll.
      c.waiting=true;
      const owners=Array.from(game.users).filter(u=>u.active&&!u.isGM&&owns(u,b)&&
        !msg.blind&&(!msg.whisper?.length||msg.whisper.includes(u.id)));
      c.promptFor=(owners.find(u=>u.character?.uuid===b.uuid)??owners[0]??game.user).id;
      return saveCheck(msg,c);
    }
    if(!c.second) {
      const key=c.v==="grapple"?"athletics":c.defense;
      if(!attrs.includes(key)&&key!=="athletics") return;
      const mods=c.v==="push"&&shield(b)?[{label:"Shield",value:shield(b)}]:c.v==="break-free"&&key==="strength"?[{label:"Maintain hold",value:-2}]:[];
      if(choosing&&req.flat) mods.push({label:"Modifier",value:validFlat(req.flat)});
      c.second=await checkRoll(b,key==="athletics"?getTrait(key,b):key,mods,msg,false,null,null,req.edgeChoices,{verb:c.v==="test"?"resist-test":"resist-"+c.v,incomingTrait:c.incomingTrait??(c.v==="grapple"?"athletics":game.swade.util.slugify(c.first.label))});
    }
    const result=outcome(c);
    if(c.v==="grapple") c.bound=result.raise||b.statuses.has("bound")||b.statuses.has("entangled");
    if(c.v==="push"&&result.win) {
      c.distance=steps(a,b,result.raise);
      if(!c.balance||c.wasRaise!==result.raise) {
        if(c.balance)(c.discardedRolls??=[]).push({...rollSnapshot(c.balance),pastRolls:c.balance.pastRolls,label:"Earlier balance roll"});
        c.balance=await checkRoll(b,getTrait("athletics",b),result.raise?[{label:"Push",value:-2}]:[],msg);
        c.wasRaise=result.raise;
      }
    } else {
      if(c.balance)(c.discardedRolls??=[]).push({...rollSnapshot(c.balance),pastRolls:c.balance.pastRolls,label:"Earlier balance roll"});
      c.balance=null;
    }
  }
  await saveCheck(msg,c);
}
async function saveCheck(msg,c) {
  c.rev++;
  await msg.update({content:render(c),["flags."+MODULE_ID+".check"]:c});
}

// A decision lives on the card. Only the chosen owner sees a live popup.
// The card also lets the GM take over after a disconnect.
const dialogs=new Map();
function closeDefense(id) {
  const el=dialogs.get(id);
  dialogs.delete(id);
  if(el) closePopup(el);
}
function resistanceOptions(c,a){
  if(c.v==="push")return ["strength","athletics"];
  if(c.v==="grapple")return ["athletics"];
  if(c.v==="break-free")return ["athletics","strength"];
  return [...new Set([c.defense,...(c.v==="test"&&c.incomingTrait==="athletics"&&hasEdge(a,"brute")?["strength"]:[])])];
}
function openDefense(msg,c) {
  if(dialogs.has(msg.id)) return;
  const el=document.createElement("section");
  el.className="sch-card sch-prompt sch-defense";
  el.setAttribute("role","dialog");
  dialogs.set(msg.id,el);
  const doc=fromUuidSync(c.target),a=doc?.actor;
  if(!a) return closeDefense(msg.id);
  const athletics=getTrait("athletics",a);
  const title={push:"Resist Push",grapple:"Resist Grapple",test:"Resist Test","break-free":"Maintain hold"}[c.v]??"Resist";
  el.innerHTML=heading(title,c.recipient+" · Meet "+c.first.total,portrait(doc))+checkLine(c,"first",false);
  if(c.v==="push"&&shield(a)) el.insertAdjacentHTML("beforeend",'<div class="sch-trait">Shield +'+esc(shield(a))+'</div>');
  const choices=resistanceOptions(c,a);
  const slot=document.createElement("div");el.append(slot);
  const ctx={verb:c.v==="test"?"resist-test":"resist-"+c.v,incomingTrait:c.incomingTrait??(c.v==="grapple"?"athletics":game.swade.util.slugify(c.first.label))};
  const traits=choices.map(k=>k==="athletics"?athletics:k);
  // Separate preview rows: a conditional modifier belonging to one defense
  // must not disappear merely because it does not apply to the other.
  Promise.all(traits.map(t=>previewModifiers(a,t??null,{additionalMods:c.v==="break-free"&&t==="strength"?[{label:"Maintain hold",value:-2}]:[],schContext:ctx}))).then(lists=>{
    if(!slot.isConnected)return;
    slot.innerHTML=lists.map((mods,i)=>`<div class="sch-row"><span class="sch-rl">${choices.length>1?esc(choices[i]==="athletics"?"Athletics":traitLabel(choices[i])):""}</span>${modChips(mods)}</div>`).join("");
  });
  bindEdgeChoices(el);adjustment(el);
  const btns=choices.map((key,i)=>`<button class="sch-btn" data-resist="${esc(key)}">${esc(key==="athletics"?"Athletics":traitLabel(key)+(c.v==="break-free"&&key==="strength"?" −2":""))} ${esc(key==="athletics"&&!traits[i]?"d4 −2":traitDieLabel(a,traits[i]))}</button>`).join("");
  el.insertAdjacentHTML("beforeend",`<footer>${btns}</footer>`);
  el.onclick=async e=>{
    const op=e.target.dataset.resist;
    if(!op||el.busy) return;
    el.busy=true;
    try { await send(msg,c,op,el.flat,false,popupEdgeChoices(el));closeDefense(msg.id); }
    catch(error) {ui.notifications.error(error.message);}
    finally {el.busy=false;}
  };
  showPopup(el);
}
const nativeAsked=new Set();
async function openNativeResistance(msg,c) {
  if(nativeAsked.has(msg.id)||!c.waiting)return;
  const src=fromUuidSync(c.src),tgt=fromUuidSync(c.target),a=tgt?.actor;
  const item=src?.actor?.items.get(c.itemId),action=nativeChoices(item).find(x=>x.id===c.nativeAction&&x.type==="resist");
  if(!a?.isOwner||!action)return;
  nativeAsked.add(msg.id);
  try{
    const trait=nativeTrait(a,item,action);
    const mods=await previewModifiers(a,trait,{item,additionalMods:nativeTraitMods(item,action),schContext:{verb:"resist-ability",item,source:tgt.object,target:src.object}});
    const answer=await askRoll({title:checkTitle(c)+" · "+c.actionName,subtitle:c.recipient+" · "+traitLabel(trait)+" "+traitDieLabel(a,trait),
      img:portrait(tgt),icon:item.img,mods,label:"Roll",paid:false,free:false,mid:msg.id});
    if(answer)await send(msg,c,"native-roll",answer.flat,false,answer.edgeChoices);
  }catch(e){ui.notifications.error(e.message);}
  finally{nativeAsked.delete(msg.id);}
}
export function installDefense() {
  Hooks.on("deleteActiveEffect",async effect=>{
    if(game.user!==game.users.activeGM) return;
    const source=effect.getFlag?.(MODULE_ID,"grappler");
    if(!source) return;
    const actor=fromUuidSync(source);
    const ids=actor?.effects.filter(e=>e.getFlag?.(MODULE_ID,"hold")===effect.uuid).map(e=>e.id);
    if(ids?.length) await actor.deleteEmbeddedDocuments("ActiveEffect",ids);
  });
  Hooks.on("createChatMessage",msg=>{
    const c=msg.getFlag(MODULE_ID,"check");
    if(c?.v==="native-resist"&&c.waiting&&c.promptFor===game.user.id)openNativeResistance(msg,c);
  });
  Hooks.on("updateChatMessage",msg=>{
    const c=msg.getFlag(MODULE_ID,"check");
    if(c?.v==="native-resist")return;
    if(!c?.waiting) return closeDefense(msg.id);
    if(c.promptFor===game.user.id && (game.user.isGM||fromUuidSync(c.target)?.actor?.isOwner)) openDefense(msg,c);
  });
  Hooks.on("deleteChatMessage",msg=>closeDefense(msg.id));
}
