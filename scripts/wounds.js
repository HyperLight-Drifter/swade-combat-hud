import {traitOutcome} from "./roll-results.js";
import {payer,spendBennyFor} from "./resources.js";
export {payer} from "./resources.js";
import {leadershipBonus} from "./leadership.js";
import {validFlat} from "./rollui.js";
import { MODULE_ID } from "./config.js";
import { damageResult, defenseAt } from "./rules.js";
import { confirmExtraCritfail, resolveDefense, rollTrait, show3d, traitDice, rollEvidence } from "./swade.js";
import { clearDefeat, ensureStatus, markDefeated, removeStatus } from "./status.js";

const setting = key => game.settings.get("swade", key);
const count = n => n + (n === 1 ? " Wound" : " Wounds");
const down = actor => !!actor.system.status.isIncapacitated;
const shaken = actor => !!actor.system.status.isShaken;
const value = actor => Number(actor.system.wounds.value);
const maximum = actor => Number(actor.system.wounds.max);
export const hitIsCurrent = (actor, state) => actor.getFlag(MODULE_ID, "lastHit") === state.id &&
  value(actor) === state.after && down(actor) === state.down &&
  shaken(actor) === state.shaken && maximum(actor) === state.max &&
  actor.statuses.has(CONFIG.specialStatusEffects.DEFEATED) === state.dead;

function remember(actor, s) {
  s.after = value(actor);
  s.shaken = shaken(actor);
  s.down = down(actor);
  s.dead = actor.statuses.has(CONFIG.specialStatusEffects.DEFEATED);
}
function report(actor, s, correction = false) {
  const ctx = s.context;
  ctx.status = s.remaining ? 2 : 0;
  Object.assign(ctx.wounds, { applied: s.remaining, taken: s.remaining, soaked: s.inflicted - s.remaining });
  if (correction) ctx[MODULE_ID] = { correction: true, id: s.id };
  Hooks.call("swadeTakeDamage", actor, ctx);
}

// Recompute from the original uncapped damage in wounds, never from a capped sheet value.
async function reconcile(actor, h, s) {
  s.max = maximum(actor);
  const total = s.before + s.remaining;
  const over = total > s.max;
  await actor.update({ "system.wounds.value": Math.min(total, s.max), ["flags." + MODULE_ID + ".lastHit"]: s.id });
  if (!over && !s.alreadyDown) {
    if (!actor.isWildcard && actor.statuses.has(CONFIG.specialStatusEffects.DEFEATED)) await clearDefeat(actor);
    if (actor.isWildcard && down(actor)) await removeStatus(actor, "incapacitated");
  }
  if (over) {
    if (actor.isWildcard) await ensureStatus(actor, "incapacitated", { overlay: true });
    else if (!actor.statuses.has(CONFIG.specialStatusEffects.DEFEATED)) await markDefeated(actor);
    if (shaken(actor)) await actor.toggleActiveEffect("shaken", { active: false });
  } else if (s.remaining) {
    if (!shaken(actor)) await ensureStatus(actor, "shaken");
  } else if (shaken(actor)) await actor.toggleActiveEffect("shaken", { active: false });
  remember(actor, s);
  h.down = !actor.isWildcard && over ? "defeated" : null;
  h.applied = over ? (actor.isWildcard ? "Incapacitated" : "Defeated") : s.remaining ? count(s.remaining) : "All soaked";
}

export async function applyHit(card, index) {
  const h = card.hits[index];
  const target = h?.target ?? card.target;
  if (!h?.damage || h.applied || h.damage.objectDisarm || h.damage.versus?.vehicle || !target) return;
  const actor = fromUuidSync(target.tokenUuid)?.actor;
  if (!actor || !game.user.isGM) return;
  if (actor.isWildcard && down(actor)) throw Error("Resolve the existing Incapacitation before applying another hit.");
  const { total, ap, heavy } = h.damage;
  const location = h.damage.versus?.location ?? "torso";
  // Fixed results of a power (Banish, Destroy Undead): Wounds or Shaken as stated, no damage roll.
  const snapshot=h.damage.fixed?{def:{toughness:null},leadership:null,result:{wounds:h.damage.wounds,status:h.damage.wounds?2:1}}:
    resolveDefense(actor,{location,target:fromUuidSync(target.tokenUuid)?.object,damage:total,ap,heavy,excludeLeadership:h.damage.leadershipDisabled});
  const {def,leadership,result:res}=snapshot;
  const ctx = { isHeavyWeapon: heavy, status: 0, wounds: { applied: 0, taken: 0, soaked: 0 }, damage: { total, ap } };
  if (res.doubleShaken) ctx.doubleShaken = true;
  if (Hooks.call("swadePreCalcWounds", actor, ctx, res.wounds, res.status) === false) return;
  if (!h.damage.fixed) h.appliedDefense={...res,toughness:def.toughness,armor:def.armor,location,leadership,
    text:res.wounds?count(res.wounds):res.status?"Shaken":"no effect"};
  if (!res.wounds) {
    if (res.status && !shaken(actor)) await ensureStatus(actor, "shaken");
    h.applied = res.status ? "Shaken" : "no effect";
    ctx.status = res.status;
    Hooks.call("swadeTakeDamage", actor, ctx);
    return;
  }
  const s = h.wound = {
    id: foundry.utils.randomID(), before: value(actor), max: maximum(actor), alreadyDown: down(actor),
    toughness:def.toughness, inflicted: res.wounds, remaining: res.wounds, context: ctx, soaks: [], injuries: []
  };
  await reconcile(actor, h, s);
  report(actor, s);
}

// Match getTraitRollModifiers, including combined Wound/Fatigue mitigation.
// Soak ignores just this hit. Injury uses the actor's current penalties.
export function penaltyOffset(actor, before) {
  const ignored = Number(actor.system.wounds.ignored) || 0;
  const fatigue = actor.calcFatiguePenalties();
  const numb = Number(actor.system.woundsOrFatigue?.ignored) || 0;
  const penalty = w => Math.min(0, -Math.max(0, Math.min(3, w - ignored)) + fatigue + numb);
  return Math.max(0, penalty(before) - penalty(value(actor)));
}

/** The card's own modifiers on a Soak or Injury Vigor roll (the system adds Wounds and the rest). */
export function vigorMods(actor, s, type) {
  if (type !== "Soak") return [];
  const mods = [{ label: "Soak", value: actor.system.attributes.vigor.soakBonus },
    { label: "Ignore new Wounds", value: penaltyOffset(actor, s.before) }];
  if (setting("unarmoredHero") && actor.isUnarmored) mods.push({ label: "Unarmored Hero", value: 2 });
  return mods;
}

async function vigor(actor, s, type, message, flat, free=false,edgeChoices={}) {
  const attempts = type === "Soak" ? s.soaks : s.injuries;
  // A free reroll needs a roll to reroll; the first Soak always costs a Benny.
  if (free && !attempts.length) throw Error("A free reroll needs an earlier roll.");
  const paid = !free && (type === "Soak" || attempts.length > 0);
  const source = paid && payer(actor);
  if (paid && !source) throw Error("No Benny available.");
  const mods = [];
  if(flat) mods.push({label:"Modifier",value:validFlat(flat)});
  mods.push(...vigorMods(actor, s, type));
  if (paid && attempts.length) mods.push(...(actor.system.stats.globalMods.bennyTrait ?? []));
  const result = await rollTrait(actor, "vigor", { additionalMods: mods, flavour: type, title: type, isRerollable: false, schEdges:{...(attempts.at(-1)?.edgeChoices??{}),...edgeChoices} });
  if (!result) return false;
  if (paid && !await spendBennyFor(actor)) throw Error("Could not spend Benny.");
  const { roll, modifiers } = result;
  const {dice,crit,confirm,total}=await traitOutcome(actor,roll,message);
  attempts.push({ total, crit, dice, modifiers, confirm, evidence:rollEvidence(roll), edgeChoices:{...(attempts.at(-1)?.edgeChoices??{}),...edgeChoices},free: free || undefined });
  return true;
}
export function best(attempts) {
  if (attempts.at(-1)?.crit) return -1;
  return Math.max(0, ...attempts.filter(a => !a.crit).map(a => Math.floor(a.total / 4)));
}

export function actions(actor, h) {
  const s = h.wound;
  if (!s || s.finished || !s.remaining || s.alreadyDown) return [];
  const out = [];
  if (!h.noSoak && !s.started && !s.injuries.length && (!s.soaks.at(-1)?.crit || setting("dumbLuck"))) out.push("soak");
  if (actor.isWildcard && s.down) {
    if (s.injuries.length) {
      if (!s.injuries.at(-1).crit || setting("dumbLuck")) out.push("retry");
      out.push("accept");
    } else out.push("injury", "defeat");
  }
  return out;
}

async function drawInjury(s) {
  const uuid = setting("injuryTable") || "Compendium.swpf-core-rules.swpf-tables.RollTable.DCaxgN1sO15hJaCe";
  const table = await fromUuid(uuid);
  if (!table?.draw) throw Error("Check the SWADE Injury Table setting.");
  const draw = await table.draw({ displayChat: false, recursive: true });
  const text = draw.results.map(r => {
    const el = document.createElement("div");
    el.innerHTML = r.description || r.name || r.text || "";
    return el.textContent.trim();
  }).filter(Boolean).join(" · ");
  if (!text) throw Error("Injury table returned no result.");
  if(Number.isFinite(draw.roll?.total)) {
    s.injuryRoll={total:draw.roll.total,parts:[],evidence:rollEvidence(draw.roll)};
  }
  return text;
}

/**
 * Injury effects, as Better Rolls 2 adds them (incapacitation_card.js createInjuryEffect): one effect named after the
 * result and how long it lasts. Where BR2's numbers differ from SWPF, SWPF's own data is used: Leg is SWPF's Slow
 * (Minor) effect (Pace −1, running die one step; BR2's keys predate SWADE's pace data), Hideous Scar is SWPF's Ugly
 * (Major) effect (Persuasion −2; BR2 adds nothing). Arm and Blinded use conditional Trait penalties; Unmentionables carries no change, as in BR2.
 */
const INJURY_FX = [
  [/^busted guts/i, "Busted Guts", [{ key: "system.attributes.strength.die.sides", value: -2 }]],
  [/^battered guts/i, "Battered Guts", [{ key: "system.attributes.vigor.die.sides", value: -2 }]],
  [/^broken guts/i, "Broken Guts", [{ key: "system.attributes.agility.die.sides", value: -2 }]],
  [/^brain damage/i, "Brain Damage", [{ key: "system.attributes.smarts.die.sides", value: -2 }]],
  [/^leg/i, "Leg", [{ key: "system.pace.ground", value: -1 }, { key: "system.pace.running.die", value: -2 }]],
  [/^hideous scar/i, "Hideous Scar", [{ key: "@Skill{Persuasion}[system.die.modifier]", value: -2 }]],
  [/^blinded/i, "One Eye (sight beyond 5″)", [{ key:"system.stats.globalMods.trait",value:-2 }]],
  [/^arm/i, "One Arm (two-handed)", [{ key:"system.stats.globalMods.trait",value:-4 }]],
  [/^unmentionables/i, "Unmentionables", []],
];
export function injuryEffectData(text, level) {
  const parts = String(text ?? "").split(" · ");
  const hit = parts.map((t) => INJURY_FX.find(([re]) => re.test(t.trim()))).filter(Boolean).at(-1);
  if (!hit) return null;
  const [, name, changes] = hit;
  const how = level < 1 ? " (Permanent)" : level === 1 ? " (Temporary)" : " (Temporary 24h)";
  const list = changes.map((c) => ({ key: c.key, value: c.value, type: "add", phase: "initial", priority: null }));
  const data = { name: name + how, img: "systems/swade/assets/icons/skills/medical-pack.svg", disabled: false,
    flags: { [MODULE_ID]: { injury: { level, text } } } };
  if (game.release?.generation < 14) data.changes = list.map((c) => ({ key: c.key, value: c.value, mode: 2 }));
  else data.system = { changes: list, conditionalEffect:/^One (Eye|Arm)/.test(name) };
  return data;
}
async function addInjuryEffect(actor, s) {
  const data = injuryEffectData(s.injury, Math.max(0, best(s.injuries)));
  if (!data) return;
  await actor.createEmbeddedDocuments("ActiveEffect", [data]);
  s.injuryEffect = data.name;
}

async function finishInjury(actor, h, s) {
  const safe = setting("heroesNeverDie") || actor.getFlag("swade", "ignoreBleedOut");
  const level = best(s.injuries);
  if (level < 0 && !safe) {
    s.outcome = "Critical Failure · Death";
    await markDefeated(actor);
    h.applied = "Defeated";
  } else {
    try { s.injury = await drawInjury(s); await addInjuryEffect(actor, s); }
    catch (err) { console.error(MODULE_ID, err); if (!s.injury) s.needsTable = true; }
    if (level < 1 && !safe) {
      await ensureStatus(actor, "bleeding-out", { overlay: true });
      s.outcome = "Permanent injury · Bleeding Out";
    } else s.outcome = level < 1 ? "Permanent injury" : level === 1 ?
      "Until all Wounds heal" : "24 hours or until all Wounds heal, whichever comes first";
  }
  s.finished = true;
}

export async function decide(actor, h, action, message, flat=0, free=false,edgeChoices={}) {
  const s = h.wound;
  if (!s) return;
  if (action === "table" && s.needsTable) {
    s.injury = await drawInjury(s);
    s.needsTable = false;
    await addInjuryEffect(actor, s);
    return;
  }
  if (!actions(actor, h).includes(action)) return;
  if (action !== "soak" && !hitIsCurrent(actor, s)) throw Error("The target has changed since this hit. Resolve on the sheet.");
  if (action === "defeat") {
    await markDefeated(actor);
    h.applied = "Defeated";
    s.finished = true;
    return;
  }
  if (action === "soak") {
    if (!await vigor(actor, s, "Soak", message,flat,free,edgeChoices)) return;
    // BR2 rollSoak: the best Vigor total on this card determines the
    // reduction. Replay even if a later attempt did not improve that best.
    const result = Math.max(0, ...s.soaks.map(attempt => attempt.total));
    if (result >= 4) {
      s.remaining = Math.max(0, s.inflicted - Math.floor(result / 4));
      await reconcile(actor, h, s);
      report(actor, s, true);
    }
    return;
  }
  if (action === "injury" && !s.started) {
    const effectData = game.swade.util.getStatusEffectDataById("incapacitated");
    const statuses = [{ effectData, options: { active: true, overlay: true } }];
    const proceed = Hooks.call("swadeIncapacitation", actor, statuses);
    for (const status of statuses) {
      if (status.options?.active === false) await actor.toggleActiveEffect(status.effectData, status.options);
      else await ensureStatus(actor, status.effectData, status.options);
    }
    s.started = true;
    if (proceed === false) { s.finished = true; s.outcome = "Handled by another module"; return; }
  }
  if (action !== "accept") {
    if (!await vigor(actor, s, "Injury", message,flat,free,edgeChoices)) return;
    if (best(s.injuries) < 2 && payer(actor) && (!s.injuries.at(-1).crit || setting("dumbLuck"))) return;
  }
  await finishInjury(actor, h, s);
}
