import {specialAbilities} from "./action-policy.js";
import {soulDrain} from "./resources.js";
import {onCombatEvent} from "./combat-events.js";
import {actorRank,ruleItem} from "./native-data.js";
import {chip as renderChip,row,panel as renderPanel} from "./components.js";
import {magusArcana,arcanaChoices,activateArcana} from "./magus.js";
import {HERO_ACT,HERO_POOL,SMITE,FLEX,specialRemaining,setSpecialCharges,ensureEncounterCharges,resetSpecialEncounter,prepareEncounterActor,finishEncounterCharges,spendEncounterCharge,rechargeEncounterItem,manualEncounterCharges} from "./encounter-charges.js";
import {activeInspiration} from "./inspiration.js";
import {nativeTemplateArea, SHAPES} from "./templates.js";
import {correctionPopup,correctionLog} from "./corrections.js";
import {nativeEntries,nativeChoice,isNativeId,nativeTrait,nativeNeedsTarget,nativeAllowsTarget} from "./native-actions.js";
import {rollHitDamage} from "./attack.js";
import {tacticianCards,tacticianTracked,tacticianRequest} from "./tactician.js";
// Standalone SWPF abilities. Reuse shared popups, chat markup, native item effects and GM requests.
import {MODULE_ID} from "./config.js";
import {esc} from "./extras.js";
import {heading,portraitOf,resultLine,cardHtml} from "./view.js";
import {showPopup,closePopup} from "./popups.js";
import {modeData,spendBennyFor,postAttackCard} from "./card.js";
import {distanceInSquares,hasEdge,rollTrait,previewModifiers,getTrait,traitDieLabel,traitLabel,show3d} from "./swade.js";
import {record,counters,reroll,inspireAllies,performInspire,postNativeTrait,postNativeTarget,nativeTraitChips} from "./checks.js";
import {inspirationContext} from "./inspiration.js";
import {payer} from "./wounds.js";
import {state,preselectRan,consumeRan} from "./state.js";
import {summary,modChips} from "./view.js";
import {bindEdgeChoices,popupEdgeChoices,choiceChips} from "./edge-mods.js";
import {adjustment,askRoll,flatOf} from "./rollui.js";
import {turnDuration,allActors,castStamp} from "./lasting.js";
import {request} from "./turns.js";
import {ensureStatus,removeStatus} from "./status.js";

const own=(a,id)=>hasEdge(a,id);
const abilityItem=(a,id)=>id?ruleItem(a,id,{types:["edge","ability"]}):null;
// Only the bespoke, existing HUD workflows are registered here. All normal
// actions and effects are independently discovered from actor items.
const available=(a,id)=>id==="magus-arcana"?!!magusArcana(a):specialAbilities.some(([k,,parent])=>k===id&&(own(a,k)||parent&&own(a,parent)));
export const encounter=a=>game.combat?.started&&game.combat.combatants.some(c=>c.actor?.uuid===a.uuid)?game.combat.id:null;
const flag=(a,k)=>a.getFlag(MODULE_ID,k);
const value=(a,k)=>flag(a,k)?.combat===encounter(a)?flag(a,k):null;
const rank=actorRank;
const die=(a,k)=>Number(a.system.attributes?.[k]?.die?.sides)||4;
const battlePoint=a=>castStamp(a).at;
const trackedDuration=a=>battlePoint(a)?turnDuration(5,"turnEnd",battlePoint(a)):{};
const rageEffect=a=>[...a.appliedEffects??[]].find(e=>e.name==="Enraged"&&!e.disabled&&!e.isSuppressed);
const specialIds=a=>new Set(specialAbilities.filter(([id])=>available(a,id)).map(([id])=>id));
const native=(a,id=state.abilityId)=>nativeChoice(a,id,state.abilityChoice,specialIds(a));
const hasAvailable=(a,id)=>isNativeId(id)?!!native(a,id).action:available(a,id);
export const hasInventory=a=>nativeEntries(a,specialIds(a),true).length>0;
export const hasAbilities=a=>specialAbilities.some(([id])=>available(a,id))||nativeEntries(a,specialIds(a)).length>0;
export const targetedAbility=(a,id)=>isNativeId(id)?nativeAllowsTarget(native(a,id).action):["mercy","common-bond","smite-evil","detect-evil","tactician"].includes(id);
export const abilityAllowsSelf=(a,id)=>isNativeId(id)?nativeAllowsTarget(native(a,id).action):["mercy","detect-evil"].includes(id);
export function chooseAbilityAction(a,id) {
  state.abilityChoice=id;
  if(isNativeId(state.abilityId)){
    state.edgeChoices={};state.skipSupport=false;
    if(!targetedAbility(a,state.abilityId))for(const t of [...game.user.targets])t.setTarget(false,{releaseOthers:false});
  }
}
const labelOf=id=>specialAbilities.find(x=>x[0]===id)?.[1]??id;
const flexMax=a=>own(a,"martial-flexibility-improved")?2:1;
const flexUsed=a=>Math.max(flexMax(a)-specialRemaining(a,"martial-flexibility",FLEX,flexMax(a)-(value(a,"martial-flexibility")?.used??0)),[...a.effects].filter(e=>e.getFlag(MODULE_ID,"flexItem")).length);
const smiteUsed=a=>rank(a)+1-specialRemaining(a,"smite-evil",SMITE,rank(a)+1-(value(a,"smite-evil")?.targets?.length??0));
const abilityChip=(kind,key,name,on=false,disabled=false)=>renderChip("ability-"+kind,key,name,on,"",{disabled});
const hint=text=>row("",`<span>${esc(text)}</span>`);
const mercyConditions=t=>["shaken","distracted","vulnerable"].filter(s=>t?.actor?.statuses.has(s));
const mercyChoice=t=>{const list=mercyConditions(t);return list.includes(state.abilityChoice)?state.abilityChoice:list[0];};
const pools=a=>Object.entries(a.system.powerPoints??{}).filter(([,p])=>Number(p.max)>Number(p.value));
export function loadAbility(a,token,id) {
  if(isNativeId(id)?!nativeChoice(a,id,null,specialIds(a)).action:!available(a,id))return;
  Object.assign(state,{mode:"loaded",abilityId:id,abilityChoice:null,abilityTrait:null,abilitySkill:"battle",abilityPool:pools(a)[0]?.[0]??null,abilityFatigue:1,flat:0,edgeChoices:{}});
  if(isNativeId(id)){
    state.abilityChoice=native(a,id).action?.id;
    preselectRan(a);
    if(!targetedAbility(a,id))for(const t of [...game.user.targets])t.setTarget(false,{releaseOthers:false});
  }
  if(id==="magus-arcana")state.abilityChoice=arcanaChoices(a).find(c=>!c.reason)?.key??null;
  if(id==="rage")state.abilityChoice="start";
  if(id==="inspire")state.abilityTrait=state.abilityTrait??inspireTraits(inspireAllies(a,token))[0]?.[0];
  if(targetedAbility(a,id)) {
    const marked=[...game.user.targets];
    if(marked.length>1)for(const t of marked.slice(1))t.setTarget(false,{releaseOthers:false});
  }
}
export function abilityBadge(a) {
  const id=state.abilityId;
  const label=isNativeId(id)?native(a,id).item?.name:labelOf(id);
  return id?esc(label)+(targetedAbility(a,id)?` · ${game.user.targets.size?"1 target":"no target"}`:""):"";
}
export function abilityPanel(a,token) {
  const id=state.abilityId;
  if(!id||!hasAvailable(a,id)){
    const inventory=state.verb==="inventory";
    const special=(inventory?[]:specialAbilities).filter(([k])=>available(a,k)).map(([k,label,parent,icon])=>({id:k,label,img:(abilityItem(a,k)??abilityItem(a,parent))?.img,icon}));
    const generic=nativeEntries(a,specialIds(a),inventory).map(({id,item})=>({id,label:item.name,img:item.img}));
    const list=[...special,...generic];
    return `<section class="sch-half sch-right sch-rows" aria-label="${inventory?"Choose inventory item":"Choose an ability"}"><div class="sch-chips">${list.map(({id,label,img,icon})=>`<button type="button" class="sch-verb sch-weapon" data-edge-ability="${esc(id)}">${img?`<img src="${esc(img)}" alt="">`:`<i class="fa-solid ${esc(icon??"fa-book-open")}"></i>`}<span>${esc(label)}</span></button>`).join("")||"No usable items"}</div></section>`;
  }
  if(isNativeId(id))return nativePanel(a,token,id);
  const target=[...game.user.targets][0], f=value(a,id), rows=[];
  let trait=null,rolling=false;
  if(id==="magus-arcana"){
    const cs=arcanaChoices(a);
    rows.push(row("Arcana",cs.map(c=>abilityChip("choice",c.key,c.name+" · "+c.cost+" PP",state.abilityChoice===c.key,!!c.reason)).join("")));
    for(const c of cs.filter(c=>c.reason))rows.push(hint(c.name+": "+c.reason));
  }else if(id==="tactician"){
    const cards=tacticianCards(a);
    if(!tacticianTracked(a))rows.push(hint("No tracker · distribute Action Cards manually"));
    else if(!cards)rows.push(row("",'<button class="sch-chip" data-tactician-draw="1">Draw extra Action Card(s)</button>'));
    else{
      const free=cards.filter(x=>!x.used),selected=free.find(x=>x.id===state.abilityChoice)??free[0];
      rows.push(row("Cards",free.map(x=>abilityChip("choice",x.id,x.label,x.id===selected?.id)).join("")||"All cards offered or discarded"));
      if(selected)rows.push(row("Target",`<span>${esc(target?.name??"Click a target token")}</span><button class="sch-chip" data-tactician-discard="${esc(selected.id)}">Discard</button>`));
    }
  } else if(targetedAbility(a,id)) {
    rows.push(hint(target?target.name:"Click a target token"));
    if(id==="mercy")rows.push(row("Remove",mercyConditions(target).map(s=>abilityChip("choice",s,s=== "shaken"?"Shaken":s==="distracted"?"Distracted":"Vulnerable",mercyChoice(target)===s)).join("")));
    if(id==="smite-evil") {
      rows.push(game.user.isGM?row("Uses",`<button class="sch-chip" data-correct-ability="smite-evil">${smiteUsed(a)}/${rank(a)+1}</button><span>Confirm enemy is evil</span>`):hint(`${smiteUsed(a)}/${rank(a)+1} uses · confirm enemy is evil`));
      if(!encounter(a)&&(f||smiteUsed(a)>0))rows.push(row("",`<button class="sch-chip" data-ability-reset="${id}">End encounter</button>`));
    }
  } else if(id==="inspire-heroics") {
    const f=activeInspiration(a);
    rows.push(f&&game.user.isGM?row("Inspiration",`<button class="sch-chip" data-correct-ability="inspire-heroics">${f.left}/5 remaining</button>`):hint(f?`${f.left}/5 Inspiration remaining`:"Spend 1 Benny · 5 Inspiration"));
    if(f&&!encounter(a))rows.push(row("",`<button class="sch-chip" data-ability-reset="${id}">End encounter</button>`));
  } else if(id==="rage") {
    rows.push(hint(rageEffect(a)?"Already raging":"5 rounds · Wild Attack · Fatigue when Rage ends"));
    if(!rageEffect(a)&&(a.statuses.has("shaken")||a.system.wounds.value>0)){
      rows.push(row("Action",abilityChip("choice","start","Rage",state.abilityChoice!=="resist")+abilityChip("choice","resist","Resist (Smarts)",state.abilityChoice==="resist")));
      if(state.abilityChoice==="resist"){trait="smarts";rolling=true;}
    }
  } else if(id==="martial-flexibility"){
    rows.push(game.user.isGM?row("Uses",`<button class="sch-chip" data-correct-ability="martial-flexibility">${flexUsed(a)}/${own(a,"martial-flexibility-improved")?2:1} used</button>`):hint(`${flexUsed(a)}/${own(a,"martial-flexibility-improved")?2:1} used · choose Combat Edge`));
    if(!encounter(a)&&flexUsed(a)>0)rows.push(row("",`<button class="sch-chip" data-ability-reset="${id}">End encounter</button>`));
  } else if(id==="jack-of-all-trades")rows.push(hint("Choose an unlearned skill, then roll Smarts"));
  else if(id==="inspire"){
    const allies=inspireAllies(a,token),options=inspireTraits(allies);
    rows.push(row("Roll",abilityChip("skill","battle","Battle",state.abilitySkill==="battle")+(own(a,"troubadour")?abilityChip("skill","performance","Performance",state.abilitySkill==="performance"):"")));
    rows.push(row("Support",options.map(([k,n])=>abilityChip("trait",k,n,state.abilityTrait===k)).join("")));
    rows.push(hint(allies.length?`${allies.length} allies in Command Range`:"No eligible allies in Command Range"));
    trait=getTrait(state.abilitySkill,a);rolling=true;
  } else if(id==="soul-drain"){
    const n=Number(a.system.fatigue.value)||0,max=Number(a.system.fatigue.max)||2;
    rows.push(row("Pool",pools(a).map(([k,p])=>abilityChip("pool",k,k+" "+p.value+"/"+p.max,state.abilityPool===k)).join("")));
    rows.push(row("Fatigue",abilityChip("fatigue",1,"1 · up to 5 PP",state.abilityFatigue===1,n>=max)+abilityChip("fatigue",2,"2 · up to 10 PP",state.abilityFatigue===2,n+2>max)));
    rows.push(hint("Once per day"));
  }
  if(rolling)rows.push(row("Edges",choiceChips(a,trait,{verb:"trait"},state.edgeChoices)));
  const item=abilityItem(a,id)??abilityItem(a,specialAbilities.find(x=>x[0]===id)?.[2]);
  return renderPanel(`${item?.img?`<img src="${esc(item.img)}" alt="">`:""}<span>${esc(labelOf(id))}</span>${rolling?counters():""}`,rows);
}
function nativePanel(a,token,id){
  const {item,choices,action}=native(a,id);
  const target=[...game.user.targets][0],rows=[];
  for(const [type,label] of [["consume","Use"],["trait","Roll"],["damage","Damage"],["resist","Resist"],["effect","Effect"],["macro","Macro"],["charge","Uses"]]){
    const list=choices.filter(c=>c.type===type);
    if(list.length)rows.push(row(label,list.map(c=>abilityChip("choice",c.id,c.name+(c.type==="charge"?` ${c.remaining}/${c.max}`:c.modifier?" "+c.modifier:""),c.id===action.id)).join("")));
  }
  const area=nativeTemplateArea(item);
  if(area&&!["consume","charge"].includes(action.type))rows.push(row("Area",Object.keys(area.shapes).map(key=>`<button class="sch-chip${(state.shape??area.base)===key?" on":""}" data-pshape="${key}">${SHAPES[key].label}</button>`).join("")));
  const trait=action.type==="trait"?nativeTrait(a,item,action):null;
  if(action.type==="trait"){
    rows.push(hint(traitLabel(trait)+" "+traitDieLabel(a,trait)+(Number(action.dice)>1?" · "+action.dice+" dice":"")));
    const chips=nativeTraitChips(a,trait,token,target);
    rows.push(row("Options",chips.options));
    rows.push(row("Edges",choiceChips(a,trait,{verb:"trait",item,source:token,target},state.edgeChoices)));
    rows.push(row("Illumination",chips.light));
  }
  if(action.type==="damage"){
    rows.push(hint((action.override||item.system.damage||"No damage formula")+(action.ap!=null?" · AP "+action.ap:"")+(action.isHeavyWeapon?" · Heavy":"")));
    rows.push(row("Edges",choiceChips(a,null,{verb:"ability",item,source:token,target},state.edgeChoices,true)));
  }
  if(nativeAllowsTarget(action))rows.push(hint(target?target.name:nativeNeedsTarget(action)?"Click a target token":"No target selected"));
  const charges=item.system.charges;
  if(charges?.hasCharges&&action.type!=="charge"){
    const c=Array.from(charges.charges??[]).map(c=>c.name+" "+c.value+"/"+c.max).join(" · ");
    if(c)rows.push(row("Charges",esc(c)));
  }
  if(action.type==="consume")rows.push(hint("Use one charge/item · other effects as listed on the item."));
  if(action.type==="charge")rows.push(hint("Double-click the map to mark one use. Resolve the ability manually."));
  if(!encounter(a)&&manualEncounterCharges(item).some(c=>c.value<c.max))rows.push(row("",'<button class="sch-chip" data-item-encounter-reset="1">End encounter</button>'));
  if(action.type==="macro")rows.push(hint("Runs the item's native macro; it may open its own window."));
  if(action.type==="resist")rows.push(hint("Target rolls; resolve the rule's outcome manually."));
  const rolling=["trait","damage"].includes(action.type);
  return renderPanel(`${item.img?`<img src="${esc(item.img)}" alt="">`:""}<span>${esc(item.name)}</span>${rolling?counters():""}`,rows);
}
async function performNative(a,token,target,event){
  const {item,action}=native(a);
  if(!action||!item?.isOwner)throw Error("Ability is no longer available.");
  if(nativeNeedsTarget(action)&&!target?.actor)throw Error("Choose a target token.");
  if(action.type==="charge"){
    const used=await spendEncounterCharge(item,action.key);
    await post(a,item.name,used.name+": "+used.left+"/"+used.max+" uses remaining. Resolve manually.");
  }else if(action.type==="consume"){
    const name=item.name,quantity=item.system.quantity,before=item.system.charges?.default?.value;
    await item.consume();
    if(!item.system.messageOnUse&&(item.system.quantity!==quantity||item.system.charges?.default?.value!==before))await post(a,name,"Used one charge/item.");
  }else if(action.type==="trait"){
    if(!String(action.override||item.system.actions?.trait||"").trim())throw Error("No Trait is configured on this action. Use the normal Trait roll.");
    await postNativeTrait(a,token,target,item,action,{flat:state.flat,choices:state.edgeChoices});
    consumeRan(a);
  }else if(action.type==="damage"){
    if(!String(action.override||item.system.damage||"").trim())throw Error("No damage formula is configured.");
    // Standalone damage has no preceding attack roll. The existing hit/damage
    // card still provides Apply, Soak, Injuries and damage rerolls.
    const {postDamageOnly}=await import("./attack.js");
    await postDamageOnly({actor:a,token,item,action,target,flat:state.flat,edgeChoices:state.edgeChoices});
  }else if(action.type==="resist"||action.type==="effect"){
    await postNativeTarget(a,token,target,item,action);
  }else if(action.type==="macro"){
    // Match SWADE's macro context, on the user's own client. No socket/GM
    // delegation, no automatic execution after a trait or damage roll.
    const m=await fromUuid(action.uuid);
    if(!m||m.documentName!=="Macro"||m.canExecute===false)throw Error("The native macro is unavailable to this user.");
    await game.swade.itemChatCardHelper.handleAdditionalActions(item,a,action.key,{mods:[],event});
  }
  return true;
}
export async function resetNativeEncounter(a){
  const {item}=native(a);
  if(!item||encounter(a))return;
  if(await rechargeEncounterItem(item,{manualOnly:true}))await post(a,item.name,"Encounter ended. Deterministic encounter charges restored.");
  else ui.notifications.warn("Use the native item sheet to recharge formula-based charges.");
}
export async function resetEncounterAbility(a,id){
  if(encounter(a)||!["smite-evil","inspire-heroics","martial-flexibility"].includes(id))return;
  if(id==="martial-flexibility")for(const e of [...a.effects])if(e.getFlag(MODULE_ID,"flexItem"))await endFlex(e);
  await resetSpecialEncounter(a,id);
  await a.unsetFlag(MODULE_ID,id);
}
async function post(a,title,text,body="") {
  return ChatMessage.implementation.create({...modeData(),speaker:ChatMessage.implementation.getSpeaker({actor:a,token:a.token}),content:cardHtml(heading(title,a.name,portraitOf(a)),body,resultLine(esc(text)))});
}
const escOpt=(v,n)=>`<option value="${esc(v)}">${esc(n)}</option>`;
function popup(a,id,html,apply,label="Apply") {
  const title=specialAbilities.find(x=>x[0]===id)?.[1]??id;
  const el=document.createElement("section");
  el.className="sch-card sch-prompt sch-confirm sch-edge-ability";
  el.setAttribute("role","dialog");el.setAttribute("aria-label",title);
  el.innerHTML=heading(title,a.name,portraitOf(a),abilityItem(a,id)?.img)+html+
    `<footer><button class="sch-btn" data-confirm>${esc(label)}</button><button class="sch-btn sch-dismiss">Cancel</button></footer>`;
  el.querySelector(".sch-dismiss").onclick=()=>closePopup(el);
  el.querySelector("[data-confirm]").onclick=async()=>{
    const b=el.querySelector("[data-confirm]");b.disabled=true;
    try{await apply(el);closePopup(el);}catch(e){ui.notifications.warn(e.message);b.disabled=false;}
  };
  showPopup(el,{front:true});
  return el;
}
function targets(token,range=Infinity,self=false) {
  return (canvas.tokens.placeables??[]).filter(t=>t.actor&&(self||t!==token)&&t.visible&&
    (game.user.isGM||!t.document.hidden)&&(t===token||distanceInSquares(token,t)<=range));
}
export async function handleAbility(req,user) {
  const a=fromUuidSync(req.actor), source=fromUuidSync(req.source)?.object, t=req.target?fromUuidSync(req.target)?.object:null;
  const id=req.edgeAbility;
  if(!a||!source||source.actor?.uuid!==a.uuid||!a.testUserPermission(user,"OWNER")||!available(a,id)) throw Error("Action no longer available.");
  if(!t?.actor)throw Error("Recipient unavailable.");
  if(t.document.hidden&&!user.isGM) throw Error("Recipient is hidden.");
  const b=t.actor;
  if(id==="common-bond") {
    if(a.uuid===b.uuid||!a.isWildcard||a.bennies<1) throw Error("No Benny to give.");
    if(!await spendBennyFor(a,{allowGM:false}))throw Error("No Benny available.");await b.getBenny();await post(a,"Common Bond","Gave a Benny to "+t.name);return;
  }
  if(id==="mercy") {
    if(distanceInSquares(source,t)>die(a,"spirit")) throw Error("Recipient is outside Spirit range.");
    if(!["distracted","vulnerable","shaken"].includes(req.condition)||!b.statuses.has(req.condition)) throw Error("Recipient does not have that condition.");
    await removeStatus(b,req.condition);await post(a,"Mercy",t.name+": removed "+req.condition);return;
  }
  if(id==="detect-evil") {
    if(distanceInSquares(source,t)>die(a,"smarts"))throw Error("Subject is outside Smarts range.");
    await post(a,"Detect Evil","Examines "+t.name+". GM: reveal whether the subject is Evil.");return;
  }
  if(id==="smite-evil") {
    const f=value(a,id)??{combat:encounter(a),targets:[]};
    await ensureEncounterCharges(a);
    if(f.targets.includes(t.document.uuid)||smiteUsed(a)>=rank(a)+1||b.uuid===a.uuid) throw Error("No Smite Evil use remaining for this target.");
    await setSpecialCharges(a,id,{[SMITE]:rank(a)-smiteUsed(a)});
    await a.setFlag(MODULE_ID,id,{...f,targets:[...f.targets,t.document.uuid]});
    await post(a,"Smite Evil",t.name+": free reroll on failed Fighting, Shooting or throwing attacks this encounter if the enemy is evil.");return;
  }
  throw Error("Unknown ability.");
}
const change=(key,value,type="add")=>({key,value,type,phase:"initial",priority:null});
export async function endRage(effect) {
  const a=effect.parent;
  if(!a||!a.effects.has(effect.id)||!effect.getFlag(MODULE_ID,"rage")) return;
  await effect.delete();
  // Fatigue is never suppressed in the stored value. The rage effect only ignores its penalties.
  const n=Number(a.system.fatigue.value)||0, max=Number(a.system.fatigue.max)||2;
  await a.update({"system.fatigue.value":Math.min(max,n+1)});
  if(n>=max) await ensureStatus(a,"incapacitated");
  await post(a,"Rage",n>=max?"Rage ends: Incapacitated. Rest required.":"Rage ends: +1 Fatigue. Recover after one hour of rest.");
}
async function startRage(a) {
  if(rageEffect(a)) throw Error("Already raging.");
  // SWPF's Strength Surge effect may already raise Strength; do not add that step twice.
  const surge=abilityItem(a,"strength-surge");
  const activeSurge=surge?.effects?.some(e=>!e.disabled&&!e.isSuppressed&&e.transfer!==false);
  const steps=own(a,"strength-surge")&&!activeSurge?4:2;
  await a.createEmbeddedDocuments("ActiveEffect",[{name:"Enraged",img:abilityItem(a,"barbarian")?.img??a.img,
    statuses:["sch-rage"],flags:{[MODULE_ID]:{rage:true,combat:encounter(a),abilityDuration:5}},
    system:{changes:[change("system.attributes.strength.die.sides",steps),change("system.wounds.ignored",2),change("system.fatigue.ignored",99)]},
    ...trackedDuration(a)}]);
  await post(a,"Rage","Raging for five rounds."+(encounter(a)?"":" Duration not tracked; end from Active."));
}
async function abilityTrait(a,title,res,threshold=8,token=null){
  const mode=modeData();
  let r=await record(a,"Smarts",res.roll,res.modifiers,mode);
  // Complete the test before applying its irreversible consequence.
  while((!r.crit||game.settings.get("swade","dumbLuck"))&&(r.crit||r.total<threshold)){
    const answer=await askRoll({title,subtitle:a.name+" · Smarts",img:portraitOf(a),
      body:summary(r,{caption:"Smarts"}),initial:flatOf(r),mods:r.mods,benny:!!payer(a),free:true,
      inspiration:inspirationContext(a,token?.document?.uuid,r.inspirationId),cancelLabel:"Keep result",freeMenu:true});
    if(!answer)break;
    const next=await reroll(a,r,mode,answer.flat,answer.free);
    if(next===r)break;
    r=next;
  }
  return r;
}
async function rage(a){
  if(rageEffect(a))throw Error("Already raging.");
  if(state.abilityChoice!=="resist")return startRage(a);
  const res=await rollTrait(a,"smarts",{additionalMods:state.flat?[{label:"Modifier",value:state.flat}]:[],schEdges:state.edgeChoices});
  if(!res)throw Error("Roll cancelled.");
  const r=await abilityTrait(a,"Resist Rage",res,4);
  const failed=r.crit||r.total<4;
  await post(a,"Resist Rage",failed?"Failure: Rage":"Success: no involuntary Rage",summary(r,{caption:"Smarts"}));
  if(failed)await startRage(a);
}
function trademarkChoices(a,swid) {
  return a.items.filter(w=>w.type==="weapon"&&Number(w.system.trademark||0)===(swid==="improved-trademark-weapon"?1:0)&&
    Number(getTrait(w.system.actions?.trait,a)?.system?.die?.sides)>=8);
}
function meets(a,r) {
  const n=Number(r.value)||0;
  switch(r.type) {
    case "rank":return rank(a)>=n;
    case "wildCard":return !!a.isWildcard===!!r.value;
    case "attribute":return die(a,r.selector)>=n;
    case "skill":return a.items.some(i=>i.type==="skill"&&i.system.swid===r.selector&&Number(i.system.die.sides)>=n);
    case "edge":return own(a,r.selector);
    case "other":return r.label==="skill with chosen weapon of d8+"?trademarkChoices(a,"trademark-weapon").length>0:true;
    default:return false;
  }
}
function qualifies(a,edge) {
  const rs=edge.system.requirements??[];
  const and=rs.filter(r=>r.combinator!=="or"),or=rs.filter(r=>r.combinator==="or");
  // SWPF Combat requirements have only a single OR group (skill alternatives), plus AND requirements.
  return and.every(r=>meets(a,r))&&(!or.length||or.some(r=>meets(a,r)));
}
const isTrademark=i=>["trademark-weapon","improved-trademark-weapon"].includes(i.system.swid);
export function combatEdgePicker(a,id,options,max,apply,{weaponChoices=i=>trademarkChoices(a,i.system.swid),display=i=>i.name,linkDoc=i=>i}={}){
  const el=popup(a,id,`<p>Choose up to ${max} Combat Edge(s), then Apply. Click an edge name to read its original card.</p><div class="sch-flex-choices">${options.map(i=>`<label><input type="checkbox" value="${esc(i.id)}"><a data-show-edge="${esc(i.id)}">${esc(display(i))}</a>${isTrademark(i)?`<select data-trademark="${esc(i.id)}" hidden>${weaponChoices(i).map(w=>escOpt(w.id,w.name)).join("")}</select>`:""}</label>`).join("")}</div>`,async el=>{
    const selected=[...el.querySelectorAll("input:checked")].map(x=>options.find(i=>i.id===x.value)).filter(Boolean);
    if(!selected.length||selected.length>max)throw Error("Choose the available number of edges.");
    const weapons=Object.fromEntries(selected.filter(isTrademark).map(i=>[i.id,el.querySelector('[data-trademark="'+i.id+'"]')?.value]));
    await apply(selected,weapons);
  });
  el.querySelectorAll("[data-show-edge]").forEach(link=>link.onclick=e=>{e.preventDefault();e.stopPropagation();linkDoc(options.find(i=>i.id===link.dataset.showEdge))?.sheet.render({force:true});});
  el.querySelectorAll("input").forEach(box=>box.onchange=()=>{if(el.querySelectorAll("input:checked").length>max)box.checked=false;const select=box.parentElement.querySelector("select");if(select)select.hidden=!box.checked;});
  return el;
}
async function combatEdges(){
  const pack=game.packs.get("swpf-core-rules.swpf-edges");
  if(!pack)throw Error("SWPF Edges compendium is unavailable.");
  return (await pack.getDocuments()).filter(i=>i.system.category==="Combat").sort((x,y)=>x.name.localeCompare(y.name));
}
function temporaryEdgeData(item,flags){
  const data=item.toObject();delete data._id;
  data.flags??={};data.flags[MODULE_ID]={...data.flags[MODULE_ID],...flags,source:item.uuid};
  return data;
}
async function flexibility(a,replace=null) {
  await ensureEncounterCharges(a);
  const id="martial-flexibility", max=flexMax(a);
  const f={combat:encounter(a),used:flexUsed(a)};
  if(!replace&&f.used>=max)throw Error("Martial Flexibility used this encounter.");
  const options=(await combatEdges()).filter(i=>!own(a,i.system.swid)&&qualifies(a,i)&&(!isTrademark(i)||trademarkChoices(a,i.system.swid).length));
  if(!options.length)throw Error("No eligible Combat Edges found.");
  combatEdgePicker(a,id,options,replace?1:max-f.used,async(selected,weapons)=>{
    const current={combat:encounter(a),used:flexUsed(a)};
    if(replace&&!a.effects.get(replace.id))throw Error("The Edge is no longer active.");
    if(selected.length>(replace?1:max-current.used))throw Error("Choose the available number of edges.");
    if(selected.some(i=>own(a,i.system.swid)||!qualifies(a,i)))throw Error("An edge no longer qualifies.");
    const docs=await a.createEmbeddedDocuments("Item",selected.map(i=>{
      return temporaryEdgeData(i,{flex:true,combat:encounter(a)});
    }),{renderSheet:false});
    try{
      await a.createEmbeddedDocuments("ActiveEffect",docs.map(i=>({name:"Martial Flexibility: "+i.name,img:i.img,statuses:["sch-flex"],
        flags:{[MODULE_ID]:{flexItem:i.id,combat:encounter(a),abilityDuration:5}},
        system:{changes:isTrademark(i)?[change("@Weapon{"+weapons[selected.find(src=>src.system.swid===i.system.swid).id]+"}[system.trademark]",i.system.swid==="improved-trademark-weapon"?2:1,"override")]:[]},
        ...(replace?{duration:replace.toObject().duration,start:replace.toObject().start}:trackedDuration(a))})));
      if(!replace)await setSpecialCharges(a,id,{[FLEX]:max-current.used-docs.length});
      await a.setFlag(MODULE_ID,id,{combat:current.combat});
      if(replace)await endFlex(replace);
    }catch(e){await a.deleteEmbeddedDocuments("Item",docs.map(i=>i.id));throw e;}
    if(replace)await correctionLog(a,"Martial Flexibility","Replaced "+replace.name+" with "+docs.map(i=>i.name).join(", ")+"; remaining duration retained.");
    else await post(a,"Martial Flexibility",docs.map(i=>i.name).join(", ")+" for five rounds. Choose any required weapon or other specialisation on its sheet.");
  });
}
function giftImproved(i,all){
  return all.find(e=>e.system.swid==="improved-"+i.system.swid&&e.system.requirements?.some(r=>r.type==="edge"&&r.selector===i.system.swid));
}
function giftRank(caster,i){
  return (i.system.requirements??[]).filter(r=>r.type==="rank").every(r=>rank(caster)>=Number(r.value));
}
function giftWeapons(a,i,improved){
  return a.items.filter(w=>w.type==="weapon"&&Number(w.system.trademark||0)<(improved||i.system.swid==="improved-trademark-weapon"?2:1));
}
async function giftOptions(caster,target,raise){
  const all=await combatEdges(),options=all.filter(i=>{
    const upgrade=raise?giftImproved(i,all):null;
    const final=upgrade??i;
    if(!giftRank(caster,i)||own(target,final.system.swid))return false;
    return !isTrademark(i)||giftWeapons(target,i,!!upgrade).length;
  });
  return {all,options};
}
export async function selectWarriorsGift(message,i){
  const card=message.getFlag(MODULE_ID,"card"),r=card?.power?.recipients?.[i];
  const caster=fromUuidSync(card?.actorUuid),target=fromUuidSync(r?.tokenUuid)?.actor;
  if(!caster||!target||!r.success||r.applied)return;
  // The caster chooses the granted Edge(s); the recipient is already selected on the map.
  if(!game.user.isGM&&!caster.isOwner)return;
  const {all,options}=await giftOptions(caster,target,r.raise),max=card.power.mods.some(m=>/^power$/i.test(m.name))?2:1;
  if(!options.length)throw Error("No eligible Combat Edges found.");
  combatEdgePicker(target,"Warrior's Gift",options,max,async(edges,weapons)=>{
    if(edges.length!==max)throw Error("Choose "+max+" Combat Edge(s).");
    const {request}=await import("./turns.js"),{handlePowerRequest}=await import("./powers.js");
    await request({power:true,action:"pgift",mid:message.id,index:i,edges:edges.map(e=>e.id),weapons,rev:card.revision??0},handlePowerRequest);
  },{weaponChoices:e=>giftWeapons(target,e,!!(r.raise&&giftImproved(e,all))),display:e=>{const up=r.raise&&giftImproved(e,all);return up?e.name+" → "+up.name:e.name;},linkDoc:e=>(r.raise&&giftImproved(e,all))||e});
}
export async function grantWarriorsGift(card,r,edgeIds,weapons){
  const caster=fromUuidSync(card.actorUuid),target=fromUuidSync(r.tokenUuid)?.actor;
  if(!caster||!target||!r.success||r.applied)throw Error("Recipient is no longer available.");
  const {all,options}=await giftOptions(caster,target,r.raise);
  const max=card.power.mods.some(m=>/^power$/i.test(m.name))?2:1;
  const ids=[...new Set(Array.isArray(edgeIds)?edgeIds:[])],chosen=ids.map(id=>options.find(e=>e.id===id));
  if(chosen.length!==max||chosen.some(i=>!i))throw Error("Choose eligible Combat Edges.");
  const list=new Map(),weaponChanges=new Map(),names=[],families=new Set();
  for(const i of chosen){
    const upgraded=r.raise?giftImproved(i,all):null,final=upgraded??i;
    const family=final.system.swid.replace(/^improved-/,"");
    if(families.has(family))throw Error("Choose different Combat Edges.");families.add(family);
    names.push(final.name);
    if(isTrademark(i)){
      const w=giftWeapons(target,i,!!upgraded).find(w=>w.id===weapons?.[i.id]);
      if(!w)throw Error("Choose a weapon for Trademark Weapon.");
      weaponChanges.set(w.id,Math.max(weaponChanges.get(w.id)??0,final.system.swid==="improved-trademark-weapon"?2:1));
    }
    // Some native Improved Edge effects are additive with the prerequisite.
    // Grant the base as well, except Nerves of Steel's native Improved effect
    // is already the full two points (not the incremental one).
    const base=upgraded?i:all.find(e=>final.system.swid==="improved-"+e.system.swid&&final.system.requirements?.some(q=>q.type==="edge"&&q.selector===e.system.swid));
    if(base&&final.system.swid!=="improved-nerves-of-steel"&&!own(target,base.system.swid))list.set(base.system.swid,base);
    if(!own(target,final.system.swid))list.set(final.system.swid,final);
  }
  const created=await target.createEmbeddedDocuments("Item",[...list.values()].map(i=>{
    const data=temporaryEdgeData(i,{giftCast:card.power.castId});
    if(i.system.swid==="improved-nerves-of-steel"&&own(target,"nerves-of-steel")){
      // The base already supplies its point. Adjust only the granted copy;
      // never disable or rewrite the recipient's permanent Edge.
      for(const effect of data.effects??[])for(const c of effect.system?.changes??[])if(c.key==="system.wounds.ignored"&&c.type==="add"&&Number(c.value)===2)c.value=1;
    }
    return data;
  }),{renderSheet:false});
  return {actor:target,items:created.map(i=>i.id),names,changes:[...weaponChanges].map(([id,value])=>({key:"@Weapon{"+id+"}[system.trademark]",value,type:"override"}))};
}
export async function endFlex(effect) {
  const a=effect.parent, id=effect.getFlag(MODULE_ID,"flexItem");
  if(!a?.effects.has(effect.id))return;
  if(a.items.get(id)?.getFlag(MODULE_ID,"flex")) await a.items.get(id).delete();
  await effect.delete();
}
/** SWPF supplies its own skill compendium independently of the SWADE core-skills setting. */
export async function jackSkillOptions(a){
  const swpf=game.packs.get("swpf-core-rules.swpf-skills");
  const pack=swpf??(!game.modules.get("swpf-core-rules")?.active?game.packs.get(game.settings.get("swade","coreSkillsCompendium")):null);
  if(!pack)throw Error("The skills compendium is unavailable.");
  const skills=await pack.getDocuments();
  const known=a.items.filter(i=>i.type==="skill"&&!i.getFlag("swpf-core-rules","jack-of-all-trades"));
  const same=(a,b)=>a.system?.swid&&a.system.swid===b.system?.swid||a.name.toLowerCase()===b.name.toLowerCase();
  return skills.filter(i=>i.type==="skill"&&!["unskilled","unskilled-attempt"].includes(i.system?.swid)&&!known.some(k=>same(k,i)))
    .sort((a,b)=>a.name.localeCompare(b.name));
}
async function jack(a) {
  const id="jack-of-all-trades";
  const options=await jackSkillOptions(a);
  if(!options.length)throw Error("No unlearned skills in the skills compendium.");
  const mods=await previewModifiers(a,"smarts");
  let chosen=null;
  const el=popup(a,id,`<div class="sch-jack-skills">${options.map(i=>`<button type="button" class="sch-chip" data-jack-skill="${esc(i.id)}" aria-pressed="false">${esc(i.name)}</button>`).join("")}</div><p>After observing or studying: d4 on success, d6 on a raise. Retry after an hour of study.</p>`+modChips(mods),async el=>{
    const match=options.find(i=>i.id===chosen);
    if(!match||a.items.some(i=>i.type==="skill"&&!i.getFlag("swpf-core-rules",id)&&(i.name===match.name||i.system.swid&&i.system.swid===match.system.swid)))throw Error("Choose an unlearned skill.");
    const name=match.name;
    const res=await rollTrait(a,"smarts",{additionalMods:el.flat?[{label:"Modifier",value:el.flat}]:[],schEdges:popupEdgeChoices(el)});
    if(!res) throw Error("Roll cancelled.");
    el.hidden=true;
    let r;try{r=await abilityTrait(a,"Jack of All Trades",res);}finally{el.hidden=false;}
    const previous=a.items.filter(i=>i.type==="skill"&&i.getFlag("swpf-core-rules",id));
    if(previous.length) await a.deleteEmbeddedDocuments("Item",previous.map(i=>i.id));
    const sides=r.crit||r.total<4?0:r.total>=8?6:4;
    if(sides) {
      const data=match.toObject();
      delete data._id;data.system.die={sides,modifier:0};data.flags??={};
      data.flags["swpf-core-rules"]={...(data.flags["swpf-core-rules"]??{}),[id]:true};
      await a.createEmbeddedDocuments("Item",[data],{renderSheet:false});
    }
    await post(a,"Jack of All Trades",sides?name+" d"+sides+" until the next subject.":"No skill gained. Retry after an hour of study.",summary(r,{caption:"Smarts",label:"Smarts"}));
  },"Roll Smarts");
  const confirm=el.querySelector("[data-confirm]");confirm.disabled=true;
  const buttons=[...el.querySelectorAll("[data-jack-skill]")];
  for(const btn of buttons)btn.onclick=()=>{
    chosen=btn.dataset.jackSkill;
    for(const b of buttons){b.classList.toggle("on",b===btn);b.setAttribute("aria-pressed",String(b===btn));}
    confirm.disabled=false;
  };
  bindEdgeChoices(el);adjustment(el,0);
  el.append(el.querySelector("footer"));
}
function inspireTraits(list) {
  const m=new Map([["agility","Agility"],["smarts","Smarts"],["spirit","Spirit"],["strength","Strength"],["vigor","Vigor"]]);
  for(const t of list)for(const i of t.actor.items)if(i.type==="skill")m.set(i.system.swid,i.name);
  return [...m].sort((a,b)=>a[1].localeCompare(b[1]));
}
async function soul(a) {
  const cost=state.abilityFatigue,pp=await soulDrain(a,state.abilityPool,cost);
  await post(a,"Soul Drain","+"+pp+" PP; "+cost+" Fatigue.");
}
export async function performAbility(a,token,target,event) {
  const id=state.abilityId;
  if(isNativeId(id))return performNative(a,token,target,event);
  if(!available(a,id))throw Error("Ability is no longer available.");
  if(id==="magus-arcana")return activateArcana(a,state.abilityChoice);
  if(id==="tactician"){
    if(!tacticianTracked(a)){await post(a,"Tactician","No tracked encounter. Distribute the extra Action Card manually.");return true;}
    const cards=tacticianCards(a);
    if(!cards)throw Error("Draw the extra Action Card first.");
    const free=cards.filter(x=>!x.used),selected=free.find(x=>x.id===state.abilityChoice)??free[0];
    if(!selected)throw Error("No Action Card remaining.");
    if(!target)throw Error("Choose a target token.");
    await tacticianRequest(a,token,"offer",{card:selected.id,target});
    return !tacticianCards(a)?.some(x=>!x.used);
  } else if(targetedAbility(a,id)){
    if(!target?.actor||(!abilityAllowsSelf(a,id)&&target===token))throw Error("Choose a target token.");
    if(id==="mercy"&&!mercyChoice(target))throw Error("No eligible condition on this target.");
    await request({edgeAbility:id,actor:a.uuid,source:token.document.uuid,target:target.document.uuid,condition:mercyChoice(target)},handleAbility);
  } else if(id==="rage")await rage(a);
  else if(id==="martial-flexibility")await flexibility(a);
  else if(id==="jack-of-all-trades")await jack(a);
  else if(id==="soul-drain")await soul(a);
  else if(id==="inspire")await performInspire(a,token,state.abilityTrait,state.abilitySkill,state.flat??0,state.edgeChoices);
  else if(id==="inspire-heroics"){
    await ensureEncounterCharges(a);
    if(specialRemaining(a,id,HERO_ACT,value(a,id)?0:1)<1)throw Error("Inspire Heroics already used this encounter.");
    if(!await spendBennyFor(a))throw Error("No Benny available.");
    await setSpecialCharges(a,id,{[HERO_ACT]:0,[HERO_POOL]:5});
    await a.setFlag(MODULE_ID,id,{combat:encounter(a)});
    await post(a,"Inspire Heroics","Five Inspiration tokens available. Recipients use Inspiration in their reroll popup with the bard’s permission.");
  }
  return true;
}
const encounterAbilities=["inspire-heroics","smite-evil","martial-flexibility"];
const abilityOwner=a=>game.users.activeGM??game.users.find(u=>u.active&&a.testUserPermission(u,"OWNER"));
async function associateEncounter(a,combat){
  if(game.user!==abilityOwner(a))return;
  await prepareEncounterActor(a,combat);
  for(const id of encounterAbilities){
    const f=flag(a,id);
    if(f&&f.combat===null)await a.setFlag(MODULE_ID,id,{...f,combat:combat.id});
  }
}
export async function clearEncounterAbilities(a,combatId){
  // If a pre-combat flexible Edge was left untracked, it is still part of
  // the encounter whose use count was associated at combat start.
  const flexEncounter=flag(a,"martial-flexibility")?.combat===combatId;
  for(const e of [...a.effects]){
    const id=e.getFlag(MODULE_ID,"combat");
    if(id===combatId){
      if(e.getFlag(MODULE_ID,"rage"))await endRage(e);
      else if(e.getFlag(MODULE_ID,"flexItem"))await endFlex(e);
      else if(e.getFlag(MODULE_ID,"magusArcana")||e.getFlag(MODULE_ID,"magusEnchant"))await e.delete();
    }else if(flexEncounter&&!id&&e.getFlag(MODULE_ID,"flexItem"))await endFlex(e);
  }
  for(const id of [...encounterAbilities,"tactician"]){
    if(flag(a,id)?.combat===combatId)await a.unsetFlag(MODULE_ID,id);
  }
}
export function installEdgeAbilities() {
  const prepare=a=>prepareEncounterActor(a,currentCombatFor(a)).catch(e=>console.error(MODULE_ID,"Encounter charges",a?.name,e));
  const currentCombatFor=a=>encounter(a)?game.combat:null;
  for(const a of allActors())void prepare(a);
  Hooks.on("canvasReady",()=>{for(const a of allActors())void prepare(a);});
  Hooks.on("createActor",a=>void prepare(a));
  for(const h of ["createItem","deleteItem"])Hooks.on(h,i=>{if(i.actor)void prepare(i.actor);});
  Hooks.on("updateActor",(a,change)=>{if(foundry.utils.hasProperty(change,"system.advances")||Object.keys(change).some(k=>k.startsWith("system.advances.")))void prepare(a);});
  game.swade.effectCallbacks.set("sch-rage",endRage);
  game.swade.effectCallbacks.set("sch-flex",endFlex);
  onCombatEvent("combatStart",async combat=>{
    for(const a of new Set(combat.combatants.map(c=>c.actor).filter(Boolean)))await associateEncounter(a,combat);
  });
  onCombatEvent("createCombatant",async cb=>{
    if(cb.actor&&cb.parent?.started)await associateEncounter(cb.actor,cb.parent);
  });
  onCombatEvent("deleteCombat",async combat=>{
    // Preserve participants even if they no longer have an active canvas token.
    const actors=new Map([...allActors(),...Array.from(combat.combatants??[]).map(c=>c.actor).filter(Boolean)].map(a=>[a.uuid,a]));
    for(const a of actors.values()){
      if(game.user!==abilityOwner(a))continue;
      try{await finishEncounterCharges(a,combat);}catch(e){console.error(MODULE_ID,"Encounter recharge",a.name,e);}
      try{await clearEncounterAbilities(a,combat.id);}catch(e){console.error(MODULE_ID,"Encounter cleanup",a.name,e);}
    }
  });
}

export async function openAbilityCorrection(a,id){
  if(!game.user.isGM)return;
  const f=id==="inspire-heroics"?activeInspiration(a):value(a,id);
  if(id==="inspire-heroics"){
    if(!f)return;
    const el=correctionPopup(a,"Inspire Heroics",`<div class="sch-adjust sch-inspiration-count"><span>Remaining / 5</span><button class="sch-btn" data-minus>−</button><input data-count type="number" min="0" max="5" step="1" value="${esc(f.left)}" aria-label="Remaining Inspiration tokens"><button class="sch-btn" data-plus>+</button></div>`,async el=>{
      const current=activeInspiration(a);if(!current)throw Error("Encounter changed.");
      const n=el.querySelector("[data-count]").valueAsNumber;if(!Number.isInteger(n)||n<0||n>5)throw Error("Choose 0–5 tokens.");
      await setSpecialCharges(a,id,{[HERO_POOL]:n});await correctionLog(a,"Inspire Heroics",current.left+" → "+n+" tokens");
    });
    const input=el.querySelector("[data-count]");el.querySelector("[data-minus]").onclick=()=>input.value=Math.max(0,Number(input.value)-1);el.querySelector("[data-plus]").onclick=()=>input.value=Math.min(5,Number(input.value)+1);
  }else if(id==="smite-evil"){
    if(!f?.targets?.length)return;
    correctionPopup(a,"Smite Evil",f.targets.map(uuid=>`<div class="sch-row"><label><input type="checkbox" data-remove="${esc(uuid)}"> Remove ${esc(fromUuidSync(uuid)?.name??"Missing token")}</label></div>`).join(""),async el=>{
      const current=value(a,id);if(!current)throw Error("Encounter changed.");
      const ids=[...el.querySelectorAll("[data-remove]:checked")].map(e=>e.dataset.remove);
      const next=current.targets.filter(t=>!ids.includes(t));
      await ensureEncounterCharges(a);
      await setSpecialCharges(a,id,{[SMITE]:Math.min(rank(a)+1,rank(a)+1-smiteUsed(a)+current.targets.length-next.length)});
      await a.setFlag(MODULE_ID,id,{...current,targets:next});
      await correctionLog(a,"Smite Evil","Removed "+(current.targets.length-next.length)+" target designation(s); uses restored.");
    });
  }else if(id==="martial-flexibility"){
    const active=[...a.effects].filter(e=>e.getFlag(MODULE_ID,"flexItem")),max=own(a,"martial-flexibility-improved")?2:1;
    const el=correctionPopup(a,"Martial Flexibility",`<label>Uses spent <input type="number" data-used min="${active.length}" max="${max}" value="${flexUsed(a)}"></label>`+
      active.map(e=>`<div class="sch-row"><span>${esc(e.name)}</span><button class="sch-btn" data-replace="${esc(e.id)}">Replace</button></div>`).join(""),async el=>{
        const used=Number(el.querySelector("[data-used]").value),live=[...a.effects].filter(e=>e.getFlag(MODULE_ID,"flexItem")).length;
        if(!Number.isInteger(used)||used<live||used>max)throw Error("Cannot have fewer uses than active Edges.");
        const old=flexUsed(a);await setSpecialCharges(a,id,{[FLEX]:max-used});await a.setFlag(MODULE_ID,id,{combat:encounter(a)});await correctionLog(a,"Martial Flexibility",old+" → "+used+" uses spent");
      });
    el.querySelectorAll("[data-replace]").forEach(b=>b.onclick=async()=>{const effect=a.effects.get(b.dataset.replace);if(!effect)return;closePopup(el);try{await flexibility(a,effect);}catch(e){ui.notifications.warn(e.message);}});
  }
}
