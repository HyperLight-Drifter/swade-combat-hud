import {onCombatEvent} from "./combat-events.js";
import {poolOf,rechargePool,changePP} from "./resources.js";
import {recallAmount} from "./magus.js";
import {chip as renderChip} from "./components.js";
import {cardPowerItem} from "./item-powers.js";
import {correctionPopup,correctionLog} from "./corrections.js";
import {activeInspiration} from "./inspiration.js";
import { hasEdge } from "./swade.js";
// Lasting effects: durations on SWADE's own timer (0.9.0), the Maintain popup, the Active list and ending powers.
// Rules agreed with MG on 2026-12-19: only effects the module applied are tracked; tracking only in combat, for a
// caster in the tracker. A tracked cast puts one marker effect ("Maintaining X") on the caster carrying the power's
// Duration in rounds, expiring at the end of the caster's turn. SWADE's Combat._onEndTurn expires it (SWADE counts
// the casting turn as the first round) and calls game.swade.effectCallbacks["sch-maintain"] on the caster's first
// owner, which opens the Maintain popup: 1 PP per recipient (SWPF Activation, Maintaining Powers); no answer ends the
// power; creature innate powers are maintained automatically; combat end ends every tracked power.
import { MODULE_ID } from "./config.js";
import { showPopup, closePopup } from "./popups.js";
import { heading, bennyIcon, portraitOf } from "./view.js";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/**
 * Rounds from an SWPF Duration text: "5", "5 rounds", "1 minute" (10 rounds); a leading number before a note
 * ("5 (boost); Instant (lower)") counts. Anything else is not tracked.
 */
export function parseDuration(text) {
  const s = String(text ?? "").trim().toLowerCase();
  let m = s.match(/^(\d+)\s*(?:rounds?)?\s*(?:$|[(;])/);
  if (m) return Number(m[1]) || null;
  m=s.match(/^(\d+|one)\s*minutes?\s*(?:$|[(;])/);
  if(m)return 10*(m[1]==="one"?1:Number(m[1]));
  return null;
}

/** Cast data recorded on the card when the power is cast. */
export function castStamp(actor) {
  const combat = game.combat;
  const inTracker = !!combat?.started && !!actor && combat.combatants.some((c) => c.actor?.uuid === actor.uuid);
  return {
    castId: foundry.utils.randomID(),
    at: inTracker ? { combat: combat.id, round: combat.round, turn: combat.turn,
      combatant: combat.combatants.find((c) => c.actor?.uuid === actor.uuid)?.id ?? null } : null,
  };
}

/** Flag fields of a recipient effect: duration and combat when tracked (the end itself lives on the caster's marker). */
export function lastingFields(card) {
  const p = card.power;
  const caster = fromUuidSync(card.actorUuid);
  const item = cardPowerItem(card,caster);
  // Boost/Lower Trait: "5 (boost); Instant (lower)".
  const lower = p.swid === "boostlower-trait" && p.choices?.aspect === "lower";
  // Sloth/Speed: "Instant (sloth); 5 (speed)". Invisibility's data says "Sm"; its text says Duration 5.
  const sloth = p.swid === "slothspeed" && p.choices?.choice === "sloth";
  const fixed = p.swid === "slothspeed" ? 5 : p.swid === "invisibility" ? 5 : null;
  let dur = p.swid==="soundsilence"?(["silence","targeted-silence"].includes(p.choices?.choice)?5:null):lower || sloth ? null : (p.swid==="farsight"&&/^1 hour$/i.test(String(item?.system?.duration??"").trim())?5:parseDuration(item?.system?.duration) ?? fixed);
  // Duration modifier: minutes instead of rounds (SWPF: a minute is 10 rounds).
  if (dur && (p.mods ?? []).some((m) => /^duration$/i.test(m.name))) dur *= 10;
  if(dur && !p.itemUse && caster && hasEdge(caster,"concentration")) dur *= 2;
  const at = p.at ?? null;
  const tracked = !!(dur && at);
  const strong = (p.mods ?? []).some((m) => /^strong/i.test(m.name));
  return {
    castId: p.castId ?? null, name: card.itemName ?? item?.name ?? "", pool: p.pool ?? null, creature: !!p.creature,
    fixed:!!p.itemUse,itemData:p.itemUse?.data??null,baseDur:dur, dur: tracked ? dur : null, combat: tracked ? at.combat : null,
    // Shake-off reminders: Blind (Vigor), Lower Trait (Spirit); Strong is -2 on the roll.
    shake: p.swid === "blind" ? "vigor" : lower || sloth ? "spirit" : null, strong,
  };
}

const flagOf = (e) => e.getFlag?.(MODULE_ID, "power");
const keyOf = (f) => f.castId ?? [f.caster, f.item, f.cast?.round ?? "", f.cast?.turn ?? ""].join("|");

export function allActors() {
  const seen = new Map();
  for (const a of game.actors ?? []) seen.set(a.uuid, a);
  for (const t of canvas?.tokens?.placeables ?? []) if (t.actor) seen.set(t.actor.uuid, t.actor);
  return [...seen.values()];
}

/** Every effect the module applied, as { actor, effect, flag, key }. */
function powerEffects(filter = () => true) {
  const out = [];
  for (const actor of allActors()) {
    for (const effect of actor.effects ?? []) {
      const flag = flagOf(effect);
      if (flag?.caster && filter(flag)) out.push({ actor, effect, flag, key: keyOf(flag) });
    }
  }
  return out;
}

/** Smite counts weapons separately; other powers still count actors. Common modifiers on a Smite
 * bearer belong to the cast as a whole, not to an extra, paid recipient. */
const actorKey = (x) => `${x.key}@${x.actor.uuid}`;
const recipientId = (x) => x.flag.areaSlot?"area:"+x.flag.areaSlot:x.flag.recordSlot?x.actor.uuid+"@record:"+x.flag.recordSlot:x.flag.summonSlot?x.actor.uuid+"@summon:"+x.flag.summonSlot:x.flag.swid === "smite" && x.flag.weaponId ? `${x.actor.uuid}@${x.flag.weaponId}` : x.actor.uuid;
const recipientKey = (x) => `${x.key}@${recipientId(x)}`;
const smiteGroups = (effects) => new Set(effects.filter((x) => x.flag.swid === "smite" && x.flag.weaponId).map(actorKey));
const sharedSmite = (x, groups) => x.flag.swid === "smite" && !x.flag.weaponId && groups.has(actorKey(x));

// ---------- the caster's marker ----------

export const MARKER = "sch-maintain";
const markerOf = (e) => e.getFlag?.(MODULE_ID, "marker");
const markers = (caster) => (caster?.effects ?? []).filter((e) => markerOf(e));
export function markerFor(caster, key) {
  return markers(caster).find((e) => markerOf(e).castId === key) ?? null;
}

/** SWADE duration of the bearer's own turn boundary: value rounds, start at the given point (combatant = bearer). */
export function turnDuration(value, expiry, at = null) {
  const out = { duration: { value, units: "rounds", expiry } };
  if (at) out.start = effectStart(at);
  return out;
}

/** A full start record (Foundry v14 requires start.time): the system's own "now", with the cast point's turn. */
export function effectStart(at) {
  const now = CONFIG.ActiveEffect?.documentClass?.getEffectStart?.() ?? {};
  return { ...now, time: now.time ?? game.time?.worldTime ?? 0, combat: at.combat, combatant: at.combatant ?? null, round: at.round, turn: at.turn };
}

/** GM: one marker per tracked cast on the caster, created with the first recipient effect. */
export async function ensureMarker(card) {
  const p = card.power;
  const caster = fromUuidSync(card.actorUuid);
  const f = lastingFields(card);
  if (!caster || !f.dur || !f.castId || markerFor(caster, f.castId)) return;
  await createMarker(caster, { castId: f.castId, name: f.name, pool: f.pool, creature: f.creature,fixed:f.fixed, dur: f.dur, item: card.itemId, img: card.img }, f.dur, p.at);
}

/** GM: the marker itself: value rounds from the given point, base Duration dur for Maintain. */
async function createMarker(caster, m, value, at) {
  const item = caster.items?.get(m.item);
  const data = { name: `${m.fixed?"Duration":"Maintaining"} ${m.name}`, img: m.img ?? item?.img, origin: item?.uuid ?? caster.uuid, statuses: [MARKER], disabled: false,
    ...turnDuration(value, "turnEnd", at), flags: { [MODULE_ID]: { marker: { castId: m.castId, name: m.name, pool: m.pool, creature: !!m.creature,fixed:!!m.fixed, dur:m.dur,item:m.item } } } };
  const NEVER = CONST.ACTIVE_EFFECT_SHOW_ICON?.NEVER;
  if (NEVER != null) data.showIcon = NEVER;
  await caster.createEmbeddedDocuments("ActiveEffect", [data]);
}

// ---------- powers cast before combat (MG 2026-12-20) ----------

/** The caster's untracked casts with a Duration in rounds: { key, name, count, dur, item, pool, creature }. */
function untrackedCasts(caster) {
  const out = new Map();
  for (const x of powerEffects((f) => f.caster === caster.uuid)) {
    if (out.has(x.key) || markerFor(caster, x.key) || x.flag.shake) continue;
    const dur = x.flag.baseDur ?? parseDuration(caster.items?.get(x.flag.item)?.system?.duration) * (hasEdge(caster,"concentration")?2:1);
    if (!dur) continue;
    out.set(x.key, { key: x.key, name: x.flag.name || x.effect.name, dur, item: x.flag.item, pool: x.flag.pool, creature: !!x.flag.creature,fixed:!!x.flag.fixed, count: 0 });
  }
  const effects = powerEffects((f) => f.caster === caster.uuid);
  for (const x of effects) if (out.has(x.key)) out.get(x.key).count++;
  const groups = smiteGroups(effects);
  for (const key of new Set(effects.filter((x) => groups.has(actorKey(x))).map((x) => x.key))) {
    if (out.has(key)) out.get(key).count = rowsFor(caster, [key]).length;
  }
  for(const effect of caster.effects??[]) {
    const f=effect.flags?.[MODULE_ID];
    if(f?.abilityDuration&&!f.combat&&(f.rage||f.flexItem))out.set("ability:"+effect.id,{key:"ability:"+effect.id,name:effect.name,dur:f.abilityDuration,count:1,ability:effect.id});
  }
  return [...out.values()];
}

/** When combat starts, the caster's owner sets how many rounds each power cast before combat still has. */
async function durationPopup(caster, casts) {
  const el = document.createElement("section");
  el.className = "sch-card sch-prompt sch-maintain sch-setdur";
  el.setAttribute("role", "dialog");
  el.setAttribute("aria-label", "Set durations");
  const n = new Map(casts.map((c) => [c.key, c.dur]));
  const draw = () => {
    el.innerHTML = heading(caster.name, "Combat starts · rounds left, this one included", portraitOf(caster)) +
      `<div class="sch-durrows">${casts.map((c) => `<div class="sch-adjust" data-k="${esc(c.key)}"><span>${esc(c.name)}${c.count > 1 ? ` ×${c.count}` : ""}</span>` +
        `<button type="button" data-d="-1" aria-label="One round less">−</button><button type="button" data-d="0" title="Back to the full Duration">${n.get(c.key)}</button><button type="button" data-d="1" aria-label="One round more">+</button></div>`).join("")}</div>` +
      `<footer><button type="button" class="sch-btn sch-primary" data-act="track">Track</button><button type="button" class="sch-btn" data-act="skip">Leave untracked</button></footer>`;
    el.querySelectorAll("[data-d]").forEach((b) => b.onclick = () => {
      const k = b.closest("[data-k]").dataset.k, c = casts.find((x) => x.key === k), d = Number(b.dataset.d);
      n.set(k, d ? Math.max(1, Math.min(c.dur, n.get(k) + d)) : c.dur);
      draw();
    });
    el.querySelector('[data-act="track"]').onclick = () => finish(true);
    el.querySelector('[data-act="skip"]').onclick = () => finish(false);
  };
  const finish = async (track) => {
    closePopup(el);
    if (!track) return;
    try { await sendLasting({ action: "track", caster: caster.uuid, casts: casts.map((c) => [c.key, n.get(c.key)]) }); }
    catch (e) { ui.notifications.error(e.message); }
  };
  draw();
  showPopup(el);
}

const asked = new Set();
async function onCombatStarted(combat) {
  if (!combat?.started || asked.has(combat.id)) return;
  asked.add(combat.id);
  const casters = new Set(combat.combatants.map((c) => c.actor).filter(Boolean));
  for (const caster of casters) {
    if (controller(caster) !== game.user) continue;
    const casts = untrackedCasts(caster);
    if (casts.length) await durationPopup(caster, casts);
  }
}

/** Rounds left on a marker: SWADE ends it at the end of the caster's turn once fewer than 2 remain. */
function left(marker) {
  const r = marker?.duration?.remaining;
  return typeof r === "number" && Number.isFinite(r) ? Math.max(0, Math.ceil(r)) : null;
}
const leftText = (n) => (n == null ? "∞" : n < 2 ? "last" : `${n} rd`);

// Keep a repair snapshot only when an ongoing recipient effect is deleted outside
// the HUD's deliberate end procedure. The original cast marker remains its sole timer.
const missingFor=caster=>Object.entries(caster?.getFlag?.(MODULE_ID,"missingPowerEffects")??{}).map(([id,x])=>({...x,id}));
const snapshotFlag=x=>x.data?.flags?.[MODULE_ID]?.power;
async function forgetMissing(keys,filter=()=>true){
  for(const a of allActors()){
    const entries=missingFor(a).filter(x=>keys.has(snapshotFlag(x)?.castId)&&filter(x,snapshotFlag(x)));
    if(entries.length)await a.update(Object.fromEntries(entries.map(x=>[`flags.${MODULE_ID}.missingPowerEffects.-=${x.id}`,null])));
  }
}
async function rememberMissingEffect(e,options={}){
  const f=flagOf(e),actor=e.parent;
  if(options.schEnding||!f?.castId||!f.caster||f.shake||!actor?.uuid)return;
  const caster=fromUuidSync(f.caster),item=caster?.items?.get(f.item);
  if(!caster||(!item&&!f.itemData)||(!f.baseDur&&(!String(item?.system?.duration??"").trim()||/^\s*instant/i.test(String(item.system.duration??"")))))return;
  if(f.combat&&!markerFor(caster,f.castId))return; // Expired/ended, not repairable.
  const data=e.toObject();delete data._id;
  const giftDocs=(f.giftItems??[]).map(id=>actor.items.get(id)).filter(Boolean).map(i=>i.toObject());
  await caster.setFlag(MODULE_ID,"missingPowerEffects."+foundry.utils.randomID(),{actorUuid:actor.uuid,actorName:actor.name,data,giftDocs});
}
async function restoreMissing(caster,id){
  const record=missingFor(caster).find(x=>x.id===id),f=snapshotFlag(record??{}),actor=record?fromUuidSync(record.actorUuid):null;
  if(!game.user.isGM||!record||!f||!actor||(!caster.items.get(f.item)&&!f.itemData))throw Error("Effect is no longer available.");
  const marker=markerFor(caster,f.castId);
  if(f.combat&&(!marker||marker.duration?.expired||!game.combat?.started||game.combat.id!==f.combat))throw Error("The cast has ended.");
  if(f.weaponId&&!actor.items.get(f.weaponId))throw Error("The original weapon is missing.");
  const data=foundry.utils.deepClone(record.data);delete data._id;
  const restoredFlag=data.flags[MODULE_ID].power;
  // Do not duplicate an effect already restored by another route.
  const duplicate=[...actor.effects].some(e=>{const ef=flagOf(e);return ef?.castId===f.castId&&ef.weaponId===f.weaponId&&ef.summonSlot===f.summonSlot&&e.name===data.name;});
  if(duplicate){await caster.unsetFlag(MODULE_ID,"missingPowerEffects."+id);return;}
  if(data.statuses?.includes("sch-remind")){
    const {bearerAt}=await import("./turnfx.js"),at=bearerAt(actor);
    if(at)Object.assign(data,turnDuration(1,"turnEnd",at));else {data.duration={};delete data.start;}
  }else if(data.duration){data.duration.expired=false;}
  let createdItems=[];
  try{
    if(record.giftDocs?.length){
      const docs=record.giftDocs.filter(i=>!actor.items.get(i._id)&&!actor.items.some(x=>x.system.swid===i.system.swid)).map(i=>{const d=foundry.utils.deepClone(i);delete d._id;return d;});
      createdItems=docs.length?await actor.createEmbeddedDocuments("Item",docs):[];
      restoredFlag.giftItems=[...(f.giftItems??[]).filter(i=>actor.items.get(i)?.getFlag(MODULE_ID,"giftCast")===f.castId),...createdItems.map(i=>i.id)];
    }
    const created=await actor.createEmbeddedDocuments("ActiveEffect",[data]);
    if(!created?.length)throw Error("Effect restoration was cancelled.");
  }catch(e){if(createdItems.length)await actor.deleteEmbeddedDocuments("Item",createdItems.map(i=>i.id));throw e;}
  await caster.unsetFlag(MODULE_ID,"missingPowerEffects."+id);
  await correctionLog(caster,"Power", "Restored "+data.name+" on "+actor.name+"; original duration retained.");
}
export async function openCastCorrection(caster,key){
  if(!game.user.isGM)return;
  const g=runningCasts(caster).find(x=>x.key===key);if(!g)return;
  const current=powerEffects(f=>f.caster===caster.uuid).filter(x=>x.key===key);
  const missing=missingFor(caster).filter(x=>snapshotFlag(x)?.castId===key);
  const marker=markerFor(caster,key),rounds=left(marker);
  const body=(rounds===null?"<div>Untracked duration</div>":`<label>Rounds remaining <input data-rounds type="number" min="1" max="10000" value="${Math.max(1,rounds)}"></label>`)+
    current.map(x=>`<div class="sch-row"><span>${esc(x.actor.name)} · ${esc(x.effect.name)}</span></div>`).join("")+
    missing.map(x=>`<div class="sch-row"><span>${esc(x.actorName)} · ${esc(x.data.name)} (missing)</span><button class="sch-btn" data-restore="${esc(x.id)}">Restore</button></div>`).join("");
  const el=correctionPopup(caster,g.name,body,async el=>{
    if(rounds===null)return;
    const m=markerFor(caster,key);if(!m||m.duration?.expired)throw Error("The original cast has ended.");
    const n=Number(el.querySelector("[data-rounds]").value);
    if(!Number.isInteger(n)||n<1||n>10000)throw Error("Choose a positive number of rounds.");
    const old=left(m);
    if(n===old)return;
    const duration=Number(m.duration?.value)||0;
    await m.update({"duration.value":Math.max(1,duration+n-old),"duration.expired":false});
    await correctionLog(caster,g.name,old+" → "+n+" rounds remaining");
  },rounds===null?"Close":"Apply");
  el.querySelectorAll("[data-restore]").forEach(b=>b.onclick=async()=>{
    b.disabled=true;try{await restoreMissing(caster,b.dataset.restore);closePopup(el);globalThis.swadeActionBar?.render();await openCastCorrection(caster,key);}
    catch(e){ui.notifications.warn(e.message);b.disabled=false;}
  });
}

/** The caster's running powers, one entry per cast. */
export function runningCasts(caster) {
  const groups = new Map();
  const effects = powerEffects((f) => f.caster === caster?.uuid);
  const smites = smiteGroups(effects);
  for (const x of effects) {
    if (sharedSmite(x, smites)) continue;
    const g = groups.get(x.key) ?? { key: x.key, name: x.flag.name || x.effect.name, left: left(markerFor(caster, x.key)), actors: new Set(), recipients: new Set() };
    g.actors.add(x.actor.uuid);
    g.recipients.add(recipientId(x));
    groups.set(x.key, g);
  }
  for(const x of missingFor(caster)){
    const f=snapshotFlag(x);if(!f?.castId)continue;
    if(f.combat&&!markerFor(caster,f.castId))continue;
    const g=groups.get(f.castId)??{key:f.castId,name:f.name||x.data.name,left:left(markerFor(caster,f.castId)),actors:new Set(),recipients:new Set()};
    g.actors.add(x.actorUuid);g.recipients.add(recipientId({actor:{uuid:x.actorUuid},flag:f}));g.missing=(g.missing??0)+1;groups.set(g.key,g);
  }
  return [...groups.values()];
}

// Statuses that end through their own rolls or rules: shown, ended by hand only by the GM.
const OWNER_ENDS = new Set(["prone"]);

/** Effects on the actor for the "On" row: statuses, module powers and anything with a duration; never item effects. */
export function onEffects(actor) {
  const out = [];
  for (const e of actor?.effects ?? []) {
    if (markerOf(e)) continue;
    const f = flagOf(e);
    if(f?.summonSlot||f?.recordSlot)continue; // Bookkeeping, not an effect on the caster.
    const d = e.duration;
    const rem = typeof d?.remaining === "number" && Number.isFinite(d.remaining) && d.remaining > 0 ? Math.ceil(d.remaining) : null;
    const timed = rem != null || !!(d?.rounds || d?.turns || d?.seconds || (d?.value && d?.units && d.units !== "none"));
    if (!(f?.caster || e.statuses?.size || timed || e.getFlag(MODULE_ID,"magusArcana") || e.getFlag(MODULE_ID,"magusEnchant"))) continue;
    out.push({ e, f, rem });
  }
  return out;
}

/** The right side with no action chosen: what this actor is running and what is on it. */
export function activePanel(actor) {
  const casts = runningCasts(actor);
  const x = (attr, key, name) => `<button type="button" class="sch-endpower" data-${attr}="${esc(key)}" aria-label="End ${esc(name)}"><i class="fa-solid fa-xmark"></i></button>`;
  const castChips = casts.map((g) => {
    const n = g.recipients.size > 1 ? ` ×${g.recipients.size}` : "";
    const small = leftText(g.left);
    const title = g.left == null ? `${g.name}: not tracked. × ends it (free action).`
      : `${g.name}: ${g.left < 2 ? "ends at the end of this caster's turn" : `${g.left} rounds left, this one included`}. × ends it (free action).`;
    return `<span class="sch-chip sch-active" title="${esc(title)}">${game.user.isGM?`<button class="sch-correct" data-correct-cast="${esc(g.key)}">${esc(g.name+n)}<small>${esc(small)}${g.missing?" · "+g.missing+" missing":""}</small></button>`:`${esc(g.name+n)}<small>${small}</small>`}${x("pend", g.key, g.name)}</span>`;
  }).join("");
  const inspiration=activeInspiration(actor);
  const onChips = onEffects(actor).map(({ e, f, rem }) => {
    let small = "", title = e.name, may = game.user.isGM;
    if (f?.caster) {
      const caster = fromUuidSync(f.caster);
      small = leftText(left(markerFor(caster, keyOf(f))));
      title = `${e.name} · from ${caster?.name ?? "?"}`;
      may = may || !!caster?.isOwner;
    } else {
      if (rem != null) small = `${rem} rd`;
      may = may || (actor.isOwner && ([...(e.statuses ?? [])].some((s) => OWNER_ENDS.has(s)) || e.getFlag(MODULE_ID,"rage") || e.getFlag(MODULE_ID,"flexItem") || e.getFlag(MODULE_ID,"magusArcana") || e.getFlag(MODULE_ID,"magusEnchant")));
    }
    return `<span class="sch-chip sch-active" title="${esc(title)}">${game.user.isGM&&e.getFlag(MODULE_ID,"flexItem")?`<button class="sch-correct" data-correct-ability="martial-flexibility">${esc(e.name)}</button>`:esc(e.name)}${small ? `<small>${esc(small)}</small>` : ""}${may ? x("eend", e.id, e.name) : ""}</span>`;
  }).join("")+(inspiration?`<span class="sch-chip sch-active" title="Inspiration tokens remaining this encounter">${game.user.isGM?`<button class="sch-correct" data-correct-ability="inspire-heroics">Inspire Heroics<small>${esc(inspiration.left)}/5</small></button>`:`Inspire Heroics<small>${esc(inspiration.left)}/5</small>`}${inspiration.combat===null&&actor.isOwner?x("ability-reset","inspire-heroics","encounter"):""}</span>`:"");
  const row = (label, html) => html ? `<div class="sch-row"><div class="sch-rl">${label}</div><div class="sch-chips">${html}</div></div>` : "";
  const support=Object.entries(actor.getFlag(MODULE_ID,"support")??{}).map(([id,e])=>{const label=(e.inspire?"Inspire":"Support")+" · "+e.key+" "+(e.value>0?"+":"")+e.value;return game.user.isGM?`<button class="sch-chip sch-active" data-correct-support="${esc(id)}">${esc(label)}</button>`:`<span class="sch-chip sch-active">${esc(label)}</span>`;}).join("");
  const rows = row("Cast", castChips) + row("On", onChips)+row("Support",support);
  if (!rows) return "";
  return `<section class="sch-half sch-right sch-rows" aria-label="Active"><div class="sch-rowlist">${rows}</div></section>`;
}

// ---------- ending (GM) ----------

/** Remove only items specifically granted by this maintained effect. */
async function removeGiftItems(actor,flags){
  const ids=new Set();
  for(const f of flags){
    for(const id of f?.giftItems??[]){
      if(actor.items.get(id)?.getFlag(MODULE_ID,"giftCast")===f.castId)ids.add(id);
    }
  }
  if(ids.size)await actor.deleteEmbeddedDocuments("Item",[...ids]);
}
export async function deletePowerEffects(actor,ids){
  const live=ids.filter(id=>actor.effects.get(id));
  if(!live.length)return;
  await removeGiftItems(actor,live.map(id=>flagOf(actor.effects.get(id))));
  await actor.deleteEmbeddedDocuments("ActiveEffect",live.filter(id=>actor.effects.get(id)),{schEnding:true});
}

/** Delete the effects of the given casts and the Regions of those casts. Returns the number of effects ended. */
export async function endCasts(keys, { onlyActors = null } = {}) {
  const set = new Set(keys);
  if (!set.size) return 0;
  await forgetMissing(set,x=>!onlyActors||onlyActors.has(x.actorUuid));
  const byActor = new Map();
  for (const x of powerEffects()) {
    if (!set.has(x.key) || (onlyActors && !onlyActors.has(x.actor.uuid))) continue;
    const list = byActor.get(x.actor) ?? [];
    list.push(x.effect.id);
    byActor.set(x.actor, list);
  }
  let n = 0;
  for (const [actor, ids] of byActor) {
    const live = ids.filter((id) => actor.effects.get(id));
    if (live.length) { await deletePowerEffects(actor,live); n += live.length; }
  }
  await sweepRegions(set);
  await sweepMarkers(set);
  return n;
}

/** Delete the markers of the given casts once none of their recipient effects is left. */
export async function sweepMarkers(keys) {
  const alive = new Set([...powerEffects().map((x) => x.key),...allActors().flatMap(a=>missingFor(a).map(x=>snapshotFlag(x)?.castId))]);
  const byActor = new Map();
  for (const actor of allActors()) {
    for (const e of markers(actor)) {
      const k = markerOf(e).castId;
      if (keys.has(k) && !alive.has(k)) byActor.set(actor, [...(byActor.get(actor) ?? []), e.id]);
    }
  }
  for (const [actor, ids] of byActor) {
    const live = ids.filter((id) => actor.effects.get(id));
    if (live.length) await actor.deleteEmbeddedDocuments("ActiveEffect", live);
  }
}

/** Delete Regions of the given casts once none of their effects is left. */
export async function sweepRegions(keys) {
  const scene = canvas?.scene;
  if (!scene?.regions) return;
  const alive = new Set(powerEffects().map((x) => x.key));
  const ids = scene.regions.filter((r) => {
    const k = r.getFlag?.(MODULE_ID, "cast");
    return k && keys.has(k) && !alive.has(k);
  }).map((r) => r.id);
  if (ids.length) await scene.deleteEmbeddedDocuments("Region", ids);
}

/** Region clean-up at a turn change: a lasting area Region goes when its cast has no effect left. */
export function regionStillNeeded(region) {
  const k = region.getFlag?.(MODULE_ID, "cast");
  return !!k && powerEffects().some((x) => x.key === k);
}

// ---------- expiry (SWADE's timer) ----------

function controller(actor) {
  const people = Array.from(game.users).filter((u) => u.active && !u.isGM && actor.testUserPermission(u, "OWNER"));
  return people.find((u) => u.character?.uuid === actor.uuid) ?? people[0] ?? game.users.activeGM;
}

let panel = null;

async function sendLasting(data) {
  const { request } = await import("./turns.js");
  return request({ lasting: true, ...data }, handleLastingRequest);
}

/** One row per recipient of the given casts. */
function rowsFor(caster, keys) {
  const rows = new Map();
  const effects = powerEffects((f) => f.caster === caster.uuid).filter((x) => keys.includes(x.key));
  const groups = smiteGroups(effects);
  for (const x of effects) {
    if (sharedSmite(x, groups)) continue;
    const k = recipientKey(x);
    const name = x.flag.areaSlot?"Silence (area)":x.flag.recordSlot?x.flag.recordName:x.flag.summonSlot?x.flag.summonName:x.flag.weaponId ? x.effect.name : x.flag.name || x.effect.name;
    if (!rows.has(k)) rows.set(k, { k, key: x.key, recipient: recipientId(x), name, who: x.flag.recordSlot||x.flag.areaSlot?"":x.flag.summonSlot?"Summon":x.actor.name, pool: x.flag.pool, itemId:x.flag.item??x.flag.itemId??null });
  }
  return [...rows.values()];
}

async function maintainPopup(caster, rows, keys) {
  if (panel) await panel.finish(false);
  const el = document.createElement("section");
  panel = el;
  el.className = "sch-card sch-prompt sch-maintain sch-maintain-power";
  el.setAttribute("role", "dialog");
  el.setAttribute("aria-label", "Maintain powers");
  const on = new Set(rows.map((r) => r.k));
  const fit = () => {
    // Without enough PP, rows are deselected from the bottom (no shorting: maintaining has no roll).
    const byPool = new Map();
    for (const r of rows) if (on.has(r.k)) { const p = poolOf(caster, r.pool).key; byPool.set(p, [...(byPool.get(p) ?? []), r]); }
    for (const [p, list] of byPool) {
      let left = poolOf(caster, p).value;
      for (const r of list) { if (left >= 1) left -= 1; else on.delete(r.k); }
    }
  };
  const draw = () => {
    const pools = [...new Set(rows.map((r) => poolOf(caster, r.pool).key))].map((k) => poolOf(caster, k));
    const first=rows[0];
    const marker=Array.from(caster.effects??[]).map(markerOf).find(m=>m?.castId===first?.key);
    const power=caster.items?.get(first?.itemId??marker?.item);
    const amount=recallAmount(caster,power);
    const ppText = pools.map((p) => `PP ${p.value}${p.max ? "/" + p.max : ""}`).join(" · ");
    const cost = rows.filter((r) => on.has(r.k)).length;
    const list=rows.map(r=>renderChip("row",r.k,r.name+" · "+r.who,on.has(r.k),"1 PP")).join("");
    el.innerHTML = heading(caster.name, `Maintain · ${ppText} · cost ${cost}`, portraitOf(caster)) +
      `<div class="sch-chips sch-maintain-rows">${list}</div>` +
      `<footer><button type="button" class="sch-btn" data-act="keep"${cost ? "" : " disabled"}>Maintain</button><button type="button" class="sch-btn" data-act="end">Let end</button>` +
      `<button type="button" class="sch-btn" data-act="benny" title="Spend a Benny to regain ${amount} Power Points (free action)">${bennyIcon()}+${amount} PP</button></footer>`;
    el.querySelectorAll("[data-row]").forEach((b) => b.onclick = () => {
      const k = b.dataset.row;
      if (on.has(k)) on.delete(k); else on.add(k);
      fit(); draw();
    });
    el.querySelector('[data-act="keep"]').onclick = () => el.finish(true);
    el.querySelector('[data-act="end"]').onclick = () => el.finish(false);
    el.querySelector('[data-act="benny"]').onclick = async () => {
      const k = rows[0] ? poolOf(caster, rows[0].pool).key : "general";
      await rechargePool(caster,k,amount);
      draw();
    };
  };
  el.finish = async (keep) => {
    if (panel !== el) return;
    panel = null;
    closePopup(el);
    const kept = keep ? rows.filter((r) => on.has(r.k)) : [];
    try {
      await sendLasting({ action: "maintain", caster: caster.uuid, casts: keys, keep: kept.map((r) => [r.key, r.recipient]) });
    } catch (e) { ui.notifications.error(e.message); }
  };
  el.openedAt = game.combat ? `${game.combat.round}.${game.combat.turn}` : null;
  fit();
  draw();
  showPopup(el);
}

/** Spend a Benny to regain 5 Power Points in a pool (SWPF Recharging, free action). */
// Markers of one caster that expire in the same turn change share one popup.
const due = new Map();
const seen = new Set();

/** game.swade.effectCallbacks[MARKER]: runs on the caster's first owner when SWADE expires the marker. */
function onMarkerExpired(marker) {
  const caster = marker.parent;
  const m = markerOf(marker);
  if (!caster || !m) return marker.delete?.();
  const c = game.combat;
  const stamp = `${marker.uuid}@${c?.id}.${c?.round}.${c?.turn}`;
  if (seen.has(stamp)) return;
  seen.add(stamp);
  if (seen.size > 200) seen.delete(seen.values().next().value);
  const list = due.get(caster) ?? [];
  list.push(m);
  due.set(caster, list);
  if (list.length === 1) setTimeout(() => flush(caster).catch((e) => console.error(MODULE_ID, e)), 250);
}

async function flush(caster) {
  const list = due.get(caster) ?? [];
  due.delete(caster);
  for(const m of list.filter(m=>m.fixed))await sendLasting({action:"end",caster:caster.uuid,key:m.castId});
  const auto = list.filter((m) => m.creature&&!m.fixed).map((m) => m.castId);
  const ask = list.filter((m) => !m.creature&&!m.fixed).map((m) => m.castId);
  // SWPF Special Abilities: innate powers last as long as the creature wants, with no PP.
  if (auto.length) await sendLasting({ action: "maintain", creature: true, caster: caster.uuid, casts: auto, keep: rowsFor(caster, auto).map((r) => [r.key, r.recipient]) });
  if (!ask.length) return;
  const rows = rowsFor(caster, ask);
  if (!rows.length) return sendLasting({ action: "maintain", caster: caster.uuid, casts: ask, keep: [] });
  await maintainPopup(caster, rows, ask);
}

export function installLasting() {
  game.swade?.effectCallbacks?.set(MARKER, onMarkerExpired);
  if (game.combat?.started) asked.add(game.combat.id);
  onCombatEvent("combatStart", (c) => onCombatStarted(c).catch((e) => console.error(MODULE_ID, e)));
  onCombatEvent("updateCombat", (c, change) => { if ("round" in change || "turn" in change) return onCombatStarted(c).catch((e) => console.error(MODULE_ID, e)); });
  // No answer by the next turn change ends the power.
  onCombatEvent("updateCombat", (c, change) => {
    if (("turn" in change || "round" in change) && panel && panel.openedAt !== `${c.round}.${c.turn}`) panel.finish(false);
  });
  onCombatEvent("deleteCombat", async (c) => {
    if (panel) await panel.finish(false);
    if (game.user !== game.users.activeGM) return;
    const keys = new Set([...powerEffects((f) => f.combat === c.id).map((x) => x.key),...allActors().flatMap(a=>missingFor(a).filter(x=>snapshotFlag(x)?.combat===c.id).map(x=>snapshotFlag(x).castId))]);
    await endCasts([...keys]);
  });
  // SWPF Special Abilities: innate powers terminate instantly if the creature is Incapacitated or Stunned.
  Hooks.on("createActiveEffect", async (e) => {
    if (game.user !== game.users.activeGM) return;
    const a = e.parent;
    if (!a?.uuid || !["incapacitated", "stunned"].some((s) => e.statuses?.has(s))) return;
    const keys = [...new Set(powerEffects((f) => f.caster === a.uuid && f.creature).map((x) => x.key))];
    if (keys.length) await endCasts(keys);
  });
  // Warrior's Gift Edge items belong to the maintained recipient effect.
  // Removing that effect (Maintain, Dispel, Backlash, combat end or ×)
  // removes only the exact temporary item IDs belonging to the cast.
  Hooks.on("deleteActiveEffect",async (e,options)=>{
    if(game.user!==game.users.activeGM)return;
    await rememberMissingEffect(e,options).catch(error=>console.warn(MODULE_ID,"| effect correction snapshot",error));
    const f=flagOf(e),a=e.parent;
    if(!f?.giftItems?.length||!a?.items)return;
    await removeGiftItems(a,[f]);
  });
  // Keep the caster's Active row current when effects on other actors change.
  for (const h of ["createActiveEffect", "updateActiveEffect", "deleteActiveEffect"]) {
    Hooks.on(h, (e) => {
      const bar = globalThis.swadeActionBar;
      const f = flagOf(e);
      if (bar && f?.caster && bar.actor?.uuid === f.caster) bar.render();
    });
  }
}

/** Ask the GM to end one of the caster's casts (the × on the Cast row). */
export function endFromBar(actor, key) {
  return sendLasting({ action: "end", caster: actor.uuid, key });
}

/** The × on the On row: a module power ends on this actor through the GM; anything else is deleted here. */
export async function endOnActor(actor, effectId) {
  const e = actor?.effects?.get(effectId);
  if (!e) return;
  const f = flagOf(e);
  if (f?.caster) return sendLasting({ action: "endon", caster: f.caster, key: keyOf(f), actor: actor.uuid, weaponId: f.weaponId ?? null });
  if(e.getFlag(MODULE_ID,"rage")||e.getFlag(MODULE_ID,"flexItem")){
    if(!actor.isOwner&&!game.user.isGM)return;
    const {endRage,endFlex}=await import("./edge-abilities.js");
    return e.getFlag(MODULE_ID,"rage")?endRage(e):endFlex(e);
  }
  if (!(game.user.isGM || [...(e.statuses ?? [])].some((s) => OWNER_ENDS.has(s)) || actor.isOwner&&(e.getFlag(MODULE_ID,"magusArcana")||e.getFlag(MODULE_ID,"magusEnchant")))) return;
  await e.delete();
}

/** GM side: end a cast, or settle a Maintain answer. */
export async function handleLastingRequest(req, user) {
  if (!game.user.isGM) return;
  const caster = fromUuidSync(req.caster);
  if (!caster || !(user.isGM || caster.testUserPermission(user, "OWNER"))) return;
  const mine = (f) => f.caster === caster.uuid;
  if (req.action === "endon") {
    const target = fromUuidSync(req.actor);
    if (!target || !powerEffects(mine).some((x) => x.key === req.key && x.actor.uuid === target.uuid)) return;
    if (req.weaponId) {
      // The × beside a Smite weapon ends that weapon, not the other weapons on its bearer.
      const effects = powerEffects(mine).filter((x) => x.key === req.key && x.actor.uuid === target.uuid && x.flag.swid === "smite");
      const chosen = effects.filter((x) => x.flag.weaponId === req.weaponId);
      if (!chosen.length) return;
      const others = effects.some((x) => x.flag.weaponId && x.flag.weaponId !== req.weaponId);
      const ids = (others ? chosen : effects).map((x) => x.effect.id);
      await forgetMissing(new Set([req.key]),(x,f)=>x.actorUuid===target.uuid&&(!others||f.weaponId===req.weaponId));
      await target.deleteEmbeddedDocuments("ActiveEffect", ids,{schEnding:true});
      await sweepRegions(new Set([req.key]));
      await sweepMarkers(new Set([req.key]));
    } else await endCasts([req.key], { onlyActors: new Set([target.uuid]) });
    return;
  }
  if (req.action === "end") {
    if (!powerEffects(mine).some((x) => x.key === req.key)&&!missingFor(caster).some(x=>snapshotFlag(x)?.castId===req.key)) return;
    await endCasts([req.key]);
    return;
  }
  if (req.action === "track") {
    const combat = game.combat;
    if (!combat?.started) return;
    const at = { combat: combat.id, combatant: combat.combatants.find((c) => c.actor?.uuid === caster.uuid)?.id ?? null, round: combat.round, turn: combat.turn };
    for (const pair of Array.isArray(req.casts) ? req.casts : []) {
      const [key, rounds] = Array.isArray(pair) ? pair : [];
      const c = untrackedCasts(caster).find((x) => x.key === key);
      const value = Math.max(1, Math.min(c?.dur ?? 0, Number(rounds) || 0));
      if (!c || !value) continue;
      if(c.ability){
        const e=caster.effects.get(c.ability);
        if(!e||!at.combatant)continue;
        await e.update({...turnDuration(value,"turnEnd",at),[`flags.${MODULE_ID}.combat`]:combat.id});
        if(e.getFlag(MODULE_ID,"flexItem")){
          await caster.setFlag(MODULE_ID,"martial-flexibility",{combat:combat.id});
        }
        continue;
      }
      await createMarker(caster, { castId: key, name: c.name, pool: c.pool, creature: c.creature,fixed:c.fixed, dur: c.dur, item: c.item }, value, at);
      for (const x of powerEffects((f) => f.caster === caster.uuid)) {
        if (x.key === key) await x.effect.update({ [`flags.${MODULE_ID}.power.combat`]: combat.id, [`flags.${MODULE_ID}.power.dur`]: c.dur });
      }
    }
    return;
  }
  if (req.action !== "maintain") return;
  // The recipients of the expiring casts that are not in keep end; keep costs 1 PP per recipient (none for creature
  // innate powers), and anything a pool can't pay for ends too. A cast with a recipient kept runs another full
  // Duration: the marker's rounds grow by the base Duration, so SWADE ends it that many caster turns later.
  const pairs = (list) => (Array.isArray(list) ? list : []).filter((p) => Array.isArray(p) && p.length === 2).map(([k, a]) => `${k}@${a}`);
  const keep = new Set(pairs(req.keep));
  const casts = new Set((Array.isArray(req.casts) ? req.casts : []).filter((k) => typeof k === "string"));
  // Missing recipients were not selected or paid for in the Maintain popup. Their old cast ends here.
  await forgetMissing(casts);
  const found = powerEffects(mine).filter((x) => casts.has(x.key) && !!x.flag.creature === !!req.creature);
  const smites = smiteGroups(found);
  const keepRows = new Map();
  for (const x of found) if (!sharedSmite(x, smites) && keep.has(recipientKey(x)) && !x.flag.creature) keepRows.set(recipientKey(x), poolOf(caster, x.flag.pool).key);
  const cost = new Map();
  for (const p of keepRows.values()) cost.set(p, (cost.get(p) ?? 0) + 1);
  for (const [p, n] of [...cost]) {
    if (poolOf(caster, p).value >= n) continue;
    for (const [k, q] of keepRows) if (q === p) keep.delete(k);
    cost.delete(p);
  }
  for (const [p,n] of cost) await changePP(caster,p,-n,{requireFull:true});
  const kept = [], ended = [], ending = new Map(), keptKeys = new Set();
  const keptWeaponGroups = new Set(found.filter((x) => x.flag.weaponId && keep.has(recipientKey(x))).map(actorKey));
  for (const x of found) {
    const shared = sharedSmite(x, smites);
    const label = x.flag.recordSlot?x.flag.recordName:x.flag.summonSlot?x.flag.summonName+" (summon)":`${x.flag.weaponId ? x.effect.name : x.flag.name || x.effect.name} (${x.actor.name})`;
    if (shared ? keptWeaponGroups.has(actorKey(x)) : keep.has(recipientKey(x))) {
      keptKeys.add(x.key);
      if (!shared && !kept.includes(label)) kept.push(label);
    } else {
      ending.set(x.actor, [...(ending.get(x.actor) ?? []), x.effect.id]);
      if (!shared && !ended.includes(label)) ended.push(label);
    }
  }
  for (const [actor, ids] of ending) await deletePowerEffects(actor,ids);
  for (const k of keptKeys) {
    const m = markerFor(caster, k);
    if (m) await m.update({ "duration.value": (Number(m.duration?.value) || 0) + (markerOf(m).dur || 0), "duration.expired": false });
  }
  await sweepRegions(casts);
  await sweepMarkers(casts);
  const paid = [...cost.values()].reduce((a, b) => a + b, 0);
  if (!paid && !ended.length) return;
  const parts = [];
  if (kept.length) parts.push(`maintains ${kept.map(esc).join(", ")}${paid ? ` for ${paid} PP` : ""}`);
  if (ended.length) parts.push(`lets ${ended.map(esc).join(", ")} end`);
  await ChatMessage.implementation.create({ speaker: ChatMessage.implementation.getSpeaker({ actor: caster }),
    content: `<p>${esc(caster.name)} ${parts.join("; ")}.</p>`, whisper: caster.hasPlayerOwner ? [] : [game.user.id] });
}
