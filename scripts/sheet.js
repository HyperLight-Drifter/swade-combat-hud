// Sheet clicks load the action bar (0.9.0, MG 2026-12-19: one way to roll, as Better Rolls 2 took over sheet clicks).
// On a character or NPC sheet (SWADE 6.0.4 ActorSheetV2 actions), a click on an attribute (rollAttribute), a skill
// (rollSkill), a weapon or a power (showItem) loads it into the bar for that actor's token on this scene instead of
// SWADE's dialog or chat card. Shift-click keeps SWADE's own behaviour; so does an actor with no token on this scene,
// any other item, and damage-only rolls. The listener runs in the capture phase, before the sheet's own actions.
import { MODULE_ID } from "./config.js";
const bound = new WeakSet();

function itemIdAt(el) {
  const holder = el.closest("[data-item-id], [data-document-id]");
  return holder?.dataset.itemId ?? holder?.dataset.documentId ?? null;
}

/** What a click on the sheet would roll, as a bar load: { kind: "trait"|"weapon"|"power", id }, or null. */
export function sheetLoad(actor, el) {
  const action = el?.dataset?.action;
  if (action === "rollAttribute") return el.dataset.attribute ? { kind: "trait", id: el.dataset.attribute } : null;
  if (action === "rollSkill") {
    const id = el.parentElement?.dataset?.itemId ?? itemIdAt(el);
    return actor.items.get(id)?.type === "skill" ? { kind: "trait", id } : null;
  }
  if (action === "showItem") {
    const item = actor.items.get(itemIdAt(el));
    if (item?.type === "weapon") return { kind: "weapon", id: item.id };
    if (item?.type === "power") return { kind: "power", id: item.id };
  }
  return null;
}

function onClick(app, ev) {
  const bar = globalThis.swadeActionBar;
  if (!bar || ev.button !== 0 || ev.shiftKey || ev.ctrlKey || ev.metaKey || ev.altKey) return;
  const actor = app.actor;
  if (!actor?.isOwner || !["character", "npc"].includes(actor.type)) return;
  const el = ev.target.closest?.("[data-action]");
  if (!el || !app.element?.contains(el)) return;
  const load = sheetLoad(actor, el);
  if (!load) return;
  const token = app.token?.object ?? actor.getActiveTokens?.(true)?.[0] ?? null;
  if (!token || token.document?.parent !== canvas?.scene) return;
  ev.preventDefault();
  ev.stopImmediatePropagation();
  ev.stopPropagation();
  bar.loadFrom(token, load).catch((e) => ui.notifications.error(e.message));
}

export function installSheetClicks() {
  Hooks.on("renderSwadeItemSheetV2", addMagicalWeaponField);
  Hooks.on("renderActorSheetV2", (app) => {
    const root = app.element;
    if (!root || bound.has(root)) return;
    bound.add(root);
    root.addEventListener("click", (ev) => onClick(app, ev), true);
  });
}

/** Magical damage is an item property, not a global attack modifier.
 * Wondrous Items use SWPF's native category; a normal weapon has an explicit per-item flag.
 */
export function isMagicalWeapon(item) {
  return !!item&&(String(item.system?.category??"").trim().toLowerCase()==="wondrous items" ||
    item.type==="weapon"&&item.getFlag?.(MODULE_ID,"magicalWeapon")===true);
}

function addMagicalWeaponField(app) {
  const item=app.item;
  if(item?.type!=="weapon")return;
  const root=app.element;
  const damage=root?.querySelector('input[name="system.damage"]')?.closest(".form-group");
  if(!damage||root.querySelector("[data-sch-magical-weapon]"))return;
  const field=document.createElement("div");
  field.className="form-group";
  field.dataset.schMagicalWeapon="true";
  const label=document.createElement("label");
  const box=document.createElement("input");
  box.type="checkbox";
  box.id=`sch-magical-${app.id}`;
  box.checked=isMagicalWeapon(item);
  box.disabled=!item.isOwner||!app.isEditable||String(item.system?.category??"").trim().toLowerCase()==="wondrous items";
  label.htmlFor=box.id;
  label.textContent="Magical";
  const inputs=document.createElement("span");
  inputs.className="form-fields";
  inputs.append(box);
  field.append(label,inputs);
  damage.after(field);
  box.addEventListener("change",async ev=>{
    ev.stopPropagation();
    box.disabled=true;
    try{await item.setFlag(MODULE_ID,"magicalWeapon",box.checked);}
    catch(e){box.checked=isMagicalWeapon(item);ui.notifications.error(e.message);}
    finally{box.disabled=!item.isOwner||!app.isEditable;}
  });
}
