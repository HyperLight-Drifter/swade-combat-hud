// UI state: which actor the bar is for, what is loaded, and per-turn memory (Ran).
import { CHIPS, MODULE_ID } from "./config.js";
import { hasEdge } from "./swade.js";

/** Track whether Run was performed this turn. Its penalty remains an action choice. */
const turnMemory = new Map();

export const state = {
  mode: "idle", // idle | choosing | loaded | busy
  verb: null,
  itemId: null,
  disarm:false,
  breakThings:false,
  hardnessPreset:null,hardnessCustom:"",
  multiMode: null, // Selected before rolling. The live dice belong to the bar after rolling.
  actionKey: "formula", // "formula" = the weapon's own attack, else an additional trait action key
  damageKey: "damage", // "damage" = the weapon's own damage, else an additional damage action key
  chips: new Set(),
  edgeChoices: {},
  zonePre: {},
  zoneOff: new Set(),
  pmods: new Set(),
  pweapons: new Map(),
  psilenceUnwilling: new Map(),
  shorting: 0,
  summonCount:0,summonTraits:0,zombieSize:0,
};

/** Material and custom Hardness are mutually exclusive. A preset can be deselected. */
export function chooseHardnessPreset(value) {
  const n=Number(value);
  state.hardnessPreset=state.hardnessPreset===n?null:n;
  state.hardnessCustom="";
}
export function editHardness(value) {
  state.hardnessCustom=value;
  state.hardnessPreset=null;
}
/** The token the bar acts for: the single controlled token, else the user's character's active token. */
export function currentToken() {
  const controlled = canvas?.tokens?.controlled ?? [];
  if (controlled.length === 1) return controlled[0];
  if (controlled.length > 1) return null;
  const ch = game.user.character;
  if (!ch) return null;
  return ch.getActiveTokens(true)[0] ?? null;
}

export function currentActor() {
  const t = currentToken();
  const a = t?.actor ?? null;
  if (!a || !a.isOwner) return null;
  if (!["character", "npc"].includes(a.type)) return null;
  return a;
}

export function memoryFor(actor) {
  const key = actor.uuid;
  if (!turnMemory.has(key)) turnMemory.set(key, { ran: false });
  return turnMemory.get(key);
}

/** Ran applies to one action: preselected on the first action after Run, deselectable, then cleared. */
export function preselectRan(actor) {
  if (actor && memoryFor(actor).ranPending) state.chips.add("ran");
}
export function consumeRan(actor) {
  if (actor) memoryFor(actor).ranPending = false;
}

/** New turn or round: forget Ran for everyone. */
export function resetTurnMemory() {
  turnMemory.clear();
}


/** Running penalty: -2, or -1 with Steady Hands (SWPF Edge Summaries). */
export function runningValue(actor) {
  return hasEdge(actor, "steady-hands") ? -1 : -2;
}

export function resetAction() {
  Object.assign(state,{abilityId:null,abilityChoice:null,abilityTrait:null,abilitySkill:null,abilityPool:null,abilityFatigue:1,disarm:false,breakThings:false,hardnessPreset:null,hardnessCustom:"",flat:0,flatDamage:0,testItem:null,rate:1,trait:null,recipientKey:null,skipSupport:false,defense:null,
    choice:"distracted",feint:false,group:false,noWild:false,charge:false,
    shape:null,excluded:new Set(),pin:null,powerId:null,magicPower:null,spellstrikeWeapon:null,spellstrikeChoice:null,spellstrikeTrue:false,spellstrikeWeaponDamage:0,pcastTrait:null,pmods:new Set(),pweapons:new Map(),aspect:null,ptrait:null,pchoice:null,psilenceUnwilling:new Map(),psize:1,summonCount:0,summonTraits:0,zombieSize:0,cantrip:false,mraise:false,godMode:false,pdamage:null,pcastAction:null,manualDamage:"",manualAP:0,manualHeavy:false,supportManual:0,shorting:0,blindPre:null,zonePre:{},zoneOff:new Set()});
  state.mode = "idle";
  state.verb = null;
  state.itemId = null;
  state.multiMode = null;
  state.actionKey = "formula";
  state.damageKey = "damage";
  state.chips = new Set();
  state.edgeChoices = {};
}

/** SWPF Blind applied by the module: 2, or 4 with a raise; 0 when not blind. */
export function blindLevel(actor) {
  let n = 0;
  for (const e of actor?.effects ?? []) {
    const b = e.getFlag?.(MODULE_ID, "power")?.blind;
    if (b && !e.disabled && !e.system?.conditionalEffect) n = Math.max(n, Number(b) || 0);
  }
  return n;
}

/**
 * MG 2026-12-19: a Blind actor gets the Illumination chip preselected on rolls that need sight (Dim for -2, Dark
 * for -4), never locked. A lighting choice already made stays; a new trait choice replaces only our preselection.
 */
export function preselectBlind(actor, sight) {
  if (state.blindPre) { state.chips.delete(state.blindPre); state.blindPre = null; }
  const n = blindLevel(actor);
  if (!n || !sight || ["dim", "dark", "pitch"].some((id) => state.chips.has(id))) return;
  const id = n >= 4 ? "dark" : "dim";
  state.chips.add(id);
  state.blindPre = id;
}

// SWADE 6.0.4 attack-modifier Region behaviour values (data/region/attackModifiers.ts) as bar chips.
const ZONE_CHIPS = { cover: { light: "coverL", medium: "coverM", heavy: "coverH", total: "coverT" }, light: { dim: "dim", dark: "dark", pitch: "pitch" } };

/** The worst cover and lighting of SWADE's attack-modifier zones under one token: { cover, light } chip ids. */
export function zoneChips(token) {
  const out = { cover: null, light: null };
  const worse = (row, id) => { if (id && (!out[row] || CHIPS[id].attack.value < CHIPS[out[row]].attack.value)) out[row] = id; };
  for (const r of token?.document?.regions ?? []) {
    for (const b of r.behaviors ?? []) {
      if (b.disabled || b.type !== "attackModifiers") continue;
      worse("cover", ZONE_CHIPS.cover[b.system?.cover]);
      worse("light", ZONE_CHIPS.light[b.system?.illumination]);
    }
  }
  return out;
}

/**
 * MG 2026-12-19: on an attack or a power at someone, a single target standing in SWADE map zones preselects the
 * zone's cover and lighting chips, never locked. A row the player touched for this action is left alone; for
 * lighting, a Blind preselection stays unless the zone is darker. Returns true when the chips changed.
 */
export function preselectZones(actor, token) {
  if (!actor || !["attack", "power"].includes(state.verb)) return false;
  const targets = [...(game.user?.targets ?? [])].filter((t) => t !== token);
  const want = targets.length === 1 ? zoneChips(targets[0]) : { cover: null, light: null };
  let changed = false;
  for (const row of ["cover", "light"]) {
    if (state.zoneOff.has(row)) continue;
    const had = state.zonePre[row];
    let id = want[row];
    if (row === "light" && id && state.blindPre && CHIPS[state.blindPre].attack.value <= CHIPS[id].attack.value) id = null;
    if (had === id) continue;
    if (had) state.chips.delete(had);
    if (id && [...state.chips].some((c) => CHIPS[c]?.row === row && c !== state.blindPre)) id = null;
    if (id && row === "light" && state.blindPre) { state.chips.delete(state.blindPre); state.blindPre = null; }
    if (id) state.chips.add(id);
    state.zonePre[row] = id ?? null;
    changed = true;
  }
  return changed;
}

/** Trait rolls that need sight (agreed list): Notice, Thievery, Repair, Healing, Survival; Fighting and Shooting in Tests. */
export function sightTrait(verb, item) {
  const swid = item?.system?.swid ?? "";
  if (["notice", "thievery", "repair", "healing", "survival"].includes(swid)) return true;
  return verb === "test" && ["fighting", "shooting"].includes(swid);
}

/** Chips that are on for this action: manual selections plus the actor's current Wild Attack status. */
export function activeChips(actor) {
  const on = new Set(state.chips);

  // Wild Attack lasts the whole turn once taken (SWPF Situational Rules), so the status turns it on.
  if (actor?.statuses?.has("wild-attack")) on.add("wild");
  return on;
}

/** Toggle a chip, honouring groups and exclusions. Selections are local to the loaded action. */
export function toggleChip(actor, id) {
  const def = CHIPS[id];
  if (!def) return;
  const store = state.chips;
  const on = activeChips(actor);
  const turningOn = !on.has(id);

  if (isLocked(actor, id)) return;
  if (def.row === "light") state.blindPre = null;
  if (def.row === "light" || def.row === "cover") { state.zoneOff.add(def.row); state.zonePre[def.row] = null; }
  if (!turningOn) {
    store.delete(id);
    return;
  }
  for (const [otherId, other] of Object.entries(CHIPS)) {
    if (otherId === id) continue;
    const clash = (def.group && other.group === def.group) || def.excludes?.includes(otherId) || other.excludes?.includes(id);
    if (!clash) continue;
    state.chips.delete(otherId);

  }
  store.add(id);
}

/**
 * Locked chips can't be changed: the Desperate Attack chips while the Wild Attack status is on, since the
 * two can't be combined. Wild Attack itself is not locked: clicking it removes the status (bar.js).
 */
export function isLocked(actor, id) {
  if (!actor?.statuses?.has("wild-attack")) return false;
  return id !== "wild" && !!CHIPS[id]?.excludes?.includes("wild");
}
