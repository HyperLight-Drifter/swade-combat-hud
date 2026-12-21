import {ruleItem,nativeRuleModifier} from "./native-data.js";
import {poolOf,changePP} from "./resources.js";
// Special handling for the user's Magus APG2 items. SWADE's owned items and
// native effects supply identity, changes and duration. Only PP triggers,
// MAP, and rules not expressible as an ordinary effect are added here.
import {MODULE_ID} from "./config.js";
import {EQUIP} from "./rules.js";
import {heading,portraitOf,resultLine,cardHtml} from "./view.js";
import {showPopup,closePopup} from "./popups.js";
import {esc} from "./extras.js";
const find=(a,id)=>ruleItem(a,id);
export const isMagus=a=>!!(find(a,"magus")||find(a,"arcane-background-magus"));
export const magusArcana=a=>isMagus(a)?find(a,"magus-arcana"):null;
export const extraArcana=a=>isMagus(a)?find(a,"extra-arcana"):null;
export const trueMagus=a=>isMagus(a)&&!!(find(a,"true-magus")||a.items.find(i=>i.type==="edge"&&i.system?.swid==="counterstrike"&&i.name==="True Magus"));
const norm=s=>String(s??"").trim().toLowerCase();
const active=e=>!e.disabled&&!e.isSuppressed&&!e.duration?.expired;
export const activeArcana=(a,key)=>[...a?.effects??[]].find(e=>active(e)&&e.getFlag?.(MODULE_ID,"magusArcana")?.kind===key);
export function magusPool(a){
  const pools=a.system.powerPoints??{};
  const named=Object.keys(pools).find(k=>/^(?:arcane background \()?magus\)?$/i.test(k));
  // Corvus's export: one ordinary shared general pool, blank power Arcane fields.
  // Never pick a different named background's pool.
  return poolOf(a,named??"general");
}
export function magusPower(a,item){
  if(!isMagus(a)||item?.type!=="power"||item.system?.innate||item.system?.swid==="power")return false;
  const arc=norm(item.system.arcane);
  if(arc)return /^(?:arcane background \()?magus\)?$/.test(arc);
  if(norm(item.system.actions?.trait)!=="spellcasting")return false;
  // A shared untitled power is unambiguous in the supplied export. With
  // multiple ordinary arcane backgrounds, assign a Magus label on the power.
  return !a.items.some(i=>i.type==="edge"&&i.system?.swid?.startsWith("arcane-background-")&&i.system.swid!=="arcane-background-magus");
}
export function recallAmount(a,item,poolKey){
  const eligible=item?magusPower(a,item):isMagus(a)&&magusPool(a).key===poolKey;
  return eligible&&find(a,"spell-recall")&&!armorInterferes(a)?10:5;
}
export function armorInterferes(a){
  if(!isMagus(a)||!a.items.some(i=>/^armor-interference-/.test(i.system?.swid??"")&&/magus/i.test(i.name)))return false;
  // SWPF stock armors: light +2, medium +3, heavy +4;
  // shields' minimum Strength d6/d8/d10 correspond to the same three classes.
  // Armor Interference (Light) permits light. Arcane Armor raises that allowance.
  const allowance=1+a.items.filter(i=>i.type==="edge"&&i.system?.swid==="arcane-armor").length;
  return a.items.some(i=>{
    if(!["armor","shield"].includes(i.type)||Number(i.system.equipStatus)<(i.type==="shield"?EQUIP.OFF_HAND:EQUIP.EQUIPPED)||i.system.isNaturalArmor)return false;
    const sides=Number(String(i._source?.system?.minStr??i.system.minStr).replace(/^d/i,""));
    const level=Number.isFinite(sides)&&sides>=4?Math.max(0,(sides-4)/2):i.type==="armor"?Math.max(0,Number(i._source?.system?.armor??i.system.armor)-1):0;
    return level>allowance;
  });
}
export function magusTurnStamp(a){
  const c=game.combat;
  return c?.started&&c.combatants.some(x=>x.actor?.uuid===a.uuid)?c.id+":"+c.round+":"+c.turn:"outside";
}
export async function noteMagusRaise(a,card){
  if(!magusArcana(a)||card.power||card.damageOnly||card.critfail||(!card.hits?.some(h=>h.raise)&&!card.multi?.rows?.some(h=>h.raise)))return;
  if(!a.isOwner)return;
  const turn=magusTurnStamp(a);
  if(card.magusTurn!==turn)return;
  if(a.getFlag(MODULE_ID,"magusRaise")!==turn)await a.setFlag(MODULE_ID,"magusRaise",turn);
}
export function magusRollMods(a,trait,mods,c={}){
  if(!isMagus(a))return mods;
  const out=[...mods],name=typeof trait==="string"?trait:trait?.system?.swid;
  // Native skill Active Effects already contribute their own labelled modifiers.
  if(armorInterferes(a)&&(name==="spellcasting"&&(!c.item||magusPower(a,c.item))||c.spellstrike)&&!out.some(m=>/armor interference/i.test(m.label)))out.push({label:"Armor Interference (Magus)",value:-4});
  const effect=activeArcana(a,"critical");
  if(effect){
    const map=out.filter(m=>!m.ignore&&(m.label===game.i18n.localize("SWADE.MAPenalty.Label")||m.label==="SWADE.MAPenalty.Label"||/multi.action penalty/i.test(m.label)));
    const n=Math.min(2,map.reduce((sum,m)=>sum+Math.max(0,-Number(m.value)||0),0));
    if(n)out.push({label:"Critical Strike",value:n});
  }
  return out;
}
export async function consumeArcaneAccuracy(a,trait){
  if(trait?.system?.swid!=="fighting")return;
  const e=activeArcana(a,"accuracy");
  if(e&&a.isOwner)await e.delete();
}
function sourceEffects(a){
  const item=magusArcana(a);
  const defs=[["accuracy1","Arcane Accuracy (+1)",1],["accuracy2","Arcane Accuracy (+2)",2],["critical","Critical Strike",1],["haste","Hasted Assault",1]];
  return defs.flatMap(([key,name,cost])=>{
    const e=item?.effects?.find(e=>e.name===name);
    return e?[{key,name,cost,e}]:[];
  });
}
export function arcanaChoices(a){
  const p=magusPool(a),armor=armorInterferes(a);
  const accuracy=Number(activeArcana(a,"accuracy")?.getFlag(MODULE_ID,"magusArcana")?.value)||0;
  const turn=magusTurnStamp(a),memory=a.getFlag(MODULE_ID,"magusTurns")??{};
  const choices=sourceEffects(a).map(x=>{
    const acc=x.key.startsWith("accuracy");
    const cost=acc?Math.max(0,x.cost-accuracy):x.cost;
    let reason=armor?"Armor Interference":cost>p.value?"Insufficient PP":x.e.transfer?"Set this effect to non-transfer":"";
    if(!reason&&acc&&cost===0)reason="Already active";
    if(!reason&&!acc&&(activeArcana(a,x.key)||turn!=="outside"&&memory[x.key]===turn))reason="Already used this turn";
    if(!reason&&x.key==="critical"&&a.getFlag(MODULE_ID,"magusRaise")!==turn)reason="Requires an attack raise";
    return {...x,cost,reason};
  });
  if(extraArcana(a))choices.push({key:"enchant",name:"Enchantments",cost:3,reason:armor?"Armor Interference":p.value<3?"Insufficient PP":""});
  return choices;
}
async function receipt(a,title,lines){
  const {modeData}=await import("./card.js");
  return ChatMessage.implementation.create({...modeData(),speaker:ChatMessage.implementation.getSpeaker({actor:a,token:a.token}),content:cardHtml(heading(title,a.name,portraitOf(a)),...lines.map(s=>resultLine(esc(s))))});
}
async function pay(a,cost){
  const p=magusPool(a);
  if(cost>p.value)throw Error("Not enough Magus Power Points.");
  await changePP(a,p.key,-cost,{requireFull:true});
  return p;
}
async function makeEffect(a,item,source,kind,value=null){
  const data=source.toObject();
  delete data._id;data.origin=item.uuid;data.transfer=false;data.disabled=false;
  data.flags={...data.flags,[MODULE_ID]:{magusArcana:{kind,value}}};
  if(kind==="critical")data.system.changes=data.system.changes.filter(ch=>ch.key!=="system.stats.globalMods.trait");
  const {castStamp,effectStart}=await import("./lasting.js");
  const at=castStamp(a).at;
  data.start=at?effectStart(at):CONFIG.ActiveEffect.documentClass.getEffectStart();
  data.start.time??=game.time?.worldTime??0;
  if(data.duration)data.duration.expired=false;
  // Outside combat leave a turn-based effect available for manual ending.
  if(!at&&data.duration?.units==="rounds")data.duration={};
  if(at&&kind!=="accuracy")data.flags[MODULE_ID].combat=at.combat;
  const created=await a.createEmbeddedDocuments("ActiveEffect",[data]);
  if(!created?.length)throw Error("Effect application was cancelled.");
  return created[0];
}
export async function activateArcana(a,key){
  const c=arcanaChoices(a).find(x=>x.key===key);
  if(!c||c.reason)throw Error(c?.reason??"Ability is no longer available.");
  if(key==="enchant")return enchantPicker(a);
  const acc=key.startsWith("accuracy"),kind=acc?"accuracy":key;
  const old=acc?activeArcana(a,"accuracy"):null;
  const effect=await makeEffect(a,magusArcana(a),c.e,kind,acc?Number(key.slice(-1)):null);
  try{await pay(a,c.cost);}catch(err){await effect.delete();throw err;}
  if(old)await old.delete();
  if(!acc&&magusTurnStamp(a)!=="outside")await a.setFlag(MODULE_ID,"magusTurns",{...(a.getFlag(MODULE_ID,"magusTurns")??{}),[key]:magusTurnStamp(a)});
  await receipt(a,c.name,[c.cost+" PP spent",key==="critical"?"MAP reduced by 2 for the rest of this turn":key==="haste"?"Pace doubled this turn":"Next Fighting roll"]);
  return true;
}

// One-point weapon qualities from SWPF Core's Enchantments page. Keep
// description short, and expose the original rules page for full details.
const qualities=[
  ["accurate","Accurate","+1 to attack skill"],
  ["bane","Bane","+2 AP and +1 weapon die step against a chosen creature type"],
  ["damaging","Damaging","+1 damage"],
  ["distance","Distance","Ranged weapon: reduce range penalties by 1"],
  ["elemental","Elemental","Acid, cold, electricity, fire or sonic damage"],
  ["keen","Keen","+2 AP"],
  ["light","Light","Medium Blast Template illumination; manual"],
  ["returning","Returning","Thrown weapon returns at end of turn; manual"],
  ["throwing","Throwing","Melee weapon can be thrown at 4/8/16"]
];
const enchantRule="Compendium.swpf-core-rules.swpf-rules.swpfcore06magici.JournalEntryPage.06enchantments00";
export const enchantments=(a,w)=>[...a?.effects??[]].filter(e=>active(e)&&e.getFlag?.(MODULE_ID,"magusEnchant")?.weapon===w?.id).map(e=>e.getFlag(MODULE_ID,"magusEnchant"));
export const magusMagical=(a,w)=>enchantments(a,w).length>0;
export const enchantBane=(a,w)=>enchantments(a,w).find(e=>e.quality==="bane");
export const enchantThrowing=(a,w)=>enchantments(a,w).some(e=>e.quality==="throwing");
export const enchantDistance=(a,w)=>enchantments(a,w).some(e=>e.quality==="distance");
function melee(w){return Number(w.system.rangeType)!==1;}
function thrown(w){return enchantThrowing(w.actor,w)||/athletics/i.test(w.system.actions?.trait??"")||Object.values(w.system.actions?.additional??{}).some(x=>x.type==="trait"&&/athletics/i.test(x.override??""));}
function validQualities(a,w){
  const existing=enchantments(a,w);
  return qualities.filter(([key])=>!existing.some(e=>e.quality===key)&&
    (key!=="distance"||!melee(w)||thrown(w))&&(key!=="returning"||thrown(w))&&(key!=="throwing"||melee(w)));
}
function weaponChanges(w,key){
  const path=k=>"@Weapon{"+w.id+"}["+k+"]";
  const add=(k,value,type="add")=>({key:path(k),type,value,phase:"initial",priority:null});
  const changes=[];
  if(key==="accurate")changes.push(add("system.actions.traitMod",1));
  if(key==="damaging")changes.push(add("system.actions.dmgMod",1));
  if(key==="keen")changes.push(add("system.ap",2));
  if(key==="throwing"){
    changes.push(add("system.range","4/8/16","override"),add("system.rangeType",2,"override"));
    // The usual thrown weapon skill choice is supplied below by the HUD.
  }
  return changes;
}
export async function enchantPicker(a){
  const ws=a.items.filter(i=>i.type==="weapon"&&Number(i.system.equipStatus)>=EQUIP.OFF_HAND&&!/^unarmed/i.test(i.system.swid??""));
  if(!ws.length)throw Error("Equip a weapon first.");
  const el=document.createElement("section");
  el.className="sch-card sch-prompt sch-confirm sch-edge-ability";
  el.setAttribute("role","dialog");
  let weapon=ws[0],quality=null,detail="";
  const draw=()=>{
    el.innerHTML=heading("Enchantments",a.name+" · 3 PP · five rounds",portraitOf(a),extraArcana(a)?.img)+
      '<div class="sch-modchips">'+ws.map(w=>'<button type="button" class="sch-chip'+(weapon.id===w.id?' on':'')+'" data-enchant-weapon="'+esc(w.id)+'">'+esc(w.name)+'</button>').join("")+'</div>'+
      '<div class="sch-flex-choices">'+validQualities(a,weapon).map(([key,name,desc])=>'<label><input type="radio" name="quality" value="'+key+'"'+(quality===key?' checked':'')+'><a data-enchant-rules>'+esc(name)+'</a> <small>'+esc(desc)+'</small></label>').join("")+'</div>'+
      (quality==="bane"?'<label>Creature type <input data-enchant-detail value="'+esc(detail)+'"></label>':quality==="elemental"?'<div class="sch-modchips">'+["Acid","Cold","Electricity","Fire","Sonic"].map(k=>'<button class="sch-chip'+(detail===k?' on':'')+'" data-element="'+k+'">'+k+'</button>').join("")+'</div>':"")+
      '<footer><button class="sch-btn" data-confirm>Apply</button><button class="sch-btn sch-dismiss">Cancel</button></footer>';
    el.querySelectorAll("[data-enchant-weapon]").forEach(b=>b.onclick=()=>{weapon=ws.find(w=>w.id===b.dataset.enchantWeapon);quality=null;detail="";draw();});
    el.querySelectorAll("[name=quality]").forEach(b=>b.onchange=()=>{quality=b.value;detail="";draw();});
    el.querySelectorAll("[data-enchant-rules]").forEach(b=>b.onclick=async ev=>{ev.preventDefault();ev.stopPropagation();const page=await fromUuid(enchantRule);page?.parent?.sheet?.render({force:true,pageId:page.id});});
    el.querySelectorAll("[data-element]").forEach(b=>b.onclick=()=>{detail=b.dataset.element;draw();});
    const input=el.querySelector("[data-enchant-detail]");if(input)input.oninput=()=>detail=input.value.trim();
    el.querySelector(".sch-dismiss").onclick=()=>closePopup(el);
    el.querySelector("[data-confirm]").onclick=async ev=>{
      const b=ev.currentTarget;b.disabled=true;
      try{
        if(!quality||!validQualities(a,weapon).some(x=>x[0]===quality))throw Error("Choose an available Enchantment.");
        if(["bane","elemental"].includes(quality)&&!detail)throw Error("Choose the creature type or element.");
        if(!extraArcana(a)||armorInterferes(a)||magusPool(a).value<3)throw Error("Enchantments is no longer available.");
        const {castStamp,turnDuration}=await import("./lasting.js");
        const at=castStamp(a).at,name=qualities.find(q=>q[0]===quality)[1]+(detail?" ("+detail+")":"");
        const effects=await a.createEmbeddedDocuments("ActiveEffect",[{name:name+" · "+weapon.name,img:weapon.img,origin:extraArcana(a).uuid,transfer:false,
          system:{changes:weaponChanges(weapon,quality)},flags:{[MODULE_ID]:{magusEnchant:{weapon:weapon.id,quality,detail},combat:at?.combat??null}},...(at?turnDuration(5,"turnEnd",at):{})}]);
        if(!effects?.length)throw Error("Effect application cancelled.");
        try{await pay(a,3);}catch(e){await effects[0].delete();throw e;}
        await receipt(a,"Enchantments",[weapon.name+": "+name,"3 PP spent · five rounds"+(at?"":" (end manually outside combat)")]);
        closePopup(el);
      }catch(e){ui.notifications.warn(e.message);b.disabled=false;}
    };
  };
  draw();showPopup(el,{front:true});
  return true;
}
export function spellstrikeEligible(a,w,swid="fighting"){
  return isMagus(a)&&!!find(a,"spellstrike")&&w?.type==="weapon"&&!!a.items.get?.(w.id)&&melee(w)&&
    Number(w.system.equipStatus)>=EQUIP.OFF_HAND&&Number(w.system.equipStatus)<EQUIP.TWO_HANDS&&
    swid==="fighting"&&!/^unarmed/i.test(w.system.swid??"")&&!armorInterferes(a);
}

// Reflection is an explicit choice on the successful power card, routed to
// the recipient owner (the same client that can roll power resistance).
export function reflectionAvailable(a){return !!extraArcana(a)&&!armorInterferes(a);}
export async function reflectPower(a,cost,powerName){
  if(!reflectionAvailable(a))throw Error("Reflection is unavailable.");
  if(!Number.isFinite(cost)||cost<0)throw Error("The power cost is unavailable.");
  await pay(a,cost);
  await receipt(a,"Reflection",[powerName+" · "+cost+" PP spent","Resolve against the original caster manually."]);
}

export function magusMapHint(a,id,value){
  return (id==="multi2"||id==="multi3")&&activeArcana(a,"critical")?Math.min(0,Number(value)+2):value;
}
