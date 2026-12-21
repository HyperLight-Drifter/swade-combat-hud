// Static configuration: module id, actions on the left half, and the attack modifier chips.
// Chip values follow the SWPF Situational Rules; labels reuse SWADE's own i18n keys where the system
// has the same modifier (CONFIG.SWADE.rollModifiers), so roll breakdowns read the same as the system's.

export const MODULE_ID = "swade-combat-hud";

const PF = "modules/swpf-core-rules/assets/icons/Pathfinder_Icons_";

/** Left half. `phase` marks actions that are not built yet. */
export const VERBS = [
  { id: "trait", label: "Trait", img: `${PF}Notice.webp`, fa: "fa-solid fa-dice-d20" },
  { id: "attack", label: "Combat", img: `${PF}Fighting.webp`, fa: "fa-solid fa-sword" },
  { id: "power", label: "Power", img: `${PF}Power.webp`, fa: "fa-solid fa-wand-sparkles" },
  { id: "abilities", label: "Abilities", img: `${PF}Edge.webp`, fa: "fa-solid fa-certificate" },
  { id: "test", label: "Test", img: `${PF}Intimidation.webp`, fa: "fa-solid fa-face-angry" },
  { id: "support", label: "Support", img: `${PF}Battle.webp`, fa: "fa-solid fa-handshake-angle" },
  { id: "inventory", label: "Inventory", img: "modules/swpf-core-rules/assets/icons/Pathfinder_Icons_Gear.webp", fa: "fa-solid fa-backpack" },
];

export const COMBAT_MANEUVERS = [
  { id: "defend", label: "Defend", img: `${PF}Sheild.webp`, fa: "fa-solid fa-shield-halved" },
  { id: "disarm", label: "Disarm", img: `${PF}Action.webp`, fa: "fa-solid fa-hand" },
  { id: "grapple", label: "Grapple", img: `${PF}Athletics.webp`, fa: "fa-solid fa-hand-fist" },
  { id: "break-free", label: "Break Free", img: `${PF}Athletics.webp`, fa: "fa-solid fa-link-slash" },
  { id: "push", label: "Push", img: `${PF}Action.webp`, fa: "fa-solid fa-hands" },
  { id:"break-things",label:"Break Things",img:`${PF}Action.webp`,fa:"fa-solid fa-hammer" },
  { id:"deal-damage",label:"Deal Damage",img:`${PF}Action.webp`,fa:"fa-solid fa-burst" },
];

/**
 * Attack chips.
 * row: which right-half row the chip sits in.
 * group: chips in the same group exclude each other.
 * excludes: other chip ids switched off when this one is switched on.
 * skills: chip only offered when the attack uses one of these skill swids.
 * attack / damage: modifier added to the trait / damage roll. labelKey is a SWADE i18n key.
 * nonStacking: "cover" | "illumination" -> merged with the system's own best cover/illumination.
 */
export const CHIPS = {
  ran: { row: "options", text: "Ran", hint: "", attack: { labelKey: "SWADE.Running", value: -2 } },
  aim2: {row:"options",group:"aim",text:"Aim +2",attack:{label:"Aim",value:2}},
  aim4: {row:"options",group:"aim",text:"Aim · offset 4"},
  wild: {
    row: "options", text: "Wild Attack", hint: "+2/+2 dmg", skills: ["fighting", "athletics"],
    excludes: ["desp2", "desp4"], status: "wild-attack",
  },
  desp2: {
    row: "options", text: "Desp. +2", hint: "", group: "desp", skills: ["fighting"], excludes: ["wild"],
    attack: { labelKey: "SWADE.DesperateAttack.2", value: 2 }, damage: { labelKey: "SWADE.DesperateAttack.2", value: -2 },
  },
  desp4: {
    row: "options", text: "Desp. +4", hint: "", group: "desp", skills: ["fighting"], excludes: ["wild"],
    attack: { labelKey: "SWADE.DesperateAttack.4", value: 4 }, damage: { labelKey: "SWADE.DesperateAttack.4", value: -4 },
  },
  drop: {
    row: "options", text: "The Drop", hint: "+4/+4",
    attack: { label: "The Drop", value: 4 }, damage: { label: "The Drop", value: 4 },
  },
  touch: { row: "options", text: "Touch", hint: "+2", skills: ["fighting"], attack: { label: "Touch Attack", value: 2 }, noDamage: true },
  nonlethal: { row: "options", text: "Nonlethal", hint: "", skills: ["fighting"], nonlethal: true },

  limb: { row: "called", group: "called", text: "Limb", hint: "", location: "limb", attack: { labelKey: "SWADE.CalledShot.Limbs", value: -2 } },
  hand: { row: "called", group: "called", text: "Hand", hint: "", location: "hand", attack: { labelKey: "SWADE.CalledShot.Hand", value: -4 } },
  disarmItem: {row:"called",group:"called",text:"Item"},
  objectTiny: {row:"itemscale",group:"objectscale",text:"Tiny",objectScale:-6,hint:"-6"},
  objectVerySmall: {row:"itemscale",group:"objectscale",text:"Very small",objectScale:-4,hint:"-4"},
  objectSmall: {row:"itemscale",group:"objectscale",text:"Small",objectScale:-2,hint:"-2"},
  objectNormal: {row:"itemscale",group:"objectscale",text:"Normal",objectScale:0,hint:"+0"},
  objectLarge: {row:"itemscale",group:"objectscale",text:"Large",objectScale:2,hint:"+2"},
  objectHuge: {row:"itemscale",group:"objectscale",text:"Huge",objectScale:4,hint:"+4"},
  objectGargantuan: {row:"itemscale",group:"objectscale",text:"Gargantuan",objectScale:6,hint:"+6"},
  head: {
    row: "called", group: "called", text: "Head/Vitals", hint: "+4 dmg", location: "head",
    attack: { labelKey: "SWADE.CalledShot.HeadOrVitals", value: -4 }, damage: { labelKey: "SWADE.CalledShot.HeadOrVitals", value: 4 },
  },
  face: {
    row: "called", group: "called", text: "Face", hint: "open helmet, +4 dmg", location: "face",
    attack: { label: "Called Shot: Face", value: -5 }, damage: { labelKey: "SWADE.CalledShot.HeadOrVitals", value: 4 },
  },

  coverL: { row: "cover", group: "cover", text: "Light", nonStacking: "cover", attack: { labelKey: "SWADE.Cover.Light", value: -2 } },
  coverM: { row: "cover", group: "cover", text: "Medium", nonStacking: "cover", attack: { labelKey: "SWADE.Cover.Medium", value: -4 } },
  coverH: { row: "cover", group: "cover", text: "Heavy", nonStacking: "cover", attack: { labelKey: "SWADE.Cover.Heavy", value: -6 } },
  coverT: { row: "cover", group: "cover", text: "Near total", nonStacking: "cover", attack: { labelKey: "SWADE.Cover.Total", value: -8 } },

  dim: { row: "light", group: "light", text: "Dim", nonStacking: "illumination", attack: { labelKey: "SWADE.Illumination.Dim", value: -2 } },
  dark: { row: "light", group: "light", text: "Dark", nonStacking: "illumination", attack: { labelKey: "SWADE.Illumination.Dark", value: -4 } },
  pitch: { row: "light", group: "light", text: "Pitch dark", nonStacking: "illumination", attack: { labelKey: "SWADE.Illumination.Pitch", value: -6 } },

  multi2: { row: "multi", group: "multi", text: "2 actions", attack: { labelKey: "SWADE.MAPenalty.Label", value: -2 } },
  multi3: { row: "multi", group: "multi", text: "3 actions", attack: { labelKey: "SWADE.MAPenalty.Label", value: -4 } },
};

/** Right-half rows for Attack, in display order. "mode" and "damage" only appear when the weapon defines alternatives. */
export const ATTACK_ROWS = [
  { id: "weapon", label: "Weapon" },
  { id: "mode", label: "Mode" },
  { id: "rof", label: "Rate of Fire" },
  { id: "damage", label: "Damage" },
  { id: "options", label: "Options" },
  { id: "called", label: "Called shot" },
  { id: "itemscale", label: "Item scale" },
  { id: "cover", label: "Cover" },
  { id: "light", label: "Illumination" },
  { id: "multi", label: "Multi-action" },
];

export function disarmLocation(chips) {
  const ids=new Set(chips);
  return ids.has("disarmItem")?"item":ids.has("hand")?"hand":"limb";
}
export function disarmObjectScale(chips) {
  if(disarmLocation(chips)!=="item")return null;
  return [...chips].map(id=>CHIPS[id]?.objectScale).find(v=>v!=null)??-4;
}
export function normalizeDisarm(chips) {
  if(![...chips].some(id=>["limb","hand","disarmItem"].includes(id)))chips.add("limb");
  if(chips.has("disarmItem")) {
    if(![...chips].some(id=>CHIPS[id]?.row==="itemscale"))chips.add("objectVerySmall");
  } else for(const id of [...chips])if(CHIPS[id]?.row==="itemscale")chips.delete(id);
  chips.delete("touch");
}
const nativeChips={
  ran:["trait","running"],desp2:["attack","desperate2","damage","desperate2"],desp4:["attack","desperate4","damage","desperate4"],
  limb:["attack","calledLimbs"],hand:["attack","calledHand"],head:["attack","calledHeadVitals","damage","calledHeadVitals"],
  coverL:["cover","light"],coverM:["cover","medium"],coverH:["cover","heavy"],coverT:["cover","total"],
  dim:["illumination","dim"],dark:["illumination","dark"],pitch:["illumination","pitch"]
};
export function loadNativeChips(){
  const groups=globalThis.CONFIG?.SWADE?.rollModifiers??{};
  for(const [id,[group,key,dg,dk]] of Object.entries(nativeChips)){
    for(const [kind,g,k] of [["attack",group,key],["damage",dg,dk]]){
      const m=groups[g]?.modifiers?.[k];
      if(m&&CHIPS[id][kind])Object.assign(CHIPS[id][kind],{labelKey:m.label,value:Number(m.value)});
    }
  }
}
/** Resolve a chip modifier to {label, value} using SWADE's localization when a key is given. */
export function chipMod(def) {
  if (!def) return null;
  const label = def.labelKey ? game.i18n.localize(def.labelKey) : def.label;
  return { label, value: def.value };
}

/** Short tag for a chip on the chat card, so the table sees which options the roll used. */
export function chipTag(id, actorRunning = null) {
  const def = CHIPS[id];
  if (!def) return id;
  if (id === "ran") return `Ran ${actorRunning ?? ""}`.trim();
  if (def.row === "cover") return `${def.text} cover`;
  if (def.row === "light") return def.text === "Dim" ? "Dim light" : def.text;
  if (def.row === "called") return `Called shot: ${def.text}`;
  return def.text;
}
