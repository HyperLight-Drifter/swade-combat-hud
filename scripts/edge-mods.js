import {ruleItem,nativeRuleModifier,nativeRuleChange,effectsOf} from "./native-data.js";
import {chip as renderChip} from "./components.js";
import {weaponEffectPreview} from "./weapon-mods.js";
import {isSpiritualWeapon} from "./improvised.js";
import {MODULE_ID} from "./config.js";
import {ancestryAbility,knownDistance} from "./ancestries.js";
// Conditional effects and SWPF situational modifiers. BR2 is a reference, never a runtime dependency.
const norm = s => String(s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const find=(a,id)=>ruleItem(a,id,{byName:true});
const has=(a,id)=>!!find(a,id);
export const majorHindrance=(a,id)=>!!a?.items?.some(i=>i.type==="hindrance"&&(i.system?.swid===id||norm(i.name)===norm(id))&&(i.system.major||i.system.severity==="major"));
const visionDistance=c=>knownDistance(c?.source,c?.target);
const twoHanded=c=>c?.item?.type==="weapon"&&(Number(c.item.system.equipStatus)===5||/two[ -]hand/i.test([c.item.system.notes,c.item.system.description].join(" ")));
const beyondFive=c=>visionDistance(c)===null||visionDistance(c)>5.001;
const key = m => m.edgeKey ?? (m.effectID?"effect:"+m.effectID:"conditional:"+m.label+":"+m.value);
const escape = s => String(s ?? "").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const unique = ms => [...new Map(ms.map(m=>[key(m),m])).values()];
const physical = ["agility","strength","athletics","fighting","shooting","notice","thievery","repair","healing","survival","stealth","riding","driving","piloting"];
// Basic Actions are optional on SWPF actors. Read their native compendium
// definitions as a fallback, never duplicate the rules' modifier values.
const networkSources=new Map();
export async function loadNetworking() {
  const pack=game.packs?.get("swpf-core-rules.swpf-abilities");
  if(!pack)return;
  try {
    const index=await pack.getIndex({fields:["system.swid"]});
    for(const entry of index)if(["network-persuasion","network-intimidation"].includes(entry.system?.swid)){
      const item=await pack.getDocument(entry._id);
      if(item)networkSources.set(entry.system.swid,item);
    }
    globalThis.swadeActionBar?.render();
  } catch(err){console.warn(MODULE_ID+" | Networking action definitions unavailable",err);}
}
export function traitKey(t) { return typeof t==="string"?t:t?.system?.swid??""; }
const targetActor = c => c?.target?.actor;
const usesSight = (t,c) => c?.verb==="attack" || physical.includes(traitKey(t)) || !!c?.item && c?.verb==="power";
function sneakEligible(a,t,c) {
  return ["fighting","shooting","athletics"].includes(traitKey(t)||c?.swid) && c?.item?.type==="weapon" ||
    c?.item?.type==="power" && has(a,"arcane-trickster-iii");
}
function sneakDefault(c) {
  return c?.drop || targetActor(c)?.statuses?.has("vulnerable") || false;
}
// The authoritative modifiers are SWADE's prepared arrays, or the actual
// pre-roll hook. Keep source identity as metadata; labels and amounts may be edited.
function effectRule(owner,m) {
  if(!m.effectID)return null;
  const e=[...owner?.appliedEffects??[],...owner?.effects??[],...Array.from(owner?.items??[]).flatMap(i=>[...i.effects??[]])].find(e=>e.id===m.effectID);
  if(!e)return null;
  const flags=e.flags?.[MODULE_ID]??{};
  if(flags.power?.swid==="blind")return "blind";
  if(flags.power?.silence)return "silence";
  if(flags.injury){
    const text=String(flags.injury.text??"").split(" · ").map(s=>s.trim()).find(s=>/^(blinded|arm)/i.test(s))??"";
    if(/^blinded/i.test(text))return "injury-eye";
    if(/^arm/i.test(text))return "injury-arm";
  }
  // These are the known SWPF source items. Unknown conditional effects stay
  // as ordinary unticked chips even if named like a stock rule.
  const source=e.parent?.documentName==="Item"?e.parent:null;
  if(source?.system?.swid==="sneak-attack"&&source.type==="ability")return "sneak-attack";
  if(source?.system?.swid==="troubadour"&&source.type==="edge")return "troubadour";
  if(source?.system?.swid==="blind"&&source.type==="power")return "blind";
  if(e.origin&&typeof fromUuidSync==="function"){
    try{const origin=fromUuidSync(e.origin);
      if(origin?.type==="power"&&origin.system?.swid==="blind")return "blind";
    }catch{/* Unknown or unavailable origin: leave the chip unticked. */}
  }
  return null;
}
function defaultFor(m,a,t,c) {
  switch(m.schRule){
    case "blind":return usesSight(t,c);
    case "silence":return traitKey(t)==="notice";
    case "sneak-attack":return sneakEligible(a,t,c)&&sneakDefault(c);
    case "injury-arm":return twoHanded(c);
    case "injury-eye":return usesSight(t,c)&&visionDistance(c)>5.001;
    case "troubadour":return traitKey(t)==="common-knowledge";
    default:return false;
  }
}
function scoped(owner,scope,mods){
  const seen=new Map();
  return (mods??[]).map(m=>{
    if(!m.effectID)return m;
    const matches=effectsOf(owner).filter(e=>e.id===m.effectID);
    const uuids=[...new Set(matches.map(e=>e.uuid).filter(Boolean))];
    const effectUuid=uuids.length===1?uuids[0]:undefined;
    const base="effect:"+(owner?.uuid??"")+":"+(effectUuid??m.effectID)+":"+scope;
    const n=seen.get(base)??0;seen.set(base,n+1);
    const legacyEdgeKey="effect:"+(owner?.uuid??"")+":"+m.effectID+":"+scope;
    return {...m,effectUuid,legacyEdgeKey,schOwner:owner?.uuid,schScope:scope,edgeKey:base+":"+n,schRule:m.ignore?effectRule(owner,m):null};
  });
}
function attackScopes(a,target,ranged,melee){
  const g=a?.system?.stats?.globalMods??{},tg=target?.system?.stats?.globalMods??{};
  return {
    first:[...(ranged?scoped(a,"attackRanged",g.attackRanged):[]),...(melee?scoped(a,"attackMelee",g.attackMelee):[])],
    last:[...scoped(target,"targetAttack",tg.targetAttack),...(ranged?scoped(target,"targetAttackRanged",tg.targetAttackRanged):[]),
      ...(melee?scoped(target,"targetAttackMelee",tg.targetAttackMelee):[])]
  };
}
const sameMod=(a,b)=>a?.label===b?.label&&String(a?.value)===String(b?.value);
// SWADE strips effectID/ignore when it builds attack and target-attack mods.
// In 6.0.4 they occupy the leading and trailing blocks of the helper's output.
// Restore metadata only when the corresponding block matches, not by guessing
// which unrelated modifier with the same label/amount was the effect.
export function restoreAttackEffects(src,tgt,item,ranged,melee,additional){
  if(!Array.isArray(additional))return;
  const {first,last}=attackScopes(src?.actor??item?.actor,tgt?.actor,ranged,melee);
  for(const [block,start] of [[first,0],[last,additional.length-last.length]]){
    if(start<0||!block.every((m,i)=>sameMod(m,additional[start+i])))continue;
    block.forEach((m,i)=>{if(m.effectID)additional[start+i]={...additional[start+i],...m};});
  }
}
function systemMods(a,t,c,damage=false) {
  const g=a?.system?.stats?.globalMods??{},target=targetActor(c),tg=target?.system?.stats?.globalMods??{};
  if(damage)return [...scoped(a,"damage",g.damage),...scoped(target,"targetDamage",tg.targetDamage),...weaponEffectPreview(a,c.item,true)];
  const k=traitKey(t),attr=typeof t==="string"?t:t?.system?.attribute;
  const local=typeof t==="string"?a?.system?.attributes?.[t]?.effects:t?.system?.effects;
  const attack=c?.verb==="attack"||c?.item?.type==="weapon"||c?.attack===true;
  // A HUD attack adapts mixed/thrown weapons to their selected skill.
  const {first,last}=attack?attackScopes(a,target,!isSpiritualWeapon(c?.item)&&k!=="fighting",isSpiritualWeapon(c?.item)||k==="fighting"):{first:[],last:[]};
  return [...scoped(a,"local:"+k,local),...scoped(a,"attribute:"+attr,g[attr]),...scoped(a,"trait",g.trait),...first,...last,...weaponEffectPreview(a,c.item,false)];
}
function normalizeCaptured(a,t,c,damage,mods){
  const prepared=systemMods(a,t,c,damage).filter(m=>m.effectID);
  // Consume each matching scope at most once. Attack helper metadata is already
  // restored before sorting by the hook; native trait/damage modifiers carry IDs.
  const used=new Set();
  return mods.map(m=>{
    if(!m.effectID)return m;
    let i=prepared.findIndex((p,i)=>!used.has(i)&&(m.edgeKey?p.edgeKey===m.edgeKey:p.effectID===m.effectID&&sameMod(p,m)));
    if(i<0&&!m.edgeKey){
      const same=prepared.map((p,j)=>({p,j})).filter(({p,j})=>!used.has(j)&&p.effectID===m.effectID);
      if(same.length===1)i=same[0].j;
    }
    if(i<0)return m.edgeKey?m:{...m,edgeKey:"effect:"+a?.uuid+":"+m.effectID,schRule:effectRule(a,m)};
    used.add(i);
    return {...prepared[i],...m,edgeKey:prepared[i].edgeKey,schRule:prepared[i].schRule,schOwner:prepared[i].schOwner,schScope:prepared[i].schScope,legacyEdgeKey:prepared[i].legacyEdgeKey};
  });
}
// Suppress only when the actual item effect supplies the native modifier, or
// the item has an enabled transferable change directly modifying this trait.
function duplicate(a,id,mods,t,type=null) {
  // Prepared source metadata wins; a directly modifying native change may
  // also be folded into a base die by the system (non-additive effect).
  if(nativeRuleModifier(a,id,mods))return true;
  const k=traitKey(t);
  const keys=typeof t==="string"?[`system.attributes.${t}.die.modifier`]:
    [t?.id,t?.name,k].filter(Boolean).map(n=>`@Skill{${n}}[system.die.modifier]`);
  return keys.some(key=>nativeRuleChange(a,id,key));
}
function builtins(a,t,c,damage,mods) {
  if(!a) return [];
  const k=traitKey(t), list=[];
  const add=(id,label,value,on,applicable=true,passive=false)=>{
    if(applicable && has(a,id) && !duplicate(a,id,mods,t)) list.push({edgeKey:"rule:"+id,label,value,defaultOn:on,passive});
  };
  if(damage) {
    if(c?.ongoing)return [];
    const target=targetActor(c), ownSize=Number(a.system?.stats?.size), otherSize=Number(target?.system?.stats?.size);
    add("giant-killer","Giant Killer","1d6x",!!target && otherSize-ownSize>=3,!target||otherSize-ownSize>=3);
    const sneak=has(a,"rogue")||has(a,"sneak-attack");
    if(sneak && sneakEligible(a,t,c) && !duplicate(a,"sneak-attack",mods,t))
      list.push({edgeKey:"rule:sneak-attack",label:"Sneak Attack",value:"1d6x",defaultOn:sneakDefault(c)});
    add("champion","Champion",2,false);
    return list;
  }
  const social=["persuasion","performance"].includes(k);
  add("aristocrat","Aristocrat",2,false,["persuasion","common-knowledge"].includes(k));
  add(has(a,"very-attractive")?"very-attractive":"attractive",has(a,"very-attractive")?"Very Attractive":"Attractive",has(a,"very-attractive")?2:1,false,social);
  add(has(a,"famous")?"famous":"fame",has(a,"famous")?"Famous":"Fame",has(a,"famous")?2:1,false,k==="persuasion");
  add("free-runner","Free Runner",2,false,k==="athletics");
  add("investigator","Investigator",2,true,["academics","notice"].includes(k));
  add("all-thumbs","All Thumbs", -2,false);
  add("blind","Blind (sight)",-6,true,usesSight(t,c));
  add("cant-swim","Can't Swim",-2,false,k==="athletics");
  add("clueless","Clueless",-1,true,["common-knowledge","notice"].includes(k),true);
  add("clumsy","Clumsy",-2,true,["athletics","stealth"].includes(k),true);
  add("hard-of-hearing","Hard of Hearing",-4,false,k==="notice"&&!majorHindrance(a,"hard-of-hearing"));
  add("mean","Mean",-1,true,k==="persuasion",true);
  add("mild-mannered","Mild Mannered",-2,true,k==="intimidation",true);
  const outsiderAbility=ancestryAbility(a,"outsider"), outsiderHindrance=a.items.some(i=>i.type==="hindrance"&&i.system?.swid==="outsider");
  if(k==="persuasion"&&(outsiderAbility||outsiderHindrance)&&!duplicate(a,"outsider",mods,t,outsiderAbility?"ability":"hindrance"))
    list.push({edgeKey:"rule:outsider",label:"Outsider",value:-2,defaultOn:outsiderAbility});
  // Hindrances with contextual or missing native roll modifiers. Permanent
  // attribute/size/Pace changes are not re-applied by the HUD.
  add("ugly","Ugly",majorHindrance(a,"ugly")?-2:-1,true,k==="persuasion",true);
  add("phobia","Phobia",majorHindrance(a,"phobia")?-2:-1,false);
  const knownFar=visionDistance(c)!==null&&visionDistance(c)>5.001;
  const rangeRoll=usesSight(t,c)&&beyondFive(c);
  // A multi-attack's dice get their distance-dependent modifiers on assignment.
  if(!c?.baseMulti||c?.target){
    add("one-eye","One Eye",-2,knownFar,rangeRoll);
    add("bad-eyes","Bad Eyes",majorHindrance(a,"bad-eyes")?-2:-1,false,rangeRoll);
  }
  add("one-arm","One Arm (two-handed)",-4,twoHanded(c),twoHanded(c)||!c?.item&&physical.includes(k));
  add("thin-skinned","Thin Skinned",majorHindrance(a,"thin-skinned")?-4:-2,true,c?.verb==="resist-test"&&c?.incomingTrait==="taunt",true);
  const intimidate=c?.verb==="resist-test"&&c?.incomingTrait==="intimidation";
  const fear=c?.verb==="resist-power"&&c?.power==="fear";
  add("timid","Timid",-2,intimidate||fear,intimidate||fear||k==="spirit"&&c?.verb==="trait",intimidate||fear);
  add("slow","Slow (Major)",-2,true,majorHindrance(a,"slow")&&(k==="athletics"||c?.incomingTrait==="athletics"&&String(c?.verb).startsWith("resist-")),true);
  add("anemic","Anemic",-2,false,k==="vigor"&&(c?.verb==="trait"||c?.poison===true));
  add("vow-major-cleric","Vow (Cleric)",-2,false,k==="faith");
  add("vow-major-druid","Vow (Druid)",-2,false,k==="faith");
  if(c?.verb==="support"&&majorHindrance(targetActor(c),"suspicious"))list.push({edgeKey:"rule:suspicious",label:"Suspicious (recipient)",value:-2,defaultOn:true,passive:true});
  if(ancestryAbility(a,"stone-cunning")&&k==="notice"&&!duplicate(a,"stone-cunning",mods,t))
    list.push({edgeKey:"rule:stone-cunning",label:"Stonecunning",value:2,defaultOn:false});
  if(ancestryAbility(a,"iron-constitution")&&!duplicate(a,"iron-constitution",mods,t)){
    const resist=c?.verb==="resist-power"||c?.verb==="recover-power";
    if(resist||k==="vigor"&&c?.verb==="trait")list.push({edgeKey:"rule:iron-constitution",label:"Iron Constitution",value:1,defaultOn:resist,passive:resist});
  }
  add("tongue-tied","Tongue-Tied",-1,true,["intimidation","performance","persuasion","taunt"].includes(k));
  add("fix-it","Fix It",2,true,k==="repair",true);
  add("alertness","Alertness",2,true,k==="notice",true);
  add("strong-willed","Strong Willed",2,true,c?.verb==="resist-test"&&["smarts","spirit"].includes(k),true);
  add("iron-will","Iron Will",2,true,c?.verb==="resist-power",true);
  add("brave","Brave",2,c?.power==="fear",k==="spirit" && !(c?.power==="fear"&&has(a,"iron-will")));
  add("streetwise","Streetwise",2,false,["intimidation","persuasion","common-knowledge"].includes(k));
  add("woodsman","Woodsman",2,false,["survival","stealth"].includes(k));
  add("thief","Thief",1,true,k==="thievery",true);
  add("thief","Thief (urban)",1,false,["athletics","stealth"].includes(k));
  add("fast-healer","Fast Healer",2,false,k==="vigor"&&c?.verb==="trait");
  add("danger-sense","Danger Sense",2,false,k==="notice");
  add("scholar","Scholar",2,false,["academics","battle","occult","science"].includes(k));

  // Networking is an ordinary Persuasion/Intimidation roll. Offer the native SWPF
  // Action item's optional +2 choice, only in the general Trait panel.
  if(c?.verb==="trait") {
    const network=k==="persuasion"?["network-persuasion","moneyTalks"]:k==="intimidation"?["network-intimidation","bustingHeads"]:null;
    if(network) {
      const item=a.items.find(i=>i.type==="action"&&i.system?.swid===network[0])??networkSources.get(network[0]);
      const action=item?.system?.actions?.additional?.[network[1]];
      if(action?.type==="trait"&&action.modifier)list.push({edgeKey:"network:"+item.id+":"+network[1],label:action.name,value:action.modifier,defaultOn:false});
    }
  }

  // Marksman and Calculating are offsets, not flat bonuses. Resolution caps them against actual penalties.
  add("marksman","Marksman",1,false,c?.verb==="attack"&&["shooting","athletics"].includes(k)&&!c.multi&&!c.aim);
  if(has(a,"marksman")&&c?.verb==="attack"&&["shooting","athletics"].includes(k)&&!c.multi&&!c.aim)
    list.push({edgeKey:"rule:marksman-offset",label:"Marksman (offset)",value:2,defaultOn:false});
  add("calculating","Calculating (card ≤5, offset)",2,false);
  return list;
}
export function edgeOptions(a,t,c={},damage=false,actual=null) {
  const mods=actual?normalizeCaptured(a,t,c,damage,actual):systemMods(a,t,c,damage);
  return unique([...mods.filter(m=>m.ignore && m.value!=null && m.value!==0 && m.value!=="").filter(m=>
    m.schRule!=="sneak-attack"||sneakEligible(a,t,c)).map(m=>({...m,edgeKey:key(m),defaultOn:defaultFor(m,a,t,c)})), ...builtins(a,t,c,damage,mods)]);
}
export const selected=(m,choices)=>Object.hasOwn(choices??{},key(m))?!!choices[key(m)]:m.legacyEdgeKey&&Object.hasOwn(choices??{},m.legacyEdgeKey)?!!choices[m.legacyEdgeKey]:!!m.defaultOn;
export function choiceChips(a,t,c={},choices={},damage=false) {
  return edgeOptions(a,t,c,damage).filter(m=>!m.passive).map(m=>{
    const v=typeof m.value==="number"&&m.value>0?"+"+m.value:m.value;
    return renderChip("edge-choice",key(m),m.label,selected(m,choices),v,{extraClass:"sch-contextual",title:m.label});
  }).join("");
}
/** Distance-specific hindrance modifiers are applied to each assigned die, not its shared roll. */
export function assignedSightMods(a,t,c,choices={}){
  return edgeOptions(a,t,c).filter(m=>["rule:one-eye","rule:bad-eyes"].includes(m.edgeKey)&&selected(m,choices));
}
export function hindranceReminder(a,t){
  return traitKey(t)==="notice"&&majorHindrance(a,"hard-of-hearing")?"Deaf: hearing-only Notice rolls automatically fail.":"";
}
export function toggleChoice(choices,id,on) {
  choices[id]=on;
  if(on&&id==="rule:marksman") choices["rule:marksman-offset"]=false;
  if(on&&id==="rule:marksman-offset") choices["rule:marksman"]=false;
}
export function applyEdgeMods(a,t,mods,c={},choices={},damage=false) {
  mods=normalizeCaptured(a,t,c,damage,mods);
  const target=c?.target?.actor;
  const list=mods.filter(m=>!m.ignore&&!(c?.ignoreArcaneResistance&&target&&["arcane-resistance","improved-arcane-resistance"].some(id=>nativeRuleModifier(target,id,[m])))&&!(m.ruleId&&mods.some(n=>n!==m&&n.effectID&&
    nativeRuleModifier(target??a,m.ruleId,[n]))));
  for(const m of edgeOptions(a,t,c,damage,mods)) {
    if(!selected(m,choices)) continue;
    if(m.edgeKey==="rule:marksman-offset" || m.edgeKey==="rule:calculating") {
      const match=m.edgeKey==="rule:calculating"?()=>true:x=>/range|cover|scale|called shot|speed/i.test(x.label);
      const n=Math.min(2,list.filter(match).reduce((n,x)=>n+Math.max(0,-Number(x.value)||0),0));
      if(n) list.push({label:m.label,value:n});
    } else list.push({...m,ignore:false});
  }
  return list;
}

export function previewEdgeMods(a,t,mods,c={}) {
  mods=normalizeCaptured(a,t,c,false,mods);
  const options=edgeOptions(a,t,c,false,mods);
  return [...mods.filter(m=>!m.ignore).map(m=>({...m,edgeKey:undefined})),...options.map(m=>({...m,edgeKey:m.passive?undefined:m.edgeKey}))];
}
export function popupEdgeChoices(el) {
  return Object.fromEntries([...el.querySelectorAll("[data-edge-choice]")].map(b=>[b.dataset.edgeChoice,b.classList.contains("on")]));
}
export function bindEdgeChoices(el) {
  el.addEventListener("click",ev=>{
    const b=ev.target.closest("[data-edge-choice]");
    if(!b||b.disabled)return;
    const choices=popupEdgeChoices(el);
    toggleChoice(choices,b.dataset.edgeChoice,!b.classList.contains("on"));
    for(const x of el.querySelectorAll("[data-edge-choice]")) x.classList.toggle("on",!!choices[x.dataset.edgeChoice]);
  });
}
