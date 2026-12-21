import {MODULE_ID} from "./config.js";

export async function applyEntangled(actor,bound,{configure}={}){
  if(actor.statuses.has("bound")||!bound&&actor.statuses.has("entangled"))return null;
  if(bound){
    const ids=actor.effects.filter(e=>e.statuses.has("entangled")).map(e=>e.id);
    if(ids.length)await actor.deleteEmbeddedDocuments("ActiveEffect",ids);
  }
  const effect=foundry.utils.deepClone(game.swade.util.getStatusEffectDataById(bound?"bound":"entangled"));
  effect.statuses=bound?["distracted","vulnerable"]:["distracted"];
  if(effect.flags?.swade)delete effect.flags.swade.related;
  configure?.(effect);
  await ensureStatus(actor,effect);
  return effect;
}

/**
 * SWADE's toggleActiveEffect(effect, {active: true}) always creates the status effect with its fixed id
 * (keepId), without checking whether the actor already has it. A second copy fails on the duplicate id,
 * so every "turn on" below first checks for an effect with the same status set, as the system's own
 * "turn off" branch matches them.
 */
function statusSet(effectData) {
  const data = typeof effectData === "string" ? game.swade.util.getStatusEffectDataById(effectData) : effectData;
  if (!data?.id) return null;
  return new Set([...(data.statuses ?? []), data.id]);
}
function effectsWith(actor, set) {
  return (actor.effects?.filter((e) => e.statuses?.size === set.size && [...set].every((s) => e.statuses.has(s))) ?? []);
}
export async function ensureStatus(actor, effectData, options = {}) {
  const set = statusSet(effectData);
  if (!set || effectsWith(actor, set).length) return;
  await actor.toggleActiveEffect(effectData, { ...options, active: true });
}
export async function removeStatus(actor, effectData) {
  const set = statusSet(effectData);
  const ids = set ? effectsWith(actor, set).map((e) => e.id) : [];
  if (ids.length) await actor.deleteEmbeddedDocuments("ActiveEffect", ids);
}

/**
 * SWADE markDefeated: clear temporary effects, Defeated overlay, flag the combatants defeated. No chat message.
 * The plain Incapacitated status is removed too (SWADE's Defeated status already carries Incapacitated), so
 * switching back and forth on the card never stacks a second Incapacitated.
 */
export async function markDefeated(actor) {
  const temp = (actor.effects?.filter((e) => e.isTemporary) ?? []).map((e) => e.id);
  if (temp.length) await actor.deleteEmbeddedDocuments("ActiveEffect", temp);
  await removeStatus(actor, "incapacitated");
  await ensureStatus(actor, CONFIG.specialStatusEffects.DEFEATED, { overlay: true });
  const updates = actor.getActiveTokens()
    .filter((t) => t.combatant && !t.combatant.defeated)
    .map((t) => ({ _id: t.combatant.id, defeated: true }));
  if (updates.length) await game.combat?.updateEmbeddedDocuments("Combatant", updates);
}

/**
 * Back from Defeated to Incapacitated: remove SWADE's Defeated status (it carries Incapacitated), then apply
 * Incapacitated as the system's applyIncapacitated does for an Extra (hook, then the statuses it returns).
 */
export async function markIncapacitated(actor) {
  await removeStatus(actor, CONFIG.specialStatusEffects.DEFEATED);
  const statuses = [];
  const incap = game.swade.util.getStatusEffectDataById("incapacitated");
  if (incap) statuses.push({ effectData: incap, options: { active: true, overlay: true } });
  Hooks.call("swadeIncapacitation", actor, statuses);
  for (const s of statuses) {
    if (s.options?.active === false) await actor.toggleActiveEffect(s.effectData, s.options);
    else await ensureStatus(actor, s.effectData, s.options);
  }
  const updates = actor.getActiveTokens()
    .filter((t) => t.combatant?.defeated)
    .map((t) => ({ _id: t.combatant.id, defeated: false }));
  if (updates.length) await game.combat?.updateEmbeddedDocuments("Combatant", updates);
}

/** Restore tracker participation after a successful Extra Soak. */
export async function clearDefeat(actor) {
  await removeStatus(actor, CONFIG.specialStatusEffects.DEFEATED);
  const updates = actor.getActiveTokens().filter(t => t.combatant?.defeated)
    .map(t => ({ _id: t.combatant.id, defeated: false }));
  if (updates.length) await game.combat?.updateEmbeddedDocuments("Combatant", updates);
}


// Only change the particular entanglement recorded when the escape roll began.
// Native status effects (including the companion statuses) are still authoritative.
export function escapeEffect(actor, grappler=null) {
  const effects=[...(actor?.effects??[])].filter(e=>!e.disabled&&!e.isSuppressed&&(e.statuses?.has("bound")||e.statuses?.has("entangled")));
  const source=e=>e.getFlag?.(MODULE_ID,"grappler");
  const eligible=grappler?effects.filter(e=>!source(e)||source(e)===grappler):effects.filter(e=>!source(e));
  const e=eligible.find(e=>source(e)===grappler&&grappler)??eligible.find(e=>e.statuses.has("bound"))??eligible[0];
  return e?{id:e.id,bound:e.statuses.has("bound"),grappler:source(e)??null}:null;
}
export function escapeOutcome(bound,raise){return bound&&!raise?"Entangled":"Free";}
export async function applyEscape(actor,snapshot,raise) {
  const e=actor.effects.get(snapshot.id);
  if(!e||e.disabled||e.isSuppressed||!e.statuses.has("bound")&&!e.statuses.has("entangled")||e.statuses.has("bound")!==snapshot.bound||
    (e.getFlag?.(MODULE_ID,"grappler")??null)!==snapshot.grappler)throw Error("The entanglement changed. Roll Break Free again.");
  const flags=foundry.utils.deepClone(e.flags?.[MODULE_ID]??{});
  const downgrade=snapshot.bound&&!raise;
  const old=e.toObject?.()??{};
  const extras=[...e.statuses].filter(s=>!["bound","entangled","distracted","vulnerable"].includes(s));
  // Deleting this specific Bound effect invokes the existing linked Vulnerable cleanup.
  await actor.deleteEmbeddedDocuments("ActiveEffect",[e.id]);
  if(downgrade)await applyEntangled(actor,false,{configure:effect=>{
    effect.flags??={};effect.flags[MODULE_ID]=flags;
    effect.statuses=[...new Set([...effect.statuses,...extras])];
    // Preserve ongoing reminders and any native timer from the original condition.
    for(const key of ["duration","start","origin"])if(old[key]!=null)effect[key]=foundry.utils.deepClone(old[key]);
  }});
  return escapeOutcome(snapshot.bound,raise);
}
