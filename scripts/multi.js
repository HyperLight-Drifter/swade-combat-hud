import {assignedSightMods} from "./edge-mods.js";
import {visionPenalty,illuminationMod} from "./ancestries.js";
import { CHIPS, MODULE_ID, chipMod, disarmObjectScale, normalizeDisarm } from "./config.js";
import { additionalActions, assignedModifiers, distanceInSquares, hasEdge, show3d } from "./swade.js";
import { attackModifiers, buildAttackContext, performAttack, rollHitDamage, targetNumber, throwTooFar } from "./attack.js";
import { saveCard, hitRecord } from "./card.js";
import { itemOf,isSpiritualWeapon } from "./improvised.js";
import { applyPowerCtx, arcaneResistance, isHostile } from "./powers.js";

export function perTarget(id) {
  return ["cover","light","called","itemscale"].includes(CHIPS[id]?.row) || id === "drop";
}

function weaponText(item) {
  return [item.system.notes, item.system.description].join(" ").replace(/<[^>]*>/g,"").replace(/&nbsp;/g," ");
}
export function reach(item) {
  const sys = item.system;
  const listed = weaponText(item).match(/\breach\b[^\d]{0,8}(\d+)/i);
  if (listed) return 1 + Number(listed[1]);
  if (sys.reach != null && sys.reach !== "") return 1 + (Number(sys.reach) || 0);
  if (["spear","trident","glaive","halberd","guisarme","ranseur","staffquarterstaff"].includes(sys.swid)) return 2;
  if (["pike","lance"].includes(sys.swid)) return 3;
  return /^\d+$/.test(sys.range) ? Math.max(1,Number(sys.range)) : 1;
}

function quickReload(actor,item) {
  const text = weaponText(item);
  const reload = text.match(/\breload\b[^\d]{0,8}(\d+)/i);
  const cost = reload ? Number(reload[1]) : Number(item.system.reload ?? 0);
  return cost <= (hasEdge(actor,"rapid-reload") ? 1 : 0);
}

// A matching item action takes precedence over the generic Edge.
export function modes(ctx) {
  const { actor,item,swid } = ctx;
  if(isSpiritualWeapon(item))return [];
  const melee = swid === "fighting";
  const shooting = swid === "shooting";
  const max = shooting ? Math.max(1,Math.trunc(Number(item.system.rof)||1)) : 1;
  const list = [];
  const add = (kind, name, count, action = null, penalty = 0) => {
    const cost = action?.resourcesUsed != null && action.resourcesUsed !== "" ?
      Number(action.resourcesUsed) : kind === "rapid" || kind === "rof" || (!melee && !item.isMeleeWeapon) ? count : 0;
    list.push({ kind,name,count,key:action?.key ?? null,penalty,cost });
  };
  for (const a of additionalActions(item,"trait")) {
    const n = Math.trunc(Number(a.dice));
    if (/\bsweep\b/i.test(a.name)) {
      add("sweep",a.name,1,a, a.modifier || /improved/i.test(a.name) || hasEdge(actor,"improved-sweep") ? 0 : -2);
    } else if (n > 1 || /\b(frenzy|rapid shot)\b/i.test(a.name)) {
      const kind = /frenzy/i.test(a.name) ? "frenzy" : /rapid shot/i.test(a.name) ? "rapid" : "pool";
      add(kind,a.name,n>1 ? n : 2,a);
    }
  }
  const has = key => hasEdge(actor,key) || hasEdge(actor,"improved-"+key);
  if (melee && has("frenzy") && !list.some(m=>m.kind==="frenzy")) add("frenzy","Frenzy",2);
  const twoHands = Number(item.system.equipStatus) === 5 || /two[ -]hand/i.test(weaponText(item));
  if (melee && has("sweep") && (twoHands || actor.type === "npc") && !list.some(m=>m.kind==="sweep")) {
    add("sweep","Sweep",1,null,hasEdge(actor,"improved-sweep") ? 0 : -2);
  }
  if (shooting && has("rapid-shot") && quickReload(actor,item) && !list.some(m=>m.kind==="rapid")) {
    add("rapid","Rapid Shot",max+1);
  }
  for (let n=2; n<=max; n++) add("rof","RoF "+n,n);
  return list;
}

export function sweepTargets(ctx) {
  const range = reach(ctx.item);
  return canvas.tokens.placeables.filter(t => t !== ctx.token && t.visible && t.actor &&
    (game.user.isGM || !t.document.hidden) && ["npc","character"].includes(t.actor.type) &&
    distanceInSquares(ctx.token.document,t.document) <= range + 0.001 &&
    !t.checkCollision?.(ctx.token.center, {type:"move",mode:"any"}));
}

/** The dice a multi-attack assigns, highest first (MG: dice on the cursor ordered by value). */
export function retained(card) {
  return card.dice.map((d,index)=>({...d,index})).filter(d=>!d.discarded).sort((a,b)=>b.result-a.result);
}

/**
 * Benny/free reroll of a multi-die attack (SWPF Rerolls: "keep any set you like"). No TN: the dice are not
 * assigned yet. One set at least as high die for die (both sorted) is kept; otherwise the player picks.
 * Returns "new", "old" or "ask".
 */
export function compareSets(oldVals,newVals) {
  const a=[...oldVals].sort((x,y)=>y-x), b=[...newVals].sort((x,y)=>y-x);
  if(a.length!==b.length) return "ask";
  if(a.every((v,i)=>v>=b[i])) return "old";
  if(b.every((v,i)=>v>=a[i])) return "new";
  return "ask";
}

function context(card) {
  const token = fromUuidSync(card.tokenUuid)?.object;
  const actor = token?.actor;
  const item = itemOf(actor, card.itemId);
  if (!actor?.isOwner || !item || actor.uuid !== card.actorUuid) throw Error("Select the original attacker on its scene.");
  return applyPowerCtx({...buildAttackContext({actor,token,item,actionKey:card.actionKey,damageKey:card.damageKey,chips:card.chips}),flatDamage:card.flatDamage,edgeChoices:card.edgeChoices,disarm:!!card.disarm},card);
}

function clear() {
  for (const t of [...game.user.targets]) t.setTarget(false,{releaseOthers:false});
}

export async function startMulti(ctx, mode) {
  const local = [...ctx.chips].filter(perTarget);
  ctx.chips = new Set([...ctx.chips].filter(id=>!perTarget(id)));
  const sweep = mode.kind === "sweep";
  const targets = sweep ? sweepTargets(ctx) : [];
  if (sweep && !targets.length) { ui.notifications.warn("No targets within Reach."); return; }
  clear();
  ctx.multi = { ...mode, pending:true, rows:[], local, sweepIds:targets.map(t=>t.document.uuid) };
  const msg = await performAttack(ctx);
  if (!msg) return;
  if (sweep && !msg.getFlag(MODULE_ID,"card").critfail) await finishSweep(msg);
  return msg;
}

async function makeRow(ctx, target, die, local, flat=0, flatDamage=0) {
  const localSet=new Set(local);
  if(ctx.disarm)normalizeDisarm(localSet);
  local=[...localSet];
  const chips = [...ctx.chips,...local];
  const specific = {...ctx,chips:new Set(chips)};
  const {tn,tnLabel}=targetNumber(specific,target);
  const mods = [];
  if(flat) mods.push({label:"Modifier",value:flat});
  const choice = {offset:chips.includes("aim4"),objectScale:ctx.disarm?disarmObjectScale(chips):null,called:CHIPS[chips.find(id=>CHIPS[id]?.row==="called")]?.attack};
  for (const id of local) {
    const def = CHIPS[id], mod = chipMod(def?.attack);
    if (!mod) continue;
    if (def.nonStacking) choice[def.nonStacking] = mod;
    else mods.push(mod);
  }
  // Empty ground: TN 4, only the attacker's own choices apply.
  if (target) {
    const unarmed = attackModifiers(specific,target).mods.find(m=>m.label==="Unarmed Defender");
    if (unarmed) mods.push(unarmed);
    mods.push(...await assignedModifiers(specific,target,choice));
    if (ctx.power && isHostile(ctx.token,target)) mods.push(...arcaneResistance(target.actor,{existing:mods}));
  } else {
    const m=illuminationMod(ctx.actor,choice.illumination,ctx.token,target);if(m?.value)mods.push(m);
  }
  mods.push(...assignedSightMods(ctx.actor,ctx.trait,{verb:ctx.power?"power":"attack",item:ctx.item,source:ctx.token,target,multi:true},ctx.edgeChoices));
  const result = die.result + mods.reduce((sum,m)=>sum+Number(m.value),0);
  return { flatDamage,index:die.index, target:target ? {tokenUuid:target.document.uuid,name:target.name} : null,
    chips, mods, result, tn, tnLabel, success:result>=tn, raise:result>=tn+4 };
}

// Keep the real target active for the damage API, target effects and action hooks.
async function resolve(message,card,ctx) {
  const hits = [];
  const previous = [...game.user.targets];
  try {
    for (const row of card.multi.rows) {
      if (!row.success) continue;
      const t = row.target ? fromUuidSync(row.target.tokenUuid)?.object : null;
      if (row.target && !t?.actor) throw Error("An assigned token is no longer on the scene.");
      if (t) t.setTarget(true,{releaseOthers:true});
      else clear();
      const damage = card.touch ? null : await rollHitDamage({...ctx,flatDamage:(ctx.flatDamage||0)+(row.flatDamage||0),chips:new Set(row.chips)},t,row.raise);
      if (damage) await show3d(damage.roll,message);
      hits.push({...hitRecord({...row,damage},ctx.item.name),target:row.target,chips:row.chips});
    }
  } finally {
    clear();
    for (const t of previous) t.setTarget(true,{releaseOthers:false});
  }
  card.hits = hits;
  card.multi.pending = false;
  await saveCard(message,card);
}

export async function finishSweep(message) {
  const card = foundry.utils.deepClone(message.getFlag(MODULE_ID,"card"));
  if (!card.multi.pending || card.critfail) return;
  const ctx = context(card);
  const die = retained(card)[0];
  card.multi.rows = [];
  for (const id of card.multi.sweepIds) {
    const t = fromUuidSync(id)?.object;
    if (t?.actor) card.multi.rows.push(await makeRow(ctx,t,die,card.multi.local));
  }
  await resolve(message,card,ctx);
}

export async function assign(message,target,local,expected,flat,flatDamage) {
  const card = foundry.utils.deepClone(message.getFlag(MODULE_ID,"card"));
  const multi = card.multi;
  if (!multi.pending || card.critfail || multi.rows.length !== expected) throw Error("Attack changed. Resume it from chat.");
  const ctx = context(card);
  const dice = retained(card);
  const die = dice[expected];
  if (!target?.actor) target = null;
  if (!die || (target && target === ctx.token)) return;
  const tooFar = throwTooFar(ctx, target);
  if (tooFar) return ui.notifications.warn(tooFar);
  const reach = card.power?.rangeSquares;
  if (target && reach != null && distanceInSquares(ctx.token.document, target.document) > reach + 0.001) {
    return ui.notifications.warn(`${target.name} is beyond ${card.itemName}'s range (${card.power.range}).`);
  }
  multi.rows.push(await makeRow(ctx,target,die,local,flat,flatDamage));
  if (multi.rows.length === dice.length) await resolve(message,card,ctx);
  else await saveCard(message,card);
}
