// Improvised weapons (SWPF Gear, Improvised Weapons): Light, Medium and Heavy are offered in the weapon
// strip as temporary items. They use the SWPF compendium items when present (Fighting, with an Athletics
// throw), else the same data built in. Nothing is written to the actor.
import { MODULE_ID } from "./config.js";

const IDS = { light: "schImprovLight00", medium: "schImprovMedium0", heavy: "schImprovHeavy00" };
const BUILT_IN = {
  light: ["Improvised Weapon (Light)", "@str+d4", "3/6/12", "d4", "icons/consumables/drinks/alcohol-beer-stein-wooden-metal-brown.webp"],
  medium: ["Improvised Weapon (Medium)", "@str+d6", "2/4/8", "d6", "icons/commodities/wood/furniture-stool-brown.webp"],
  heavy: ["Improvised Weapon (Heavy)", "@str+d8", "1/2/4", "d8", "icons/commodities/stone/boulder-black.webp"],
};
let sources = null;

function builtIn(size) {
  const [name, damage, range, minStr, img] = BUILT_IN[size];
  return { name, type: "weapon", img, system: { swid: `improvised-weapon-${size}`, damage, range, rangeType: 0, minStr,
    ap: 0, rof: 0, shots: 0, currentShots: 0, quantity: 1, equipStatus: 4,
    actions: { trait: "Fighting", traitMod: "", dmgMod: "", additional: { athletics: { name: "Athletics", type: "trait" } } } } };
}

/** Read the SWPF items once (ready hook). Missing pack or item: the built-in data. */
export async function loadImprovised() {
  const found = {};
  try {
    const pack = game.packs?.get("swpf-core-rules.swpf-gear");
    const index = pack ? await pack.getIndex({ fields: ["system.swid"] }) : [];
    for (const size of Object.keys(IDS)) {
      const entry = [...index].find((e) => e.system?.swid === `improvised-weapon-${size}`);
      if (entry) found[size] = (await pack.getDocument(entry._id))?.toObject();
    }
  } catch (err) {
    console.warn(`${MODULE_ID} | improvised weapons from the compendium failed, using built-in data`, err);
  }
  sources = Object.fromEntries(Object.keys(IDS).map((size) => [size, found[size] ?? builtIn(size)]));
}

/** Fresh temporary items for this actor (derived data follows the actor's current Strength). */
export function improvisedItems(actor) {
  if (!actor?.system?.attributes?.strength || actor.type === "vehicle") return [];
  sources ??= Object.fromEntries(Object.keys(IDS).map((size) => [size, builtIn(size)]));
  return Object.entries(IDS).map(([size, id]) => {
    const data = foundry.utils.deepClone(sources[size]);
    data._id = id;
    data.system.equipStatus = 4;
    data.flags = { ...(data.flags ?? {}), [MODULE_ID]: { improvised: size } };
    return new CONFIG.Item.documentClass(data, { parent: actor });
  });
}

/** Spiritual Weapon is a virtual weapon derived from the maintained power effect.
 * Nothing is added to inventory or equipped on the actual actor. The effect ID
 * is its stable Combat/card identity for as long as that cast is active. */
export function spiritualWeapons(actor){
  if(!actor)return [];
  return [...(actor.effects??[])].flatMap(e=>{
    const f=e.getFlag?.(MODULE_ID,"power"),w=f?.spiritualWeapon;
    if(!w||!w.trait||!w.damage||e.disabled||e.isSuppressed||e.duration?.expired)return [];
    return [new CONFIG.Item.documentClass({
      _id:e.id,name:"Spiritual Weapon",type:"weapon",img:e.img,
      flags:{[MODULE_ID]:{spiritualWeapon:true}},
      system:{swid:"sch-spiritual-weapon",damage:w.damage,range:"",rangeType:0,quantity:1,equipStatus:3,ap:w.ap??0,
        isHeavyWeapon:!!w.heavy,parry:0,minStr:"",rof:1,shots:0,currentShots:0,
        actions:{trait:w.trait,traitMod:"",dmgMod:w.dmgMod??"",additional:{}}}
    },{parent:actor})];
  });
}
export const isSpiritualWeapon=item=>!!item?.getFlag?.(MODULE_ID,"spiritualWeapon");

/** An actor's item by id, improvised weapons included. */
export function itemOf(actor, id) {
  if (!actor || !id) return null;
  return actor.items.get(id) ?? (Object.values(IDS).includes(id) ? improvisedItems(actor).find((i) => i.id === id) : spiritualWeapons(actor).find(i=>i.id===id)) ?? null;
}

export const isImprovised = (item) => /^improvised-weapon/.test(item?.system?.swid ?? "");
/** Not stored on the actor: never consume or update it. */
export const isTemporary = (item) => isSpiritualWeapon(item)||(Object.values(IDS).includes(item?.id) && !item.actor?.items.has(item.id));
