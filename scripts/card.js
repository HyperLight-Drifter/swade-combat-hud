import {rawRollMods} from "./native-data.js";
import {traitOutcome} from "./roll-results.js";
export {spendBennyFor} from "./resources.js";
import {spendBennyFor} from "./resources.js";
import {noteMagusRaise,magusTurnStamp,magusArcana} from "./magus.js";
import {cardPowerItem} from "./item-powers.js";
import {inspirationContext} from "./inspiration.js";
import {bindEdgeChoices,popupEdgeChoices} from "./edge-mods.js";
import {adjustment,askRoll,flatOf,setFlat,prepareReroll,validFlat} from "./rollui.js";
import {heading,summary,faces,modRows,notes,cardHtml,pair,rerollPair,portraitOf,modChips,detailRoll,pastRollDetails} from "./view.js";
import { actions, applyHit, best, decide, payer, hitIsCurrent, vigorMods } from "./wounds.js";
import { markDefeated, markIncapacitated } from "./status.js";
import { request } from "./turns.js";
import { showPopup, closePopup } from "./popups.js";
import { itemOf } from "./improvised.js";
// The attack chat card: the only result surface. Layout follows Better Rolls 2's item card: header with
// portrait and item, the roll as one big number per die (colour = result), benny reroll on the roll,
// click-to-expand details, one damage row per hit with its own benny reroll and Apply, Apply to all.
import { MODULE_ID, chipTag, disarmLocation } from "./config.js";
import { judgeDice, compareJudged, signed, isBreakThings, objectBreakOutcome } from "./rules.js";
import { compareSets, retained } from "./multi.js";
import {
  confirmExtraCritfail, rollClass, rollParts, show3d, traitDice, previewModifiers, rollEvidence, rollSnapshot, recordModifiers, archiveHits, rollTrait,
} from "./swade.js";
import { runningValue } from "./state.js";
import { applyModEffects, applyPowerCtx, areaHits, contestButtonVisible, handlePowerRequest, powerCaption, powerClientAction, powerLocked, powerModifierTags, renderPowerPart, settlePower, settleSpellstrike, activateSpellstrike, spellstrikeBacklash } from "./powers.js";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/** Visibility mode data (whisper/blind) for the user's current message mode. */
export function modeData() {
  const mode = game.settings.get("core", "messageMode");
  const data = {};
  try {
    ChatMessage.implementation.applyMode(data, mode);
  } catch (e) {
    console.warn(`${MODULE_ID} | could not apply message mode`, e);
  }
  return data;
}

function bennyImage() {
  try {
    return game.settings.get("swade", "bennyImage3DFront") || "systems/swade/assets/benny/benny-chip-front.png";
  } catch (e) {
    return "systems/swade/assets/benny/benny-chip-front.png";
  }
}

function damageRecord(d, label) {
  if (!d) return null;
  return {
    inspirationId:foundry.utils.randomID(),
    roll: d.roll.toJSON(),
    total: d.roll.total,
    ap: d.roll.ap ?? 0,
    apEvidence: d.apEvidence,
    formulaNote:d.formulaNote,
    heavy: !!d.roll.isHeavyWeapon,
    formula: d.roll.formula,
    modifiers: recordModifiers(d.modifiers),
    evidence: rollEvidence(d.roll),
    parts: rollParts(d.roll, label),
    versus: d.versus ?? null,
    objectDisarm:!!d.objectDisarm,
    breakThings:isBreakThings(d),
    objectHardness:d.objectHardness??null,
    earlier: [],
  };
}

export function hitRecord(h, label) {
  return { index: h.index, result: h.result, raise: h.raise, damage: damageRecord(h.damage, label), applied: null, ...(h.target ? { target: h.target } : {}) };
}

async function enrichedDescription(item) {
  const raw = item.system?.description ?? "";
  if (!raw) return "";
  try {
    const TE = foundry.applications?.ux?.TextEditor?.implementation ?? globalThis.TextEditor;
    return await TE.enrichHTML(raw, { relativeTo: item, secrets: false });
  } catch (e) {
    return raw;
  }
}

function shotsText(item) {
  try {
    if (!game.settings.get("swade", "ammoManagement")) return null;
  } catch (e) {
    return null;
  }
  const max = Number(item.system?.shots) || 0;
  if (!max) return null;
  return `${Number(item.system.currentShots) || 0}/${max}`;
}

/** Create the card message. */
export async function postAttackCard({ ctx, target, roll, modifiers, dice, tn, tnLabel, critfail, confirm, hits, traitName, traitDie, chatMode }) {
  const { actor, token, item } = ctx;
  const card = {
    flatDamage:ctx.flatDamage||0,
    damageOnly:!!ctx.nativeDamage,
    disarm:!!ctx.disarm,
    breakThings:isBreakThings(ctx),
    objectHardness:ctx.objectHardness??null,
    v: 3,
    multi: ctx.multi ? { ...ctx.multi, pending: !critfail } : null,
    actorUuid: actor.uuid,
    tokenUuid: token?.document?.uuid ?? null,
    actorName: token?.name ?? actor.name,
    actorImg: token?.document?.texture?.src ?? actor.img,
    itemId: item.id,
    itemName: item.name,
    img: item.img,
    description: await enrichedDescription(item),
    shots: shotsText(item),
    actionKey: ctx.action?.key ?? "formula",
    damageKey: ctx.dmgAction?.key ?? "damage",
    actionName: ctx.disarm?["Disarm",ctx.multi?.name??ctx.action?.name].filter(Boolean).join(" · "):ctx.multi?.name ?? ctx.action?.name ?? null,
    chips: [...ctx.chips],
    edgeChoices: ctx.edgeChoices ?? {},
    tags: [...ctx.chips].map((id) => chipTag(id, signed(runningValue(actor)))),
    traitName,
    traitDie: traitDie ?? "",
    roll: roll ? roll.toJSON() : null,
    evidence: rollEvidence(roll),
    power: ctx.powerData ?? null,
    spellstrike:ctx.spellstrike??null,
    magusTurn:magusArcana(actor)?magusTurnStamp(actor):null,
    modifiers,
    dice,
    tn,
    tnLabel,
    critfail,
    confirm: confirm ? confirm.total : null,
    target: target ? { tokenUuid: target.document.uuid, name: target.name } : null,
    hits: hits.map((h) => hitRecord(h, item.name)),
    touch: ctx.chips.has("touch"),
    nonlethal: ctx.chips.has("nonlethal"),
    rerolls: [],
    dumbLuck: !!game.settings.get("swade", "dumbLuck"),
  };
  const smite=actor.getFlag(MODULE_ID,"smite-evil");
  if(target&&smite?.combat===(game.combat?.started&&game.combat.combatants.some(c=>c.actor?.uuid===actor.uuid)?game.combat.id:null)&&smite?.targets?.includes(target.document.uuid)&&["athletics","fighting","shooting"].includes(ctx.swid)&&!ctx.power&&!critfail&&!hits.length)
    card.tags.push("Smite Evil: free reroll");
  if(isBreakThings(card))card.actionName="Break Things"+(card.objectHardness!=null?" · Hardness "+card.objectHardness:"");
  if(card.spellstrike){card.actionName="Spellstrike · "+card.spellstrike.name;if(card.spellstrike.ignore)card.tags.push("True Magus · Arcane Resistance ignored");}
  const data = {
    ...(chatMode ?? modeData()),
    speaker: ChatMessage.implementation.getSpeaker({ actor, token: token?.document }),
    content: renderCard(card),
    sound: CONFIG.sounds.dice,
    flags: { [MODULE_ID]: { card } },
  };
  const message=await ChatMessage.implementation.create(data);
  if(card.spellstrike){await settleSpellstrike(card,actor);await saveCard(message,card);}
  else await noteMagusRaise(actor,card);
  return message;
}

// ---------- Rendering ----------

function appliedIcon(h) {
  switch (h.applied) {
    case "All soaked": return { cls: "sch-success", icon: "fa-solid fa-shield-halved" };
    case "no effect": return { cls: "sch-none", icon: "fa-solid fa-minus" };
    case "Shaken": return { cls: "sch-shaken", icon: "fa-solid fa-certificate" };
    case "Incapacitated": return { cls: "sch-wound", icon: "fa-solid fa-bed" };
    case "Defeated": return { cls: "sch-wound", icon: "fa-solid fa-skull" };
    default: return { cls: "sch-wound", icon: "fa-solid fa-droplet" };
  }
}

function damageIcon(v) {
  if (!v || v.vehicle) return { cls: "", icon: "", short: "" };
  if (v.heavyBlocked) return { cls: "sch-none", icon: "fa-solid fa-shield-halved", short: "Heavy Armor" };
  if (v.status === 0) return { cls: "sch-none", icon: "fa-solid fa-minus", short: "no effect" };
  if (v.status === 1) return { cls: "sch-shaken", icon: "fa-solid fa-certificate", short: "Shaken" };
  if (/Incapacitated/.test(v.text)) return { cls: "sch-wound", icon: "fa-solid fa-skull", short: v.text };
  return { cls: "sch-wound", icon: "fa-solid fa-droplet", short: v.text };
}

function versusLine(h) {
  const v = h.damage?.versus;
  if (!v || v.vehicle || h.fixed) return "";
  const parts = [`Toughness ${v.toughness}${v.armor ? ` (${v.armor})` : ""}`];
  if(v.leadership)parts.push(v.leadership.label+" +"+v.leadership.value);
  if (h.damage.ap) parts.push(`AP ${h.damage.ap}`);
  if (v.location && v.location !== "torso") parts.push(v.location === "limb" ? "limb" : v.location);
  if (v.heavyBlocked) return `${parts.join(", ")}: Heavy Armor stops non-Heavy damage`;
  const over = Number.isFinite(v.excess) ? v.excess : null;
  return `${parts.join(", ")} \u2192 effective ${v.effT}${over !== null ? `, ${over >= 0 ? `${over} over` : `${-over} short`}` : ""}${v.doubleShaken?", already Shaken (+1 Wound)":""}${v.hardyBlocked?", Hardy prevents the additional Wound":""}${v.capped?", Wound Cap (4)":""} \u2192 ${v.text}`;
}

/** An applied Incapacitated Extra: Defeated or Incapacitated, click to switch. */
function downToggle(h, i) {
  const defeated = h.down === "defeated";
  const label = defeated ? "Defeated" : "Incapacitated";
  const other = defeated ? "Incapacitated (stays in the turn order)" : "Defeated (skipped in the turn order)";
  return `<button type="button" class="sch-dmg-res sch-wound sch-down" data-sch-act="down" data-hit="${i}" title="Click to switch to ${other}">`
    + `<i class="fa-solid ${defeated ? "fa-skull" : "fa-bed"}"></i> ${label} <i class="fa-solid fa-right-left sch-swap"></i></button>`;
}

// A held item is not the bearer: no Toughness, Wounds or Soak for that hit.
function disarmInfo(card,h) {
  if(!card.disarm||!h?.damage||!(h.target??card.target))return null;
  const kind=disarmLocation(h.chips??card.chips);
  if(kind==="item")return {kind,tn:h.damage.total,mods:[]};
  if(h.applied==="Shaken"||h.wound?.remaining>0){
    const value=kind==="hand"?-4:-2;
    return {kind,tn:4,mods:[{label:"Disarm ("+kind+")",value}]};
  }
  return null;
}
function disarmRow(card,h,i) {
  const info=disarmInfo(card,h),r=h.disarmRoll;
  if(!info&&!r)return "";
  if(!r)return `<div class="sch-drow sch-result"><span>Disarm · Strength vs ${info.tn}</span><button type="button" class="sch-btn" data-sch-act="disarm-resist" data-hit="${i}">Resist</button></div>`;
  const tn=info?.tn??h.disarmTN;
  const button=info&&(!r.crit||card.dumbLuck)?rerollPair(
    `<button type="button" class="sch-benny" data-sch-act="disarm-reroll" data-hit="${i}" title="Reroll with a Benny"><img src="${esc(bennyImage())}" alt="Benny"></button>`,
    `data-sch-act="disarm-reroll-free" data-hit="${i}"`):"";
  const success=!r.crit&&r.total>=tn;
  return summary(r,{caption:"Disarm · Strength vs "+tn,tn,button})+
    `<div class="sch-drow sch-result"><span>${esc((h.target??card.target)?.name)}</span><b class="${success?"sch-success":"sch-fail"}">${!info?"No longer applies (all soaked)":success?"Keeps item":"Drops item (manual)"}</b></div>`;
}
async function disarmClient(message,i,action) {
  const card=message.getFlag(MODULE_ID,"card"),h=card.hits[i],actor=defender(card,i),info=disarmInfo(card,h);
  if(!actor||!info||(!game.user.isGM&&!actor.isOwner))return;
  const r=h.disarmRoll,first=action==="disarm-resist";
  if(first===!!r)return;
  const mods=r?.mods??await previewModifiers(actor,"strength",{additionalMods:info.mods,schContext:{verb:"resist-disarm"}});
  const answer=await askRoll({title:"Resist Disarm",subtitle:(h.target??card.target).name+" · Strength vs "+info.tn,img:portraitOf(actor),
    mods,initial:flatOf(r),body:r?summary(r,{caption:"Strength",tn:info.tn}):"",
    paid:!first,free:!first,benny:action!=="disarm-reroll-free",label:first?"Roll":"Reroll",
    inspiration:r?inspirationContext(actor,(h.target??card.target).tokenUuid,message.id+"-disarm-"+r.inspirationId,message,"card",card.revision??0):null,mid:message.id});
  if(!answer)return;
  await request({mid:message.id,action:first?"disarm-resist":"disarm-reroll",index:i,flat:answer.flat,free:answer.free,
    edgeChoices:answer.edgeChoices,rev:card.revision??0},handleCardRequest);
}
async function resolveDisarm(card,h,actor,req,message) {
  const info=disarmInfo(card,h);
  if(!info)return;
  const flat=validFlat(req.flat??0);
  const {record,reroll}=await import("./checks.js");
  if(req.action==="disarm-resist"&&!h.disarmRoll){
    const res=await rollTrait(actor,"strength",{additionalMods:[...info.mods,...(flat?[{label:"Modifier",value:flat}]:[])],
      schContext:{verb:"resist-disarm"},schEdges:req.edgeChoices});
    if(!res)return;
    h.disarmRoll=await record(actor,"Strength",res.roll,res.modifiers,message);
    h.disarmTN=info.tn;
  } else if(req.action==="disarm-reroll"&&h.disarmRoll) {
    h.disarmRoll=await reroll(actor,h.disarmRoll,message,flat,!!req.free);
  }
}

/** HTML for the card, from its flag data. Buttons are filtered per user when the message renders. */
export function renderCard(card) {
  const benny = esc(bennyImage());
  const targetName = card.target ? card.target.name : "";

  // Same model as every other card: heading, roll block, result lines, notes.
  const head = heading(card.itemName, card.actorName + (targetName ? " \u2192 " + targetName : ""), card.actorImg, card.img,
    { action: card.actionName, description: card.description })
    + (card.tags?.length ? `<div class="sch-tags">${card.tags.map((t) => `<span>${esc(t)}</span>`).join("")}</div>` : "");
  const caption = [
    `${card.traitName} ${card.traitDie ?? ""}`.trim(),
    card.multi ? "" : `vs ${card.tnLabel}`,
    card.shots ? `${card.shots} shots` : "",
    powerCaption(card),
  ].filter(Boolean).join(" \u00b7 ");
  const rerollable = !card.hits.some(h => h.applied||h.disarmRoll) && (!card.critfail || card.dumbLuck) && !powerLocked(card)&&!card.spellstrike?.done&&!card.spellstrike?.activating&&!card.spellstrike?.backlashApplied;
  const button = rerollable
    ? rerollPair(`<button type="button" class="sch-benny" data-sch-act="reroll" data-sch-vis="owner" title="Reroll with a Benny"><img src="${benny}" alt="Benny"></button>`,
      'data-sch-act="reroll-free" data-sch-vis="owner"')
    : "";
  // Multi-attack dice in the order they go on the cursor: highest first.
  const shown = card.multi ? [...retained(card), ...card.dice.filter((d) => d.discarded)] : card.dice;
  const record = { dice: shown, modifiers: card.modifiers, critfail: card.critfail, confirm: card.confirm, evidence:card.evidence, pastRolls:card.pastRolls,
    history: (card.rerolls ?? []).map((r) => (r.previous ?? [r.total]).join(", ")) };
  const box = card.power?.innate || card.damageOnly ? "" : summary(record, { caption, button, tn: card.tn, raiseAt: card.raiseAt ?? card.tn + 4, neutral: !!card.multi,
    tnLabel: card.tnLabel, target: !!card.target, label: card.traitName });

  const allocation = card.multi?.rows.map((row) => {
    const cls = row.raise ? "sch-raise" : row.success ? "sch-success" : "sch-fail";
    const text = row.raise ? "Raise" : row.success ? "Hit" : "Miss";
    return `<details class="sch-rowdetail"><summary class="sch-drow"><span>${esc(row.target?.name ?? "Ground")}</span><b class="${cls}">${esc(row.result)} \u00b7 ${text}</b></summary>
      <div class="sch-detail">${pair("Attack die", card.dice[row.index]?.result ?? "")}${modRows(row.mods)}${pair("TN", row.tnLabel)}</div></details>`;
  }).join("") ?? "";
  const resume = card.multi?.pending ? '<button type="button" class="sch-btn sch-big" data-sch-vis="owner" data-sch-act="resume">Resume attack</button>' : "";

  // Damage, one row per hit.
  const dmgRows = card.hits.map((h, i) => {
    if (!h.damage) return "";
    const targetName = esc((h.target ?? card.target)?.name);
    const broken=isBreakThings(h.damage)?objectBreakOutcome(h.damage.total,h.damage.objectHardness):null;
    const di = broken?{cls:broken==="Broken"?"sch-success":"sch-fail",icon:"",short:broken}:h.applied ? appliedIcon(h) : damageIcon(h.damage.versus);
    let apply = "";
    if ((h.target || card.target) && h.damage.versus && !h.damage.versus.vehicle && h.damage.versus.status > 0) {
      apply = h.applied
        ? `<span class="sch-applied" title="${esc(h.applied)}"><i class="fa-solid fa-check"></i></span>`
        : `<button type="button" class="sch-btn sch-apply" data-sch-act="apply" data-hit="${i}" title="Apply to ${targetName}"><i class="fa-solid fa-check"></i></button>`;
    }
    const label = `${targetName || "Damage"}${card.hits.length > 1 ? ` <small>#${i + 1}</small>` : ""}`;
    return `<div class="sch-dmgrow">
      <span class="sch-dmg-target sch-toggle" data-sch-toggle="dmg${i}" title="Click for details">${label}</span>
      <span class="sch-dmg-total${h.raise ? " sch-raise" : ""}">${h.damage.earlier?.length ? `<s class="sch-was" title="Not kept">${esc(h.damage.earlier.at(-1))}</s>` : ""}${esc(h.damage.total)}${h.damage.ap ? `<small>AP ${esc(h.damage.ap)}</small>` : ""}</span>
      ${h.fixed||h.disarmRoll ? "" : rerollPair(`<button type="button" class="sch-benny sch-small" data-sch-act="dmg-reroll" data-hit="${i}" data-sch-vis="owner" title="Reroll damage with a Benny"><img src="${benny}" alt="Benny"></button>`,
        `data-sch-act="dmg-reroll-free" data-hit="${i}" data-sch-vis="owner"`, true)}
      ${h.applied && h.down ? downToggle(h, i) : `<span class="sch-dmg-res ${di.cls}">${di.icon ? `<i class="${di.icon}"></i> ` : ""}${esc(h.damage.objectDisarm?"Item damage":h.applied || di.short)}</span>`}
      ${apply}
    </div>
    ${h.damage.versus?.leadership||h.damage.leadershipDisabled?`<div class="sch-modchips"><span class="sch-modchip">${h.damage.leadershipDisabled?"Hold the Line · ignored":esc(h.damage.versus.leadership.label)+" +1 Toughness"}</span>${!h.applied?`<button class="sch-btn sch-small" data-sch-act="hold-line" data-hit="${i}" data-sch-vis="gm">${h.damage.leadershipDisabled?"Use":"Ignore"}</button>`:""}</div>`:""}
    ${decisions(h,i)}
    ${disarmRow(card,h,i)}
    <div class="sch-detail sch-collapsed" data-sch-part="dmg${i}">
      ${detailRoll(h.damage,card.itemName)}
      ${h.damage.objectDisarm?pair("Item damage","No Aces, no raise damage; Strength TN "+h.damage.total):isBreakThings(h.damage)?(broken?pair("Hardness",h.damage.objectHardness)+pair("Outcome",broken):pair("Hardness","Not specified"))+pair("Damage rule","No Aces or raise bonus"):""}
      ${versusLine(h) ? `<div class="sch-calc">${esc(versusLine(h))}</div>` : ""}
      ${h.appliedDefense?pair("On Apply",versusLine({...h,damage:{...h.damage,versus:h.appliedDefense}})):""}
    </div>`;
  }).join("");
  const dmg = dmgRows ? `<div class="sch-dmg">${dmgRows}</div>` : "";

  const canApplyAll = (card.target || card.multi || card.power) && card.hits.filter((h) => h.damage && !h.applied && h.damage.versus?.status > 0).length > 0;
  const applyAll = canApplyAll ? `<button type="button" class="sch-btn sch-big" data-sch-act="apply-all" data-sch-vis="applyall">Apply to all</button>` : "";

  const ss=card.spellstrike;
  const strike=ss?`<div class="sch-drow sch-result"><span>Spellstrike · ${esc(ss.name)} · ${esc(ss.spent)}/${esc(ss.payable??"…")} PP</span>${ss.done?"Activated":ss.activating?"Activating…":ss.payable==null?"Resolving…":ss.success?'<button class="sch-btn" data-sch-act="spellstrike" data-sch-vis="owner">Activate power</button>':ss.backlash&&!ss.backlashApplied?'<button class="sch-btn" data-sch-act="spellstrike-backlash" data-sch-vis="owner">Apply Backlash</button>':ss.backlashApplied?esc(ss.backlashApplied):ss.success?"Insufficient PP":"Failed"}</div>`:"";
  return cardHtml(head, box, strike, ss?powerModifierTags(ss.power):"", renderPowerPart(card), allocation, resume, dmg, pastRollDetails(card.discardedDamage,"Earlier damage"), applyAll, notes([
    card.touch && card.hits.length ? "Touch attack: no damage" : "",
    card.nonlethal ? "Nonlethal" : "",
  ]));
}

function decisions(h, i) {
  const s = h.wound;
  if (!s) return "";
  const history=(list,label)=>list.map(a=>summary(a,{caption:label+" · Vigor",label:"Vigor"})).join("");
  const soaked = s.inflicted - s.remaining;
  const kept = best(s.injuries);
  const outcome = s.outcome || (s.injuries.length ? (kept < 0 ? "Critical Failure" : kept === 0 ? "Failure" : kept === 1 ? "Success" : "Raise") : "");
  return `<div class="sch-decisions">${history(s.soaks, "Soak")}${s.soaks.length ? '<span>' + soaked + '/' + s.inflicted + ' soaked</span>' : ""}
    ${history(s.injuries, "Injury")}${outcome ? '<b>' + esc(outcome) + '</b>' : ""}
    ${s.injuryRoll ? summary(s.injuryRoll,{caption:"Injury table",neutral:true}) : ""}
    ${s.injury ? '<span>' + esc(s.injury) + (s.injuryEffect ? ' · effect added: ' + esc(s.injuryEffect) : '') + '</span>' : ""}
    <div data-sch-controls="${i}"><span hidden></span></div></div>`;
}

/** Apply a hit; a power's Hinder/Hurry/Glow/Shroud then go on the target (SWPF Power Modifiers). */
async function applyHitWithMods(card, i) {
  const h = card.hits[i];
  const before = !!(h?.applied || h?.wound);
  await applyHit(card, i);
  if (!before && card.power && (h.applied || h.wound)) await applyModEffects(card, defender(card, i));
}

function defender(card, i) {
  const target = card.hits[i]?.target ?? card.target;
  return target ? fromUuidSync(target.tokenUuid)?.actor : null;
}

function woundBody(h,soak) {
  const s=h.wound,d=h.damage;
  const attempts=soak?s.soaks:s.injuries;
  const last=attempts.at(-1);
  const toughness=s.toughness??d.versus?.toughness;
  const amount=s.remaining+(s.remaining===1?" Wound":" Wounds");
  const caption=d.fixed?d.label:"Damage "+d.total+(d.ap?" · AP "+d.ap:"")+(toughness!=null?" vs Toughness "+toughness:"");
  const label=(s.soaks.length?(s.inflicted-s.remaining)+"/"+s.inflicted+" soaked · ":"")+amount+(s.dead?" · Defeated":s.down?" · Incapacitated":"");
  return `<div class="sch-drow"><span>${esc(caption)}</span><b>${esc(label)}</b></div>`+
    (last?summary({...last,history:attempts.slice(0,-1).map(a=>a.total)},{caption:(soak?"Soak":"Injury")+" · Vigor",label:"Vigor"}):"");
}

function controls(root, card, perform, message) {
  root.querySelectorAll("[data-sch-controls]").forEach(box => {
    box.replaceChildren();
    const i = Number(box.dataset.schControls);
    const actor = defender(card, i);
    if (!actor || (!actor.isOwner && !game.user.isGM)) return;
    const h = card.hits[i];
    const s = h?.wound;
    if (!s) return;
    if (root !== panel) {
      box.dataset.schInline = s.id;
      box.hidden = panel?.dataset.hitId === s.id;
    }
    const labels = { soak: s.soaks.length ? "Reroll Soak" : "Soak", injury: "Injury roll", defeat: "Mark Defeated",
      retry: "Reroll", accept: "Accept", table: "Draw injury" };
    const options = s.needsTable ? ["table"] : actions(actor,h);
    for (const action of options) {
      if (root === panel && action !== "soak") continue;
      if (action !== "soak" && action !== "table" && !hitIsCurrent(actor, s)) continue;
      const paid = action === "soak" || action === "retry";
      // A reroll (Soak again, Injury retry) can also be free, so it stays available without Bennies.
      const rerolling = (action === "soak" && s.soaks.length > 0) || action === "retry";
      const noBenny = paid && root === panel && !payer(actor);
      if (noBenny && !rerolling) continue;
      const button = document.createElement("button");
      button.type = "button";
      button.className = "sch-btn";
      button.dataset.choice = action;
      button.textContent = labels[action];
      if (paid && root === panel && payer(actor) === game.user) button.textContent += " (GM)";
      if (paid) {
        const img = document.createElement("img");
        img.src = bennyImage();
        img.alt = "1 Benny";
        button.title = payer(actor) === game.user ? "Spend a GM Benny" : "Spend a Benny";
        button.prepend(img);
      }
      bindOnce(button, async () => {
        if (paid && !rerolling && !payer(actor)) {
          ui.notifications.warn("SWADE.NoBennies", { localize: true });
          return;
        }
        let flat=0,free=false,edgeChoices={};
        if(root===panel) {flat=root.flat;edgeChoices=popupEdgeChoices(root); }
        else if(["soak","injury","retry"].includes(action)) {
          const soak=action==="soak";
          const answer=await askRoll({inspiration:action==="retry"?inspirationContext(actor,(h.target??card.target).tokenUuid,message.id+"-injury-"+s.id,message,"card",card.revision??0):null,title:labels[action],subtitle:(h.target??card.target).name+" · Vigor",img:portraitOf(actor),
            body:woundBody(h,soak),initial:flatOf((soak?s.soaks:s.injuries).at(-1)),mods:(soak?s.soaks:s.injuries).at(-1)?.modifiers??await previewModifiers(actor,"vigor",{additionalMods:vigorMods(actor,s,soak?"Soak":"Injury")}),label:labels[action],paid,
            free:rerolling,benny:!paid||!!payer(actor)});
          if(!answer) return;
          ({flat,free,edgeChoices}=answer);
        }
        return perform(action, i,flat,free,edgeChoices);
      });
      if (!noBenny) box.append(button);
      if (rerolling) {
        const freeBtn = document.createElement("button");
        freeBtn.type = "button";
        freeBtn.className = "sch-btn";
        freeBtn.dataset.free = "";
        freeBtn.textContent = "Free reroll";
        freeBtn.title = "A reroll an ability grants: no Benny spent, no Benny bonuses";
        bindOnce(freeBtn, async () => {
          if (root === panel) return perform(action, i, root.flat, true);
          const soak = action === "soak";
          const answer = await askRoll({ inspiration:action==="retry"?inspirationContext(actor,(h.target??card.target).tokenUuid,message.id+"-injury-"+s.id,message,"card",card.revision??0):null,title: labels[action], subtitle: (h.target ?? card.target).name + " · Vigor", img: portraitOf(actor),
            body: woundBody(h, soak), initial: flatOf((soak ? s.soaks : s.injuries).at(-1)), mods: (soak ? s.soaks : s.injuries).at(-1)?.modifiers, label: labels[action], benny: false });
          if (answer) return perform(action, i, answer.flat, true);
        });
        if (button.isConnected) box.insertBefore(freeBtn, button); else box.append(freeBtn);
      }
    }
  });
}

// The GM applying damage assigns one recipient. Only the GM may spend
// from the GM pool. A hidden roll must never be disclosed to a player.
function defenderId(actor, message) {
  const source = payer(actor);
  if (!source) return null;
  if (source !== actor || message.blind) return game.user.id;
  const owners = Array.from(game.users).filter(u => u.active && !u.isGM &&
    (!message.whisper?.length || message.whisper.includes(u.id)) &&
    actor.testUserPermission(u, "OWNER"));
  return (owners.find(u => u.character?.id === actor.id) ?? owners[0])?.id ?? game.user.id;
}

// Only a live Apply update can open a prompt. Re-rendering history or reloading
// the world must never revive an old decision. The attack card owns all state.
const prompts = new Map();
const shown = new WeakMap();
let panel = null;
function closePrompt(id) {
  if (!prompts.delete(id)) return;
  if (panel?.dataset.hitId !== id) return;
  closePopup(panel);
  panel = null;
  for (const box of document.querySelectorAll("[data-sch-inline]")) {
    if (box.dataset.schInline === id) box.hidden = false;
  }
  showNextPrompt();
}

function showNextPrompt() {
  if (panel || !prompts.size) return;
  const [id, entry] = prompts.entries().next().value;
  const { actor, message, index, card } = entry;
  const h = card.hits[index];
  const s = h.wound;
  // At 0 Bennies the popup stays for a free reroll of a Soak already rolled.
  if ((!game.user.isGM && !actor.isOwner) || (!payer(actor) && !s.soaks.length) ||
      !actions(actor, h).includes("soak")) return closePrompt(id);
  const el = document.createElement("section");
  panel = el;
  el.id = "sch-soak-prompt";
  el.className = "sch-card sch-prompt sch-soak";
  el.dataset.hitId = id;
  el.setAttribute("role", "dialog");
  el.setAttribute("aria-label", "Soak damage");
  el.innerHTML=heading((h.target??card.target).name,"Soak · Vigor",portraitOf(actor))+woundBody(h,true)+'<div data-sch-chips></div>';
  // Chips: the last Soak's modifiers, or for a first Soak the ones the system would add now.
  const chipSlot=el.querySelector("[data-sch-chips]");
  const lastSoak=s.soaks.at(-1);
  if(lastSoak) chipSlot.outerHTML=modChips(lastSoak.modifiers);
  else previewModifiers(actor,"vigor",{additionalMods:vigorMods(actor,s,"Soak")}).then(m=>{if(chipSlot.isConnected) chipSlot.outerHTML=modChips(m);});
  bindEdgeChoices(el);
  adjustment(el,flatOf(s.soaks.at(-1)));
  el.insertAdjacentHTML("beforeend",`<div data-sch-controls="${index}"></div>`);
  controls(el, card, async (action, i,flat,free=false,edgeChoices={}) => {
    const buttons = el.querySelectorAll("button");
    buttons.forEach(b => b.disabled = true);
    try {
      await request({ mid: message.id, action, flat, free, edgeChoices, index: i, rev: card.revision ?? 0 }, handleCardRequest);
    } finally { buttons.forEach(b => b.disabled = false); }
  },message);
  const box = el.querySelector("[data-sch-controls]");
  const decline = document.createElement("button");
  decline.type = "button";
  decline.className = "sch-btn sch-keep";
  decline.textContent = "Keep damage";
  decline.addEventListener("click", () => closePrompt(id));
  box.append(decline);
  for (const inline of document.querySelectorAll("[data-sch-inline]")) {
    if (inline.dataset.schInline === id) inline.hidden = true;
  }
  showPopup(el);
}

function syncPrompt(message) {
  const card = message.getFlag(MODULE_ID, "card");
  if (!card?.hits) return;
  for (const [index, hit] of card.hits.entries()) {
    const actor = defender(card,index);
    if (!actor || (!game.user.isGM && !actor.isOwner)) continue;
    const s = hit.wound;
    if (!s || s.promptFor !== game.user.id) continue;
    const existing = prompts.get(s.id);
    if (!existing && (s.promptRevision !== card.revision || shown.get(message) === s.id)) continue;
    if (existing?.card.revision === card.revision) continue;
    if ((!payer(actor) && !s.soaks.length) ||
        !actions(actor, hit).includes("soak")) {
      closePrompt(s.id);
      continue;
    }
    shown.set(message, s.id);
    prompts.set(s.id, { message, actor, card, index });
    if (panel?.dataset.hitId === s.id) { closePopup(panel); panel = null; }
    showNextPrompt();
  }
}

export function installSoakPrompt() {
  Hooks.on("updateChatMessage", syncPrompt);
  Hooks.on("deleteChatMessage", message => {
    for (const [id, entry] of prompts) if (entry.message.id === message.id) closePrompt(id);
  });
  // A subsequent hit may dismiss the floating prompt. The earlier message
  // remains independently usable, as in BR2's damage_card.js.
  Hooks.on("updateActor", actor => {
    for (const [id, entry] of prompts) {
      // Running out of Bennies no longer closes it: a Soak already rolled can still get a free reroll.
      if (entry.actor.uuid === actor.uuid && actor.getFlag(MODULE_ID, "lastHit") !== id) closePrompt(id);
    }
  });
  Hooks.on("canvasTearDown", () => { for (const id of [...prompts.keys()]) closePrompt(id); });
}

function playersMayApplyAll() {
  return !!game.settings.get(MODULE_ID, "playersApplyAll");
}

export async function saveCard(message, card) {
  if (!message.canUserModify(game.user, "update")) throw Error("Cannot update the attack card.");
  card.revision = (card.revision ?? 0) + 1;
  await message.update({ content: renderCard(card), [`flags.${MODULE_ID}.card`]: card });
  const a=fromUuidSync(card.actorUuid);if(a)await noteMagusRaise(a,card);
}

export async function handleCardRequest(req, user) {
  if (!game.user.isGM) return;
  const message = game.messages.get(req.mid);
  const original = message?.getFlag(MODULE_ID, "card");
  if (!original?.target && !original?.multi && !original?.power) return;
  if ((original.revision ?? 0) !== req.rev) {
    if (req.action === "soak") throw Error("The card changed before the Soak could be rolled. No Benny spent");
    return;
  }
  const card = foundry.utils.deepClone(original);
  const actor = defender(card,req.index);
  const owns = a => !!a && (user.isGM || a.testUserPermission(user, "OWNER"));
  const i = req.index;
  const h = Number.isInteger(i) ? card.hits[i] : null;
  if (req.action === "apply-all") {
    if (!user.isGM && !(playersMayApplyAll() && owns(fromUuidSync(card.actorUuid)))) return;
    const paused = new Set();
    for (const [j, hit] of card.hits.entries()) {
      if (!hit.damage?.versus?.status || hit.applied) continue;
      const recipient = defender(card,j);
      if (!recipient || paused.has(recipient.uuid)) continue;
      if (recipient.isWildcard && recipient.system.status?.isIncapacitated) continue;
      await applyHitWithMods(card, j);
      if (!hit.applied || (hit.wound && (hit.wound.down || payer(recipient)))) paused.add(recipient.uuid);
    }
  } else {
    if (!owns(actor) || !h) return;
    if(req.action==="hold-line"&&user.isGM&&h.damage&&!h.applied&&!h.damage.fixed&&!h.damage.objectDisarm){
      const {versus}=await import("./attack.js");
      h.damage.leadershipDisabled=!h.damage.leadershipDisabled;
      h.damage.versus=versus({chips:new Set(h.chips??card.chips),excludeLeadership:h.damage.leadershipDisabled},actor,h.damage.total,h.damage.ap,h.damage.heavy,fromUuidSync((h.target??card.target)?.tokenUuid)?.object);
    }else if (req.action === "apply"&&!h.damage?.objectDisarm) await applyHitWithMods(card, i);
    else if (["disarm-resist","disarm-reroll"].includes(req.action)) await resolveDisarm(card,h,actor,req,message);
    else if (req.action === "down" && h.down && !actor.isWildcard) {
      if (h.wound && actor.getFlag(MODULE_ID,"lastHit") !== h.wound.id) return;
      if (h.down === "defeated") {
        await markIncapacitated(actor);
        h.down = "incapacitated";
        h.applied = "Incapacitated";
      } else {
        await markDefeated(actor);
        h.down = "defeated";
        h.applied = "Defeated";
      }
      if (h.wound) h.wound.finished = true;
    } else await decide(actor, h, req.action, message,req.flat,!!req.free,req.edgeChoices);
  }
  if (req.action === "apply" || req.action === "apply-all") {
    for (const [j, hit] of card.hits.entries()) {
      if (!hit.wound || original.hits[j]?.wound) continue;
      hit.wound.promptFor = defenderId(defender(card,j), message);
      hit.wound.promptRevision = (card.revision ?? 0) + 1;
    }
  }
  await saveCard(message, card);
}

/** Spend a benny as SWADE's rerollBenny does: the actor's own, or the GM's for a GM-run actor. */
/**
 * Reroll the attack with a benny, as SWADE's SwadeRoll.rerollBenny does (spend, rerollMode, applyReroll
 * for edges like Elan, reroll). SWPF Rerolls: keep any set you like, unless the reroll is a Critical
 * Failure, which ends rerolls and becomes the result. The card keeps the better set otherwise.
 * Damage already rolled for a kept hit stays; a hit that becomes a raise adds the bonus die; new hits roll damage.
 */
/** Neither set is higher die for die: the player keeps one (SWPF Rerolls: "keep any set you like"). */
function pickSet(card, oldVals, newVals, free) {
  return new Promise((resolve) => {
    const el = document.createElement("section");
    el.className = "sch-card sch-prompt sch-pickset";
    el.setAttribute("role", "dialog");
    el.setAttribute("aria-label", "Keep which roll?");
    const set = (vals, which, label) => `<button type="button" class="sch-btn sch-set" data-set="${which}"><span>${label}</span>` +
      `<span class="sch-dice">${[...vals].sort((a, b) => b - a).map((v) => `<span class="sch-die"><b>${esc(v)}</b></span>`).join("")}</span></button>`;
    el.innerHTML = heading(card.actionName || card.itemName, card.actorName + (free ? " · Free reroll" : " · Benny reroll") + " · keep which dice?", card.actorImg, card.img) +
      `<div class="sch-sets">${set(oldVals, "old", "Old")}${set(newVals, "new", "New")}</div>`;
    el.querySelectorAll("[data-set]").forEach((b) => b.addEventListener("click", () => {
      closePopup(el);
      resolve(b.dataset.set);
    }));
    showPopup(el, { front: true });
  });
}

async function onReroll(message, freeOnly = false) {
  const card = foundry.utils.deepClone(message.getFlag(MODULE_ID, "card"));
  const actor = fromUuidSync(card.actorUuid);
  if (!actor || !(actor.isOwner || game.user.isGM)) return;
  if (card.hits.some(h => h.applied||h.disarmRoll) || powerLocked(card)||card.spellstrike?.done||card.spellstrike?.activating||card.spellstrike?.backlashApplied) return;
  if (card.critfail && !game.settings.get("swade", "dumbLuck")) return;
  if (card.multi && globalThis.swadeActionBar?.assigning) return;
  const answer=await askRoll({inspiration:inspirationContext(actor,card.tokenUuid,message.id+"-attack",message,"card",card.revision??0),benny:!freeOnly,title:card.actionName||card.itemName,subtitle:card.actorName+" · Reroll attack",
    img:card.actorImg,initial:flatOf(card),mods:card.modifiers??card.mods,body:summary(card,{caption:[card.traitName,card.target?.name,card.tnLabel].filter(Boolean).join(" · "),
      label:card.traitName,tn:card.tn,neutral:!!card.multi})+(card.multi?.rows??[]).map(row=>
        `<div class="sch-drow"><span>${esc(row.target?.name ?? "Ground")}</span><b>${esc(row.result)} vs ${esc(row.tnLabel)}</b></div>`).join(""),mid:message.id});
  if(!answer) return;
  const {flat,free}=answer;
  if(message.getFlag(MODULE_ID,"card")?.revision!==card.revision) throw Error("Attack changed. Reopen the roll.");
  if(card.multi && globalThis.swadeActionBar?.assigning) return;
  const old=Roll.fromData(card.roll);
  setFlat(old,card,flat);
  if (!free && !(await spendBennyFor(actor))) return;
  if (card.multi) globalThis.swadeActionBar?.suspendMessage(message.id);
  prepareReroll(old, actor, free);
  const nr = await old.reroll();
  const chatMode = { whisper: message.whisper, blind: message.blind };
  const {dice,crit:critfail,confirmation:confirm}=await traitOutcome(actor,nr,chatMode);
  const judgedNew = { ...judgeDice(dice, card.tn, critfail), critfail };
  const judgedOld = { ...judgeDice(card.dice, card.tn, card.critfail), critfail: card.critfail };
  const keptOld = (set) => set.filter((d) => !d.discarded).map((d) => d.result).sort((a, b) => b - a);
  let takeNew;
  if (card.multi) {
    // A Critical Failure ends the rerolls and becomes the result (SWPF Rerolls).
    const verdict = critfail || card.critfail ? "new" : compareSets(keptOld(card.dice), keptOld(dice));
    takeNew = verdict === "new" || (verdict === "ask" &&
      await pickSet(card, keptOld(card.dice), keptOld(dice), free) === "new");
  } else takeNew = critfail || compareJudged(judgedNew, judgedOld) > 0;

  const newRecord={dice,tn:card.tn,tnLabel:card.tnLabel,modifiers:recordModifiers(rawRollMods(nr,card.modifiers)),critfail,confirm:confirm?.total??null,evidence:rollEvidence(nr)};
  const oldRecord={...rollSnapshot(card),assignments:(card.multi?.rows??[]).map(row=>({...row,base:card.dice[row.index]?.result})),
    targets:card.power ? [...(card.power.recipients?.length?card.power.recipients:card.power.targets??[])].map(r=>({name:r.name,modifiers:r.modifiers??[],result:r.total??(card.critfail?"Critical Failure":Math.max(...card.dice.filter(d=>!d.discarded).map(d=>d.result-(card.power.offset||0)))+(r.mod||0))})) : []};
  (card.pastRolls??=[]).push({...rollSnapshot(takeNew?oldRecord:newRecord),label:"Not kept · "+card.traitName});
  if (card.multi) {
    if(!takeNew&&oldRecord.assignments?.length)(card.pastRolls??=[]).push({label:"Earlier target assignment",assignments:oldRecord.assignments});
    card.rerolls.push({ previous: keptOld(takeNew ? card.dice : dice), kept: takeNew ? "new" : "old" });
    if (takeNew) {
      card.roll = nr.toJSON();
      card.dice = dice;
      card.modifiers = newRecord.modifiers;
      card.evidence = newRecord.evidence;
      card.critfail = critfail;
      card.confirm = confirm?.total ?? null;
    }
    card.multi.rows = [];
    card.multi.pending = !card.critfail;
    archiveHits(card);
    card.hits = [];
    await saveCard(message,card);
    if (card.power) await settlePower(message);
    if (message.getFlag(MODULE_ID,"card").multi.pending) await globalThis.swadeActionBar?.resumeAttack(message);
    return;
  }

  if (!takeNew) {
    card.rerolls.push({ previous: keptOld(dice), kept: "old" });
    await saveCard(message, card);
    return;
  }
  card.rerolls.push({ previous: keptOld(card.dice), kept: "new" });

  const { buildAttackContext, rollHitDamage, versus } = await import("./attack.js");
  const item = card.power?.itemUse?.data?cardPowerItem(card,actor):itemOf(actor, card.itemId);
  const token = card.tokenUuid ? fromUuidSync(card.tokenUuid)?.object : null;
  const targetToken = card.target ? fromUuidSync(card.target.tokenUuid)?.object : null;
  const ctx = item ? applyPowerCtx({...buildAttackContext({ actor, token, item, actionKey: card.actionKey, damageKey: card.damageKey, chips: card.chips }),edgeChoices:card.edgeChoices,disarm:!!card.disarm}, card) : null;
  if(ctx){ctx.breakThings=isBreakThings(card);ctx.objectHardness=card.objectHardness;ctx.flatDamage=card.flatDamage;ctx.trueMagus=!!card.spellstrike?.ignore;}
  // Only damage powers with a target have hits; activation is checked when the power settles.
  const noHits = card.power && (card.power.kind !== "damage" || (!card.target && !card.power.area));
  let newHits = [];
  // Area powers: every target under the template again, from the new roll.
  const areaDmg = !noHits && card.power?.area && ctx;
  if (areaDmg) newHits = (await areaHits(ctx, card.power, dice, critfail, chatMode, card.hits))
    .map((h) => typeof h.damage?.roll?.toJSON === "function" ? hitRecord(h, item.name) : h);
  for (let k = 0; !areaDmg && k < judgedNew.hits.length; k++) {
    const nh = judgedNew.hits[k];
    const oh = card.hits[k];
    if (oh?.damage || (oh && card.touch)) {
      const rec = { ...oh, index: nh.index, result: nh.result, raise: nh.raise };
      if (nh.raise && !oh.raise && rec.damage && !rec.damage.objectDisarm && !isBreakThings(rec.damage) && item) {
        const n = Number(item.system.bonusDamageDice) || 1;
        const d = Number(item.system.bonusDamageDie) || 6;
        const label = game.i18n.localize("SWADE.BonusDamage");
        const bonus = await new (rollClass("DamageRoll"))(`${n}d${d}x[${label}]`).evaluate();
        await show3d(bonus, chatMode);
        rec.damage = {
          ...rec.damage,
          total: rec.damage.total + bonus.total,
          formula: `${rec.damage.formula} + ${n}d${d}x`,
          parts: [...(rec.damage.parts ?? []), ...rollParts(bonus, label)],
          extras: [...(rec.damage.extras??[]),{label,total:bonus.total,evidence:rollEvidence(bonus)}],
        };
        if (targetToken?.actor && ctx) rec.damage.versus = versus(ctx, targetToken.actor, rec.damage.total, rec.damage.ap, rec.damage.heavy);
      }
      newHits.push(rec);
    } else if (noHits) {
      break;
    } else if (ctx && !card.touch) {
      const tempTarget = targetToken && !targetToken.isTargeted;
      if (tempTarget) targetToken.setTarget(true, { releaseOthers: true });
      const dmg = await rollHitDamage(ctx, targetToken, nh.raise);
      if (tempTarget) targetToken.setTarget(false, { releaseOthers: false });
      if (dmg) await show3d(dmg.roll, chatMode);
      newHits.push(hitRecord({ ...nh, damage: dmg }, item.name));
    } else {
      newHits.push(hitRecord({ ...nh, damage: null }, item?.name));
    }
  }
  card.roll = nr.toJSON();
  card.dice = dice;
  card.modifiers = newRecord.modifiers;
  card.evidence = newRecord.evidence;
  card.critfail = critfail;
  card.confirm = confirm ? confirm.total : null;
  const keptHits = critfail || noHits ? [] : newHits;
  archiveHits(card,keptHits);
  card.hits = keptHits;
  if(card.spellstrike)await settleSpellstrike(card,actor);
  await saveCard(message, card);
  if (card.power) await settlePower(message);
}

/**
 * Reroll one hit's damage with a benny, as SWADE's rerollBenny does for damage rolls (spend, applyReroll
 * for benny damage bonuses, reroll the same dice including the raise die). SWPF only says "reroll
 * damage", so the new total replaces the old one; the old one stays listed in the details.
 */
async function onDamageReroll(message, i, freeOnly = false) {
  const card = foundry.utils.deepClone(message.getFlag(MODULE_ID, "card"));
  const h = card.hits[i];
  const actor = fromUuidSync(card.actorUuid);
  if (!h?.damage || h.applied || h.disarmRoll || !actor || !(actor.isOwner || game.user.isGM)) return;
  const answer=await askRoll({inspiration:inspirationContext(actor,card.tokenUuid,message.id+"-damage-"+(h.damage.inspirationId??i),message,"card",card.revision??0),benny:!freeOnly,title:card.itemName,subtitle:"Reroll damage · "+((h.target??card.target)?.name??card.actorName),
    img:card.actorImg,initial:flatOf(h.damage),mods:h.damage.modifiers,body:summary(h.damage,{caption:[h.damage.versus?.text??"Damage",
      h.damage.objectHardness!=null?"Hardness "+h.damage.objectHardness:h.damage.versus?.toughness!=null?"Toughness "+h.damage.versus.toughness:"",h.damage.ap?"AP "+h.damage.ap:""].filter(Boolean).join(" · "),neutral:true}),mid:message.id});
  if(!answer) return;
  const {flat,free}=answer;
  if(message.getFlag(MODULE_ID,"card")?.revision!==card.revision) throw Error("Damage changed. Reopen the roll.");
  const old=Roll.fromData(h.damage.roll);
  // A later attack raise adds an independently evaluated bonus die. Include that same die formula
  // when rerolling the combined damage; do not silently drop it.
  for(const x of h.damage.extras??[]) {
    if(!x.evidence?.formula)continue;
    old.terms.push(...rollClass("DamageRoll").parse("+"+x.evidence.formula,actor.getRollData(false)));
    old.modifiers=[...(rawRollMods(old)),{label:x.label,value:"+"+x.evidence.formula}];
    old.resetFormula();
  }
  setFlat(old,h.damage,flat);
  if (!free && !(await spendBennyFor(actor))) return;
  prepareReroll(old, actor, free, "bennyDamage");
  if(h.damage.objectDisarm||isBreakThings(h.damage))old.acing=false;
  const nr = await old.reroll();
  nr.ap = h.damage.ap;
  nr.isHeavyWeapon = h.damage.heavy;
  await show3d(nr, { whisper: message.whisper, blind: message.blind });
  // Keep the better total (the Trait reroll rule applied to damage; Better Rolls 2 keeps every damage roll
  // applicable). The other total is listed as not kept.
  const next = {total:nr.total,parts:rollParts(nr,card.itemName),modifiers:recordModifiers(rawRollMods(nr,h.damage.modifiers)),evidence:rollEvidence(nr),formula:nr.formula,ap:h.damage.ap,apEvidence:h.damage.apEvidence,formulaNote:h.damage.formulaNote,heavy:h.damage.heavy};
  const pastRolls=[...(h.damage.pastRolls??[]),{...rollSnapshot(nr.total<=h.damage.total?next:h.damage),label:"Not kept · Damage"}];
  if (nr.total <= h.damage.total) {
    h.damage = { ...h.damage, pastRolls, earlier: [...(h.damage.earlier ?? []), nr.total] };
    await saveCard(message, card);
    return;
  }
  const item = card.power?.itemUse?.data?cardPowerItem(card,actor):itemOf(actor, card.itemId);
  const targetActor = defender(card,i);
  const earlier = [...(h.damage.earlier ?? []), h.damage.total];
  h.damage = {
    ...h.damage,
    roll: nr.toJSON(),
    total: nr.total,
    formula: nr.formula,
    modifiers: next.modifiers,
    parts: next.parts,
    evidence: next.evidence,
    extras: [],
    pastRolls,
    earlier,
  };
  if (targetActor && (item||card.damageOnly)&&!h.damage.objectDisarm&&!isBreakThings(h.damage)) {
    const { buildAttackContext, versus } = await import("./attack.js");
    const ctx = card.damageOnly?{chips:new Set(h.chips??card.chips)}:buildAttackContext({ actor, token: null, item, actionKey: card.actionKey, damageKey: card.damageKey, chips: h.chips ?? card.chips });
    ctx.excludeLeadership=h.damage.leadershipDisabled;
    h.damage.versus = versus(ctx, targetActor, h.damage.total, h.damage.ap, h.damage.heavy,fromUuidSync((h.target??card.target)?.tokenUuid)?.object);
  }
  await saveCard(message, card);
}

// ---------- Rendering hook ----------

/** Run a button handler; the button comes back whatever happens (no benny, an error), so it can be pressed again. */
function bindOnce(el, fn) {
  el.addEventListener("click", async (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    if (el.disabled) return;
    el.disabled = true;
    try {
      await fn();
    } catch (err) {
      console.error(`${MODULE_ID} |`, err);
      ui.notifications.error(`${err.message}. See the console (F12).`);
    } finally {
      if (el.isConnected) el.disabled = false;
    }
  });
}

export function onRenderChatMessage(message, html) {
  const card = message.getFlag?.(MODULE_ID, "card");
  if (!card) return;
  const root = html.querySelector?.(".sch-card") ?? html;
  html.classList?.add("sch-message");
  const actor = fromUuidSync(card.actorUuid);
  for (const el of root.querySelectorAll("[data-sch-vis=gm]")) if (!game.user.isGM) el.remove();
  for (const el of root.querySelectorAll("[data-sch-vis=applyall]")) {
    if (!(game.user.isGM || (playersMayApplyAll() && actor?.isOwner))) el.remove();
  }
  for (const el of root.querySelectorAll("[data-sch-vis=owner]")) {
    if (!(game.user.isGM || actor?.isOwner)) el.remove();
  }
  const perform = (action, index,flat=0,free=false,edgeChoices={}) => request({ mid: message.id, action, index,flat,free,edgeChoices, rev: card.revision ?? 0 }, handleCardRequest);
  controls(root, card, perform,message);
  root.querySelectorAll("[data-sch-act=hold-line]").forEach(el=>bindOnce(el,()=>perform("hold-line",Number(el.dataset.hit))));
  root.querySelectorAll("[data-sch-act=apply]").forEach((el) => {
    if (!(game.user.isGM || defender(card,Number(el.dataset.hit))?.isOwner)) return el.remove();
    bindOnce(el, () => perform("apply", Number(el.dataset.hit)));
  });
  root.querySelectorAll("[data-sch-act=down]").forEach((el) => {
    if (!(game.user.isGM || defender(card,Number(el.dataset.hit))?.isOwner)) {
      el.removeAttribute("data-sch-act");
      el.disabled = true;
      el.querySelector(".sch-swap")?.remove();
      el.title = "";
      return;
    }
    bindOnce(el, () => perform("down", Number(el.dataset.hit)));
  });
  root.querySelectorAll("[data-sch-act=disarm-resist],[data-sch-act=disarm-reroll],[data-sch-act=disarm-reroll-free]").forEach(el=>{
    const i=Number(el.dataset.hit);
    if(!(game.user.isGM||defender(card,i)?.isOwner))return el.remove();
    bindOnce(el,()=>disarmClient(message,i,el.dataset.schAct));
  });
  root.querySelectorAll("[data-sch-act=dmg-reroll],[data-sch-act=dmg-reroll-free]").forEach((el) => {
    const h = card.hits[Number(el.dataset.hit)];
    if (h?.applied||h?.disarmRoll) return el.remove();
    bindOnce(el, () => onDamageReroll(message, Number(el.dataset.hit), el.dataset.schAct === "dmg-reroll-free"));
  });
  // Powers: Apply per recipient (caster's or recipient's owner), Apply all, Backlash (caster's owner), Smite weapon.
  if (card.power) {
    const deviation=root.querySelector("[data-sch-act=deviate]");
    if(deviation){
      if(!game.user.isGM&&!actor?.isOwner)deviation.remove();
      else bindOnce(deviation,()=>request({power:true,mid:message.id,action:"deviate",rev:card.revision??0},handlePowerRequest));
    }
    const ownsRec = (i) => !!fromUuidSync(card.power.recipients?.[i]?.tokenUuid)?.actor?.isOwner;
    root.querySelectorAll("[data-sch-act=papply],[data-sch-act=pweapon],[data-sch-act=pbacklash],[data-sch-act=papply-all]").forEach((el) => {
      const act = el.dataset.schAct, i = Number(el.dataset.r ?? -1);
      const may = game.user.isGM || actor?.isOwner || (["papply", "pweapon"].includes(act) && ownsRec(i));
      if (!may) return el.remove();
      if(act==="papply"&&card.power.swid==="warriors-gift"){
        if(!game.user.isGM&&!actor?.isOwner)return el.remove();
        return bindOnce(el,async()=>{const {selectWarriorsGift}=await import("./edge-abilities.js");await selectWarriorsGift(message,i);});
      }
      bindOnce(el, () => request({ power: true, mid: message.id, action: act, index: i, weapon: el.dataset.w ?? null, rev: card.revision ?? 0 }, handlePowerRequest));
    });
    // Resisted and opposed powers (0.7.5).
    root.querySelectorAll("[data-sch-act=presist],[data-sch-act=pwaive],[data-sch-act=preroll],[data-sch-act=preroll-free],[data-sch-act=pfear],[data-sch-act=pdispel]").forEach((el) => {
      const act = el.dataset.schAct, i = Number(el.dataset.r ?? -1);
      if (!contestButtonVisible(card, act, i)) return el.remove();
      if (act === "pdispel") return bindOnce(el, () => request({ power: true, mid: message.id, action: act, index: i, key: el.dataset.k, rev: card.revision ?? 0 }, handlePowerRequest));
      bindOnce(el, () => powerClientAction(message, act, i));
    });
  }
  for(const el of root.querySelectorAll("[data-sch-act=spellstrike],[data-sch-act=spellstrike-backlash]")){
    if(!actor?.isOwner){el.remove();continue;}
    bindOnce(el,async()=>{el.disabled=true;try{await (el.dataset.schAct==="spellstrike"?activateSpellstrike(message):spellstrikeBacklash(message));}catch(e){ui.notifications.warn(e.message);el.disabled=false;}});
  }
  const all = root.querySelector("[data-sch-act=apply-all]");
  if (all) bindOnce(all, () => perform("apply-all"));
  const resume = root.querySelector("[data-sch-act=resume]");
  if (resume) {
    if (!message.canUserModify(game.user,"update")) resume.remove();
    else bindOnce(resume, () => globalThis.swadeActionBar?.resumeAttack(message));
  }
  root.querySelectorAll("[data-sch-act=reroll],[data-sch-act=reroll-free]").forEach((rr) => {
    if (card.multi && !message.canUserModify(game.user,"update")) return rr.remove();
    bindOnce(rr, () => onReroll(message, rr.dataset.schAct === "reroll-free"));
  });

  // Click to expand: description, roll details, each damage row's details.
  root.querySelectorAll("[data-sch-toggle]").forEach((el) => {
    el.addEventListener("click", (ev) => {
      if (ev.target.closest("button")) return;
      ev.preventDefault();
      const part = root.querySelector(`[data-sch-part="${el.dataset.schToggle}"]`);
      part?.classList.toggle("sch-collapsed");
    });
  });
}
