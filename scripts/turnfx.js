import {onCombatEvent} from "./combat-events.js";
import {itemPowerDoc} from "./item-powers.js";
import {elvenFreeLabel} from "./ancestries.js";
import {inspirationContext} from "./inspiration.js";
import {bindEdgeChoices,popupEdgeChoices} from "./edge-mods.js";
// Turn reminders (0.9.0, MG 2026-12-19: reminders, not automatic rolls). SWADE's own expiry fires them: each effect
// carries a one-round SWADE duration at the bearer's turn start or end and the status REMIND first, so
// SwadeActiveEffect.expire() calls game.swade.effectCallbacks[REMIND] on the bearer's first owner. The popup says what
// to roll and offers the roll; the person decides the outcome.
//   Blind (Vigor) and Lower Trait (Spirit) shake-offs, end of the victim's turn (SWPF power texts);
//   Entangle Damage/Deadly, end of the victim's turn while Entangled or Bound (SWPF Entangle);
//   Damage Field, end of the recipient's turn, every adjacent being (SWPF Damage Field);
//   Lingering Damage, start of the victim's next turn, once (SWPF Power Modifiers).
import { MODULE_ID } from "./config.js";
import { rollTrait, rollDamage, show3d, distanceInSquares, previewModifiers } from "./swade.js";
import { record, reroll } from "./checks.js";
import { askRoll, summary, heading, flatOf, adjustment } from "./rollui.js";
import { resultLine, cardHtml, portraitOf, modChips } from "./view.js";
import { payer } from "./wounds.js";
import { geometry, tokensUnder } from "./templates.js";
import { showPopup, closePopup } from "./popups.js";
import { effectStart } from "./lasting.js";

export const REMIND = "sch-remind";
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const level = (r) => (r.crit || r.total < 4 ? 0 : r.total < 8 ? 1 : 2);
const live = (e) => !!e?.parent?.effects?.get(e.id);

/** Where a reminder duration starts for this bearer: now, counted on the bearer's combatant. Null outside combat. */
export function bearerAt(actor) {
  const c = game.combat;
  if (!c?.started || !actor) return null;
  const mine = c.combatants.find((x) => x.actor?.uuid === actor.uuid);
  if (!mine) return null;
  return { combat: c.id, combatant: mine.id, round: c.round, turn: c.turn };
}

// ---------- shake-offs ----------

function changesOf(effect) {
  return foundry.utils.deepClone(game.release?.generation < 14 ? effect.changes ?? [] : effect.system?.changes ?? []);
}
async function setChanges(effect, list) {
  await effect.update(game.release?.generation < 14 ? { changes: list } : { "system.changes": list });
}

/** Apply a shake-off result (0 fail, 1 success, 2 raise); returns the result text. */
export async function applyShake(effect, n) {
  const f = effect.getFlag(MODULE_ID, "power");
  if (!n) return "No change";
  if (f.shake === "vigor") {
    // Blind: success removes 2 points of penalty, a raise ends it.
    if (n === 1 && (f.blind ?? 2) > 2) {
      const changes=changesOf(effect).map(c=>c.key==="system.stats.globalMods.trait"?{...c,value:-2}:c);
      await effect.update({ name: "Blind −2", [`flags.${MODULE_ID}.power.blind`]: 2, "system.changes":changes });
      return "Blind −2";
    }
    await effect.delete();
    return "Blind ends";
  }
  // Lower Trait: success improves the effect one die type, a raise ends it.
  const list = changesOf(effect);
  const step = list.find((c) => Number(c.value) < 0);
  if (n === 1 && step && Number(step.value) <= -4) {
    step.value = Number(step.value) + 2;
    await setChanges(effect, list);
    return "One die type back";
  }
  await effect.delete();
  return `${effect.name} ends`;
}

/** The shake-off roll with Free and Benny rerolls until a raise (as the Shaken popup); returns the last record. */
async function shakeRoll(effect, flat = 0, edgeChoices={}) {
  const a = effect.parent;
  const f = effect.getFlag(MODULE_ID, "power");
  const key = f.shake;
  const label = key === "vigor" ? "Vigor" : "Spirit";
  const title = `Shake off ${effect.name}`;
  const { modeData } = await import("./card.js");
  const mode = modeData();
  const mods = f.strong ? [{ label: "Strong", value: -2 }] : [];
  if (flat) mods.push({ label: "Modifier", value: flat });
  const res = await rollTrait(a, key, { title, flavour: title, additionalMods: mods, schEdges:edgeChoices,schContext:{verb:"recover-power",power:f.swid} });
  if (!res || !live(effect)) return null;
  let r = await record(a, label, res.roll, res.modifiers, mode);
  while (level(r) < 2 && live(effect)) {
    const canFree = !r.crit || game.settings.get("swade", "dumbLuck");
    const canPay = canFree && !!payer(a);
    if (!canFree) break;
    const answer = await askRoll({ inspiration:inspirationContext(a,null,r.inspirationId),title, subtitle: a.name, img: portraitOf(a), icon: effect.img, initial: flatOf(r), mods: r.mods, paid: canPay, free: true, benny: canPay, freeMenu:true,freeLabel:elvenFreeLabel(a,f.hostile),
      body: summary(r, { caption: label }) + resultLine(`<b>${esc(outcomes(effect)[level(r)])}</b>`) });
    if (!answer || !live(effect)) break;
    const next = await reroll(a, r, mode, answer.flat, answer.free);
    if (next === r) break;
    r = next;
  }
  return { r, label, title, mode };
}

/** What each roll level does to this effect: [failure, success, raise]. */
function outcomes(effect) {
  const f = effect.getFlag(MODULE_ID, "power");
  if (f.shake === "vigor") return ["No change", (f.blind ?? 2) > 2 ? "Blind −2" : "Ends", "Ends"];
  const step = changesOf(effect).find((c) => Number(c.value) < 0);
  return ["No change", step && Number(step.value) <= -4 ? "One die type back" : "Ends", "Ends"];
}

// ---------- damage at turn boundaries ----------

/** One die type lower: d6 to d4; a d4 stays and the total takes −2 (SWPF Lingering Damage). */
export function lowerDice(formula) {
  let minus = false;
  const out = String(formula ?? "").replace(/(\d*)d(\d+)/gi, (m, n, s) => {
    const sides = Number(s);
    if (sides > 4) return `${n}d${sides - 2}`;
    minus = true;
    return m;
  });
  return out && minus ? `${out}-2[Lingering Damage]` : out;
}

function tokenOf(actor) {
  return actor?.getActiveTokens?.()[0] ?? null;
}

/**
 * Roll damage for each victim and post one card with a hit row per victim (Apply, Apply to all, Soak as for
 * any damage). Arcane Resistance counts against hostile powers (decision 6); no raise die.
 */
export async function turnDamage({ casterUuid, itemId, itemData=null, magical=true, label, formula, ap = 0, heavy = false, victims }) {
  const caster = fromUuidSync(casterUuid);
  const item = itemData?itemPowerDoc(caster,itemData):caster?.items?.get(itemId);
  if (!caster || !item || !formula || !victims?.length) return null;
  const { powerContext, arcaneResistance, isHostile } = await import("./powers.js");
  const { versus } = await import("./attack.js");
  const { modeData, postAttackCard } = await import("./card.js");
  const casterToken = tokenOf(caster);
  const ctx = magical?powerContext(caster, casterToken, item, []):{actor:caster,token:casterToken,item,chips:new Set(),power:false};
  ctx.powerData = { swid: "turn-damage", turnDamage: label, kind: "damage", innate: true, creature: true, cantrip: false,
    recipients: [], mods: [], cost: 0, spent: 0, backlash: null, itemUse:itemData?{data:itemData}:null };
  const chatMode = modeData();
  const hits = [];
  for (const t of victims) {
    if (!t?.actor) continue;
    const mods=magical&&casterToken&&isHostile(casterToken,t)?arcaneResistance(t.actor,{damage:true}):[];
    const res=await rollDamage(item,{dmgOverride:formula,ap,isHeavyWeapon:heavy,additionalMods:mods,
      schContext:{verb:magical?"power":"attack",ongoing:true,item,target:t}});
    if(!res)continue;
    const {roll,modifiers,apEvidence}=res;
    await show3d(roll,chatMode);
    hits.push({index:0,result:4,raise:false,target:{tokenUuid:t.document.uuid,name:t.name},
      damage:{roll,modifiers,apEvidence,versus:versus(ctx,t.actor,roll.total,roll.ap,roll.isHeavyWeapon,t)}});
  }
  if (!hits.length) return null;
  return postAttackCard({ ctx, target: null, roll: null, modifiers: [], dice: [], tn: 4, tnLabel: "", critfail: false, confirm: null,
    hits, chatMode, traitName: label, traitDie: "" });
}

/** Damage Field victims: every adjacent being, or a Medium Blast on the recipient with Area of Effect (caster immune). */
function fieldVictims(token, df, casterUuid) {
  const casterActor = fromUuidSync(casterUuid);
  if (df.area) {
    const geom = geometry("mbt", "self", token, null);
    return tokensUnder(geom, token).filter((t) => t !== token && t.actor?.uuid !== casterActor?.uuid);
  }
  return (canvas.tokens?.placeables ?? []).filter((t) => t !== token && t.actor && !t.document.hidden && distanceInSquares(token, t) <= 1.001);
}

// ---------- the reminder popup ----------

let open = null;

/** One reminder popup; resolves with the chosen act, or null when closed unanswered (turn change). */
function ask({ actor, icon, title, text, buttons, adjust = false, mods }) {
  return new Promise((resolve) => {
    const el = document.createElement("section");
    el.className = "sch-card sch-prompt sch-remind";
    el.setAttribute("role", "dialog");
    el.setAttribute("aria-label", title);
    el.innerHTML = heading(title, actor.name, portraitOf(actor), icon) + `<div class="sch-remind-text">${text}</div>` + modChips(mods);
    bindEdgeChoices(el);
    if (adjust) adjustment(el, 0);
    el.insertAdjacentHTML("beforeend", `<footer>${buttons.map((b) => `<button type="button" class="sch-btn${b.primary ? " sch-primary" : ""}" data-act="${esc(b.act)}">${esc(b.label)}</button>`).join("")}</footer>`);
    el.openedAt = game.combat ? `${game.combat.round}.${game.combat.turn}` : null;
    el.finish = (act) => {
      if (open === el) open = null;
      closePopup(el);
      resolve(act);
    };
    el.querySelectorAll("[data-act]").forEach((b) => b.onclick = () => { ask.flat = el.flat ?? 0; ask.edgeChoices=popupEdgeChoices(el); el.finish(b.dataset.act); });
    open = el;
    showPopup(el);
  });
}

async function shakeReminder(effect) {
  const a = effect.parent;
  const f = effect.getFlag(MODULE_ID, "power");
  const label = f.shake === "vigor" ? "Vigor" : "Spirit";
  const o = outcomes(effect);
  const mods = await previewModifiers(a, f.shake, { additionalMods: f.strong ? [{ label: "Strong", value: -2 }] : [],schContext:{verb:"recover-power",power:f.swid} });
  const act = await ask({ actor: a, icon: effect.img, title: effect.name, mods,
    text: `End of turn: may shake it off with <b>${label}</b>${f.strong ? " (Strong −2)" : ""}. Success: ${esc(o[1])}. Raise: ${esc(o[2])}.`,
    buttons: [{ act: "roll", label: `Roll ${label}`, primary: true }, { act: "keep", label: "Keep" }, { act: "remove", label: "Remove" }], adjust: true });
  if (!act || !live(effect)) return;
  if (act === "remove") return effect.delete();
  if (act !== "roll") return;
  const res = await shakeRoll(effect, ask.flat || 0, ask.edgeChoices);
  if (!res || !live(effect)) return;
  // Every roll goes to chat at once, with what the roll gives (MG 2026-12-20).
  const card = (line) => ChatMessage.implementation.create({ ...res.mode, speaker: ChatMessage.implementation.getSpeaker({ actor: a, token: a.token }),
    content: cardHtml(heading(res.title, a.name, portraitOf(a), effect.img) + summary(res.r, { caption: label }) + resultLine(line)) });
  // The roll's outcome is preselected (first and highlighted); any other can be chosen.
  const n = level(res.r);
  await card(`<b>${esc(o[n])}</b>`);
  // The roll's outcome is preselected (first and highlighted); any other can be chosen.
  const names = [...new Set(o)];
  const choice = await ask({ actor: a, icon: effect.img, title: res.title, text: summary(res.r, { caption: label }),
    buttons: names.sort((x, y) => (x === o[n] ? -1 : y === o[n] ? 1 : 0)).map((x) => ({ act: x, label: x, primary: x === o[n] })) });
  if (!choice || !live(effect)) return;
  const text = await applyShake(effect, choice === "No change" ? 0 : choice === "Ends" ? 2 : 1);
  if (choice !== o[n]) await ChatMessage.implementation.create({ ...res.mode, speaker: ChatMessage.implementation.getSpeaker({ actor: a, token: a.token }),
    content: `<p>${esc(effect.name)} on ${esc(a.name)}: ${esc(text)} (chosen instead of ${esc(o[n])}).</p>` });
}

async function damageReminder(effect, { title, text, roll, once = false }) {
  const a = effect.parent;
  const act = await ask({ actor: a, icon: effect.img, title, text,
    buttons: [{ act: "roll", label: "Roll damage", primary: true }, { act: "skip", label: "Skip" }] });
  if (act === "roll" && live(effect)) await roll();
  if (once && act && live(effect)) await effect.delete();
}

/** Lingering: the hit still on its card (a reroll may have taken it away). */
function lingerHit(f, tokenUuid) {
  const message = game.messages?.get(f.msg);
  const card = message?.getFlag?.(MODULE_ID, "card");
  const h = card?.hits?.[f.hit];
  return h?.damage && !h.fixed && (h.target?.tokenUuid ?? card.target?.tokenUuid) === tokenUuid ? card : null;
}

const busy = new Set();

/** game.swade.effectCallbacks[REMIND]: SWADE expired a reminder effect on its first owner's client. */
function onReminder(effect) {
  const c = game.combat;
  const stamp = `${effect.uuid}@${c?.id}.${c?.round}.${c?.turn}`;
  if (busy.has(stamp)) return;
  busy.add(stamp);
  if (busy.size > 200) busy.delete(busy.values().next().value);
  run(effect).catch((e) => console.error(MODULE_ID, e));
}

async function run(effect) {
  const a = effect.parent;
  if (!a) return;
  const token = a.token?.object ?? a.getActiveTokens?.()[0] ?? null;
  const power = effect.getFlag(MODULE_ID, "power");
  const ent = effect.getFlag(MODULE_ID, "entangleDamage");
  const rem = effect.getFlag(MODULE_ID, "remind");
  if (power?.shake) return shakeReminder(effect);
  if (power?.damageField && token) {
    const df = power.damageField;
    return damageReminder(effect, { title: `Damage Field · ${a.name}`,
      text: `End of turn: every ${df.area ? "being in a Medium Blast" : "adjacent being"} takes <b>${esc(df.formula)}</b>${df.heavy ? " (Heavy)" : ""}, ${df.area ? "the caster immune" : "allies included"}.`,
      roll: () => turnDamage({ casterUuid: power.caster, itemId: power.item, itemData:power.itemData, label: `Damage Field · ${token.name}`, formula: df.formula,
        ap: df.ap ?? 0, heavy: !!df.heavy, victims: fieldVictims(token, df, power.caster) }) });
  }
  if (ent && token && (effect.statuses?.has("entangled") || effect.statuses?.has("bound"))) {
    return damageReminder(effect, { title: ent.label ?? "Entangle", text: `End of turn while ${effect.statuses.has("bound") ? "Bound" : "Entangled"}: takes <b>${esc(ent.formula)}</b>.`,
      roll: () => turnDamage({ casterUuid: ent.caster, itemId: ent.item, itemData:ent.itemData, label: ent.label ?? "Entangle", formula: ent.formula, victims: [token] }) });
  }
  if(rem?.kind==="item-followup"&&token){
    const card=lingerHit(rem,token.document.uuid);
    if(!card)return effect.delete();
    const p=card.power;
    return damageReminder(effect,{title:card.itemName,once:true,text:esc(p.followup),
      roll:()=>turnDamage({casterUuid:card.actorUuid,itemId:card.itemId,itemData:p.itemUse?.data,magical:false,label:card.itemName+" · ongoing damage",formula:p.followupFormula,heavy:!!p.itemUse?.data?.system?.isHeavyWeapon,victims:[token]})});
  }
  if (rem?.kind === "linger" && token) {
    const card = lingerHit(rem, token.document.uuid);
    if (!card) return effect.delete();
    const d = card.power?.dmgAction ?? {};
    const formula = lowerDice(d.override);
    return damageReminder(effect, { title: `Lingering Damage · ${card.itemName}`, once: true,
      text: `Start of turn: takes <b>${esc(formula)}</b> again, one die type lower, no raise die.`,
      roll: () => turnDamage({ casterUuid: card.actorUuid, itemId: card.itemId, itemData:card.power.itemUse?.data, label: `Lingering Damage · ${card.itemName}`,
        formula, ap: Number(d.ap) || 0, heavy: !!d.isHeavyWeapon, victims: [token] }) });
  }
  // Not one of ours after all: SWADE's own handling.
  if (effect.duration?.expiry?.includes("Prompt")) return effect.promptEffectDeletion?.();
}

/** GM: a cast with Lingering Damage puts a start-of-turn reminder on each victim it hits, once per hit. */
async function lingerReminders(message) {
  if (game.user !== game.users.activeGM) return;
  const card = message.getFlag?.(MODULE_ID, "card");
  const p = card?.power;
  const followup=!!p?.followupFormula;
  if (!p || p.turnDamage || (!followup&&!(p.mods ?? []).some((m) => /^lingering damage/i.test(m.name)))) return;
  for (const [i, h] of (card.hits ?? []).entries()) {
    if (!h.damage || h.fixed) continue;
    const t = fromUuidSync(h.target?.tokenUuid ?? card.target?.tokenUuid ?? "");
    const actor = t?.actor;
    const at = bearerAt(actor);
    if (!at || actor.effects.some((e) => { const r = e.getFlag?.(MODULE_ID, "remind"); return r?.msg === message.id && r.hit === i; })) continue;
    await actor.createEmbeddedDocuments("ActiveEffect", [{ name: `${followup?"Ongoing Damage":"Lingering Damage"} (${card.itemName})`, img: card.img, disabled: false,
      origin: fromUuidSync(card.actorUuid)?.items?.get(card.itemId)?.uuid ?? card.actorUuid, statuses: [REMIND],
      duration: { value: 1, units: "rounds", expiry: "turnStart" },
      start: effectStart(at),
      flags: { [MODULE_ID]: { remind: { kind: followup?"item-followup":"linger", msg: message.id, hit: i } } } }]);
  }
}

/** Effects that need a reminder each turn: shake-offs, Damage Field and Entangle damage. */
function needsReminder(e) {
  const f = e.getFlag?.(MODULE_ID, "power");
  return !!(f?.shake || f?.damageField || e.getFlag?.(MODULE_ID, "entangleDamage"));
}

/**
 * GM, when combat starts or a combatant joins (MG 2026-12-20): effects cast before combat never got a reminder
 * duration. Give each the REMIND status first and a one-round duration at the bearer's turn end, as a cast in combat does.
 */
export async function attachReminders(combat, only = null) {
  if (game.user !== game.users.activeGM || !combat?.started) return 0;
  let n = 0;
  for (const c of combat.combatants) {
    if (only && c !== only) continue;
    const actor = c.actor;
    if (!actor) continue;
    const at = { combat: combat.id, combatant: c.id, round: combat.round, turn: combat.turn };
    const updates = actor.effects.filter((e) => needsReminder(e) && !e.statuses.has(REMIND)).map((e) => ({
      _id: e.id, statuses: [REMIND, ...e.statuses], duration: { value: 1, units: "rounds", expiry: "turnEnd" }, start: effectStart(at),
    }));
    if (updates.length) { await actor.updateEmbeddedDocuments("ActiveEffect", updates); n += updates.length; }
  }
  return n;
}

export function installReminders() {
  game.swade?.effectCallbacks?.set(REMIND, onReminder);
  const done = new Set();
  const run = (c, only) => attachReminders(c, only).catch((e) => console.error(MODULE_ID, e));
  onCombatEvent("updateCombat", (c) => { if (c.started && !done.has(c.id)) { done.add(c.id); return run(c); } });
  onCombatEvent("deleteCombat",c=>done.delete(c.id));
  onCombatEvent("createCombatant", (cb) => { if (cb.parent?.started) return run(cb.parent, cb); });
  onCombatEvent("updateCombat", (c, change) => {
    if (("turn" in change || "round" in change) && open && open.openedAt !== `${c.round}.${c.turn}`) open.finish(null);
  });
  for (const h of ["createChatMessage", "updateChatMessage"]) Hooks.on(h, (m) => { lingerReminders(m).catch((e) => console.error(MODULE_ID, e)); });
}
