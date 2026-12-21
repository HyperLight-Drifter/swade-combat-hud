import {modifierRecord,ruleItem} from "./native-data.js";
import {defenseAt,damageResult} from "./rules.js";
import {leadershipBonus} from "./leadership.js";
import {magusRollMods,consumeArcaneAccuracy,enchantDistance,enchantThrowing} from "./magus.js";
import {isSpiritualWeapon} from "./improvised.js";
import {visionPenalty,illuminationMod,rangePenalty,invisibilityOffset} from "./ancestries.js";
import { applyEdgeMods, previewEdgeMods, restoreAttackEffects, selected } from "./edge-mods.js";
// Thin adapter over the SWADE 6.0.4 system. Everything that rolls goes through the system's own
// functions (actor.rollSkill / rollAttribute / item.rollDamage) with suppressChat, so the system's
// modifiers and hooks still run; only the system's roll dialog is skipped.
import { EQUIP } from "./rules.js";
import { MODULE_ID } from "./config.js";

/** Roll classes registered by the system (CONFIG.Dice.rolls). */
export function rollClass(name) {
  return CONFIG.Dice.rolls.find((c) => c.name === name) ?? Roll;
}

/** Same lookup as the system's getTrait(): attribute by localized name, then skill by name, then by swid. */
export function getTrait(traitName, actor) {
  if (!traitName) return undefined;
  for (const attr of Object.keys(CONFIG.SWADE.attributes)) {
    if (game.i18n.localize(CONFIG.SWADE.attributes[attr].long) === traitName) return attr;
  }
  let trait = actor.items.find((i) => i.type === "skill" && i.name === traitName);
  if (!trait) {
    const swid = game.swade.util.slugify(traitName);
    trait = actor.items.find((i) => i.type === "skill" && i.system.swid === swid);
  }
  return trait;
}

/** swid of the skill a trait resolves to ("fighting", "shooting", ...); attributes return their key. */
export function traitSwid(trait) {
  if (!trait) return "unskilled-attempt";
  if (typeof trait === "string") return trait;
  return trait.system?.swid ?? game.swade.util.slugify(trait.name);
}

/** "d8", "d8+1" for a skill item, attribute key or temporary skill. */
export function traitDieLabel(actor, trait) {
  let die = null;
  if (typeof trait === "string") die = actor.system.attributes?.[trait]?.die;
  else die = trait?.system?.die;
  if (!die?.sides) return "";
  const mod = Number(die.modifier) || 0;
  return `d${die.sides}${mod ? (mod > 0 ? `+${mod}` : `${mod}`) : ""}`;
}

export function traitLabel(trait) {
  if (!trait) return game.i18n.localize("SWADE.Unskilled");
  if (typeof trait === "string") return game.i18n.localize(CONFIG.SWADE.attributes[trait].long);
  return trait.name;
}

/** Weapons in hand (off hand or better) plus natural weapons, main hand first. */
export function readiedWeapons(actor) {
  return actor.items
    .filter((i) => i.type === "weapon" && Number(i.system.equipStatus) >= EQUIP.OFF_HAND)
    .sort((a, b) => Number(b.system.equipStatus) - Number(a.system.equipStatus) || a.name.localeCompare(b.name));
}

/** Additional actions of a weapon by type ("trait" or "damage"). */
export function additionalActions(item, type) {
  const add = item.system.actions?.additional ?? {};
  const list=Object.entries(add)
    .filter(([, a]) => a?.type === type)
    .map(([key, a]) => ({ key, ...a }));
  if(type==="trait"&&enchantThrowing(item.actor,item)&&!list.some(a=>/athletics/i.test(a.override||a.name)))list.push({key:"sch-enchanted-throw",type:"trait",name:"Athletics (Throwing)",override:"Athletics",resourcesUsed:0});
  return list;
}

/**
 * Trait used by an additional trait action. The system uses `override || weapon trait`. Several SWPF
 * weapons (Dagger/Knife, Dogslicer) define a throw action named "Athletics" with no override, so the
 * system would roll Fighting for a throw. When the override is empty and the action's name is a trait
 * the actor has, that trait is used instead.
 */
export function actionTraitName(item, action, actor) {
  if (!action) return item.system.actions?.trait;
  if (action.override) return action.override;
  if (action.name && getTrait(action.name, actor)) return action.name;
  return item.system.actions?.trait;
}

/** One modifier as a formula term, as the system's normalizeRollModifiers + modifierReducer write it. */
export function modifierTerm(m) {
  let v = m.value;
  if (typeof v === "number") v = `${v < 0 ? "" : "+"}${v}`;
  else {
    v = String(v).trim();
    if (!/^[@+-]/.test(v)) v = `+${v}`;
  }
  if (v.startsWith("@")) return `+${v}`;
  return `${v}[${m.label ?? ""}]`;
}

let rollContext=null;
let nativeQueue=Promise.resolve();
function nativeJob(fn){
  const job=nativeQueue.catch(()=>{}).then(fn);
  nativeQueue=job.catch(()=>{});
  return job;
}
function sameToken(a,b){return (a?.document??a)?.uuid===(b?.document??b)?.uuid;}
async function withTarget(target,fn){
  if(target===undefined)return fn();
  const previous=[...game.user.targets],wanted=target?.document?.object??target?.object??target??null;
  if((wanted&&previous.length===1&&sameToken(wanted,previous[0]))||(!wanted&&!previous.length))return fn();
  try{
    for(const t of previous)t.setTarget(false,{releaseOthers:false});
    if(wanted)wanted.setTarget(true,{releaseOthers:false});
    return await fn();
  }finally{
    for(const t of [...game.user.targets])t.setTarget(false,{releaseOthers:false});
    for(const t of previous)t.setTarget(true,{releaseOthers:false});
  }
}

/** True for the system's range penalty objects (CONFIG.SWADE.rollModifiers.range), by identity or label. */
function isRangeMod(m) {
  const range = Object.values(CONFIG.SWADE.rollModifiers?.range?.modifiers ?? {});
  if (range.includes(m)||m?.schRange) return true;
  const labels = range.flatMap((r) => [r.label, game.i18n.localize(r.label)]);
  return labels.includes(m?.label);
}

/**
 * Weapon range bands ("12/24/48"). A single number (SWPF bestiary: Webbing "6") is a maximum range with
 * no penalty inside it; SWADE would read it as Short 6, Long 0 and give Extreme Range at any distance.
 */
export function rangeBands(item) {
  const raw = String(item?.system?.range ?? "").trim();
  if (!raw) return null;
  const parts = raw.split("/").map((v) => Number.parseFloat(v)).filter((v) => Number.isFinite(v) && v > 0);
  if (!parts.length) return null;
  if (parts.length === 1) return { short: parts[0], medium: parts[0], long: parts[0] };
  const [short, medium = short, long = medium] = parts;
  return { short, medium, long };
}

/** Native ranged penalty band; distance never invalidates an explicitly chosen target. */
export function rangeBandModifier(distance,bands) {
  if(!bands)return null;
  const rm=CONFIG.SWADE.rollModifiers.range.modifiers;
  return distance>bands.long?rm.extreme:distance>bands.medium?rm.long:distance>bands.short?rm.medium:null;
}

/** Centres of the grid spaces a token occupies (its centre on a gridless scene). */
function spaceCenters(token) {
  const doc = token?.document ?? token;
  const grid = canvas.grid;
  if (!grid.isGridless && typeof doc?.getOccupiedGridSpaceOffsets === "function") {
    const pts = doc.getOccupiedGridSpaceOffsets().map((o) => grid.getCenterPoint(o));
    if (pts.length) return pts;
  }
  const obj = doc?.object ?? token;
  return [obj.center];
}

/**
 * Distance between two tokens in squares (tabletop inches), as Better Rolls measures it: between the
 * closest occupied spaces, along the grid, with elevation. Dividing by the scene's units per square makes
 * a 1 in/square scene and a 5 ft/square premade map read the same (SWPF: one square is 1").
 */
export function distanceInSquares(a, b) {
  const grid = canvas.grid;
  const perSquare = Number(grid.distance) || 1;
  let best = null;
  for (const p of spaceCenters(a)) {
    for (const q of spaceCenters(b)) {
      const d2 = (p.x - q.x) ** 2 + (p.y - q.y) ** 2;
      if (!best || d2 < best.d2) best = { p, q, d2 };
    }
  }
  if (!best) return 0;
  const flat = grid.measurePath([best.p, best.q]).distance / perSquare;
  const elev = Math.abs((Number((a.document ?? a).elevation) || 0) - (Number((b.document ?? b).elevation) || 0)) / perSquare;
  return elev ? Math.hypot(flat, elev) : flat;
}

/**
 * Hook handler (swadeCalculateDefaultAttackMods), for this module's own rolls only:
 * - SWADE 6.0.4 adds range penalties whenever the weapon has a range value, melee included. SWPF melee
 *   weapons can carry one (Cane: range "2"), which gives Extreme Range -8 on a Fighting attack. Melee
 *   attacks get no range penalty, so they are removed.
 * - It also compares the scene's distance in scene units with ranges in inches, so on a 5 ft/square map
 *   every distance reads five times too long. Ranged attacks get the penalty again, counted in squares.
 * - The attacker's chosen cover/illumination is merged with the system's non-stacking ones.
 */
export function onDefaultAttackMods(src, tgt, _skill, item, ranged, melee, additional, best) {
  const ctx=rollContext;
  if(!ctx||ctx.item&&item!==ctx.item&&item?.uuid!==ctx.item?.uuid||ctx.actor&&!(src?.actor??item?.actor)&&!ctx.item)return;
  if(ctx.actor&&(src?.actor??item?.actor)?.uuid&&ctx.actor.uuid!==(src?.actor??item?.actor)?.uuid&&item?.actor?.type!=="vehicle")return;
  const source=ctx.chosen?.source?.document??ctx.chosen?.source??src;
  const target=ctx.hasTarget?(ctx.chosen?.target?.document??ctx.chosen?.target??null):tgt;
  if(!sameToken(source,src)||!sameToken(target,tgt)){
    const native=game.swade.util.getDefaultAttackModifiers(source,target,item,ranged,melee);
    additional.splice(0,additional.length,...native.additionalMods);
    Object.assign(best,native.bestNonStackingMods);
    src=source;tgt=target;
  }
  restoreAttackEffects(src,tgt,item,ranged,melee,additional);
  if(isSpiritualWeapon(item))removeSpiritualPositionMods(additional,tgt?.actor);
  adjustTargetMods(src,tgt,item,ranged,melee,additional,best,ctx.chosen);
}

// Only recalculate alternatives if native SWADE chose prone in scene units
// but the actual tabletop distance does not qualify. Other cover is native.
function coverWithoutProne(tgt,ranged) {
  const covers=CONFIG.SWADE.rollModifiers?.cover?.modifiers??{};
  const candidates=[];
  for(const r of tgt?.regions??[])for(const b of r.behaviors??[])
    if(!b.disabled&&b.type==="attackModifiers"&&covers[b.system?.cover])candidates.push(covers[b.system.cover]);
  const a=tgt?.actor,shield=Math.max(0,...(a?.itemTypes?.shield??[]).filter(i=>i.isReadied).map(i=>Number(i.system.cover)||0));
  if(shield)candidates.push({label:"SWADE.Cover.Shield",value:-shield});
  const dodge=ranged&&a?.getSingleItemBySwid?.("dodge","edge");
  if(dodge)candidates.push({label:dodge.name,value:-2});
  return candidates.sort((a,b)=>Number(a.value)-Number(b.value))[0];
}
function labelIs(m,label){return m?.label===label||m?.label===game.i18n.localize(label);}
export function normalizeTargetCover(src,tgt,ranged,best){
  if(!src||!tgt||!best)return;
  const prone=ranged&&tgt.hasStatusEffect?.("prone")&&distanceInSquares(src,tgt)>=3;
  const label="SWADE.Cover.MediumProne";
  if(!prone&&labelIs(best.bestCover,label))best.bestCover=coverWithoutProne(tgt,ranged);
  if(prone&&(!best.bestCover||Number(best.bestCover.value)>-4))best.bestCover={label,value:-4};
}

// The energy weapon exists independently of the caster's token. Do not use
// that token's position/Scale for the weapon's Gang Up or Scale Difference.
export function removeSpiritualPositionMods(additional,targetActor){
  if(!Array.isArray(additional))return;
  const scale=["SWADE.ScaleDifference",game.i18n.localize("SWADE.ScaleDifference")];
  const gang=["SWADE.GangUp",game.i18n.localize("SWADE.GangUp")];
  const defense=(targetActor?.system?.stats?.globalMods?.gangUpDefend??[]).filter(m=>!m.ignore).map(m=>m.label).join(" + ");
  const defenses=["SWADE.GlobalMod.TargetGangUp",game.i18n.localize("SWADE.GlobalMod.TargetGangUp"),defense].filter(Boolean);
  for(let i=additional.length-1;i>=0;i--){
    if(scale.includes(additional[i]?.label))additional.splice(i,1);
    else if(gang.includes(additional[i]?.label)){
      if(defenses.includes(additional[i+1]?.label))additional.splice(i+1,1);
      additional.splice(i,1);
    }
  }
}

export function adjustTargetMods(src, tgt, item, ranged, melee, additional, best, chosen) {
  normalizeTargetCover(src,tgt,ranged,best);
  if(chosen?.drop){
    const vulnerable=CONFIG.SWADE.rollModifiers?.trait?.modifiers?.targetVulnerable;
    if(vulnerable)for(let i=additional.length-1;i>=0;i--)if(additional[i]===vulnerable||!additional[i].effectID&&labelIs(additional[i],vulnerable.label))additional.splice(i,1);
  }
  if (Array.isArray(additional) && (ranged || melee)) {
    for (let i = additional.length - 1; i >= 0; i--) if (isRangeMod(additional[i])) additional.splice(i, 1);
    // Powers have no range penalties (SWPF bolt; powers state a range, not bands).
    const bands = ranged && item?.type !== "power" ? rangeBands(item) : null;
    if (bands && src && tgt) {
      const d = distanceInSquares(src, tgt);
      const pick = rangeBandModifier(d,bands);
      if (pick) {
        const value=rangePenalty(src?.actor??item?.actor,pick.value);
        if(value)additional.push({label:game.i18n.localize(pick.label)+(value!==pick.value?" (Farsight)":""),value,schRange:true});
        if(value<0&&enchantDistance(src?.actor??item?.actor,item))additional.push({label:"Distance",value:Math.min(1,-value)});
      }
    }
  }
  if(chosen?.objectScale!=null&&src&&tgt&&Array.isArray(additional)) {
    for(let i=additional.length-1;i>=0;i--)if(["SWADE.ScaleDifference",game.i18n.localize("SWADE.ScaleDifference")].includes(additional[i]?.label))additional.splice(i,1);
    const value=chosen.objectScale-Number((src.actor??chosen.actor)?.system?.stats?.scale??0);
    if(value)additional.push({label:"Item Scale",value});
  }
  const invis=invisibilityOffset(src?.actor??item?.actor,tgt?.actor,additional??[]);
  if(invis)additional.push(invis);
  if (!best) return;
  chosen??={};
  const { cover, illumination } = chosen;
  if (cover && (!best.bestCover || Number(cover.value) < Number(best.bestCover.value))) best.bestCover = cover;
  if (illumination && (!best.bestIllumination || Number(illumination.value) < Number(best.bestIllumination.value))) {
    best.bestIllumination = illumination;
  }
  if(best.bestIllumination){const m=illuminationMod(chosen.actor??src?.actor,best.bestIllumination,chosen.source??src,chosen.target??tgt);best.bestIllumination=m.value?m:undefined;}
  if(chosen.offset) {
    const eligible = [...additional.filter(m=>isRangeMod(m)||m?.label==="SWADE.ScaleDifference"||m?.label==="Item Scale"||
      m?.label===game.i18n.localize("SWADE.ScaleDifference")),best.bestCover,chosen.called];
    const offset=Math.min(4,eligible.reduce((n,m)=>n+Math.max(0,-Number(m?.value||0)),0));
    if(offset) additional.push({label:"Aim",value:offset});
  }
}

/**
 * Build and evaluate a trait roll through the system without its dialog.
 * @returns {Promise<{roll, modifiers, skill}|null>}
 */
export async function rollTrait(actor, trait, options, nonStacking = null) {
  const marker = foundry.utils.randomID();
  options = { ...options, suppressChat: true, [`${MODULE_ID}`]: marker };
  let captured = null;
  let capturedSkill = trait;
  const capture = (_actor, t, _roll, modifiers, opts) => {
    if (opts?.[MODULE_ID] === marker) {
      captured = modifiers;
      capturedSkill = t;
    }
  };
  const ids = [
    ["swadePreRollSkill", Hooks.on("swadePreRollSkill", capture)],
    ["swadePreRollAttribute", Hooks.on("swadePreRollAttribute", capture)],
  ];
  let roll;
  try {
    roll=await nativeJob(async()=>{
      const c=options.schContext;
      rollContext={actor,item:options.item,hasTarget:!!c&&Object.hasOwn(c,"target"),chosen:{actor,source:c?.source,target:c?.target,...nonStacking,drop:nonStacking?.drop??c?.drop}};
      try {
        if(typeof trait==="string")return await actor.rollAttribute(trait,options);
        return await actor.rollSkill(trait?.id??null,options);
      } finally {rollContext=null;}
    });
  } finally {for(const [h,id] of ids)Hooks.off(h,id);}
  if (!roll) return null;
  // The suppressChat path adds every modifier to the formula, including conditional effects that the
  // roll dialog leaves unticked (ignore: true). Apply selected conditional and situational choices. The roll is
  // built fresh from its formula (the system's own reroll path) so no unevaluated term is carried over.
  const active = magusRollMods(actor,trait,applyEdgeMods(actor, trait, captured ?? [], options.schContext, options.schEdges),options.schContext).filter((m) => m.value !== undefined && m.value !== null && m.value !== 0 && m.value !== "");
  const TraitRoll = rollClass("TraitRoll");
  const modFormula = active.map((m) => modifierTerm(m)).join("");
  const pool = roll.terms[0];
  const baseFormula = pool instanceof foundry.dice.terms.PoolTerm ? pool.formula : roll.formula;
  const options2 = { ...roll.options };
  delete options2.modifiers;
  roll = new TraitRoll(baseFormula + modFormula, actor.getRollData(false), options2);
  restoreWildDie(roll);
  // Mirror SWADE RollDialog's Group Roll button for Extras.
  if(options.groupRoll && !actor.isWildcard) {
    const term=roll.terms[0];
    const wild=TraitRoll.fromTerms([new game.swade.dice.WildDie()]);
    term.rolls.push(wild);
    term.terms.push(wild.formula);
    roll=TraitRoll.fromTerms(roll.terms,roll.options);
    roll.groupRoll=true;
  }
  const modifiers = recordModifiers(active);
  roll.modifiers = modifiers;
  await roll.evaluate();
  if (!rollIsSound(roll)) return null;
  // The system fires these after its dialog resolves; fire them here so listeners still see the roll.
  if (typeof trait === "string") Hooks.callAll("swadeRollAttribute", actor, trait, roll, modifiers, options);
  else Hooks.callAll("swadeRollSkill", actor, capturedSkill, roll, modifiers, options);
  await consumeArcaneAccuracy(actor,capturedSkill);
  return { roll, modifiers, skill: capturedSkill };
}

/**
 * The modifiers a trait roll would carry right now, without rolling: the system builds the roll,
 * our pre-roll hook (registered last) copies its modifiers and cancels it. Conditional ones the
 * roll dialog leaves unticked are exposed as optional chips.
 */
export async function previewModifiers(actor, trait, options = {}) {
  if (!actor) return [];
  const marker = foundry.utils.randomID();
  const key = MODULE_ID + "Preview";
  const opts = { ...options, additionalMods: (options.additionalMods ?? []).map((m) => ({ ...m })), suppressChat: true, [key]: marker };
  let captured = null;
  const capture = (_a, _t, _r, modifiers, o) => {
    if (o?.[key] !== marker) return;
    captured = (modifiers ?? []).map((m) => ({ ...m }));
    return false;
  };
  const ids = [["swadePreRollSkill", Hooks.on("swadePreRollSkill", capture)], ["swadePreRollAttribute", Hooks.on("swadePreRollAttribute", capture)]];
  try {
    await nativeJob(async()=>{
      const c=opts.schContext;rollContext={actor,item:opts.item,hasTarget:!!c&&Object.hasOwn(c,"target"),chosen:{actor,source:c?.source,target:c?.target,drop:c?.drop}};
      try{
        if(typeof trait==="string")await actor.rollAttribute(trait,opts);
        else await actor.rollSkill(trait?.id??null,opts);
      }finally{rollContext=null;}
    });
  } catch(err){console.debug("SWADE Action Bar | modifier preview",err);}
  finally{for(const [h,id] of ids)Hooks.off(h,id);}
  return magusRollMods(actor,trait,previewEdgeMods(actor,trait,captured??[],options.schContext),options.schContext).filter(m=>m.value!==undefined&&m.value!==null&&m.value!==0&&m.value!=="");
}

/**
 * Build and evaluate a damage roll through item.rollDamage without its dialog.
 * AP and Heavy Weapon are worked out the same way item.rollDamage does before it opens the dialog.
 */
export async function rollDamage(item, opts) {
  const marker = foundry.utils.randomID();
  const options = { ...opts, suppressChat: true, [MODULE_ID]: marker };
  let captured = null;
  let base = null;
  const id = Hooks.on("swadeRollDamage", (_a, it, r, modifiers, o) => {
    if (o?.[MODULE_ID] !== marker) return;
    captured = modifiers;
    base = r;
  });
  let roll;
  try {
    roll=await nativeJob(()=>withTarget(opts.schContext&&Object.hasOwn(opts.schContext,"target")?opts.schContext.target:undefined,()=>item.rollDamage(options)));
  } finally {
    Hooks.off("swadeRollDamage", id);
  }
  if (!roll) return null;
  // As for Trait rolls: respect the selected conditional and situational modifiers.
  const context=opts.schContext??{};
  // On subsequent turns, do not reapply the casting roll's raise, fresh Joker,
  // Conviction, or contextual damage Edges. Prepared damage/targetDamage/AP remain native.
  const source=(captured??[]).filter(m=>!context.ongoing||!["SWADE.Conv","SWADE.Joker"].some(key=>labelIs(m,key)));
  const active = applyEdgeMods(item.actor, opts.schTrait, source, context, opts.schEdges, true).filter((m) => m.value !== undefined && m.value !== null && m.value !== 0 && m.value !== "");
  if (base) {
    const DamageRoll = rollClass("DamageRoll");
    const modFormula = active.map((m) => modifierTerm(m)).join("");
    roll = new DamageRoll(base.formula + modFormula, item.getRollData(), { acing: opts.schNoAces?false:base.options?.acing ?? true });
  }
  if(opts.schNoAces)roll.acing=false;
  const baseAP = Number(opts.ap ?? item.system.ap ?? 0) || 0;
  let ap = baseAP;
  const apMods = recordModifiers(item.actor?.system?.stats?.globalMods?.ap ?? []);
  for (const e of apMods) ap += Number(e.value) || 0;
  roll.ap = ap;
  roll.isHeavyWeapon = !!(item.system.isHeavyWeapon || opts.isHeavyWeapon);
  const modifiers = recordModifiers(active);
  roll.modifiers = modifiers;
  await roll.evaluate();
  if (!rollIsSound(roll)) return null;
  return { roll, modifiers, apEvidence:{base:baseAP,mods:apMods} };
}

/** As TraitRoll#clone: a wild die that came back as a plain Die (by its flavor) becomes a WildDie again. */
function restoreWildDie(roll) {
  const pool = roll.terms[0];
  if (!(pool instanceof foundry.dice.terms.PoolTerm)) return;
  const WildDie = game.swade.dice.WildDie;
  const label = game.i18n.localize("SWADE.WildDie");
  for (const r of pool.rolls) {
    r.terms.forEach((t, i, terms) => {
      if (t instanceof foundry.dice.terms.Die && !(t instanceof WildDie) && t.flavor === label) terms[i] = new WildDie({ faces: t.faces });
    });
  }
}

/** Every die rolled and the total is a number; otherwise log the roll so it can be reported. */
function rollIsSound(roll) {
  const pool = roll.terms[0];
  const poolOk = !(pool instanceof foundry.dice.terms.PoolTerm) || (pool._evaluated && pool.rolls.every((r) => r._evaluated));
  if (roll._evaluated && poolOk && Number.isFinite(roll.total)) return true;
  console.error(`${MODULE_ID} | roll did not evaluate`, roll, roll.toJSON?.());
  ui.notifications.error("SWADE Action Bar: a roll did not evaluate. Nothing was posted. Please send the F12 console output.");
  return false;
}

/** Sum of the modifier terms after the trait pool, read from the terms as the system's card does. */
function modifierTotal(roll) {
  let sum = 0;
  let sign = 1;
  for (const t of roll.terms.slice(1)) {
    if (t instanceof foundry.dice.terms.OperatorTerm) {
      sign = t.operator === "-" ? -1 : 1;
      continue;
    }
    const v = Number(t.total);
    if (Number.isFinite(v)) sum += sign * v;
    sign = 1;
  }
  return sum;
}

/** A SWADE trait roll when the opposing creature has no actor/token. The GM
 * supplies the die, optional Wild Die, and labelled modifiers; no document is
 * created. Use the same native PoolTerm/TraitRoll as rollAttribute. */
export async function rollManualTrait({sides,wild=false,mods=[],label="Trait"}) {
  if(![4,6,8,10,12].includes(sides))throw Error("Choose a Trait die from d4 to d12.");
  const {Die,PoolTerm,OperatorTerm,NumericTerm}=foundry.dice.terms;
  const rolls=[Roll.fromTerms([new Die({number:1,faces:sides,modifiers:["x"],options:{flavor:label}})])];
  if(wild)rolls.push(Roll.fromTerms([new game.swade.dice.WildDie({faces:6})]));
  const pool=PoolTerm.fromRolls(rolls);
  pool.modifiers.push("kh");
  const terms=[pool];
  for(const m of mods){
    if(!Number.isSafeInteger(m.value))throw Error("The modifier must be a whole number.");
    if(m.value)terms.push(new OperatorTerm({operator:m.value<0?"-":"+"}),new NumericTerm({number:Math.abs(m.value),options:{flavor:m.label}}));
  }
  const roll=rollClass("TraitRoll").fromTerms(terms);
  roll.modifiers=recordModifiers(mods);
  await roll.evaluate();
  if(!rollIsSound(roll))throw Error("The manual Trait roll did not evaluate.");
  return roll;
}

/**
 * Per-die results of an evaluated trait roll: the die's own total plus the shared modifiers, with the
 * die size and each rolled face (aces shown separately) for the card.
 */
export function traitDice(roll) {
  const pool = roll.terms[0];
  if (!(pool instanceof foundry.dice.terms.PoolTerm)) {
    return [{ result: roll.total, discarded: false, wild: false, die: roll.total, sides: null, faces: [], label: "" }];
  }
  const modTotal = modifierTotal(roll);
  const WildDie = game.swade.dice.WildDie;
  return pool.rolls.map((r, i) => {
    const term = r.dice?.[0] ?? r.terms?.[0];
    const wild = term instanceof WildDie;
    const faces = (term?.results ?? []).filter((x) => x.active !== false).map((x) => x.result);
    const die = Number(pool.results[i]?.result ?? r.total);
    return {
      die,
      result: die + modTotal,
      discarded: !!(pool.results[i]?.discarded || pool.results[i]?.active === false),
      wild,
      sides: term?.faces ?? null,
      faces,
      label: wild ? game.i18n.localize("SWADE.WildDie") : (term?.flavor || ""),
    };
  });
}

/** Dice of an evaluated damage roll for the card: label, die size and each rolled face. */
export function rollParts(roll, fallbackLabel = "") {
  return (roll.dice ?? []).map(t => dieEvidence(t, fallbackLabel));
}

/** Serializable evidence from the evaluated roll, never a new roll. Include inactive/rerolled faces. */
function dieEvidence(t, fallbackLabel = "", discarded = false) {
  return { label: t.flavor || t.options?.flavor || fallbackLabel, sides: t.faces,
    faces: (t.results ?? []).filter(x => x.active !== false).map(x => x.result),
    results: (t.results ?? []).map(x => ({ value: x.result, discarded: x.active === false || !!x.discarded || !!x.rerolled, exploded: !!x.exploded })),
    total: t.total, discarded };
}
export function rollEvidence(roll) {
  if (!roll) return null;
  const dice = [], seen = new Set();
  const add = (t, dropped = false) => {
    if (!t || seen.has(t) || !Array.isArray(t.results) || !Number.isFinite(t.faces)) return;
    seen.add(t); dice.push(dieEvidence(t, t.constructor?.name==="WildDie"?"Wild":"", dropped));
  };
  const walk = (r, dropped = false) => {
    for (const t of r.terms ?? []) {
      if (Array.isArray(t.rolls)) t.rolls.forEach((sub, i) => walk(sub, dropped || !!t.results?.[i]?.discarded || t.results?.[i]?.active === false));
      else if (t.roll) walk(t.roll, dropped);
      else add(t, dropped);
    }
    for (const d of r.dice ?? []) add(d, dropped);
  };
  walk(roll);
  // Labelled terms show the evaluated contribution of a formula modifier as well as its formula.
  const terms = [];
  let op = "+";
  for (const t of roll.terms ?? []) {
    if (t.operator) { op = t.operator; continue; }
    const label = t.flavor || t.options?.flavor;
    if (label && Number.isFinite(t.total)) terms.push({ label, operator: op, value: t.total, formula: t.formula, isDie: seen.has(t) });
    op = "+";
  }
  return { formula: roll.formula, total: roll.total, dice, terms };
}
export function recordModifiers(mods = []) {
  return (mods ?? []).map(modifierRecord);
}

/** A read-only compact copy of an earlier roll; don't nest the same reroll history repeatedly. */
export function rollSnapshot(r) {
  const {dice, parts, mods, modifiers, evidence, confirm, crit, critfail, total, formula, label, extras, versus, ap, apEvidence, formulaNote, heavy, targets, assignments, tn, tnLabel, objectHardness, breakThings} = r;
  return {dice, parts, mods, modifiers, evidence, confirm, crit, critfail, total, formula, label, extras, versus, ap, apEvidence, formulaNote, heavy, targets, assignments, tn, tnLabel, objectHardness, breakThings};
}

/** Archive damage discarded when the attack result/assignment changes. */
export function archiveHits(card, replacement = []) {
  const keep = new Set(replacement.map(h => h.damage?.inspirationId ?? h.damage?.roll).filter(Boolean));
  for (const h of card.hits ?? []) {
    if (!h.damage || h.fixed || keep.has(h.damage.inspirationId ?? h.damage.roll)) continue;
    (card.discardedDamage ??= []).push({ ...rollSnapshot(h.damage), pastRolls: h.damage.pastRolls,
      label: "Damage · " + ((h.target ?? card.target)?.name ?? card.itemName) });
  }

}

/** Extras: a critical failure on a single trait die needs a d6 confirmation (SWADE TraitRoll.confirmCritfail). */
export async function confirmExtraCritfail(roll) {
  const pool = roll.terms[0];
  const traitDice = pool?.dice?.length ?? 1;
  if (traitDice > 1) return { critfail: true, confirm: null };
  const SwadeRoll = rollClass("SwadeRoll");
  const label = game.i18n.localize("SWADE.Rolls.Critfail.ConfirmDie");
  const confirm = await new SwadeRoll(`1d6[${label}]`, {}, { critfailConfirmationRoll: true }).evaluate();
  return { critfail: confirm.total === 1, confirm };
}

/** The plain unarmed attack item (SWPF gear "Unarmed", swid "unarmed"). Monk strikes and natural weapons count as weapons. */
export function isUnarmedItem(item) {
  return item?.system?.swid === "unarmed";
}

/**
 * True when the actor has a readied weapon or shield, natural weapons included (SWPF Natural Weapons:
 * "Unarmed Defender ... gain no advantage against them"). Martial Artist: never considered unarmed.
 */
export function isArmed(actor) {
  if (hasEdge(actor, "martial-artist")) return true;
  return actor.items.some(
    (i) => (i.type === "weapon" || i.type === "shield") && !isUnarmedItem(i) && Number(i.system.equipStatus) >= EQUIP.OFF_HAND,
  );
}

export function hasEdge(actor, swid) {
  return !!ruleItem(actor,swid,{types:["edge","ability"]});
}

/** Armor info needed by rules.defenseAt for a hit location. */
export function defenseInfo(actor, location) {
  const t = actor.system.stats?.toughness ?? {};
  const hasArmorItems = actor.itemTypes?.armor?.some((a) => Number(a.system.equipStatus) >= EQUIP.EQUIPPED) ?? false;
  let locArmor = 0;
  if (hasArmorItems && location && location !== "torso" && location !== "face") {
    if (location === "limb") locArmor = Math.min(actor.calcArmor("arms"), actor.calcArmor("legs"));
    else if (location === "hand") locArmor = actor.calcArmor("arms");
    else locArmor = actor.calcArmor(location);
  }
  return { toughness: t.value, armor: t.armor, hasArmorItems, locArmor };
}

/** Heavy Armor at a location (same test as Better Rolls 2: equipped armor flagged heavy covering that location). */
export function heavyArmorAt(actor, location = "torso") {
  const loc = location === "limb" ? "arms" : location === "hand" ? "arms" : location === "face" ? null : location || "torso";
  if (!loc) return false;
  return actor.itemTypes?.armor?.some(
    (a) => a.system.isHeavyArmor && a.system.locations?.[loc] && Number(a.system.equipStatus) >= EQUIP.EQUIPPED,
  ) ?? false;
}

/** One authoritative defense snapshot, recomputed at Apply, not copied from the old preview. */
export function resolveDefense(actor,{location="torso",target=null,damage,ap,heavy,excludeLeadership=false}={}){
  const def=defenseAt(defenseInfo(actor,location),location);
  const leadership=excludeLeadership?null:leadershipBonus(actor,"hold-the-line",target);
  if(leadership)def.toughness+=leadership.value;
  const result=damageResult({damage,...def,ap,isShaken:!!actor.system.status?.isShaken,hardy:!!actor.getFlag?.("swade","hardy"),
    heavyArmor:heavyArmorAt(actor,location),heavyWeapon:heavy,woundCap:!!game.settings.get("swade","woundCap")});
  return {def,result,leadership,location};
}

/** Dice So Nice, if installed: show a roll and wait for it (bounded) so results aren't spoiled. */
export async function show3d(roll, chatData = {}) {
  if (!game.dice3d || !roll) return;
  const whisper = chatData.whisper?.length ? chatData.whisper : null;
  const p = game.dice3d.showForRoll(roll, game.user, true, whisper, !!chatData.blind);
  await Promise.race([p, new Promise((r) => setTimeout(r, 8000))]);
}

// rollSkill already included attacker effects. Resolve the target side of
// the same SWADE 6.0.4 helper after the player has assigned a retained die.
export function assignedModifiers(ctx,target,chosen){return nativeJob(()=>assignedModifiersInternal(ctx,target,chosen));}
async function assignedModifiersInternal(ctx, target, chosen) {
  const src = ctx.token.document, tgt = target.document;
  const melee = ctx.swid === "fighting", ranged = !melee;
  const defaults = t => game.swade.util.getDefaultAttackModifiers(src, t, ctx.item, ranged, melee);
  const { additionalMods, bestNonStackingMods: best } = defaults(tgt);
  restoreAttackEffects(src,tgt,ctx.item,ranged,melee,additionalMods);
  // rollSkill adds the attacker's attack modifiers for weapons only, so a power keeps them here.
  const shared = ctx.item?.type === "power" ? [] : defaults(null).additionalMods;
  restoreAttackEffects(src,null,ctx.item,ranged,melee,shared);
  for (const m of shared) {
    const i = additionalMods.findIndex(x => m.edgeKey?x.edgeKey===m.edgeKey:x.label===m.label&&x.value===m.value);
    if (i >= 0) additionalMods.splice(i, 1);
  }
  // Native helper result retains zone cover/illumination. The same normalizer
  // used by single attacks applies the HUD selections and square correction.
  Hooks.call("swadeCalculateDefaultAttackMods",src,tgt,ctx.trait,ctx.item,ranged,melee,additionalMods,best,best);
  if(isSpiritualWeapon(ctx.item))removeSpiritualPositionMods(additionalMods,tgt.actor);
  adjustTargetMods(src,tgt,ctx.item,ranged,melee,additionalMods,best,{...chosen,actor:ctx.actor,source:ctx.token,target,drop:ctx.chips.has("drop")});
  const out = [];
  for (const m of [...additionalMods, ...Object.values(best)]) {
    if (!m || (m.ignore&&!selected(m,ctx.edgeChoices)) || !m.value) continue;
    const rolled = Number.isFinite(Number(m.value)) ? null : await new (rollClass("SwadeRoll"))(String(m.value),ctx.actor.getRollData(false)).evaluate();
    const value = rolled ? rolled.total : Number(m.value);
    out.push({...modifierRecord(m),label:game.i18n.localize(m.label),value,...(rolled?{evidence:rollEvidence(rolled)}:{})});
  }
  return out;
}
