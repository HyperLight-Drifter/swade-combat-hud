import {coveredMacros} from "./action-policy.js";
// The SWADE item is the source of truth. This reader works with the *prepared*
// actions (including resolved Activities), not the raw source or item names.
import {getTrait} from "./swade.js";
import {manualEncounterCharges} from "./encounter-charges.js";

const kinds = new Set(["trait", "damage", "resist", "macro"]);
// Combat/Power have their own menus; standalone Actions belong to the system Action tab.

export const nativeId = item => "native:" + item.id;
export const isNativeId = id => typeof id === "string" && id.startsWith("native:");
export function nativeItem(actor,id) {
  return isNativeId(id) ? actor?.items?.get(id.slice(7)) : null;
}
export function nativeChoices(item, { specialized = new Set() } = {}) {
  if (!item || ["power","action"].includes(item.type)) return [];
  if(item.system?.swid==="magus-arcana"&&specialized.has("magus-arcana"))return [];
  // Do not offer gear in storage or an empty stack. A carried consumable can be used.
  if (item.isPhysicalItem && (Number(item.system.quantity) <= 0 || Number(item.system.equipStatus) === 0)) return [];
  const s = item.system;
  const chargeChoices=item.type==="consumable"?[]:manualEncounterCharges(item).map(c=>({id:"charge:"+c.id,key:c.id,type:"charge",name:c.name,remaining:c.value,max:c.max}));
  // Weapon attacks remain in Combat; an independent manual use belongs to Inventory.
  if(item.type==="weapon")return chargeChoices;
  const result = [];

  if (String(s.actions?.trait ?? "").trim())
    result.push({ id:"formula", key:"formula", type:"trait", name:s.actions.trait, base:true, override:s.actions.trait });
  for (const [key, a] of Object.entries(s.actions?.additional ?? {})) {
    if (!kinds.has(a?.type) || (a.type === "macro" && (!a.uuid || specialized.has(coveredMacros.get(a.uuid))))) continue;
    result.push({ ...a, id:"action:"+key, key, name:a.name || a.type });
  }
  // An item effect that transfers is passive, including a disabled one. Never
  // toggle it through this generic reader. Non-transfer effects are explicit
  // Apply choices, not guessed success/raise effects or automatic follow-ups.
  for (const e of item.effects ?? []) {
    if (e.transfer === false) result.push({ id:"effect:"+e.id, key:e.id, type:"effect", name:e.name, effect:e });
  }
  if(item.type==="consumable"&&(s.subtype==="regular"||!s.subtype))result.push({id:"consume",key:"consume",type:"consume",name:"Use"});
  return [...result,...chargeChoices];
}
export const inventoryItem=item=>!!item.isPhysicalItem;
export function nativeEntries(actor, specialized = new Set(), inventory=false) {
  return [...actor.items].filter(item=>inventoryItem(item)===inventory).flatMap(item => {
    const choices = nativeChoices(item, {specialized});
    return choices.length ? [{id:nativeId(item),item,choices}] : [];
  }).sort((a,b)=>a.item.name.localeCompare(b.item.name));
}
export function nativeChoice(actor, id, selected, specialized = new Set()) {
  const item=nativeItem(actor,id), choices=nativeChoices(item,{specialized});
  return {item,choices,action:selected==null?choices[0]:choices.find(c=>c.id===selected)};
}
export function nativeTrait(actor,item,action) {
  const name=String(action?.override || item?.system?.actions?.trait || "").trim();
  const attr=name.toLowerCase();
  if (Object.hasOwn(actor.system?.attributes ?? {}, attr)) return attr;
  return getTrait(name,actor);
}
export function nativeTraitMods(item,action) {
  return [
    ...(action?.modifier ? [{label:action.name,value:action.modifier}] : []),
    ...(item.traitModifiers ?? []),
  ];
}
export const nativeNeedsTarget = action => ["resist","effect"].includes(action?.type) || action?.type==="macro"&&action.macroActor==="target";
export const nativeAllowsTarget = action => !!action && !["consume","charge"].includes(action.type) && !(action.type==="macro"&&action.macroActor==="self");
