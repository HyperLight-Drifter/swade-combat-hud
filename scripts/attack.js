import {traitOutcome} from "./roll-results.js";
import {enchantBane} from "./magus.js";
import {itemTraitModifiers,itemDamageModifiers} from "./weapon-mods.js";
// Resolving an attack: one trait roll through the system, damage per hit, one chat card.
// Mirrors SWADE's ItemChatCardHelper.handleFormulaAction / handleAdditionalActions / handleDamageAction,
// minus the dialogs.
import {leadershipBonus} from "./leadership.js";
import { CHIPS, chipMod, disarmObjectScale, normalizeDisarm } from "./config.js";
import {
  additionalActions, actionTraitName, confirmExtraCritfail, resolveDefense, getTrait, hasEdge, isArmed, isUnarmedItem,
  rollDamage, rollTrait, show3d, traitDice, traitDieLabel, traitLabel, traitSwid, rangeBands, distanceInSquares,
} from "./swade.js";
import { isImprovised, isTemporary, isSpiritualWeapon } from "./improvised.js";
import {
  capDamageFormula, damageResult, defenseAt, isAdjacent, judgeDice, minStrAttackPenalty, outcomeText, isBreakThings,
} from "./rules.js";
import { consumeSupport } from "./extras.js";
import { runningValue } from "./state.js";
import { modeData, postAttackCard } from "./card.js";
import { powerDamageMods } from "./powers.js";

/** Everything perform() needs, gathered from the bar state. */
export function buildAttackContext({ actor, token, item, actionKey, damageKey, chips }) {
  const trActions = additionalActions(item, "trait");
  const dmgActions = additionalActions(item, "damage");
  const action = actionKey && actionKey !== "formula" ? trActions.find((a) => a.key === actionKey) : null;
  const dmgAction = damageKey && damageKey !== "damage" ? dmgActions.find((a) => a.key === damageKey) : null;
  const traitName = actionTraitName(item, action, actor);
  const trait = getTrait(traitName, actor);
  const swid = traitSwid(trait);
  const spiritualWeapon=isSpiritualWeapon(item);
  const thrown = !spiritualWeapon&&(swid === "athletics" || /^athletics\b/i.test(String(traitName ?? "")));
  const selected=new Set(chips);
  if(spiritualWeapon){selected.delete("wild");selected.delete("touch");}
  return { actor, token, item: spiritualWeapon?item:attackItem(item, swid, thrown), action, dmgAction, trait, swid, thrown, spiritualWeapon, chips:selected };
}

// SWADE decides melee or ranged from the item's range type, not from the skill. Two SWPF cases go wrong:
// - Thrown with Athletics, melee-type items (Dagger/Knife, Short Spear, improvised weapons) roll as melee
//   attacks with no range penalty. SWPF Gear lists them as ranged weapons when thrown.
// - Fighting with ranged-type items (Axe, Hand; Short Spear/Javelin; Trident) roll as ranged attacks
//   (ranged-only modifiers, no Gang Up).
// The roll gets a copy marked melee-and-ranged ("mixed"), so the system follows the skill: Fighting is melee,
// anything else is ranged. Throws use the item's range, else the SWPF Gear ranged weapons table.
const THROW_RANGES = { daggerknife: "3/6/12", "daggerknife-masterwork": "3/6/12", dogslicer: "3/6/12", "spear-short": "4/8/16" };
function attackItem(item, swid, thrown) {
  if (item.type !== "weapon") return item;
  const type = Number(item.system.rangeType);
  const copy = (changes) => item.clone(changes, { keepId: true, parent: item.parent });
  if (swid === "fighting" && type === 1) return copy({ "system.rangeType": 2 });
  if (!thrown) return item;
  const own = String(item.system.range ?? "");
  let range = own.includes("/") ? own : THROW_RANGES[item.system.swid];
  const brute=!!item.actor&&hasEdge(item.actor,"brute");
  if(brute&&range) {
    const short=Number(range.split("/")[0])+1;
    if(Number.isFinite(short))range=[short,short*2,short*4].join("/");
  }
  return range && (type===0||brute) ? copy({ "system.rangeType": 2, "system.range": range }) : item;
}

/** A throw past Long Range is not allowed (no Extreme Range for thrown weapons). Returns a warning or "". */
export function throwTooFar(ctx, target) {
  if (!ctx.thrown || !target || !ctx.token) return "";
  const long = rangeBands(ctx.item)?.long;
  if (!long) return "";
  const d = distanceInSquares(ctx.token.document, target.document);
  return d > long + 0.001 ? `${target.name} is ${Math.round(d)}" away, beyond Long Range (${long}") for a throw.` : "";
}

function strengthSides(actor) {
  return Number(actor.system.attributes?.strength?.die?.sides) || 4;
}

/** Attack modifiers chosen on the bar plus the automatic ones this module adds. */
export function attackModifiers(ctx, target) {
  const { actor, item, action, chips, swid } = ctx;
  const mods = [];
  // As the system's handlers do before rolling:
  if (action?.modifier) mods.push({ label: action.name, value: action.modifier });
  mods.push(...itemTraitModifiers(item));
  if(ctx.flat) mods.push({label:"Modifier",value:ctx.flat});
  if(ctx.support) mods.push({label:"Support",value:ctx.support.value});

  let cover = null;
  let illumination = null;
  for (const id of chips) {
    const def = CHIPS[id];
    if (!def?.attack) continue;
    let m = chipMod(def.attack);
    if (id === "ran") m = { ...m, value: runningValue(actor) };
    if (def.nonStacking === "cover") cover = m;
    else if (def.nonStacking === "illumination") illumination = m;
    else mods.push(m);
  }

  // SWPF Gear, Minimum Strength: ranged (not thrown) weapons take -1 per die step.
  if (!ctx.spiritualWeapon&&swid === "shooting") {
    const pen = minStrAttackPenalty(item.system.minStr, strengthSides(actor));
    if (pen) mods.push({ label: game.i18n.localize("SWADE.MinStr"), value: pen });
  }

  // SWPF Improvised Weapons: subtract 2 from attack rolls (not with Improvisational Fighter).
  if (isImprovised(item) && !hasEdge(actor, "improvisational-fighter")) mods.push({ label: "Improvised Weapon", value: -2 });

  // SWPF Unarmed Defender: +2 to a Fighting attack with a weapon against a foe with no weapon or shield.
  // Doesn't stack with The Drop.
  if (!ctx.spiritualWeapon&&swid === "fighting" && target?.actor && !chips.has("drop")) {
    const attackerArmed = !isUnarmedItem(item) || hasEdge(actor, "martial-artist");
    if (attackerArmed && !isArmed(target.actor)) mods.push({ label: "Unarmed Defender", value: 2 });
  }
  return { mods, nonStacking: { actor, source:ctx.token, target, cover, illumination, offset:chips.has("aim4"),objectScale:ctx.disarm?disarmObjectScale(chips):null,called:CHIPS[[...chips].find(id=>CHIPS[id]?.row==="called")]?.attack } };
}

/** Damage modifiers for one hit. */
function damageModifiers(ctx, raise) {
  const { item, chips, dmgAction } = ctx;
  const mods = [];
  if(ctx.flatDamage) mods.push({label:"Modifier",value:ctx.flatDamage});
  mods.push(...itemDamageModifiers(item));
  if (dmgAction?.modifier) mods.push({ label: dmgAction.name, value: dmgAction.modifier });
  for (const id of chips) {
    const def = CHIPS[id];
    if (def?.damage) mods.push(chipMod(def.damage));
  }
  if (raise) {
    const n = Number(item.system.bonusDamageDice) || 1;
    const d = Number(item.system.bonusDamageDie) || 6;
    mods.push({ label: game.i18n.localize("SWADE.BonusDamage"), value: `+${n}d${d}x` });
  }
  return mods;
}

/** Parameters for item.rollDamage. */
function damageOptions(ctx) {
  const { actor, item, dmgAction, swid } = ctx;
  const opts = {};
  if (dmgAction) {
    if (dmgAction.override) opts.dmgOverride = dmgAction.override;
    if (dmgAction.isHeavyWeapon) opts.isHeavyWeapon = true;
    if (dmgAction.ap !== null && dmgAction.ap !== undefined && dmgAction.ap !== "") opts.ap = Number(dmgAction.ap);
    opts.flavour = dmgAction.name;
  }
  const bane=enchantBane(actor,item);
  if(bane&&ctx.edgeChoices?.["magus:bane"]){
    const formula=String(opts.dmgOverride??item.system.damage??"");
    const bumped=formula.replace(/(?<![a-z0-9])([0-9]*)d(4|6|8|10|12)(?![0-9])/i,(match,n,d)=>(n||"")+"d"+(Math.min(12,Number(d)+2))+(Number(d)===12?"+1":""));
    opts.dmgOverride=bumped;opts.ap=Number(opts.ap??item.system.ap??0)+2;opts.schFormulaNote={label:"Bane ("+bane.detail+")",value:formula+" → "+bumped+"; AP +2"};
  }
  // SWPF Gear, Minimum Strength: melee and thrown damage dice can't exceed the Strength die.
  if (!ctx.spiritualWeapon&&(swid === "fighting" || swid === "athletics")) {
    const capped = capDamageFormula(opts.dmgOverride ?? item.system.damage, strengthSides(actor));
    if (capped) { opts.schFormulaNote={label:opts.schFormulaNote?"Bane · Minimum Strength":"Minimum Strength",value:(opts.schFormulaNote?opts.schFormulaNote.value+"; ":"")+(opts.dmgOverride??item.system.damage)+" → "+capped}; opts.dmgOverride = capped; }
  }
  return opts;
}

/** Target number and its label for the card. */
export function targetNumber(ctx, target) {
  if(isBreakThings(ctx))return {tn:2,tnLabel:"TN 2 (stationary object)",inMelee:false};
  const parry = Number(target?.actor?.system?.stats?.parry?.value);
  if (!target?.actor || !Number.isFinite(parry)) return { tn: 4, tnLabel: "TN 4", inMelee: false };
  if(ctx.disarm&&disarmObjectScale(ctx.chips)!=null)return {tn:parry,tnLabel:`Parry ${parry} (held item)`,inMelee:ctx.swid==="fighting"};
  if (ctx.swid === "fighting"||ctx.spiritualWeapon) return { tn: parry, tnLabel: `Parry ${parry}`, inMelee: true };
  // SWPF Situational Rules, Ranged Weapons in Melee: TN is the defender's Parry when adjacent.
  if (ctx.token && isAdjacent(rect(ctx.token), rect(target), canvas.grid.size)) {
    return { tn: parry, tnLabel: `Parry ${parry} (in melee)`, inMelee: true };
  }
  return { tn: 4, tnLabel: "TN 4", inMelee: false };
}

function rect(token) {
  return { x: token.document.x, y: token.document.y, width: token.w, height: token.h };
}

function locationOf(chips) {
  for (const id of chips) if (CHIPS[id]?.location) return CHIPS[id].location;
  return "torso";
}

/** Damage against one target for one hit. */
export async function rollHitDamage(ctx, target, raise) {
  const objectDisarm=!!ctx.disarm&&disarmObjectScale(ctx.chips)!=null;
  const breakThings=isBreakThings(ctx);
  const objectMode=objectDisarm||breakThings;
  const mods = damageModifiers(ctx, raise&&!objectMode);
  const fervor=!ctx.spiritualWeapon&&ctx.swid==="fighting"&&!objectMode?leadershipBonus(ctx.actor,"fervor",ctx.token):null;
  if(fervor&&ctx.edgeChoices?.["leadership:fervor"]!==false)mods.push(fervor);
  if(!objectMode)mods.push(...powerDamageMods(ctx,target));
  const previous=objectMode?[...game.user.targets]:[];
  let res;
  try {
    for(const t of previous)t.setTarget(false,{releaseOthers:false});
    res=await rollDamage(ctx.item,{...damageOptions(ctx),schNoAces:objectMode,additionalMods:mods,schTrait:ctx.trait,schEdges:ctx.edgeChoices,
      schContext:{verb:ctx.power?"power":"attack",item:ctx.item,swid:ctx.swid,target:objectMode?null:target,ignoreArcaneResistance:!!ctx.trueMagus,drop:ctx.chips.has("drop")}});
  } finally {for(const t of previous)t.setTarget(true,{releaseOthers:false});}
  if (!res) return null;
  const { roll, modifiers, apEvidence } = res;
  game.swade.itemChatCardHelper.callActionHook(ctx.actor, ctx.item, ctx.dmgAction?.key ?? "damage", roll);
  return { roll, modifiers, apEvidence, formulaNote:damageOptions(ctx).schFormulaNote, objectDisarm, breakThings, objectHardness:ctx.objectHardness, versus: !objectMode&&target?.actor ? versus(ctx, target.actor, roll.total, roll.ap, roll.isHeavyWeapon,target) : null };
}

/** Damage total against a target's Toughness at the chosen location. Recomputed again on Apply. */
export function versus(ctx, targetActor, total, ap, heavyWeapon, targetToken=null) {
  const location = locationOf(ctx.chips);
  if (targetActor.type === "vehicle") return { text: `${total} dmg`, vehicle: true };
  const {def,result:res,leadership}=resolveDefense(targetActor,{location,target:targetToken,damage:total,ap,heavy:heavyWeapon,excludeLeadership:ctx.excludeLeadership});
  const text = outcomeText(res, {
    isWildcard: targetActor.isWildcard,
    woundsValue: Number(targetActor.system.wounds?.value) || 0,
    woundsMax: Number(targetActor.system.wounds?.max) || 0,
  });
  return { ...res, location, toughness: def.toughness, armor: def.armor, leadership, text };
}

/**
 * Perform the loaded attack.
 * @returns {Promise<boolean|ChatMessage>} Multi-target rolls return the pending card.
 */
export async function performAttack(ctx) {
  const { actor, item, action } = ctx;
  const targets = Array.from(game.user.targets).filter((t) => t.actor);
  const target = ctx.multi||isBreakThings(ctx) ? null : targets[0] ?? null;
  if(ctx.disarm&&!ctx.multi)normalizeDisarm(ctx.chips);
  const tooFar = throwTooFar(ctx, target);
  if (tooFar) {
    ui.notifications.warn(tooFar);
    return false;
  }

  // Ammo, as the system checks it.
  const resources = ctx.multi ? ctx.multi.cost : action ? (action.resourcesUsed ?? 1) : undefined;
  // Powers spend Power Points when they settle (powers.js), never through the system's consume().
  const canExpend = ctx.power || (resources !== undefined ? item.canExpendResources(resources) : item.canExpendResources());
  if (!canExpend) {
    ui.notifications.warn("SWADE.NotEnoughAmmo", { localize: true });
    return false;
  }

  // Wild Attack is the system's status (as the SWPF Wild Attack macro sets it); it adds +2/+2 and Vulnerable.
  if (ctx.chips.has("wild") && !actor.statuses.has("wild-attack")) {
    await actor.toggleStatusEffect("wild-attack", { active: true });
  }

  const { mods, nonStacking } = attackModifiers(ctx, target);
  if (ctx.multi?.penalty) mods.push({ label: "Sweep", value: ctx.multi.penalty });
  if (ctx.powerMods) mods.push(...ctx.powerMods);
  const options = { additionalMods: mods, item, schEdges:ctx.edgeChoices, schContext:{verb:"attack",item,source:ctx.token,target,multi:!!ctx.multi,baseMulti:!!ctx.multi,spellstrike:!!ctx.spellstrike,aim:ctx.chips.has("aim2")||ctx.chips.has("aim4"),drop:ctx.chips.has("drop")} };
  if (action) {
    options.flavour = action.name;
    if (action.dice) options.rof = Number(action.dice);
  }
  if (ctx.multi) options.rof = ctx.multi.count;
  const res = await rollTrait(actor, ctx.trait, options, nonStacking);
  if (!res) return false;
  const { roll, modifiers } = res;
  await consumeSupport(actor,ctx.support);


  // Consume ammo and fire the action hook, as the system's handlers do. Improvised weapons are not stored.
  if (ctx.power || isTemporary(item)) {
    // nothing to consume
  } else if (ctx.multi) {
    if (resources) await item.consume(resources);
  } else if (action) {
    if (item.type === "weapon"&&action.key!=="sch-enchanted-throw") await item.consume(action.resourcesUsed ?? 1);
  } else if (!item.isMeleeWeapon) {
    await item.consume();
  }
  game.swade.itemChatCardHelper.callActionHook(actor, item, action?.key ?? "formula", roll);

  const chatPreview=modeData();
  const outcome=await traitOutcome(actor,roll,chatPreview);
  const {dice,crit:critfail,confirmation:confirm}=outcome;
  const {tn,tnLabel}=targetNumber(ctx,target);
  const judged=judgeDice(dice,tn,critfail);

  if (ctx.multi) {
    return postAttackCard({ ctx, target: null, roll, modifiers, dice, tn: 4, tnLabel: "", critfail, confirm,
      hits: [], chatMode: chatPreview, traitName: traitLabel(res.skill ?? ctx.trait),
      traitDie: traitDieLabel(actor, res.skill ?? ctx.trait) });
  }
  const hits = [];
  if (!ctx.chips.has("touch")) {
    for (const h of judged.hits) {
      const dmg = await rollHitDamage(ctx, target, h.raise);
      if (!dmg) continue;
      await show3d(dmg.roll, chatPreview);
      hits.push({ ...h, damage: dmg });
    }
  } else {
    for (const h of judged.hits) hits.push({ ...h, damage: null });
  }

  return postAttackCard({
    ctx, target, roll, modifiers, dice, tn, tnLabel, critfail, confirm, hits, chatMode: chatPreview,
    traitName: traitLabel(res.skill ?? ctx.trait),
    traitDie: traitDieLabel(actor, res.skill ?? ctx.trait),
  });
}

/** The one damage-only card path used by inventory, abilities, power follow-ups and Deal Damage. */
export async function postDamageOnly({actor,token,item,action,target,flat=0,edgeChoices={},manual=null,power=false}){
  if(!target?.actor&&manual)throw Error("Choose a target token.");
  const {modeData,postAttackCard}=await import("./card.js");
  const mode=modeData();
  const ctx={actor,token,item,action,dmgAction:action,chips:new Set(),flatDamage:flat,edgeChoices,trait:null,nativeDamage:true,power};
  let damage;
  if(manual){
    const {rollClass}=await import("./swade.js");
    const formula=String(manual.formula??"").trim();
    // Dice arithmetic or a fixed total; never evaluate arbitrary item data or JS.
    if(!formula||formula.length>80||!/^[-+0-9dDxX*()/ .]+$/.test(formula)||!/[0-9]/.test(formula))throw Error("Enter a damage total or dice formula.");
    const roll=new (rollClass("DamageRoll"))(formula,actor.getRollData(false),{acing:true});
    await roll.evaluate();
    if(!Number.isFinite(roll.total))throw Error("Invalid damage total.");
    roll.ap=Number(manual.ap)||0;roll.isHeavyWeapon=!!manual.heavy;roll.modifiers=[];
    damage={roll,modifiers:[],versus:versus(ctx,target.actor,roll.total,roll.ap,roll.isHeavyWeapon,target)};
  }else damage=await rollHitDamage(ctx,target,false);
  if(!damage)throw Error("Damage roll cancelled.");
  await show3d(damage.roll,mode);
  return postAttackCard({ctx,target,roll:null,modifiers:[],dice:[],tn:4,tnLabel:"",critfail:false,confirm:null,
    hits:[{index:0,result:null,raise:false,damage}],traitName:"Damage",chatMode:mode});
}
