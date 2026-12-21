import {deviationPlan,deviationLanding,evadeMode,evadeOutcome} from "./area-rules.js";
import {GENERIC_MODS,AREAS,PROFILES} from "./power-definitions.js";
export {GENERIC_MODS,PROFILES} from "./power-definitions.js";
import {keepTrait} from "./roll-results.js";
import {smiteEffectFor,existingExternalPower} from "./power-effects.js";
import {applyEntangled} from "./status.js";
import {poolOf,powerPool,settlePP,changePP,castPayable,nativePowerCost,rechargePool} from "./resources.js";
import {nativeRuleModifier} from "./native-data.js";
import {chip,row as renderRow,panel as renderPanel} from "./components.js";
import {recallAmount,magusMagical,magusPool,magusPower,reflectionAvailable,reflectPower,spellstrikeEligible,trueMagus,magusMapHint} from "./magus.js";
import {isMagicalWeapon} from "./sheet.js";
import {itemPowerMeta,itemCastData,cardPowerItem,availableItemCharges,shouldConsume} from "./item-powers.js";
import {visionPenalty,illuminationMod,elvenFreeLabel,ancestryAbility} from "./ancestries.js";
import {inspirationContext} from "./inspiration.js";
import { choiceChips } from "./edge-mods.js";
// Powers: the panel, the cast, PP, Backlash and the effects applied from the card.
// Rules: SWPF compendium (swpf-core-rules 14.0.2) pages Activation, Power Modifiers, Cantrips, the Mystic Powers
// and Channeling edges, and each power's own text. PP handling follows Better Rolls 2 (item_card.js spendPP).
import { CHIPS, MODULE_ID, chipMod } from "./config.js";
import { state, runningValue, memoryFor } from "./state.js";
import {
  assignedModifiers, confirmExtraCritfail, distanceInSquares, getTrait, hasEdge, rollTrait, show3d, traitDice,
  traitDieLabel, traitLabel, traitSwid, rangeBands,
  previewModifiers, rollEvidence, archiveHits, rollManualTrait, rollSnapshot,
} from "./swade.js";
import { judgeDice, signed } from "./rules.js";
import { counters, record, reroll } from "./checks.js";
import { validFlat } from "./rollui.js";
import { bennyIcon, rerollPair, resultLine, portraitOf, pair, modRows, detailRoll, evidenceRows } from "./view.js";
import { ensureStatus, removeStatus } from "./status.js";
import { SHAPES, geometry, regionData, squaresTo, tokensUnder, nativeTemplateArea } from "./templates.js";
import { castStamp, endCasts, deletePowerEffects, ensureMarker, lastingFields, runningCasts, sweepRegions, turnDuration } from "./lasting.js";
import { REMIND, bearerAt } from "./turnfx.js";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// ---------- data ----------

export function areaOf(item) {
  if(item?.type!=="power")return nativeTemplateArea(item);
  const own = AREAS[item?.system?.swid];
  if (own) return own;
  const spec = specificMods(item);
  const epicOk = !!itemPowerMeta(item)||hasMastery(item.actor ?? item.parent);
  const mass = item.system.swid === "healing" && spec.find((m) => /^mass healing$/i.test(m.name));
  if (mass && (!mass.epic || epicOk)) return { base: null, shapes: { mbt: mass.costs[0] ?? 2, lbt: mass.costs[1] ?? 3 }, anchor: "self", allies: true, name: "Mass Healing" };
  const aoe = spec.find((m) => /^area (of )?effect$/i.test(m.name) && m.costs.length >= 2);
  if (aoe && (!aoe.epic || epicOk)) {
    // Three costs: Small/Medium/Large (Banish). Two: Medium/Large, plus Small at the first cost when the text
    // offers "a Small or Medium Blast" (Fear).
    const [a, b, c] = aoe.costs;
    const shapes = c != null ? { sbt: a, mbt: b, lbt: c } : /small or medium/i.test(aoe.text) ? { sbt: a, mbt: a, lbt: b } : { mbt: a, lbt: b };
    return { base: null, shapes, anchor: "point" };
  }
  return PROFILES[item.system.swid]?null:nativeTemplateArea(item,{includePowers:true});
}
/** The shape chosen on the panel, or null for a single target. */
export function shapeOf(item) {
  const a = areaOf(item);
  if (!a) return null;
  const key = state.shape === undefined || state.shape === null ? a.base : state.shape;
  return key && key !== "none" && key in a.shapes ? key : null;
}

const ATTRS = ["agility", "smarts", "spirit", "strength", "vigor"];

/**
 * The power's profile. A power without one that declares a resist roll in its data (SWPF "resist" actions, as
 * "Resist X (Vigor)" plus a "(vs raise)" version at -2) gets a generic resisted profile from that data.
 */
const SOUND_CHOICES=[["sound","Sound"],["sound-test","Sound Test"],["silence","Silence"],["targeted-silence","Targeted Silence"]];
const soundMode=()=>SOUND_CHOICES.some(([k])=>k===state.pchoice)?state.pchoice:"sound";
export function profileOf(item) {
  if(item?.system?.swid==="soundsilence"){const mode=soundMode();return {choice:SOUND_CHOICES,kind:mode==="sound-test"?"opposed":mode==="targeted-silence"?"resist":mode==="silence"?"effect":"generic",resist:mode==="sound-test"?"smarts":"spirit",raisePen:mode==="targeted-silence"?-2:0,generic:mode==="targeted-silence"};}
  if(isSummon(item))return {kind:"summon"};
  if(item?.system?.swid==="planar-binding"){const r=resistAction(item);return {kind:"opposed",resist:r?.trait??"spirit",raisePen:0,manualOpponent:true};}
  if(spiritualMode(item))return {kind:"manual-effect"};
  const own = PROFILES[item?.system?.swid],r=resistAction(item);
  if(own){
    if(r&&["resist","opposed"].includes(own.kind))return {...own,resist:r.trait,raisePen:r.hasRaise?r.raisePen:own.raisePen};
    return own;
  }
  const effects=[...(item?.effects??[])].filter(e=>e.transfer===false);
  const native=effects.length?{nativeEffect:true,choice:effects.map(e=>[e.id,e.name])}:{};
  return r?{kind:r.opposed?"opposed":"resist",resist:r.trait,raisePen:r.raisePen,generic:true,...native}:effects.length?{kind:"effect",...native}:{kind:"generic"};
}

function resistAction(item) {
  const acts = Object.values(item?.system?.actions?.additional ?? {})
    // Shake-off, revert, "Strong" and side rolls (Elemental Manipulation's Avoid Prone) are not the cast's resist roll.
    .filter((a) => a?.type === "resist" && String(a.override ?? "").trim() && !/shake|revert|avoid|strong/i.test(a.name ?? ""));
  if (!acts.length) return null;
  const base = acts.find((a) => !Number(a.modifier)) ?? acts[0];
  const raise = acts.find((a) => /raise/i.test(a.name ?? "") && Number(a.modifier));
  return { trait: String(base.override).trim(), raisePen: raise ? Number(raise.modifier) : 0, hasRaise:!!raise, opposed: /^oppose/i.test(base.name ?? "") };
}

// Read the actual Rank / Cost / Servant table on the owned item.  It may
// contain Foundry UUID links or ordinary text; do not duplicate creature names
// or prices in the HUD. A custom power using this same table format works too.
const tableText=s=>String(s??"").replace(/<[^>]*>/g," ").replace(/@(?:UUID|Compendium)\[[^\]]+\]\{([^}]+)\}/g,"$1").replace(/&nbsp;/g," ").replace(/\s+/g," ").trim();
const isZombie=item=>item?.system?.swid==="zombie";
function zombieSize(){return Math.max(-1,Math.trunc(Number(state.zombieSize)||0));}
function zombieOptions(item) {
  // SWPF Zombie sidebar: the stock data repeats Size −1 twice; don't infer
  // a price for other negative Sizes. Human/Size 0 is the item's listed PP.
  const base=Number(item.system.pp)||3,size=zombieSize();
  const t=tableText(item.system.description);
  const small=Number(t.match(/(\d+) for a Small Swarm/i)?.[1]);
  const medium=Number(t.match(/(\d+) for a Medium Swarm/i)?.[1]);
  const large=Number(t.match(/(\d+) for a Large(?: Swarm)?\b/i)?.[1]);
  const minor=Number(t.match(/(?:cost is|costs) (\d+) for a creature of Size -1/i)?.[1]);
  return [{key:"human",name:"Humanoid",cost:base},{key:"creature",name:"Creature",size,cost:size===-1?minor:base+size},
    ...[["small","Small swarm",small],["medium","Medium swarm",medium],["large","Large swarm",large]].map(([key,name,cost])=>({key,name,cost}))]
    .filter(x=>Number.isFinite(x.cost)&&x.cost>0);
}
export function summonOptions(item) {
  if(isZombie(item))return zombieOptions(item);
  const html=String(item?.system?.description??"");
  for(const table of html.matchAll(/<table\b[^>]*>([\s\S]*?)<\/table>/gi)) {
    const rows=[...table[1].matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map(m=>[...m[1].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(c=>tableText(c[1])));
    const header=rows.findIndex(r=>r.length===3&&/^rank$/i.test(r[0])&&/^cost$/i.test(r[1])&&/^(servant|creature)$/i.test(r[2]));
    if(header<0)continue;
    return rows.slice(header+1).filter(r=>r.length===3&&/^\d+$/.test(r[1])&&r[2])
      .map((r,i)=>({key:String(i+1),rank:r[0],cost:Number(r[1]),name:r[2]}));
  }
  return [];
}
export function isSummon(item) {
  return isZombie(item)||item?.system?.swid==="summon-ally"||summonOptions(item).length>0;
}
export function spiritualMode(item){
  return item?.system?.swid==="smite"&&!state.cantrip&&state.pmods.has("s:Spiritual Weapon");
}
export function targetlessPower(item){return isSummon(item)||profileOf(item).kind==="manual-effect"||item?.system?.swid==="soundsilence"&&soundMode()==="sound";}
function summonChoice(item) {
  const opts=summonOptions(item);
  const chosen=opts.find(o=>o.key===state.pchoice)??opts[0]??null;
  return chosen?.size!=null?{...chosen,name:"Creature (Size "+chosen.size+")"}:chosen;
}
// The epic Additional Allies modifier costs half the original cast (including
// modifiers), rounded up per additional ally. Read its presence from the item.
function extraAllies(item) {
  if(isZombie(item))return !!specificMods(item).find(m=>/^additional zombies$/i.test(m.name));
  if(!isSummon(item)||!hasMastery(item.actor??item.parent))return false;
  return /additional allies\s*\(varies\)[\s\S]*?half the power points cost[\s\S]*?rounded up/i.test(tableText(item.system.description));
}
function summonExtraCount(item) {
  return extraAllies(item)?Math.max(0,Math.trunc(Number(state.summonCount)||0)):0;
}
function summonTraitMod(item) {
  return isSummon(item)&&!isZombie(item)?specificMods(item).find(m=>/^increased trait$/i.test(m.name)&&(!m.epic||hasMastery(item.actor??item.parent))):null;
}
function summonCounter(key,label,n,max=Infinity,min=0) {
  return `<span class="sch-counter" data-counter="${key}">${esc(label)}<button type="button" data-step="-1"${n<=min?" disabled":""}>−</button><button type="button" data-step="0" title="Reset">${n}</button><button type="button" data-step="1"${n>=max?" disabled":""}>+</button></span>`;
}

export function powerItems(actor) {
  return (actor?.itemTypes?.power ?? []).slice().sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0));
}

function titleCase(s) {
  return s.toLowerCase().replace(/\b\w+/g, (w, i) => (i && /^(of|and|or|the|to|a|an|in|on)$/.test(w) ? w : w[0].toUpperCase() + w.slice(1)));
}

/**
 * Power-specific modifiers from the description list headings ("Damage (+2):"), as Better Rolls reads them.
 * Area modifiers wait for templates (0.7.1); Additional Recipients is counted from the selected targets.
 */
export function specificMods(item) {
  const html = String(item?.system?.description ?? "");
  const out = [];
  const seen = new Set();
  for (const m of html.matchAll(/<li([^>]*)>([\s\S]*?)<\/li>/gi)) {
    const text = m[2].replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
    const h = isZombie(item)?text.match(/^([^():]+?)\s*\(\s*([+\d\s/]+?)\s*(per zombie)?\s*\)?\s*\)?\s*:/i):text.match(/^([^():]+?)\s*\(\s*([+\d\s/]+?)\s*\)?\s*\)?\s*:/);
    if (!h) continue;
    const name = titleCase(h[1].trim());
    const costs = h[2].split("/").map((c) => Number(c.replace(/[^\d]/g, ""))).filter((c) => Number.isFinite(c));
    if (!costs.length || seen.has(name)) continue;
    seen.add(name);
    // SWPF Power Modifiers: gold-star (Epic) modifiers need Arcane or Divine Mastery. The data marks them li.star-icon.
    out.push({ name, costs, epic: /star-icon/.test(m[1]), text, perZombie:!!h[3] });
  }
  return out;
}

/** Additional Recipients cost per extra target, or null when the power has no such modifier. */
export function recipientCost(item) {
  const p = profileOf(item);
  if(itemPowerMeta(item))return null;
  if(item.system.swid==="soundsilence")return soundMode()==="silence"?0:soundMode()==="targeted-silence"?1:null;
  const spec = specificMods(item).find((m) => /^additional recipients$/i.test(m.name));
  if (!spec) return null;
  return p.recipients ?? spec.costs[0];
}

function hasDamage(item) {
  return profileOf(item).kind === "damage" || !!item.system.damage;
}
function isResisted(item) {
  return Object.values(item.system.actions?.additional ?? {}).some((a) => a?.type === "resist");
}

/** Arcane Mastery (Wizard, Sorcerer) or Divine Mastery (Cleric, Druid): the Edges that open Epic modifiers. */
export function hasMastery(actor) {
  return (actor?.itemTypes?.edge ?? []).some((e) => /^(arcane|divine)-mastery/.test(e.system?.swid ?? "") || /^(arcane|divine) mastery/i.test(e.name));
}

/** The modifier chips the panel offers for this power. Epic ones only with a Mastery Edge (MG: hide otherwise). */
export function modsFor(item) {
  const range = rangeInfo(null, item);
  const list = [];
  const epicOk = !!itemPowerMeta(item)||hasMastery(item.actor ?? item.parent);
  const summon=isSummon(item);
  for (const s of specificMods(item)) {
    // Damage Field's Area of Effect is a plain modifier: the blast is centred on the recipient at each turn's end.
    const fieldArea = item.system?.swid === "damage-field" && /^area (of )?effect$/i.test(s.name);
    const light=item.system.swid==="light-darkness",sound=item.system.swid==="soundsilence";
    if(light&&((/^area effect/i.test(s.name)&&state.pchoice==="darkness")||(/^true darkness/i.test(s.name)&&state.pchoice!=="darkness")))continue;
    if(sound&&(/^targeted$/i.test(s.name)||(/^alarm/i.test(s.name)&&soundMode()!=="sound")||(/^mobile/i.test(s.name)&&soundMode()!=="silence")||(/^greater/i.test(s.name)&&!["sound-test","targeted-silence"].includes(soundMode()))))continue;
    if (/^additional recipients$/i.test(s.name) || (/area|anti-magic|mass healing/i.test(s.name) && !fieldArea&&!light)) continue;
    if (s.epic && !epicOk) continue;
    if(item.system.swid==="smite"&&/^(spiritual weapon|greater smite)$/i.test(s.name)){
      list.push({key:"s:"+s.name,name:s.name,cost:s.costs[0],group:"s:SmiteMode",spec:s.name});continue;
    }
    if(item.system.swid==="barrier"){
      if(/^damage$/i.test(s.name)&&s.costs.length===2){
        for(const [i,name] of ["Damage · immaterial","Damage · solid"].entries())list.push({key:"s:"+s.name+"|"+i,name,cost:s.costs[i],group:"s:BarrierDamage",spec:s.name});
        continue;
      }
      if(/^deadly$/i.test(s.name)){list.push({key:"s:"+s.name,name:s.name,cost:s.costs[0],group:"s:BarrierDamage",spec:s.name});continue;}
    }
    if(isZombie(item)){
      if(/^additional zombies$/i.test(s.name))continue;
      if(/^armed$/i.test(s.name)&&s.perZombie){
        for(const kind of ["Hand weapon","Ranged weapon"])list.push({key:"s:Armed|"+kind,name:"Armed · "+kind,cost:s.costs[0],perZombie:true,group:"s:Armed",spec:s.name});
        continue;
      }
      if(/^mind rider$/i.test(s.name)&&s.costs.length===2){
        for(const [i,name] of ["Mind Rider · one","Mind Rider · all"].entries())list.push({key:"s:"+s.name+"|"+i,name,cost:s.costs[i],group:"s:"+s.name,spec:s.name});
        continue;
      }
    }
    if(summon&&/^increased trait$/i.test(s.name))continue;
    if(summon&&/^combat edge$/i.test(s.name)&&s.costs.length===1){
      for(let n=1;n<=3;n++)list.push({key:"s:"+s.name+"|"+n,name:s.name+(n>1?" ×"+n:""),cost:s.costs[0]*n,group:"s:"+s.name,spec:s.name});
      continue;
    }
    s.costs.forEach((cost, i) => list.push({
      key: "s:" + s.name + (s.costs.length > 1 ? "|" + i : ""), name: s.name + (s.costs.length > 1 ? " " + (i + 1) : ""),
      cost, perZombie:s.perZombie,group: s.costs.length > 1 ? "s:" + s.name : null, spec: s.name,
    }));
  }
  for (const g of GENERIC_MODS) {
    if (g.needs === "damage" && !hasDamage(item)) continue;
    if (g.needs === "harm" && !hasDamage(item) && !isResisted(item)) continue;
    if (g.needs === "ranged" && (range.kind !== "ranged")) continue;
    if (g.needs === "area" && !areaOf(item)) continue;
    list.push({ ...g, key: "g:" + g.key });
  }
  return list;
}

function selectedMods(item) {
  const all = modsFor(item);
  const selected=all.filter((m) => state.pmods.has(m.key)).map(m=>m.perZombie?{...m,cost:m.cost*(summonExtraCount(item)+1)}:m);
  const inc=summonTraitMod(item);
  if(inc&&state.summonTraits>0)selected.push({name:inc.name+(state.summonTraits>1?" ×"+state.summonTraits:""),cost:inc.costs[0]*state.summonTraits});
  return selected;
}

// ---------- PP, range, targets ----------

/** The pool a power spends: its arcane background's own pool if it has a maximum, else general (BR2 spendPP). */
export const ppPool=powerPool;

/** Range in squares. "Sm" is the caster's Smarts die type (d8 = 8"); Touch is adjacent. */
export function rangeInfo(actor, item, mult = 1) {
  const raw = state.spellstrikeWeapon&&actor&&!/^self/i.test(String(item.system.range??""))?"Touch":itemPowerMeta(item)?.mode==="potion"?"Touch":item.system.swid==="soundsilence"?(["sound","sound-test"].includes(soundMode())?"Sm x5":"Sm"):String(item.system.range ?? "").trim();
  if (/^self/i.test(raw)) return { kind: "self", squares: 0, text: "Self" };
  if (/^touch/i.test(raw)) return { kind: "touch", squares: 1, text: "Touch" };
  const m = raw.match(/^(sm|smarts)\b\s*(?:[x×]\s*(\d+))?/i);
  if (m) {
    const sides = Number(actor?.system?.attributes?.smarts?.die?.sides) || 4;
    const squares = sides * (Number(m[2]) || 1) * mult;
    return { kind: "ranged", squares, text: `${squares}"` };
  }
  return { kind: "other", squares: null, text: raw };
}

export function rangeMult(item) {
  const r = selectedMods(item).find((m) => m.range);
  return (r?.range ?? 1)*(item.system.swid==="light-darkness"&&selectedMods(item).some(m=>/^area effect/i.test(m.name))?2:1);
}

/** Hostile: a token of a different disposition than the caster's. */
export function isHostile(caster, target) {
  if (!caster || !target || caster === target) return false;
  return (caster.document?.disposition ?? 0) !== (target.document?.disposition ?? 0);
}

/** Recipients: the targets, else the caster for Self powers. */
export function recipientsOf(casterToken, item) {
  if(targetlessPower(item))return [];
  if(itemPowerMeta(item)?.mode==="potion"&&!game.user.targets.size)return casterToken?[casterToken]:[];
  if (rangeInfo(null, item).kind === "self") return casterToken ? [casterToken] : [];
  const targets=[...(game.user.targets ?? [])].filter((t) => t.actor);
  return state.spellstrikeWeapon&&!shapeOf(item)?targets.slice(0,1):targets;
}

/** Powers with a row per recipient on the card. */
function hasRows(prof) {
  return ["effect", "resist", "opposed"].includes(prof.kind);
}

/** SWPF undead: the Undead special ability. */
export function isUndead(actor) {
  return (actor?.items ?? []).some((i) => i.type === "ability" && (i.system?.swid === "undead" || /^undead$/i.test(i.name)));
}

function backgrounds(actor) {
  return new Set((actor?.itemTypes?.edge ?? []).map((e) => e.system?.swid ?? "").filter((s) => s.startsWith("arcane-background")));
}

/**
 * A recipient row. mod: what counts against the caster's roll for this target only. Hostile powers take the
 * target's Arcane Resistance (SWPF: "enemy arcane abilities targeting the hero suffer a -2 penalty"); Drain Power
 * Points takes -2 against a different Arcane Background. Destroy Undead has no arcane roll to penalise.
 */
function recFor(casterToken, item, t) {
  const prof = profileOf(item);
  const hostile = isHostile(casterToken, t);
  const mods = hostile && !prof.noRoll ? arcaneResistance(t.actor) : [];
  if (item.system.swid === "drain-power-points") {
    const own = backgrounds(casterToken?.actor), theirs = backgrounds(t.actor);
    if (theirs.size && ![...theirs].some((b) => own.has(b))) mods.push({ label: "Different Arcane Background", value: -2 });
  }
  return { tokenUuid: t.document.uuid, name: t.name, hostile, mod: mods.reduce((n, m) => n + m.value, 0),
    modifiers: mods, modLabels: mods.map((m) => `${m.label} ${signed(m.value)}`), weaponId: null, applied: null };
}

/** SWPF Arcane Resistance (-2, Improved -4) and arcane protection (-2, -4 on a raise; Greater +2) against hostile powers. */
export function arcaneResistance(actor,{damage=false,existing=[]}={}) {
  const id=hasEdge(actor,"improved-arcane-resistance")?"improved-arcane-resistance":"arcane-resistance";
  const v=hasEdge(actor,id)?(id.startsWith("improved")?4:2):0;
  const mods=[],native=actor?.system?.stats?.globalMods??{};
  if(v&&!nativeRuleModifier(actor,id,existing)&&!(damage&&nativeRuleModifier(actor,id,native.targetDamage??[]))){
    const linked=!damage?(native.targetAttack??[]).filter(m=>nativeRuleModifier(actor,id,[m])&&Number.isFinite(Number(m.value))):[];
    if(linked.length)mods.push(...linked.map(m=>({...m,value:Number(m.value),ruleId:id,schOwner:actor.uuid,schScope:"targetAttack"})));
    else mods.push({label:v===4?"Improved Arcane Resistance":"Arcane Resistance",value:-v,ruleId:id});
  }
  let prot=0;
  for(const e of actor.effects??[]){
    const n=e.getFlag?.(MODULE_ID,"power")?.arcaneProtection;
    if(n&&!e.disabled&&!e.isSuppressed)prot=Math.max(prot,n);
  }
  if(prot&&!nativeRuleModifier(actor,"arcane-protection",existing)&&!(damage&&nativeRuleModifier(actor,"arcane-protection",native.targetDamage??[])))mods.push({label:"Arcane Protection",value:-prot,ruleId:"arcane-protection"});
  return mods;
}

/** Arcane Resistance and arcane protection also reduce damage from a hostile power by the same amount. */
export function powerDamageMods(ctx, target) {
  if (!target?.actor) return [];
  if(ctx.power)return isHostile(ctx.token,target)?arcaneResistance(target.actor,{damage:true}).filter(m=>!ctx.trueMagus||m.label==="Arcane Protection"):[];
  const smitten=smiteEffectFor(ctx.actor,ctx.item);
  if(!smitten&&!ctx.spiritualWeapon&&!isMagicalWeapon(ctx.item)&&!magusMagical(ctx.actor,ctx.item)&&!ctx.chips?.has("magicalDamage"))return [];
  return arcaneResistance(target.actor,{damage:true}).filter(m=>m.label!=="Arcane Protection"&&!ctx.trueMagus);
}

/** The arcane skill: the power's own, else the actor's arcane skill. */
export function arcaneTrait(actor, item) {
  const own = item.system.actions?.trait;
  if (own) {
    const t = getTrait(own, actor);
    if (t) return t;
  }
  for (const swid of ["spellcasting", "faith", "performance", "alchemy"]) {
    const s = actor.itemTypes?.skill?.find((i) => i.system.swid === swid);
    if (s) return s;
  }
  return null;
}

// SWPF's four granted Gnome Magic powers use Smarts or an actual arcane skill.
function gnomeCantrip(actor,item) {
  return item?.system?.arcane==="Gnome Magic" ||
    (/\(cantrip only\)/i.test(item?.name??"")&&ancestryAbility(actor,"gnome-magic"));
}
function gnomeCastingChoices(actor,item) {
  if(!gnomeCantrip(actor,item))return [];
  const choices=["smarts"];
  for(const p of actor.itemTypes?.power??[]) {
    if(p.system.innate||!p.system.arcane||gnomeCantrip(actor,p))continue;
    const t=getTrait(p.system.actions?.trait,actor);
    if(t?.type==="skill"&&!choices.some(c=>c?.id===t.id))choices.push(t);
  }
  return choices;
}
function itemCastingChoices(actor,item){
  const found=["smarts"];
  for(const p of actor.itemTypes?.power??[]){
    if(p.system.innate)continue;
    const t=getTrait(p.system.actions?.trait,actor);
    if(t&&!found.includes(t))found.push(t);
  }
  const fallback=arcaneTrait(actor,item);
  if(fallback&&!found.includes(fallback))found.push(fallback);
  return found;
}
/** Preselect only explicitly named modifiers/choices from native item metadata. */
export function setupItemPower(item){
  const m=itemPowerMeta(item);if(!m)return;
  state.mraise=!!m.major;
  const title=String(item.name).toLowerCase(),notes=String(m.notes).toLowerCase();
  const contains=(text,term)=>(" "+text.replace(/[^a-z0-9]+/g," ")+" ").includes(" "+term.toLowerCase().replace(/[^a-z0-9]+/g," ").trim()+" ");
  const named=notes.match(/(?:power )?modifiers\s*:\s*([^\n;]*)/i)?.[1]??"";
  for(const mod of modsFor(item))if(contains(title,mod.name)||contains(named,mod.name)||(/^AP \d+$/i.test(mod.name)&&contains(notes,mod.name)))state.pmods.add(mod.key);
  const a=areaOf(item),shapes=[["sbt","small blast template"],["mbt","medium blast template"],["lbt","large blast template"],["cone","cone template"],["stream","stream template"]];
  const shape=shapes.find(([k,n])=>contains(notes,k)||contains(notes,n)||contains(title,n));
  if(shape&&a?.shapes[shape[0]]!==undefined)state.shape=shape[0];
  const p=profileOf(item);
  const formula=notes.match(/(?:^|\.\s*)(?:\d+ charges\.\s*)?(\d+d\d+)\s+(?:ranged attack|damage)/i)?.[1];
  if(formula&&formula!==(item.system.damage||p.damage)){
    const match=modsFor(item).filter(m=>m.spec&&(nativePowerDamage(item,m.spec)?.override??p.mods?.[m.spec]?.damage)===formula);
    if(match.length===1)state.pmods.add(match[0].key);
  }
  if(p.choice){const c=p.choice.find(([k,n])=>contains(title,n)||contains(title,k));if(c)state.pchoice=c[0];}
  if(p.aspect){if(contains(title,"lower trait"))state.aspect="lower";if(contains(title,"boost trait"))state.aspect="boost";}
  if(p.size){const size=notes.match(/size\s*(?:[+−-]|by)\s*([1-4])/i);if(size)state.psize=Number(size[1]);}
}
function castingTrait(actor,item,key=null) {
  const choices=itemPowerMeta(item)?itemCastingChoices(actor,item):gnomeCastingChoices(actor,item);
  if(!choices.length)return arcaneTrait(actor,item);
  return choices.find(t=>(typeof t==="string"?t:t.id)===key)??choices[0];
}

/**
 * Innate powers (SWADE's "innate" flag) are two things in SWPF data: Mystic Powers of Monks, Paladins and
 * Rangers (PP, no roll, a raise for +2 PP) and creatures' Innate Powers (SWPF Special Abilities: no roll, no
 * PP; "minor" casts with a success, "major" with a raise).
 */
export function mysticCaster(actor) {
  return (actor?.itemTypes?.edge ?? []).some((e) => /^mystic-powers-/.test(e.system?.swid ?? ""));
}
export function powerGroup(actor,item){
  const innate=innateKind(actor,item);return innate==="mystic"?"Mystic Powers":innate==="creature"?"Innate Powers":profileOf(item).noRoll?"Other No-roll Powers":"Regular Powers";
}
export function innateKind(actor, item) {
  if (!item?.system?.innate) return null;
  return mysticCaster(actor) ? "mystic" : "creature";
}

/** What the cast costs right now and what it may short. */
export function castCost(actor, item, recipients) {
  const p = magusPower(actor,item)?magusPool(actor):ppPool(actor, item);
  const delivery=itemPowerMeta(item);
  if(delivery){state.shorting=0;return {cost:0,extra:0,shorted:0,total:0,payable:0,pool:{key:"item",value:availableItemCharges(actor.items.get(delivery.id)),max:0},noShort:true};}
  const innate = innateKind(actor, item);
  if (state.cantrip || innate === "creature") { state.shorting = 0; return { cost: 0, extra: 0, shorted: 0, pool: p, total: 0, payable: 0, noShort: true }; }
  const shape = shapeOf(item);
  const configured=new Set(Array.from(item.effects??[]).filter(e=>e.type==="modifier"&&e.active).map(e=>String(e.name).trim().toLowerCase()));
  const mods = selectedMods(item).reduce((n,m)=>n+(configured.has(String(m.name).trim().toLowerCase())?0:Number(m.cost)||0),0) +
    (shape && !configured.has(String(SHAPES[shape].label).trim().toLowerCase()) ? areaOf(item).shapes[shape] : 0);
  const per = recipientCost(item);
  const n = item.system.swid === "smite" ? (spiritualMode(item)?1:smiteWeapons(recipients).filter((w) => w.on).length) : recipients.length;
  const extra = per != null && !shape && n > 1 ? (n - 1) * per : 0;
  // Growth/Shrink: 2 PP per step of Size; the listed 2 PP is the first step.
  const steps = profileOf(item).size ? (sizeSteps() - 1) * 2 : 0;
  const summon=isSummon(item), choice=summon?summonChoice(item):null;
  const base=(summon?(choice?.cost??0)+nativePowerCost(item)-(Number(item.system.pp)||0):nativePowerCost(item))+mods+extra+steps;
  // Mystic raise is part of the original casting cost, as are power modifiers.
  const original=base+(innate&&state.mraise?2:0);
  const eachExtra=isZombie(item)?(choice?.key==="human"?specificMods(item).find(m=>/^additional zombies$/i.test(m.name))?.costs[0]??0:Math.max(1,Math.ceil((choice?.cost??0)/2))):Math.ceil(original/2);
  const extraSummons=summon?summonExtraCount(item)*eachExtra:0;
  const normal=original+extraSummons;
  const limited=!!state.spellstrikeWeapon;
  const cost=limited?Math.max(1,normal-1):base+extraSummons;
  const total=limited?Math.max(1,normal-1):normal;
  if (state.godMode) { state.shorting = 0; return { cost: 0, extra: 0, shorted: 0, total: 0, payable: 0, nominal: total, pool: p, noShort: true }; }
  const noShort = !!(innate || profileOf(item).noRoll);
  state.shorting = noShort ? 0 : Math.max(0, Math.min(total, Math.trunc(Number(state.shorting) || 0)));
  return { cost, extra, extraSummons, shorted: state.shorting, payable: total - state.shorting, pool: p, total, noShort, limitBonus:limited&&normal<=1?1:0 };
}

// ---------- panel ----------

export function boostChoices(actor, recipients) {
  const list = ATTRS.map((a) => ["attr:" + a, game.i18n.localize(CONFIG.SWADE.attributes[a].long)]);
  const names = new Set();
  for (const t of recipients.length ? recipients.map((r) => r.actor) : [actor]) {
    for (const s of t?.itemTypes?.skill ?? []) names.add(s.name);
  }
  for (const n of [...names].sort()) list.push(["skill:" + n, n]);
  return list;
}

export function aspectOf(caster, recipients) {
  if (state.aspect) return state.aspect;
  return recipients.length && recipients.every((r) => isHostile(caster, r)) ? "lower" : "boost";
}

/** Growth/Shrink steps chosen on the panel (1 to 4). */
export function sizeSteps() {
  const n = Number(state.psize) || 1;
  return Math.min(4, Math.max(1, n));
}

/** The choice on the panel: the one picked, else Shrink/Sloth when every target is hostile, else the first. */
function currentChoice(prof, caster, recipients) {
  if (state.pchoice && prof.choice.some(([k]) => k === state.pchoice)) return state.pchoice;
  if (prof.hostileChoice && recipients.length && recipients.every((r) => isHostile(caster, r))) return prof.hostileChoice;
  return prof.choice[0][0];
}

/** Each readied weapon is a separate Smite recipient. Single weapons are preselected, never locked. */
function smiteWeapons(tokens) {
  const seen = new Set(), choices = [];
  for (const token of tokens) {
    if (!token.actor || seen.has(token.actor.uuid)) continue;
    seen.add(token.actor.uuid);
    const weapons = readied(token.actor);
    for (const weapon of weapons) {
      const key = `${token.actor.uuid}:${weapon.id}`;
      choices.push({ token, weapon, key, on: state.pweapons.get(key) ?? weapons.length === 1 });
    }
  }
  return choices;
}

/** Real, configured actor pools only; no synthetic empty general pool. */
export function rechargePools(actor) {
  return Object.keys(actor?.system?.powerPoints??{}).map(key=>poolOf(actor,key)).filter(p=>p.max>0);
}
function rechargeChip(actor,p,item=null,{showPool=false}={}) {
  if(!p||p.max<=0)return "";
  const amount=recallAmount(actor,item,p.key);
  const label=p.key==="general"?"PP":p.key+" PP";
  return `<button type="button" class="sch-chip sch-recharge" data-recharge="${esc(p.key)}" title="Spend a Benny to regain ${amount} ${esc(label)} (free action)">${bennyIcon()}<span>${showPool?esc(label)+" "+p.value+"/"+p.max+" · ":""}+${amount} PP</span></button>`;
}

export function powerPanel(actor, token, item) {
  if (!item) {
    const pick = (p) => `<button type="button" class="sch-verb sch-weapon" data-power="${esc(p.id)}"><img src="${esc(p.img)}" alt=""><span>${esc(p.name)}</span></button>`;
    const groups=new Map();
    for(const p of powerItems(actor).filter(p=>!state.spellstrikeWeapon||magusPower(actor,p)&&!profileOf(p).noRoll)){const k=powerGroup(actor,p);if(!groups.has(k))groups.set(k,[]);groups.get(k).push(p);}
    const list=["Regular Powers","Mystic Powers","Innate Powers","Other No-roll Powers"].filter(label=>groups.has(label)).map(label=>[label,groups.get(label)]).map(([label,ps])=>`<div class="sch-row"><div class="sch-rl">${esc(label)}</div><div class="sch-chips">${ps.map(pick).join("")}</div></div>`).join("");
    const recharge=rechargePools(actor).map(p=>rechargeChip(actor,p,null,{showPool:true})).join("");
    return `<section class="sch-half sch-right sch-rows" aria-label="Choose a power">${state.spellstrikeWeapon?'<div class="sch-heading">Spellstrike · Choose power <button class="sch-chip" data-spellstrike="back">Weapon</button></div>':""}${list || "no powers"}${recharge?`<div class="sch-row"><div class="sch-rl">Recharge</div><div class="sch-chips">${recharge}</div></div>`:""}</section>`;
  }
  const prof = profileOf(item);
  const recipients = recipientsOf(token, item);
  // Clamp counts set by the existing counter controls, including mouse wheel.
  state.summonCount=Math.max(0,Math.trunc(Number(state.summonCount)||0));
  state.summonTraits=Math.max(0,Math.trunc(Number(state.summonTraits)||0));
  state.zombieSize=zombieSize();
  const c = castCost(actor, item, recipients);
  const delivery=itemPowerMeta(item);
  const innate = delivery?.mode==="potion"?"item":innateKind(actor, item);
  const poolLabel=c.pool.key==="general"?"PP":c.pool.key+" PP";
  const ppText = delivery?`${c.pool.value} ${delivery.mode==="wand"?"charges":"remaining"} · ${delivery.mode==="potion"?(delivery.major?"Raise":"Success"):"Activation roll"}`:state.godMode?`Cost ${c.nominal??0} PP · God Mode (free)`:innate === "creature" ? "Innate power · no PP" : state.cantrip ? `${poolLabel} ${c.pool.value}/${c.pool.max} · Cost 0 (Cantrip)`
    : `${poolLabel} ${c.pool.value}/${c.pool.max} · Cost ${c.payable}${c.shorted ? ` (of ${c.total})` : ""}`;
  const recharge = delivery||innate === "creature" ? "" : rechargeChip(actor,c.pool,item);
  const title = `<img src="${esc(item.img)}" alt=""><span>${state.spellstrikeWeapon?esc(actor.items.get(state.spellstrikeWeapon)?.name??"Weapon")+" · Spellstrike · ":""}${esc(item.name)} · ${esc(delivery?delivery.powerName:powerGroup(actor,item))}${!innate&&!prof.noRoll?" · "+esc(traitLabel(castingTrait(actor,item,state.pcastTrait))):""}</span>${counters(prof.kind === "damage", ["Casting", "Damage"])}`;
  const short = c.noShort ? "" : `<span class="sch-counter" data-counter="shorting">Shorting<button type="button" data-step="-1" ${c.shorted===0?"disabled":""}>−</button><button type="button" data-step="0" title="Reset Shorting">${c.shorted}</button><button type="button" data-step="1" ${c.shorted>=c.total?"disabled":""}>+</button></span>`;
  const costRow = `<div class="sch-heading sch-power-cost"><span class="sch-pp${c.payable>c.pool.value?" sch-shortfall":""}">${esc(ppText)}${c.payable>c.pool.value?" · insufficient PP":""}</span>${short}</div>`;
  const rows = [];
  const row=(label,html)=>{if(html)rows.push(renderRow(label,html));};
  if(!delivery&&!state.spellstrikeWeapon)row("Cast", (state.godMode?chip("mraise","1",state.mraise?"Raise":"Success",state.mraise,"toggle result"):innate ? chip("mraise", "1", "Raise", state.mraise, innate === "mystic" ? "+2 PP" : "major")
    : prof.noRoll ? "" : chip("cantrip", "1", "Cantrip", state.cantrip, "no PP"))+ `<button class="sch-chip${state.godMode?" on":""}" data-god-mode="1">God Mode</button>`+recharge);
  if(state.spellstrikeWeapon)row("Spellstrike",'<button class="sch-chip" data-spellstrike="back">Weapon</button>'+(trueMagus(actor)?'<button class="sch-chip sch-contextual'+(state.spellstrikeTrue?' on':'')+'" data-spellstrike="true">True Magus</button>':""));
  if(!delivery&&!state.spellstrikeWeapon&&powerFollowups(item).length)row("Damage only",powerFollowups(item).map(a=>chip("pdamage",a.key,a.name,state.pdamage===a.key,a.override||item.system.damage)).join(""));
  if(state.pdamage){const a=powerFollowups(item).find(x=>x.key===state.pdamage);if(a)return `<section class="sch-half sch-right sch-rows"><div class="sch-heading">${esc(item.name)} · Damage only${counters(false)}</div><div class="sch-rowlist"><div class="sch-row"><button class="sch-chip on" data-pdamage="${esc(a.key)}">${esc(a.name)} · ${esc(a.override||item.system.damage)}</button><span>No casting or PP · double-click target</span></div><div class="sch-row">${choiceChips(actor,null,{verb:"power",item,source:token,target:[...game.user.targets][0]},state.edgeChoices,true)}</div></div></section>`;}
  if(!state.godMode&&!innate)row("Casting modifiers",powerCastModifiers(item).map(a=>chip("pcast-action",a.key,a.name,state.pcastAction===a.key,a.modifier)).join(""));
  const castingChoices=delivery?delivery.mode==="potion"?[]:itemCastingChoices(actor,item):gnomeCastingChoices(actor,item);
  if(castingChoices.length>1) {
    const chosen=castingTrait(actor,item,state.pcastTrait);
    row("Cast with",castingChoices.map(t=>chip("pcast-trait",typeof t==="string"?t:t.id,traitLabel(t),t===chosen,traitDieLabel(actor,t))).join(""));
  }
  const area = areaOf(item);
  if (area) {
    const cur = shapeOf(item) ?? "none";
    const none = area.base ? "" : chip("pshape", "none", "Single", cur === "none");
    row(area.name ?? "Area", none + Object.entries(area.shapes).map(([k, cost]) => chip("pshape", k, SHAPES[k].label, cur === k, !delivery&&cost ? `+${cost}` : "")).join(""));
  }
  if (item.system.swid === "smite" && !state.cantrip && !spiritualMode(item)) {
    const choices = smiteWeapons(recipients);
    row("Weapons", choices.map(({ token: t, weapon, key, on }) =>
      chip("pweapon", key, recipients.length > 1 ? `${t.name}: ${weapon.name}` : weapon.name, on)).join("")
      || (recipients.length ? "No readied weapons" : "Select a target"));
  }
  if(spiritualMode(item))row("Weapon","<span>Double-click the map to cast; attack from Combat while maintained.</span>");
  if(prof.kind==="summon"&&!state.cantrip) {
    const choice=summonChoice(item);
    row(isZombie(item)?"Corpse":"Creature",summonOptions(item).map(o=>chip("pchoice",o.key,o.name,choice?.key===o.key,(o.rank?o.rank+" · ":"")+o.cost+" PP")).join("")||"Summoning cost data missing");
    if(isZombie(item)&&choice?.key==="creature")row("Size",summonCounter("zombieSize","Creature size",zombieSize(),Infinity,-1));
    if(extraAllies(item))row(isZombie(item)?"Zombies":"Allies",summonCounter("summonCount","Additional",summonExtraCount(item)));
  }
  if (!state.cantrip) {
    const inc=summonTraitMod(item);
    if(delivery)row("Item modifiers",modsFor(item).map(m=>chip("pmod",m.key,m.name,state.pmods.has(m.key))).join(""));
    else row("Modifiers",modsFor(item).map(m=>chip("pmod",m.key,m.name,state.pmods.has(m.key),String(m.cost)+(m.perZombie?"/zombie":""))).join("")+
      (inc?summonCounter("summonTraits",inc.name+" +"+inc.costs[0]+" PP each",state.summonTraits):""));
  }
  if (prof.aspect) {
    const asp = aspectOf(token, recipients);
    row("Aspect", chip("aspect", "boost", "Boost", asp === "boost") + chip("aspect", "lower", "Lower", asp === "lower"));
    const opts = boostChoices(actor, recipients);
    const pick = (kind) => opts.filter(([k]) => k.startsWith(kind)).map(([k, label]) => chip("ptrait", k, label, state.ptrait === k)).join("");
    row("Attribute", pick("attr:"));
    row("Skill", pick("skill:"));
  }
  if (prof.choice&&(!prof.manualTool||recipients.length)) { const cur = currentChoice(prof, token, recipients); row("Choice", prof.choice.map(([k, label]) => chip("pchoice", k, label, cur === k)).join("")); }
  if(item.system.swid==="soundsilence"&&soundMode()==="targeted-silence"){
    row("Unwilling",recipients.map(t=>chip("psilence",t.document.uuid,t.name,state.psilenceUnwilling.get(t.document.uuid)??isHostile(token,t))).join(""));
    if(selectedMods(item).some(m=>/^greater/i.test(m.name)))row("Greater","<small>Targeted resistance wording conflicts. GM sets any extra penalty.</small>");
  }
  if(item.system.swid==="soundsilence"&&soundMode()==="sound-test")row("Result",["distracted","vulnerable"].map(k=>chip("choice",k,titleCase(k),state.choice===k)).join(""));
  if (prof.size) row("Size", [1, 2, 3, 4].map((n) => chip("psize", n, (currentChoice(prof, token, recipients) === "shrink" ? "−" : "+") + n, sizeSteps() === n, n > 1 ? `+${(n - 1) * 2}` : "")).join(""));
  const ran = !!actor && memoryFor(actor).ran;
  const chipRow = (rowId, only = null) => Object.entries(CHIPS)
    .filter(([id, def]) => def.row === rowId && (!only || only.includes(id)) && (id !== "ran" || ran))
    .map(([id, def]) => chip("chip", id, def.text, state.chips.has(id), def.hint || (def.attack ? (def.row==="light"?(visionPenalty(actor,def.attack.value,token,recipients.length===1?recipients[0]:null)===0?"ignored":signed(visionPenalty(actor,def.attack.value,token,recipients.length===1?recipients[0]:null))):signed(id === "ran" ? runningValue(actor) : magusMapHint(actor,id,def.attack.value))) : ""))).join("");
  // Ran for every power; The Drop only for attack powers (bolt), as for any attack.
  row("Options", chipRow("options", state.spellstrikeWeapon?["wild","drop","ran","desp2","desp4","nonlethal"]:prof.attack ? ["ran", "drop"] : ["ran"]));
  if(state.spellstrikeWeapon)row("Called shot",chipRow("called").replace(/<button[^>]*data-chip="disarmItem"[^>]*>.*?<\/button>/g,""));
  if (prof.attack||state.spellstrikeWeapon) { row("Cover", chipRow("cover")); row("Illumination", chipRow("light")); }
  else if (rangeInfo(null, item).kind !== "self" && !shapeOf(item)) row("Illumination", chipRow("light"));
  row("Multi-action", chipRow("multi"));
  const ctx=powerContext(actor,token,item);
  const cctx={verb:"power",item,attack:!!prof.attack,source:token,target:recipients.length===1?recipients[0]:null,drop:state.chips.has("drop")};
  if(!innate&&!prof.noRoll&&!state.godMode) row("Edges",choiceChips(actor,ctx.trait,cctx,state.edgeChoices));
  if(state.spellstrikeWeapon){const w=actor.items.get(state.spellstrikeWeapon),t=getTrait("Fighting",actor);row("Weapon edges",choiceChips(actor,t,{verb:"attack",item:w,source:token,target:recipients[0]},state.edgeChoices));}
  if(prof.kind==="damage") row("Damage edges",choiceChips(actor,ctx.trait,cctx,state.edgeChoices,true));
  return renderPanel("",rows,{headingHtml:`<div class="sch-power-heading"><div class="sch-heading">${title}</div>${costRow}</div>`});
}

export function powerBadge(actor, token, item) {
  if (!item) return "";
  if(state.pdamage)return esc(item.name)+" · Damage only";
  const r = shapeOf(item) ? [...(game.user.targets ?? [])] : recipientsOf(token, item);
  const c = castCost(actor, item, r);
  const count = isSummon(item)&&!state.cantrip ? `${summonExtraCount(item)+1} × ${esc(summonChoice(item)?.name??"Choose creature")}` : item.system.swid === "smite" && !state.cantrip && !spiritualMode(item)
    ? `${smiteWeapons(r).filter((w) => w.on).length} weapons`
    : profileOf(item).kind==="manual-effect"?"manual placement":r.length ? `${r.length} target` : profileOf(item).manualTool?"Tool · no target":profileOf(item).manualOpponent?"GM sets opposition":"no target";
  return [`<i>${esc(item.name)}</i>`, itemPowerMeta(item)?"Item use":state.godMode?`God Mode · ${c.nominal??0} PP (free)`:state.cantrip ? "Cantrip" : `${c.payable} PP${c.shorted ? ` · short ${c.shorted}` : ""}`, count].join(" \u00b7 ");
}

/** Toggle a modifier chip; tiers of one modifier exclude each other. */
export function toggleMod(item, key) {
  const def = modsFor(item).find((m) => m.key === key);
  if (!def) return;
  if (state.pmods.has(key)) return state.pmods.delete(key);
  if (def.group) for (const m of modsFor(item)) if (m.group === def.group) state.pmods.delete(m.key);
  state.pmods.add(key);
}

// ---------- the cast ----------

export function powerDamageActions(item){return Object.entries(item?.system.actions?.additional??{}).filter(([,a])=>a.type==="damage"&&(a.override||item.system.damage)).map(([key,a])=>({...a,key}));}
// A damage action's native type alone does not distinguish an attack formula from independent damage.
// Barrier contact damage actually needs a separate roll; Damage Field/Entangle already use turn reminders.
export function powerFollowups(item){return item&&profileOf(item).kind==="manual-effect"&&!spiritualMode(item)?powerDamageActions(item):[];}
export function spiritualWeaponDamage(item,raise){
  const a=powerDamageActions(item).find(x=>/^(?:spirit|spiritual) weapon/i.test(x.name)&&/raise/i.test(x.name)===!!raise);
  return {damage:a?.override||(raise?"@spi+d6":"@spi+d4"),dmgMod:a?.modifier??"",ap:Number(a?.ap)||0,heavy:!!a?.isHeavyWeapon};
}
export function powerCastModifiers(item){
  if(item.system.swid==="drain-power-points")return []; // Already per-target, in the existing resistance path.
  return Object.entries(item.system.actions?.additional??{}).filter(([,a])=>a.type==="trait"&&!String(a.override??"").trim()&&String(a.modifier??"").trim()).map(([key,a])=>({...a,key}));
}
function nativePowerDamage(item,name){
  const norm=s=>String(s??"").replace(/\([^)]*\)/g,"").trim().toLowerCase();
  return powerDamageActions(item).find(a=>norm(a.name)===norm(name));
}
function damageAction(item) {
  const prof = profileOf(item);
  let override = item.system.damage || prof.damage;
  let heavy = !!item.system.isHeavyWeapon,modifier=null,name=item.name;
  let ap = Number(item.system.ap) || 0;
  for (const m of selectedMods(item)) {
    const p = m.spec ? prof.mods?.[m.spec] : null;
    const native=m.spec?nativePowerDamage(item,m.spec):null;
    if(native){override=native.override||override;heavy=!!native.isHeavyWeapon;modifier=native.modifier;name=native.name;if(native.ap!==null&&native.ap!==undefined&&native.ap!=="")ap=Number(native.ap)||0;}
    else if (p?.damage) override = p.damage;
    if ((!native&&p?.heavy) || m.heavy) heavy = true;
    if (m.ap) ap += m.ap;
  }
  return { name, override, modifier,isHeavyWeapon: heavy, ap };
}

/** The attack context of a power, as attack.js and multi.js use it. */
export function powerContext(actor, token, item, chips = []) {
  const trait = castingTrait(actor, item, state.pcastTrait);
  return { actor, token, item, action: null, dmgAction: damageAction(item), trait, swid: traitSwid(trait), thrown: false,
    chips: new Set(chips), edgeChoices:{...state.edgeChoices}, power: true, flat: state.flat, flatDamage: state.flatDamage };
}

/** Rebuild the power parts of a context from a stored card (rerolls, multi dice). */
export function applyPowerCtx(ctx, card) {
  if (!card.power) return ctx;
  if(card.power.weaponArea){
    ctx.power=false;ctx.dmgAction=card.power.dmgAction;
    ctx.trait=getTrait(card.power.castTrait,ctx.actor)??ctx.trait;ctx.swid=traitSwid(ctx.trait);
    return ctx;
  }
  ctx.power = true;
  ctx.trueMagus=!!card.power.trueMagus;
  ctx.dmgAction = card.power.dmgAction;
  ctx.trait = castingTrait(ctx.actor, ctx.item, card.power.castTrait) ?? ctx.trait;
  ctx.swid = traitSwid(ctx.trait);
  return ctx;
}

function choiceSummary(actor, item, caster, recipients) {
  const prof = profileOf(item);
  const out = {};
  if (prof.aspect) {
    out.aspect = aspectOf(caster, recipients);
    out.trait = state.ptrait;
    const opt = boostChoices(actor, recipients).find(([k]) => k === state.ptrait);
    out.traitName = opt?.[1] ?? null;
  }
  if (prof.choice) out.choice = currentChoice(prof, caster, recipients);
  if(prof.nativeEffect){out.nativeEffect=out.choice;out.nativeEffectName=item.effects.get(out.choice)?.name;}
  if (prof.size) out.size = sizeSteps();
  if(spiritualMode(item)){
    const trait=innateKind(actor,item)?getTrait(item.system.actions?.trait,actor):castingTrait(actor,item,state.pcastTrait);
    out.spiritualWeapon={trait:trait?traitLabel(trait):null,success:spiritualWeaponDamage(item,false),raise:spiritualWeaponDamage(item,true)};
  }
  if(item.system.swid==="soundsilence")out.testCondition=state.choice;
  return out;
}

// Capture choices not stored in the mechanics-facing power.mods array. Do this at cast
// time, so chat and rerolls don't depend on current HUD selections or edited item effects.
export function additionalPowerModifiers(item,recipients) {
  const names=Array.from(item.effects??[]).filter(e=>e.type==="modifier"&&e.active).map(e=>e.name);
  const action=powerCastModifiers(item).find(a=>a.key===state.pcastAction);
  if(action)names.push(action.name);
  if(!shapeOf(item)&&recipientCost(item)!=null){
    const n=item.system.swid==="smite"?(spiritualMode(item)?1:smiteWeapons(recipients).filter(w=>w.on).length):recipients.length;
    if(n>1)names.push("Additional Recipients ×"+(n-1));
  }
  if(profileOf(item).size&&sizeSteps()>1)names.push("Size ×"+sizeSteps());
  const extra=summonExtraCount(item);
  if(extra)names.push((isZombie(item)?"Additional Zombies":"Additional Allies")+" ×"+extra);
  return names;
}

/** Shared, visible modifier list for ordinary power cards and the Spellstrike attack card. */
export function powerModifierTags(p) {
  if(!p)return "";
  const named=new Map();
  for(const name of [...(p.mods??[]).map(m=>m.name),...(p.displayModifiers??[])]){
    if(name&&!named.has(String(name).trim().toLowerCase()))named.set(String(name).trim().toLowerCase(),name);
  }
  return named.size?`<div class="sch-tags" aria-label="Power modifiers">${[...named.values()].map(name=>`<span>${esc(name)}</span>`).join("")}</div>`:"";
}

/** Validate and cast. Returns the chat message, or false with a warning shown. */
export async function castPower(bar, actor, token, item, clicked, aim = null) {
  const prof = profileOf(item);
  const delivery=itemPowerMeta(item);
  if(delivery&&!availableItemCharges(actor.items.get(delivery.id)))return warn("No uses remaining.");
  const shape = shapeOf(item);
  if (shape) return castArea(bar, actor, token, item, aim, clicked);
  const summon=prof.kind==="summon",manualEffect=prof.kind==="manual-effect",manualSound=item.system.swid==="soundsilence"&&soundMode()==="sound",areaSilence=item.system.swid==="soundsilence"&&soundMode()==="silence";
  const manualOpposition=prof.manualOpponent&&!state.cantrip;
  if(summon||manualEffect||manualSound)for(const t of [...game.user.targets])t.setTarget(false,{releaseOthers:false});
  if (!summon && !manualEffect && !manualSound && clicked && !clicked.isTargeted && rangeInfo(null, item).kind !== "self") clicked.setTarget(true, { releaseOthers: recipientCost(item) == null });
  const strikeTarget=state.spellstrikeWeapon?(clicked??[...game.user.targets][0]):null;
  const recipients = state.spellstrikeWeapon&&rangeInfo(null,item).kind!=="self"&&strikeTarget?[strikeTarget]:recipientsOf(token, item);
  const tool=prof.manualTool&&!recipients.length&&!state.cantrip;
  const bookkeeping=(manualEffect||tool||areaSilence&&!recipients.length)&&!state.cantrip;
  const range = rangeInfo(actor, item, rangeMult(item));
  // Rate of Fire assigns each die to a target afterwards, as for a weapon.
  const rof = !delivery&&!state.godMode && !state.cantrip && !item.system.innate && selectedMods(item).some((m) => prof.mods?.[m.spec]?.rof);
  if (!summon && !manualEffect && !manualSound && !areaSilence && !tool && !manualOpposition && !recipients.length && range.kind !== "other" && !rof) return warn("Select a target first.");
  if (recipients.length > 1 && recipientCost(item) == null) return warn(`${item.name} has no Additional Recipients modifier: one target only.`);
  const spiritual=spiritualMode(item);
  const smite = item.system.swid === "smite" && !state.cantrip&&!spiritual;
  const weapons = smite ? smiteWeapons(recipients).filter((w) => w.on) : [];
  if (smite && !weapons.length) return warn("Choose at least one weapon for Smite.");
  const bearers = smite ? [...new Set(weapons.map((w) => w.token))] : recipients;
  for (const r of bearers) {
    if (r === token || range.squares == null || areaSilence || state.spellstrikeWeapon) continue;
    const d = distanceInSquares(token.document, r.document);
    if (d > range.squares + 0.001) return warn(`${r.name} is ${Math.round(d)}" away, beyond ${item.name}'s range (${range.text}).`);
  }
  if (prof.aspect && !state.ptrait) return warn("Choose the Trait to boost or lower.");
  const chosenSummon=summon&&!state.cantrip?summonChoice(item):null;
  if(summon&&!state.cantrip&&!chosenSummon)return warn("No valid Rank / Cost / Servant table on this power.");
  const c = castCost(actor, item, recipients);
  const innate = delivery?delivery.mode==="potion"?"item":null:state.godMode?"god":innateKind(actor, item);
  if (c.payable > c.pool.value) return warn(c.noShort ? "Not enough Power Points; this power cannot short." : `Not enough Power Points. Select at least ${c.total - c.pool.value} Shorting, or reduce the cost.`);

  const power = {
    itemUse:itemCastData(item),swid: item.system.swid ?? "", kind: state.cantrip ? "cantrip" : bookkeeping?"manual-effect":prof.kind, innate: !!innate, godMode:!!state.godMode, creature: innate === "creature",
    cantrip: !!state.cantrip, raiseChosen: !!state.mraise, cost: c.total, nominalCost: c.nominal, shorted: c.shorted, pool: c.pool.key,
    spent: 0, offset: 0, dmgAction: damageAction(item), mods: selectedMods(item).map((m) => ({ name: m.name, cost: m.cost })),
    displayModifiers:additionalPowerModifiers(item,recipients),
    choices: choiceSummary(actor, item, token, recipients), range: range.text, rangeSquares: range.squares,
    summon:chosenSummon?{...chosenSummon,count:summonExtraCount(item)+1,extraCost:c.extraSummons??0,
      resilient:/with a raise[^.]*resilient/i.test(tableText(item.system.description)),zombie:isZombie(item)}:null,
    recipients: chosenSummon?Array.from({length:summonExtraCount(item)+1},(_,i)=>({tokenUuid:token.document.uuid,
      name:chosenSummon.name+(summonExtraCount(item)?" #"+(i+1):""),summonSlot:String(i+1),mod:0,modifiers:[],hostile:false,applied:null})):smite ? weapons.map(({ token: t, weapon }) => ({ ...recFor(token, item, t), weaponId: weapon.id, weaponName: weapon.name }))
      : bookkeeping?[{tokenUuid:token.document.uuid,name:spiritual?"Spiritual Weapon":tool?"Telekinetic tool":item.system.swid==="light-darkness"?titleCase(state.pchoice||"light"):areaSilence?"Silence":"Barrier",recordSlot:"1",hostile:false,mod:0,modifiers:[],applied:null}]:manualOpposition&&!recipients.length?[{manualOpposition:true,name:"Unplaced creature",mod:0,modifiers:[],hostile:true,applied:null}]:
        hasRows(prof) && !state.cantrip ? recipients.map((r) => {const rec=recFor(token,item,r);if(prof.manualTool)rec.hostile=currentChoice(prof,token,recipients)==="unwilling";if(item.system.swid==="soundsilence"&&soundMode()==="targeted-silence")rec.hostile=state.psilenceUnwilling.get(r.document.uuid)??rec.hostile;return rec;}) : [],
    raisePen: prof.raisePen ?? 0, resist: prof.resist ?? null, generic: !!prof.generic,
    backlash: null, ...castStamp(actor),
  };
  if(spiritual&&!power.choices.spiritualWeapon?.trait)return warn("Configure the arcane skill on this power before casting Spiritual Weapon.");
  // Illumination on a non-attack power (the Blind preselect, or chosen): like bolt's, it counts toward reaching
  // each target, not toward activation. A power without recipient rows takes it on the roll.
  const lightDef = prof.attack||state.godMode ? null : [...state.chips].map((id) => CHIPS[id]).find((d) => d?.row === "light");
  const lightMods = [];
  if (lightDef) {
    const m = chipMod(lightDef.attack);
    if (power.recipients.length&&!summon&&!bookkeeping) for (const r of power.recipients) {
      const t=recipients.find(t=>t.document.uuid===r.tokenUuid);
      const adjusted=illuminationMod(actor,m,token,t);if(!adjusted.value)continue;
      r.mod += adjusted.value; (r.modifiers??=[]).push(adjusted); r.modLabels = [...(r.modLabels ?? []), `${adjusted.label} ${signed(adjusted.value)}`];
    }
    else {const adjusted=illuminationMod(actor,m,token,recipients.length===1?recipients[0]:null);if(adjusted.value)lightMods.push(adjusted);}
  }
  const ctx = powerContext(actor, token, item, [...state.chips]);
  power.castTrait = typeof ctx.trait==="string"?ctx.trait:ctx.trait?.id??null;
  ctx.powerData = power;
  if(state.spellstrikeWeapon)return beginSpellstrike(ctx,power,strikeTarget,recipients,c);
  const shortMod = c.shorted ? [{ label: "Shorting", value: -c.shorted }] : [];

  if(power.godMode||delivery?.mode==="potion")for(const r of power.recipients){r.mod=0;r.modifiers=[];r.modLabels=[];}
  if (power.innate) return innateCard(ctx, power, recipients);

  if (rof && prof.kind === "damage") {
    ctx.powerMods = shortMod;
    return bar.startPowerPool(ctx, { kind: "pool", name: "Rate of Fire", count: 2, key: null, penalty: 0, cost: 0 });
  }

  const target = prof.attack ? recipients[0] : null;
  const mods = [...item.traitModifiers ?? []];
  const nativeCast=powerCastModifiers(item).find(a=>a.key===state.pcastAction);if(nativeCast)mods.push({label:nativeCast.name,value:nativeCast.modifier});
  if (state.flat) mods.push({ label: "Modifier", value: state.flat });
  for (const id of state.chips) {
    const def = CHIPS[id];
    if (!def?.attack || def.nonStacking) continue;
    const m = chipMod(def.attack);
    mods.push(id === "ran" ? { ...m, value: runningValue(actor) } : m);
  }
  mods.push(...shortMod, ...lightMods);
  // Attack powers (bolt): cover, illumination and the target's defences count toward the hit only (SWPF
  // Activation: a power can activate and still miss). Hostile powers add the target's Arcane Resistance.
  let targetMods = [];
  if (target) {
    const choice = { cover: null, illumination: null };
    for (const id of state.chips) if (CHIPS[id]?.nonStacking) choice[CHIPS[id].nonStacking] = chipMod(CHIPS[id].attack);
    targetMods = await assignedModifiers(ctx, target, choice);
    if (isHostile(token, target)) targetMods.push(...arcaneResistance(target.actor,{existing:targetMods}));
  }
  power.offset = targetMods.reduce((n, m) => n + Number(m.value), 0);
  power.targetModifiers = targetMods;
  const res = await rollTrait(actor, ctx.trait, { additionalMods: [...mods, ...targetMods], item, schEdges:ctx.edgeChoices, schContext:{verb:"power",item,source:token,target:recipients.length===1?recipients[0]:null,drop:ctx.chips.has("drop")} }, null);
  if (!res) return false;
  const { roll, modifiers } = res;
  let critfail = !!roll.isCritfail;
  let confirm = null;
  if (critfail && !actor.isWildcard) ({ critfail, confirm } = await confirmExtraCritfail(roll));
  const { modeData, postAttackCard } = await import("./card.js");
  const chatMode = modeData();
  await show3d(roll, chatMode);
  if (confirm) await show3d(confirm, chatMode);
  const dice = traitDice(roll);
  const hits = [];
  const { rollHitDamage, targetNumber } = await import("./attack.js");
  const { tn, tnLabel } = target ? targetNumber(ctx, target) : { tn: 4, tnLabel: "TN 4" };
  // No hit without activation: the arcane roll minus the target's modifiers must reach 4.
  const activates = !critfail && Math.max(-Infinity, ...dice.filter((d) => !d.discarded).map((d) => d.result - power.offset)) >= 4;
  if (prof.kind === "damage" && !state.cantrip && target && activates) {
    for (const h of judgeDice(dice, tn, critfail).hits.slice(0, 1)) {
      const dmg = await rollHitDamage(ctx, target, h.raise);
      if (!dmg) continue;
      await show3d(dmg.roll, chatMode);
      hits.push({ ...h, damage: dmg });
    }
  }
  const message = await postAttackCard({ ctx, target, roll, modifiers, dice, tn, tnLabel, critfail, confirm, hits,
    chatMode, traitName: traitLabel(res.skill ?? ctx.trait), traitDie: traitDieLabel(actor, res.skill ?? ctx.trait) });
  await settlePower(message);
  return message;
}

/** The tokens an area power would affect with the template at `aim` (blast centre or cone direction). */
export function areaTargets(actor, token, item, aim, excluded = new Set()) {
  const shape = shapeOf(item);
  const area = areaOf(item);
  if (!shape || !token) return { geom: null, tokens: [] };
  const geom = geometry(shape, area.anchor, token, aim);
  let tokens = tokensUnder(geom, token);
  if (area.allies) tokens = tokens.filter((t) => !isHostile(token, t));
  if (area.undead) tokens = tokens.filter((t) => t !== token && isUndead(t.actor));
  return { geom, tokens: tokens.filter((t) => !excluded.has(t.document.uuid)) };
}

/**
 * Area powers (SWPF Area Effect Attacks): one arcane roll; everyone even partially under the template is affected,
 * with no defensive bonuses (Dodge, cover). Arcane Resistance still counts per target (MG, decision 6), on the roll
 * and on damage. Damage is rolled for each victim separately.
 */
async function castArea(bar, actor, token, item, aim, clicked=null) {
  const delivery=itemPowerMeta(item);
  const prof = profileOf(item);
  const area = areaOf(item);
  const shape = shapeOf(item);
  if (!aim && area.anchor !== "self") return warn("Place the template first.");
  const range = rangeInfo(actor, item, rangeMult(item));
  if (!state.spellstrikeWeapon && area.anchor === "point" && SHAPES[shape].kind === "circle" && range.squares != null && squaresTo(token, aim) > range.squares + 0.001) {
    return warn(`The template's centre is beyond ${item.name}'s range (${range.text}).`);
  }
  const { geom, tokens } = areaTargets(actor, token, item, aim, state.excluded ?? new Set());
  const c = castCost(actor, item, tokens);
  if (c.payable > c.pool.value) return warn(c.noShort ? "Not enough Power Points; this power cannot short." : `Not enough Power Points. Select at least ${c.total - c.pool.value} Shorting, or reduce the cost.`);
  const innate = delivery?delivery.mode==="potion"?"item":null:state.godMode?"god":innateKind(actor, item) ?? (prof.noRoll ? "noroll" : null);
  const rec = (r) => recFor(token, item, r);
  const power = {
    itemUse:itemCastData(item),swid: item.system.swid ?? "", kind: state.cantrip ? "cantrip" : prof.kind, innate: !!innate, godMode:!!state.godMode, creature: innate === "creature",
    cantrip: !!state.cantrip, raiseChosen: !!state.mraise, cost: c.total, nominalCost: c.nominal, shorted: c.shorted, pool: c.pool.key,
    spent: 0, offset: 0, dmgAction: damageAction(item), mods: [{ name: `${SHAPES[shape].label}${area.name ? " (" + area.name + ")" : ""}`, cost: area.shapes[shape] }, ...selectedMods(item).map((m) => ({ name: m.name, cost: m.cost }))],
    displayModifiers:additionalPowerModifiers(item,tokens),
    choices: choiceSummary(actor, item, token, tokens), range: range.text, rangeSquares: range.squares,
    area: { shape, geom },
    targets: tokens.map(rec),
    recipients: hasRows(prof) && !state.cantrip ? tokens.map(rec) : [],
    raisePen: prof.raisePen ?? 0, resist: prof.resist ?? null, noRoll: !!prof.noRoll, generic: !!prof.generic,
    backlash: null, ...castStamp(actor),
  };
  if(power.godMode)for(const r of [...power.targets,...power.recipients]){r.mod=0;r.modifiers=[];r.modLabels=[];}
  const ctx = powerContext(actor, token, item, [...state.chips].filter((id) => !CHIPS[id]?.nonStacking));
  power.castTrait = typeof ctx.trait==="string"?ctx.trait:ctx.trait?.id??null;
  ctx.powerData = power;
  if(state.spellstrikeWeapon)return beginSpellstrike(ctx,power,clicked,tokens,c);
  const { modeData, postAttackCard } = await import("./card.js");
  const chatMode = modeData();
  let roll = null, modifiers = [], dice = [], critfail = false, confirm = null, traitName = power.itemUse?"Item use":power.godMode?"God Mode":power.creature ? "Innate power" : prof.noRoll ? item.name : "Mystic Powers", traitDie = "";
  if (!innate) {
    const mods = [...item.traitModifiers ?? []];
  const nativeCast=powerCastModifiers(item).find(a=>a.key===state.pcastAction);if(nativeCast)mods.push({label:nativeCast.name,value:nativeCast.modifier});
    if (state.flat) mods.push({ label: "Modifier", value: state.flat });
    for (const id of ctx.chips) {
      const def = CHIPS[id];
      if (!def?.attack) continue;
      const m = chipMod(def.attack);
      mods.push(id === "ran" ? { ...m, value: runningValue(actor) } : m);
    }
    if (c.shorted) mods.push({ label: "Shorting", value: -c.shorted });
    const res = await rollTrait(actor, ctx.trait, { additionalMods: mods, item, schEdges:ctx.edgeChoices, schContext:{verb:"power",item,source:token,drop:ctx.chips.has("drop")} }, null);
    if (!res) return false;
    ({ roll, modifiers } = res);
    critfail = !!roll.isCritfail;
    if (critfail && !actor.isWildcard) ({ critfail, confirm } = await confirmExtraCritfail(roll));
    await show3d(roll, chatMode);
    if (confirm) await show3d(confirm, chatMode);
    dice = traitDice(roll);
    traitName = traitLabel(res.skill ?? ctx.trait);
    traitDie = traitDieLabel(actor, res.skill ?? ctx.trait);
  }
  const hits = prof.kind === "damage" && !state.cantrip ? await areaHits(ctx, power, dice, critfail, chatMode) : [];
  const message = await postAttackCard({ ctx, target: null, roll, modifiers, dice, tn: 4, tnLabel: "TN 4", critfail, confirm, hits,
    chatMode, traitName, traitDie });
  await settlePower(message);
  // Instant powers leave no template (MG: it only needs deleting by hand). Lasting area powers keep a Region.
  if (geom && !/^instant/i.test(String(item.system.duration ?? "").trim())) {
    const { request } = await import("./turns.js");
    request({ power: true, action: "parea", mid: message.id, rev: -1, geom }, handlePowerRequest).catch((e) => console.warn(MODULE_ID, e));
  }
  return message;
}

/** Native item templates use the existing placement, roll, hit, damage and reroll card. */
export async function castAreaItem(actor,token,item,aim,ctx,choices=[]){
  const area=areaOf(item),shape=shapeOf(item);
  if(!area||!shape||!aim)return warn("Place the template first.");
  const {geom,tokens}=areaTargets(actor,token,item,aim,state.excluded??new Set());
  const {attackModifiers}=await import("./attack.js");
  const {nativeTrait}=await import("./native-actions.js");
  const {modeData,postAttackCard}=await import("./card.js");
  const chatMode=modeData();
  const raw=[item.system.notes,item.system.description].join(" ").replace(/<[^>]*>/g," ");
  const followup=raw.match(/(\d+d\d+(?:\s*[+−–-]\s*\d+)?)\s+damage\s+at the start of (?:their|the target\u2019s|the target's|its) next turn([^.]*)/i);
  const weapon=item.type==="weapon";
  // A damage-only native action does not imply an attack roll.
  if(!weapon){
    const traitChoices=choices.filter(a=>a.type==="trait");
    const damageChoices=choices.filter(a=>a.type==="damage");
    ctx.action=traitChoices.find(a=>a.id===state.abilityChoice)??traitChoices[0]??null;
    ctx.dmgAction=damageChoices.find(a=>a.id===state.abilityChoice)??damageChoices[0]??null;
    ctx.trait=ctx.action?nativeTrait(actor,item,ctx.action):null;
    ctx.swid=traitSwid(ctx.trait);
    if(!ctx.dmgAction)return warn("No damage action configured.");
  }else if(!ctx.trait&&/\bthrown\b|\bthrow\b/i.test(raw)){
    ctx.trait=getTrait("Athletics",actor);ctx.swid=traitSwid(ctx.trait);ctx.thrown=true;
  }
  if((weapon||ctx.action)&&!ctx.trait)return warn("Configure the item's attack Trait first.");
  const range=rangeBands(ctx.item);
  let rangeMod=0,areaDistance=null;
  if(SHAPES[shape].kind==="circle"){
    const distance=areaDistance=squaresTo(token,aim);
    if(range){
      if(distance>range.long+0.001)return warn("Template centre beyond Long Range.");
      rangeMod=distance>range.medium+0.001?-4:distance>range.short+0.001?-2:0;
    }else{
      const limit=raw.match(/up to (\d+)\s*(?:"|”|&quot;)/i);
      if(limit&&distance>Number(limit[1])+0.001)return warn("Template centre beyond item range.");
    }
  }
  // Native resource data takes priority. Explicit single-use weapon descriptions
  // with no configured ammo use the existing stack quantity. Damage-only follow-up
  // actions (e.g. multiple breaths after drinking) are kept separate from Use.
  const quantityUse=weapon&&item.system.reloadType==="none"&&(/\bconsumed in the attack\b/i.test(raw)||/^alchemical items$/i.test(item.system.category??""));
  const nativeUse=weapon&&!quantityUse&&item.system.reloadType&&item.system.reloadType!=="none";
  const chargedUse=!weapon&&!!ctx.action&&item.type==="consumable";
  const use={id:item.id,mode:weapon?"weapon":"area-item",data:item.toObject(),quantityUse,spent:false};
  if(!quantityUse&&!nativeUse&&!chargedUse)use.manual=weapon?"No automatic item consumption configured.":"Use / remaining uses tracked separately.";
  if((quantityUse||chargedUse)&&!availableItemCharges(item))return warn("No remaining uses.");
  if(nativeUse&&!item.canExpendResources(ctx.action?.resourcesUsed??1))return warn("Not enough ammunition.");
  ctx.power=false;
  ctx.chips=new Set([...ctx.chips].filter(k=>!CHIPS[k]?.nonStacking&&CHIPS[k]?.row!=="called"&&k!=="touch"));
  const evade=evadeMode(item);
  const targetRows=tokens.map(t=>({tokenUuid:t.document.uuid,name:t.name,mod:0}));
  const plan=ctx.trait?deviationPlan({shape:SHAPES[shape],trait:ctx.swid,weapon,description:raw,distance:areaDistance,
    source:token.center??{x:token.document.x+token.w/2,y:token.document.y+token.h/2},geom,range,gridSize:canvas.grid.size,sceneId:canvas.scene.id}):null;
  const power={weaponArea:true,itemUse:use,kind:"damage",innate:!ctx.trait,raiseChosen:false,cost:0,spent:0,payableCost:0,
    dmgAction:ctx.dmgAction,castTrait:ctx.trait?traitLabel(ctx.trait):null,mods:[{name:SHAPES[shape].label}],
    area:{shape,geom},targets:targetRows,recipients:evade==="negate"?targetRows.map(r=>({...r,hostile:true})):[],
    evade:evade==="negate",resist:evade==="negate"?"agility":null,manualEvade:evade==="manual",deviationPlan:plan,followup:followup?followup[0]:null,followupFormula:followup?followup[1].replace(/[−–]/g,"-").replace(/\s/g,""):null};
  ctx.powerData=power;
  let roll=null,modifiers=[],dice=[],critfail=false,confirm=null;
  if(ctx.trait){
    const {mods}=attackModifiers(ctx,null);
    if(rangeMod)mods.push({label:"Range",value:rangeMod});
    const previous=[...game.user.targets];
    try{
      for(const t of previous)t.setTarget(false,{releaseOthers:false});
      const res=await rollTrait(actor,ctx.trait,{additionalMods:mods,item:ctx.item,schEdges:ctx.edgeChoices,schContext:{verb:"attack",source:token,item:ctx.item}},null);
      if(!res)return false;
      ({roll,modifiers}=res);
      critfail=!!roll.isCritfail;
      if(critfail&&!actor.isWildcard)({critfail,confirm}=await confirmExtraCritfail(roll));
      await show3d(roll,chatMode);if(confirm)await show3d(confirm,chatMode);
      dice=traitDice(roll);
    }finally{for(const t of previous)t.setTarget(true,{releaseOthers:false});}
    game.swade.itemChatCardHelper.callActionHook(actor,item,ctx.action?.key??"formula",roll);
    if(ctx.support){const {consumeSupport}=await import("./extras.js");await consumeSupport(actor,ctx.support);}
  }
  const hits=await areaHits(ctx,power,dice,critfail,chatMode);
  if(nativeUse){await item.consume(ctx.action?.resourcesUsed??1);use.spent=true;}
  const message=await postAttackCard({ctx,target:null,roll,modifiers,dice,tn:4,tnLabel:"TN 4",critfail,confirm,hits,chatMode,
    traitName:ctx.trait?traitLabel(ctx.trait):"Area damage",traitDie:ctx.trait?traitDieLabel(actor,ctx.trait):""});
  await settlePower(message);
  return message;
}

/** Best kept die: innate powers count as 4 or 8. */
function bestDie(power, dice, critfail) {
  if (power.deviation)return 4;
  if (power.innate) return power.raiseChosen ? 8 : 4;
  if (critfail) return -Infinity;
  return Math.max(-Infinity, ...dice.filter((d) => !d.discarded).map((d) => d.result));
}

/**
 * One hit per affected target whose total (the roll plus its Arcane Resistance) reaches 4; damage rolled per victim.
 * On a reroll, a target whose result (hit and raise) did not change keeps its damage.
 */
export async function areaHits(ctx, power, dice, critfail, chatMode, old = []) {
  const best = bestDie(power, dice, critfail);
  const hits = [];
  if (best < 4) return hits;
  const { rollHitDamage } = await import("./attack.js");
  const previous = [...game.user.targets];
  try {
    for (const r of power.targets ?? []) {
      const t = fromUuidSync(r.tokenUuid)?.object;
      const total = best + (r.mod || 0);
      if (!t?.actor || total < 4) continue;
      if(power.evade&&evadeOutcome(power.recipients.find(x=>x.tokenUuid===r.tokenUuid))!=="affected")continue;
      const raise = total >= 8;
      const prev = old.find((h) => h.target?.tokenUuid === r.tokenUuid);
      if (prev?.damage && !!prev.raise === raise) { hits.push(prev); continue; }
      t.setTarget(true, { releaseOthers: true });
      const dmg = await rollHitDamage(ctx, t, raise);
      if (!dmg) continue;
      await show3d(dmg.roll, chatMode);
      hits.push({ index: 0, result: total, raise, damage: dmg, target: { tokenUuid: r.tokenUuid, name: r.name } });
    }
  } finally {
    for (const t of [...game.user.targets]) t.setTarget(false, { releaseOthers: false });
    for (const t of previous) t.setTarget(true, { releaseOthers: false });
  }
  return hits;
}

/** Common resolved-area damage path for deferred Evade and deviation. The
 * original item snapshot still works when the last consumed dose was deleted. */
async function areaCardDamage(card,message){
  const actor=fromUuidSync(card.actorUuid),token=fromUuidSync(card.tokenUuid)?.object;
  if(!actor||!token)throw Error("The area attack's source token is unavailable.");
  const item=cardPowerItem(card,actor);
  if(!item)throw Error("The original item is unavailable.");
  const {buildAttackContext}=await import("./attack.js");
  const {hitRecord}=await import("./card.js");
  const ctx=applyPowerCtx({...buildAttackContext({actor,token,item,actionKey:card.actionKey,damageKey:card.damageKey,chips:card.chips}),edgeChoices:card.edgeChoices,flatDamage:card.flatDamage},card);
  return (await areaHits(ctx,card.power,card.dice,card.critfail,message,card.hits))
    .map(h=>typeof h.damage?.roll?.toJSON==="function"?hitRecord(h,item.name):h);
}
export function deviationAvailable(card){
  const p=card.power;
  return !!p?.weaponArea&&!!p.deviationPlan&&p.activated===false&&!p.deviation&&!p.innate&&!card.critfail&&!activation(card).success&&!card.hits?.some(h=>h.applied);
}
async function resolveDeviation(card,message,user){
  const p=card.power,plan=p.deviationPlan;
  if(canvas.scene?.id!==plan.sceneId||!canvas.ready)throw Error("Open the original scene before resolving deviation.");
  const token=fromUuidSync(card.tokenUuid)?.object;
  if(!token)throw Error("The source token is unavailable.");
  const distance=await new Roll(plan.dice+"d6").evaluate(),direction=await new Roll("1d12").evaluate();
  await show3d(distance,message);await show3d(direction,message);
  const landing=deviationLanding(plan,distance.total,direction.total);
  p.deviation={distance:landing.distance,clock:landing.clock,rolled:distance.total,distanceEvidence:rollEvidence(distance),directionEvidence:rollEvidence(direction)};
  p.area.geom=landing.geom;
  p.targets=tokensUnder(landing.geom,token).filter(t=>user.isGM||!t.document.hidden).map(t=>({tokenUuid:t.document.uuid,name:t.name,mod:0}));
  p.recipients=p.evade?p.targets.map(r=>({...r,hostile:true,success:true,raise:false,total:4})):[];
  p.activated=true;p.raise=false;
  if(p.evade)await resolveRows(card,message);
  else card.hits=await areaCardDamage(card,message);
  // Show the actual landing point on all clients without creating a lasting hazard.
  try{
    const scene=canvas.scene;
    const [region]=await scene.createEmbeddedDocuments("Region",[regionData(landing.geom,card.itemName+" · deviation",game.combat?.started?game.combat:null)]);
    if(region)setTimeout(()=>scene.regions.get(region.id)?.delete().catch(()=>{}),8000);
  }catch(e){console.warn(MODULE_ID,"Deviation preview unavailable",e);}
}

function warn(text) {
  ui.notifications.warn(text);
  return false;
}

/** Spellstrike: select the power using the normal power panel, then resolve one
 * Fighting attack. Save the normal power snapshot on that attack card, so the
 * player can finish rerolling and activate the linked power without another die. */
async function beginSpellstrike(powerCtx,power,target,recipients,c){
  const {actor,token,item}=powerCtx,w=actor.items.get(state.spellstrikeWeapon);
  const {buildAttackContext,performAttack}=await import("./attack.js");
  const {supportFor}=await import("./extras.js");
  const {selected}=await import("./edge-mods.js");
  if(!w||!magusPower(actor,item))return warn("Spellstrike is unavailable.");
  const attack=buildAttackContext({actor,token,item:w,actionKey:state.actionKey,damageKey:state.damageKey,chips:state.chips});
  if(!spellstrikeEligible(actor,w,attack.swid))return warn("Spellstrike requires a one-handed melee weapon.");
  if(!target?.actor||target===token)return warn("Double-click a target token for Spellstrike.");
  if(!c||c.payable>c.pool.value)return warn("Not enough Power Points.");
  if(power.area&&areaOf(item)?.anchor!=="self"&&!recipients.includes(target))return warn("Place the power template over the struck target.");
  // RoF is a multi-attack, incompatible with Spellstrike's one roll.
  if(selectedMods(item).some(m=>profileOf(item).mods?.[m.spec]?.rof))return warn("Spellstrike uses one attack: deselect Rate of Fire.");
  if(power.kind==="cantrip")return warn("Choose an ordinary Magus power.");
  const ignore=!!state.spellstrikeTrue&&trueMagus(actor);
  attack.chips.delete("touch");
  attack.edgeChoices={...state.edgeChoices};attack.flat=state.flat;attack.flatDamage=state.spellstrikeWeaponDamage??0;
  attack.support=supportFor(actor,attack.trait,state.skipSupport);
  const mods=[...item.traitModifiers??[]];
  const nativeCast=powerCastModifiers(item).find(a=>a.key===state.pcastAction);
  if(nativeCast)mods.push({label:nativeCast.name,value:nativeCast.modifier});
  if(c.limitBonus)mods.push({label:"Range Limitation",value:c.limitBonus});
  if(c.shorted)mods.push({label:"Shorting",value:-c.shorted});
  const previous=[...game.user.targets];
  target.setTarget(true,{releaseOthers:true});
  // Read the native arcane-specific modifiers without rolling. Subtract the
  // matching native Fighting modifiers so Wounds/Fatigue/etc. only count once.
  const casting=await previewModifiers(actor,powerCtx.trait,{item,schContext:{verb:"power",item,source:token,target}});
  const fighting=await previewModifiers(actor,attack.trait,{item:w,schContext:{verb:"attack",item:w,source:token,target}});
  const used=new Set();
  for(const m of casting){
    if(m.edgeKey&&!selected(m,state.edgeChoices))continue;
    const i=fighting.findIndex((f,i)=>!used.has(i)&&(m.effectID&&f.effectID===m.effectID||f.label===m.label&&String(f.value)===String(m.value)));
    if(i>=0){used.add(i);continue;}
    mods.push({...m,ignore:false});
  }
  const resist=isHostile(token,target)?arcaneResistance(target.actor):[];
  for(const m of resist){
    if(ignore&&m.label!=="Arcane Protection")mods.push({label:m.label+" ignored (True Magus)",value:0});
    else mods.push(m);
  }
  const rs=[...power.recipients??[],...power.targets??[]];
  for(const r of rs){
    // The struck target's defenses already counted on the shared attack.
    r.modifiers=(r.modifiers??[]).filter(m=>!(r.tokenUuid===target.document.uuid&&resist.some(x=>x.label===m.label))&&!(ignore&&/^(Improved )?Arcane Resistance$/.test(m.label)));
    r.mod=r.modifiers.reduce((sum,m)=>sum+Number(m.value||0),0);
    r.modLabels=r.modifiers.map(m=>m.label+" "+signed(m.value));
  }
  power.mods.unshift({name:"Range Limitation",cost:c.limitBonus?0:-1});
  power.range="Touch (Spellstrike)";power.trueMagus=ignore;power.spellstrike=true;
  attack.trueMagus=ignore;
  attack.powerMods=mods;
  attack.spellstrike={powerId:item.id,name:item.name,power,spent:0,done:false,powerChips:[...powerCtx.chips].filter(id=>id==="drop"&&profileOf(item).attack||!CHIPS[id]?.damage&&!["wild","touch","nonlethal"].includes(id)),powerChoices:powerCtx.edgeChoices,flatDamage:state.flatDamage,ignore,
    targetUuids:recipients.map(t=>t.document.uuid),attackTarget:target.document.uuid};
  let message;
  try{message=await performAttack(attack);}
  finally{
    for(const t of [...game.user.targets])t.setTarget(false,{releaseOthers:false});
    for(const t of previous)t.setTarget(true,{releaseOthers:false});
  }
  return message;
}

/** Resolve the same PP accounting as an ordinary cast, based on the kept
 * weapon attack. The linked no-roll power card does not spend the cost again. */
export async function settleSpellstrike(card,actor){
  const s=card.spellstrike;if(!s||s.done)return;
  const kept=(card.dice??[]).filter(d=>!d.discarded).map(d=>Number(d.result));
  const result=Math.max(-Infinity,...kept);
  const success=!card.critfail&&result>=card.tn,raise=success&&result>=card.tn+4;
  const p=s.power;
  const want=castPayable({cost:p.cost,shorted:p.shorted,success,raise,channeling:hasEdge(actor,"channeling")}).cost;
  const paid=await settlePP(actor,p.pool,want,s.spent||0);
  Object.assign(s,{spent:paid,payable:want,success,raise,total:Number.isFinite(result)?result:null,backlash:!!(card.critfail||p.shorted&&!success)});
}
export async function activateSpellstrike(message){
  const {saveCard,modeData,postAttackCard}=await import("./card.js");
  const card=foundry.utils.deepClone(message.getFlag(MODULE_ID,"card")),s=card.spellstrike;
  const actor=fromUuidSync(card.actorUuid),token=fromUuidSync(card.tokenUuid)?.object;
  if(!s||s.done||s.activating||!s.success||!actor?.isOwner||!token)throw Error("Spellstrike cannot be activated.");
  if(s.spent<s.payable){await settleSpellstrike(card,actor);await saveCard(message,card);if(s.spent<s.payable)throw Error("Not enough Power Points to complete Spellstrike.");}
  const item=actor.items.get(s.powerId);
  if(!item)throw Error("The power is no longer available.");
  const power=foundry.utils.deepClone(s.power);
  power.innate=true;power.raiseChosen=s.raise;power.spent=s.spent;power.prepaid=true;power.spellstrikeTotal=s.total;power.spellstrikeMessage=message.id;
  const ctx=powerContext(actor,token,item,s.powerChips);
  ctx.edgeChoices=s.powerChoices;ctx.flatDamage=s.flatDamage;ctx.powerData=power;ctx.trueMagus=!!s.ignore;
  ctx.dmgAction=power.dmgAction;
  const recipients=s.targetUuids.map(uuid=>fromUuidSync(uuid)?.object).filter(Boolean);
  const chatMode={whisper:message.whisper,blind:message.blind};ctx.spellstrikeChatMode=chatMode;
  let linked;
  s.activating=true;await saveCard(message,card);
  try{
  if(power.area){
    const hits=power.kind==="damage"?await areaHits(ctx,power,[],false,chatMode):[];
    linked=await postAttackCard({ctx,target:null,roll:null,modifiers:[],dice:[],tn:4,tnLabel:"TN 4",critfail:false,confirm:null,hits,chatMode,traitName:"Spellstrike",traitDie:""});
  }else linked=await innateCard(ctx,power,recipients,true);
  if(!linked)throw Error("Power application failed.");
  s.done=true;s.activating=false;s.linked=linked.id;await saveCard(message,card);
  await settlePower(linked);
  }catch(e){if(!linked){s.activating=false;await saveCard(message,card);}throw e;}
  // Same lasting template procedure as a normal area cast.
  if(power.area?.geom&&!/^instant/i.test(String(item.system.duration??"").trim())){
    const {request}=await import("./turns.js");
    await request({power:true,action:"parea",mid:linked.id,rev:-1,geom:power.area.geom},handlePowerRequest);
  }
}
export async function spellstrikeBacklash(message){
  const {saveCard}=await import("./card.js");
  const card=foundry.utils.deepClone(message.getFlag(MODULE_ID,"card")),s=card.spellstrike;
  const actor=fromUuidSync(card.actorUuid);if(!s?.backlash||s.backlashApplied||!actor?.isOwner)return;
  const power={...s.power,backlash:{applied:false}};
  await applyBacklash({...card,power});
  s.backlashApplied=power.backlash.applied;await saveCard(message,card);
}

/** Innate powers roll nothing; a damage power hits its target (raise when cast with a raise). */
async function innateCard(ctx, power, recipients, deferSettle=false) {
  const { modeData, postAttackCard } = await import("./card.js");
  const chatMode = ctx.spellstrikeChatMode??modeData();
  const target = profileOf(ctx.item).attack ? recipients[0] ?? null : null;
  const hits = [];
  if (target && power.kind === "damage") {
    const { rollHitDamage } = await import("./attack.js");
    const dmg = await rollHitDamage(ctx, target, power.raiseChosen);
    if (dmg) {
      await show3d(dmg.roll, chatMode);
      hits.push({ index: 0, result: power.raiseChosen ? 8 : 4, raise: power.raiseChosen, damage: dmg });
    }
  }
  const message = await postAttackCard({ ctx, target, roll: null, modifiers: [], dice: [], tn: 4, tnLabel: "", critfail: false,
    confirm: null, hits, chatMode, traitName: power.spellstrike?"Spellstrike":power.itemUse?"Item use":power.godMode?"God Mode":power.creature ? "Innate power" : "Mystic Powers", traitDie: "" });
  if(!deferSettle)await settlePower(message);
  return message;
}

// ---------- settling PP, Backlash and recipients ----------

function activation(card) {
  const p = card.power;
  if(p.deviation)return {success:true,raise:false,best:4};
  if (p.innate) return { success: true, raise: p.raiseChosen, best: p.raiseChosen ? 8 : 4 };
  if (card.critfail) return { success: false, raise: false, best: -Infinity };
  const kept = (card.dice ?? []).filter((d) => !d.discarded);
  const best = Math.max(-Infinity, ...kept.map((d) => d.result - (p.offset || 0)));
  return { success: best >= 4, raise: best >= 8, best };
}

/**
 * After the cast and after every reroll: PP from the kept result (SWPF Activation: full cost on success,
 * 1 on failure; Channeling -1 on a raise; BR2 charges the difference on a reroll), Backlash on a Critical
 * Failure or a failed shorted roll, and each recipient's outcome.
 */
export async function settlePower(message) {
  const { saveCard } = await import("./card.js");
  const card = foundry.utils.deepClone(message.getFlag(MODULE_ID, "card"));
  const p = card.power;
  if (!p) return;
  const actor = fromUuidSync(card.actorUuid);
  if (!actor) return;
  const before = JSON.stringify(card);
  const act = activation(card);
  p.activated = act.success;
  p.raise = act.raise;
  if (!act.success && card.hits?.length) { archiveHits(card); card.hits = []; }
  if (!act.success && card.multi?.pending) card.multi.pending = false;
  if(p.itemUse){
    const u=p.itemUse;
    if(!u.spent&&!u.manual&&shouldConsume(u.mode,act.success,card.critfail)){
      const source=actor.items.get(u.id);
      if(!source||!availableItemCharges(source))throw Error("The item has no remaining uses.");
      if(u.quantityUse){const q=Number(source.system.quantity);if(q<=1)await source.delete();else await source.update({"system.quantity":q-1});}
      else await source.consume(1);u.spent=true;
    }
    p.spent=0;p.payableCost=0;
    p.backlash=u.mode==="wand"&&card.critfail?(p.backlash??{applied:false}):null;
  }else if(p.prepaid){
    p.payableCost=p.spent; p.backlash=null;
  }else{
  const quote=castPayable({cost:p.cost,shorted:p.shorted,success:act.success,raise:act.raise,
    channeling:hasEdge(actor,"channeling"),free:p.cantrip||p.godMode,innate:p.innate});
  p.channelingDiscount=quote.discount;
  p.spent=await settlePP(actor,p.pool,quote.cost,p.spent||0);
  p.payableCost=quote.cost;
  const backlash = p.cantrip ? !!card.critfail : !p.innate && (!!card.critfail || (p.shorted > 0 && !act.success));
  p.backlash = backlash ? (p.backlash ?? { applied: false }) : null;
  }
  for (const r of p.recipients ?? []) {
    const total = act.best + (r.mod || 0);
    r.total = p.spellstrike&&p.kind==="opposed"?p.spellstrikeTotal+(r.mod||0):Number.isFinite(total) ? total : null;
    r.success = act.success && total >= 4;
    r.raise = act.success && total >= 8;
    if(p.evade&&!r.success){r.waiting=false;r.promptFor=null;}
    if (!r.weaponId && p.swid === "smite" && !p.choices?.spiritualWeapon) {
      const t = fromUuidSync(r.tokenUuid)?.actor;
      const ws = readied(t);
      if (ws.length === 1) r.weaponId = ws[0].id;
    }
  }
  if (isContest(p)) await finishRows(card, message);
  if (JSON.stringify(card) !== before) await saveCard(message, card);
  // Resist and opposed rolls are made by the GM's client: NPCs straight onto the card, player characters through
  // a popup on their owner's client.
  if (isContest(p) && p.activated && p.recipients.some((r, i) => needsRoll(p, r))) {
    const { request } = await import("./turns.js");
    const rev = message.getFlag(MODULE_ID, "card")?.revision ?? 0;
    await request({ power: true, action: "presolve", mid: message.id, rev }, handlePowerRequest).catch((e) => ui.notifications.error(e.message));
  }
}

function readied(actor) {
  return (actor?.itemTypes?.weapon ?? []).filter((w) => Number(w.system.equipStatus) >= 2);
}

// ---------- resisted and opposed powers (0.7.5) ----------

function isContest(p) {
  return !!p?.evade||p?.kind === "resist" || p?.kind === "opposed";
}

/** A row waits for its roll: the cast affects the target, no roll yet, and (Dispel) a power was picked. */
function needsRoll(p, r) {
  if (!r.success || r.applied || r.roll || r.waived || r.waiting || (p.generic && !r.hostile)) return false;
  return p.swid !== "dispel" || !!r.dispel;
}

/** Who rolls: the victim, or for Dispel the caster of the power being dispelled. */
function rollerOf(card, r) {
  if(r.manualOpposition)return null;
  if (card.power.swid === "dispel") return r.dispel ? fromUuidSync(r.dispel.caster) : null;
  return fromUuidSync(r.tokenUuid)?.actor ?? null;
}

/** An attribute key, else a skill item; the label as the card shows it. */
function traitFor(actor, name) {
  const k = String(name ?? "").toLowerCase();
  if (ATTRS.includes(k)) return { trait: k, label: traitLabel(k) };
  const t = getTrait(String(name), actor) ?? getTrait(titleCase(String(name)), actor);
  return { trait: t ?? null, label: t ? traitLabel(t) : String(name) };
}

function rowTrait(card, r, roller) {
  return traitFor(roller, card.power.swid === "dispel" ? r.dispel?.trait : card.power.resist);
}

/** Penalty on the resist roll: the raise against this target (-2), Greater Fear -2/-4 (SWPF Fear). */
function resistPen(p, r) {
  if (p.swid === "fear" && p.mods.some((m) => /^greater fear/i.test(m.name))) return r.raise ? -4 : -2;
  return r.raise ? (p.raisePen || 0) : 0;
}

/**
 * none: the cast does not reach this target. pending: no roll yet. affected: the power takes hold (resist roll
 * failed, or the caster won the opposed roll). resisted: it does not. Opposed ties go to the defender, as for Tests.
 */
function rowOutcome(p, r) {
  if (!p.activated || !r.success) return { state: "none" };
  if(p.evade)return {state:evadeOutcome(r),total:r.roll?.total};
  // Powers automated from their data only: the resist roll is for unwilling targets, so allies roll nothing.
  if (p.generic && !r.hostile) return { state: "willing" };
  if (!r.roll) return { state: "pending" };
  const y = r.roll;
  if (p.kind === "resist") {
    const pen = resistPen(p, r);
    const total = y.total + pen;
    return { state: y.crit || total < 4 ? "affected" : "resisted", total, pen };
  }
  const x = r.total ?? -Infinity;
  if (!y.crit && y.total >= x) return { state: "resisted", total: y.total };
  return { state: "affected", total: y.total, raises: Math.max(0, Math.floor((x - y.total) / 4)) };
}

/** Running powers on the recipient that the module applied, one choice per cast. */
function dispelChoices(r) {
  const actor = fromUuidSync(r.tokenUuid)?.actor;
  const groups = new Map();
  for (const e of actor?.effects ?? []) {
    const f = e.getFlag?.(MODULE_ID, "power");
    if (!f?.caster || f.summonSlot||f.recordSlot) continue;
    const key = f.castId ?? [f.caster, f.item, f.cast?.round ?? "", f.cast?.turn ?? ""].join("|");
    const g = groups.get(key) ?? { key, ids: [], name: e.name, caster: f.caster, item: f.item };
    g.ids.push(e.id);
    groups.set(key, g);
  }
  return [...groups.values()];
}

/** SWPF Dispel: the other caster's arcane skill; Mystic Powers and innate powers use Spirit. */
function dispelTrait(g) {
  const caster = fromUuidSync(g.caster);
  const item = caster?.items?.get(g.item);
  if (!caster || item?.system?.innate || mysticCaster(caster)) return "spirit";
  return arcaneTrait(caster, item ?? { system: {} })?.name ?? "spirit";
}

function isWild(actor) {
  return !!actor?.isWildcard;
}

/**
 * After every change: dice the outcome needs (Havoc's hurl, Drain's PP), and Wounds as card hits so the existing
 * Apply, Soak and Injury flow handles them: Destroy Undead (1 Wound, Soak allowed), Banish (Shaken, a Wound per
 * raise; no Soak, my reading: SWPF makes them a result of the opposed roll, not damage).
 */
async function finishRows(card, message) {
  const p = card.power;
  if(p.evade){
    if(!p.recipients.some(r=>r.success&&evadeOutcome(r)==="affected")&&!card.hits.length)return;
    const next=await areaCardDamage(card,message);
    archiveHits(card,next);card.hits=next;
    return;
  }
  const hits = [];
  for (const [i, r] of p.recipients.entries()) {
    const o = rowOutcome(p, r);
    if (o.state !== "affected") continue;
    if (p.swid === "havoc" && r.hurl == null) {
      const greater = p.mods.some((m) => /^greater havoc/i.test(m.name));
      const roll = await new Roll(greater ? "3d6" : "2d6").evaluate();
      await show3d(roll, message);
      r.hurl = roll.total;
      r.hurlEvidence = rollEvidence(roll);
    }
    if (p.swid === "drain-power-points" && r.drain == null) {
      const power = p.mods.some((m) => /^power$/i.test(m.name));
      const roll = await new Roll(power ? "2d6" : "1d6").evaluate();
      await show3d(roll, message);
      r.drain = roll.total;
      r.drainEvidence = rollEvidence(roll);
    }
    if (p.swid === "destroy-undead" || p.swid === "banish") {
      const n = p.swid === "banish" ? o.raises : 1;
      const old = (card.hits ?? []).find((h) => h.fixed && h.r === i);
      if (old?.applied || (old && old.damage.wounds === n)) { hits.push(old); continue; }
      const text = n ? `${n} Wound${n === 1 ? "" : "s"}` : "Shaken";
      hits.push({ index: 0, result: r.total, raise: n > 0, fixed: true, r: i, noSoak: p.swid === "banish",
        target: { tokenUuid: r.tokenUuid, name: r.name },
        damage: { fixed: true, label: card.itemName, wounds: n, total: "", parts: [], modifiers: [], ap: 0, heavy: false,
          versus: { status: n ? 2 : 1, text, toughness: null } } });
    }
  }
  if (p.swid === "destroy-undead" || p.swid === "banish") card.hits = [...(card.hits ?? []).filter((h) => !h.fixed), ...hits];
}

function rowLocked(card, i) {
  const r = card.power.recipients[i];
  return !!r?.applied || (card.hits ?? []).some(h=>h.applied&&(h.fixed&&h.r===i||card.power.evade&&h.target?.tokenUuid===r.tokenUuid));
}

/** The user who rolls for this actor: an active player owner when the message is visible to them, else the GM. */
function promptUser(actor, message) {
  if (!actor || message.blind) return null;
  const owners = Array.from(game.users).filter((u) => u.active && !u.isGM && actor.testUserPermission(u, "OWNER") &&
    (!message.whisper?.length || message.whisper.includes(u.id)));
  return (owners.find((u) => u.character?.id === actor.id) ?? owners[0])?.id ?? null;
}

/** The card's own modifiers on a resist roll (the system adds Wounds and the rest). */
function resistMods(p, roller) {
  if(p.evade)return [{label:"Evade",value:-2}];
  // Havoc: airborne targets have no ground to brace on (-2).
  if(p.swid==="soundsilence"&&p.choices.choice==="sound-test"&&p.mods.some(m=>/^greater/i.test(m.name)))return [{label:"Greater Sound",value:-2}];
  return p.swid === "havoc" && roller.statuses?.has("flying") ? [{ label: "Airborne", value: -2 }] : [];
}

async function rollRow(card, i, message, flat = 0, edgeChoices={},traitSetup=null) {
  const p = card.power, r = p.recipients[i];
  if(r.manualOpposition){
    if(!traitSetup)throw Error("Choose the opposing Trait die.");
    const sides=Number(traitSetup.sides),wild=traitSetup.wild===true,label=p.resist||"Trait";
    const mods=flat?[{label:"Modifier",value:validFlat(flat)}]:[];
    const roll=await rollManualTrait({sides,wild,mods,label});
    const next={...await record({isWildcard:wild},label,roll,mods,message),traitSetup:{sides,wild}};
    r.roll=keepTrait(r.roll,next);
    r.traitSetup=r.roll.traitSetup??{sides,wild};
    r.waiting=false;r.promptFor=null;
    return;
  }
  const roller = rollerOf(card, r);
  if (!roller) throw Error(`${r.name}: the roller is unavailable.`);
  const { trait, label } = rowTrait(card, r, roller);
  const mods = [];
  if (flat) mods.push({ label: "Modifier", value: validFlat(flat) });
  mods.push(...resistMods(p, roller));
  const res = await rollTrait(roller, trait, { additionalMods: mods, schEdges:edgeChoices, schContext:{verb:p.evade?"evade":"resist-power",power:p.swid} }, null);
  if (!res) throw Error("Roll cancelled.");
  r.roll = await record(roller, label, res.roll, res.modifiers, message);
  r.waiting = false;
  r.promptFor = null;
}

/** GM: every resist row waits for a popup: the player's for a player character, the GM's otherwise (MG 2026-12-20). */
async function resolveRows(card, message) {
  const p = card.power;
  for (const [i, r] of p.recipients.entries()) {
    if (!needsRoll(p, r)) continue;
    const roller = rollerOf(card, r);
    const uid = promptUser(roller, message) ?? game.users.activeGM?.id ?? game.user.id;
    r.waiting = true; r.promptFor = uid;
  }
}

function outcomeText(card, r, o) {
  const p = card.power;
  const actor = r.manualOpposition?null:fromUuidSync(r.tokenUuid)?.actor;
  if(p.evade)return o.state==="resisted"?"Evaded · move manually":"Hit";
  if(p.choices?.nativeEffect&&o.state!=="resisted")return p.choices.nativeEffectName??"Apply effect";
  if (o.state === "resisted") return p.swid === "havoc" ? "Distracted" : p.swid==="telekinesis"?"Resists · power still active":"Resists";
  switch (p.swid) {
    case "stun": return "Stunned";
    case "slumber": return "Asleep";
    case "fear": return isWild(actor) ? `Fear Table${fearBonus(p, r) ? " +" + fearBonus(p, r) : ""}` : "Panicked";
    case "havoc": return `Distracted, hurled ${r.hurl ?? "?"}″`;
    case "destroy-undead": return "1 Wound";
    case "banish": return o.raises ? `${o.raises} Wound${o.raises === 1 ? "" : "s"}` : "Shaken";
    case "drain-power-points": return `Drains ${r.drain ?? "?"} PP${o.raises ? ", caster gains them" : ""}`;
    case "dispel": return `Ends ${r.dispel?.name ?? "the power"}${o.raises ? ", Distracted" : ""}`;
    case "growthshrink": return `${p.choices.choice === "shrink" ? "Shrink −" : "Growth +"}${p.choices.size ?? 1} Size`;
    case "empathy": return r.nativeApplied??(o.raises?"Empathy · Raise":"Empathy");
    case "planar-binding": return "Bound · invested PP (manual)";
    case "telekinesis": return "Target affected · move/use manually";
    case "soundsilence":return p.choices.choice==="sound-test"?(titleCase(p.choices.testCondition)+(o.raises?", Shaken":"")):(r.raise?"Complete silence":"Silence · hearing Notice −4");
  }
  return p.kind === "opposed" ? "Caster wins" : "Fails";
}

/** SWPF Fear: +2 to the Fear Table on a raise, +2 more on a Critical Failure of the Fear check. */
function fearBonus(p, r) {
  return (r.raise ? 2 : 0) + (r.roll?.crit ? 2 : 0);
}

/** Rows the Apply button handles. Wounds go through the card's hit rows; Wild Cards' Fear goes to the table. */
function contestApplies(card, r, o) {
  const p = card.power;
  if(p.evade)return false;
  if(p.choices?.nativeEffect)return ["affected","willing"].includes(o.state);
  if (p.swid === "havoc") return o.state === "affected" || o.state === "resisted";
  if (p.swid === "telekinesis") return ["affected","willing","resisted"].includes(o.state);
  if (p.swid === "growthshrink") return o.state === "affected" || o.state === "willing";
  if(p.swid==="soundsilence")return o.state==="affected"||p.choices.choice==="targeted-silence"&&o.state==="willing";
  if (o.state !== "affected") return false;
  if (p.swid === "empathy") return true;
  if (p.swid === "fear") return !isWild(fromUuidSync(r.tokenUuid)?.actor);
  return ["stun", "slumber", "drain-power-points", "dispel"].includes(p.swid);
}

function contestRow(card, r, i) {
  const p = card.power;
  const o = rowOutcome(p, r);
  const btn = (act, label, title, extra = "") => `<button type="button" class="sch-btn sch-small" data-sch-act="${act}" data-r="${i}" ${extra} title="${esc(title)}">${label}</button>`;
  let effect = "", right = "", below = "", cls = "";
  if (o.state === "none") right = `<b class="sch-fail">No effect</b>`;
  else if (o.state === "willing") {
    effect = `Willing · ${esc(outcomeText(card, r, o))}`;
    right = r.applied ? `<span class="sch-applied" title="${esc(r.applied)}"><i class="fa-solid fa-check"></i></span>`
      : contestApplies(card, r, o) ? `<button type="button" class="sch-btn sch-apply" data-sch-act="papply" data-r="${i}" title="Apply to ${esc(r.name)}"><i class="fa-solid fa-check"></i></button>` : "";
  }
  else if (p.swid === "dispel" && !r.dispel) {
    const opts = dispelChoices(r);
    if (!opts.length) effect = "No running power to dispel";
    // MG: a choice made on the card is the action itself. Picking the power starts the opposed roll.
    else below = `<div class="sch-pweapons">${opts.map((g) => btn("pdispel", esc(g.name), `Dispel ${g.name}`, `data-k="${esc(g.key)}"`)).join("")}</div>`;
  } else if(p.evade&&r.waived){
    effect="Cannot Evade · Hit";
    cls="sch-success";
  } else if (!r.roll) {
    effect = r.waiting ? `Waiting for ${esc(game.users.get(r.promptFor)?.name ?? "player")}` : "Rolling";
    if (r.waiting) right = btn("presist",p.evade?"Evade":"Resist",p.evade?"Roll Agility −2":"Roll the resistance")+(p.evade?btn("pwaive","Cannot Evade","Unaware or otherwise unable to evade"):"");
  } else {
    const locked = rowLocked(card, i);
    const label = `${r.roll.label} ${o.total}${o.pen ? ` (${signed(o.pen)})` : ""}${p.kind === "opposed" ? ` vs ${r.total}` : ""}`;
    effect = `${esc(label)} · ${esc(outcomeText(card, r, o))}`;
    cls = o.state === "affected" ? (o.raises ? "sch-raise" : "sch-success") : "sch-fail";
    const rr = locked || (r.roll.crit && !game.settings.get("swade", "dumbLuck")) ? ""
      : r.manualOpposition?btn("preroll-free","Reroll","Reroll opposing Trait; any Benny expenditure is manual")
      : rerollPair(`<button type="button" class="sch-benny sch-small" data-sch-act="preroll" data-r="${i}" title="Reroll ${esc(r.roll.label)} with a Benny">${bennyIcon()}</button>`,
        `data-sch-act="preroll-free" data-r="${i}"`, true);
    let act = "";
    if (r.applied) act = `<span class="sch-applied" title="${esc(r.applied)}"><i class="fa-solid fa-check"></i></span>`;
    else if (contestApplies(card, r, o)) act = `<button type="button" class="sch-btn sch-apply" data-sch-act="papply" data-r="${i}" title="Apply to ${esc(r.name)}"><i class="fa-solid fa-check"></i></button>`;
    else if (p.swid === "fear" && o.state === "affected") act = btn("pfear", "Fear Table", "Roll on the SWPF Fear Table");
    right = rr + act;
  }
  const resistance = r.roll ? `<details class="sch-rowdetail"><summary class="sch-drow"><span>${esc(r.roll.label)} roll details</span><span>${esc(r.roll.total)}</span></summary><div class="sch-detail">${detailRoll(r.roll,r.roll.label)}
    ${p.kind==="resist"?modRows(o.pen?[{label:p.swid==="fear"&&p.mods.some(m=>/^greater fear/i.test(m.name))?"Greater Fear"+(r.raise?" (raise)":""):"Casting raise",value:o.pen}]:[]):""}
    ${o.state==="none"?pair("Outcome","Earlier resistance; power no longer reaches target"):p.kind==="resist"||p.evade?pair(p.evade?"Evade total":"Resistance total",o.total)+pair("TN",4):pair("Opposed casting total",r.total)}
    </div></details>` : "";
  return `<div class="sch-prow"><div class="sch-dmg-target">${esc(r.name)}</div><div class="sch-peffect"><span class="sch-dmg-res ${cls}">${effect}</span><span class="sch-pright">${right}</span></div>${p.evade?"":targetDetail(card,r)}${resistance}${secondaryDetails(r)}${below}</div>`;
}

async function applyContest(card, r) {
  const p = card.power;
  const o = rowOutcome(p, r);
  const actor = fromUuidSync(r.tokenUuid)?.actor;
  if (!actor || r.applied || !contestApplies(card, r, o)) return;
  if(p.choices?.nativeEffect){const d=await swpfEffect(card,r,e=>e.id===p.choices.nativeEffect);if(!d)return;await createPowerEffect(card,actor,d);r.applied=d.name;await applyModEffects(card,actor);return;}
  if(p.swid==="telekinesis"){await trackManualCast(card,r,"Telekinesis");return;}
  if(p.swid==="soundsilence"){
    if(p.choices.choice==="sound-test"){await ensureStatus(actor,p.choices.testCondition==="vulnerable"?"vulnerable":"distracted");if(o.raises)await ensureStatus(actor,"shaken");}
    else await applySilence(card,r,actor);
    r.applied=outcomeText(card,r,o);await applyModEffects(card,actor);return;
  }
  switch (p.swid) {
    case "stun": await ensureStatus(actor, "stunned"); break;
    case "slumber": await actor.createEmbeddedDocuments("ActiveEffect", [effectData(card, r, "Asleep (Slumber)", [])]); break;
    // SWPF Fear Table, Panicked: moves away at full Pace plus running die and is Shaken. The GM moves the token.
    case "fear": await ensureStatus(actor, "shaken"); r.applied = "Panicked: Shaken, flees (GM moves)"; return;
    case "havoc":
      await ensureStatus(actor, "distracted");
      r.applied = o.state === "affected" ? `Distracted, hurled ${r.hurl}″ (GM moves)` : "Distracted";
      return;
    case "drain-power-points": {
      const key = drainPool(actor);
      const have = key ? Number(actor.system.powerPoints[key].value) || 0 : 0;
      const n = Math.min(have, r.drain ?? 0);
      if (n) await changePP(actor,key,-n,{requireFull:true});
      let gained = 0;
      const caster = fromUuidSync(card.actorUuid);
      if (o.raises && n && caster) {
        const v = Number(caster.system.powerPoints?.[p.pool]?.value) || 0;
        await changePP(caster,p.pool,n);
        gained = n;
      }
      r.applied = `${n} PP drained${gained ? `, caster +${gained}` : ""}`;
      return;
    }
    case "dispel": {
      const ids = (r.dispel?.ids ?? []).filter((id) => actor.effects.get(id));
      if (ids.length) await endCasts([r.dispel?.key],{onlyActors:new Set([actor.uuid])});
      await sweepRegions(new Set([r.dispel?.key]));
      if (o.raises) await ensureStatus(actor, "distracted");
      r.applied = `${r.dispel?.name ?? "Power"} ended${o.raises ? ", Distracted" : ""}`;
      return;
    }
    case "growthshrink": {
      const d = await growthEffect(card, r, actor);
      if (!d) return;
      await createPowerEffect(card, actor, d);
      r.applied = d.name;
      await applyModEffects(card, actor);
      return;
    }
    case "empathy": {
      const caster = fromUuidSync(card.actorUuid);
      const d = await swpfEffect(card, r, (e) => e.name.includes(o.raises ? "+2" : "+1"));
      if (!d || !caster) return;
      d.name = `${d.name} · ${r.name}`;
      await createPowerEffect(card, caster, d);
      r.applied = effectSummary(d);r.nativeApplied=r.applied;
      return;
    }
    default: return;
  }
  r.applied = outcomeText(card, r, o);
  await applyModEffects(card, actor);
}

/** The pool Drain Power Points takes from: the target's fullest pool. */
function drainPool(actor) {
  const pools = Object.entries(actor.system.powerPoints ?? {}).filter(([, v]) => v && typeof v === "object" && "value" in v);
  pools.sort((a, b) => (Number(b[1].value) || 0) - (Number(a[1].value) || 0));
  return pools[0]?.[0] ?? null;
}

// Extra Arcana: only offer Reflection on an actual successful HUD activation,
// before the original target applies the result. The redirection remains manual.
const reflecting=new Set();
function reflectionTargets(card){
  const p=card?.power;
  if(!p?.activated||p.itemUse||p.godMode||p.creature||p.cantrip||p.weaponArea||!Number.isFinite(p.cost)||p.cost<=0)return [];
  const targets=new Map();
  for(const r of p.recipients??[])if(r.tokenUuid&&r.success&&!r.applied&&!r.roll)targets.set(r.tokenUuid,r.name);
  for(const r of p.targets??[])if(r.tokenUuid)targets.set(r.tokenUuid,r.name);
  if(card.target?.tokenUuid)targets.set(card.target.tokenUuid,card.target.name);
  return [...targets].filter(([uuid])=>{
    const a=fromUuidSync(uuid)?.actor;
    return a&&a.uuid!==card.actorUuid&&reflectionAvailable(a)&&!(p.reflections??[]).some(r=>r.uuid===uuid)&&
      !(p.recipients??[]).some(r=>r.tokenUuid===uuid&&(r.applied||r.roll))&&
      !card.hits?.some(h=>(h.target??card.target)?.tokenUuid===uuid&&h.applied);
  });
}
async function offerReflection(message,uuid,name){
  const k=message.id+":"+uuid;if(reflecting.has(k))return;
  reflecting.add(k);
  const a=fromUuidSync(uuid)?.actor,card=message.getFlag(MODULE_ID,"card");
  if(!a||!reflectionTargets(card).some(([u])=>u===uuid)){reflecting.delete(k);return;}
  const {showPopup,closePopup}=await import("./popups.js");
  const {request}=await import("./turns.js");
  const el=document.createElement("section");el.className="sch-card sch-prompt sch-confirm";
  const cost=card.power.cost;
  el.innerHTML=heading("Reflection",name+" · "+card.itemName,portraitOf(a))+
    resultLine("Power Points",esc(magusPool(a).value+" · cost "+cost))+
    '<footer><button class="sch-btn" data-reflect="yes"'+(magusPool(a).value<cost?' disabled':'')+'>Reflect</button><button class="sch-btn sch-dismiss" data-reflect="no">Decline</button></footer>';
  el.querySelectorAll("[data-reflect]").forEach(b=>b.onclick=async()=>{
    b.disabled=true;
    try{
      const latest=message.getFlag(MODULE_ID,"card");
      await request({power:true,action:"preflect",mid:message.id,rev:latest.revision??0,target:uuid,accept:b.dataset.reflect==="yes"},handlePowerRequest);
      closePopup(el);reflecting.delete(k);
    }catch(e){ui.notifications.warn(e.message);b.disabled=false;}
  });
  showPopup(el);
}
/** The resist popup on a player's client, as the Soak popup: one at a time, the card keeps the state. */
const asking = new Set();
export function installResistPrompt() {
  for (const h of ["createChatMessage", "updateChatMessage"]) Hooks.on(h, (message) => {
    const card = message.getFlag?.(MODULE_ID, "card");
    const rs = card?.power?.recipients;
    if (!rs) return;
    const candidates=reflectionTargets(card);
    const mine=candidates.find(([uuid])=>{const a=fromUuidSync(uuid)?.actor;return (promptUser(a,message)??game.users.activeGM?.id??game.user.id)===game.user.id;});
    if(mine){offerReflection(message,...mine);return;}
    const i = rs.findIndex((r) => r.waiting && r.promptFor === game.user.id&&!candidates.some(([uuid])=>uuid===r.tokenUuid));
    if (i >= 0) openResist(message, i);
  });
}

async function openResist(message, i) {
  const key = message.id + ":" + i;
  if (asking.has(key)) return;
  asking.add(key);
  try {
    const card = message.getFlag(MODULE_ID, "card");
    const r = card.power.recipients[i];
    if(r.manualOpposition){
      if(!game.user.isGM)return;
      const {askRoll}=await import("./rollui.js");
      const answer=await askRoll({title:"Resist "+card.itemName,subtitle:r.name+" · "+card.power.resist,
        img:card.img,body:resultLine("Beat", "<b>"+esc(r.total)+"</b>"),label:"Roll",paid:false,free:false,mid:message.id,
        traitSetup:r.traitSetup??{sides:6,wild:false}});
      if(!answer)return;
      const {request}=await import("./turns.js");
      const rev=message.getFlag(MODULE_ID,"card")?.revision??0;
      await request({power:true,action:"presist",mid:message.id,index:i,flat:answer.flat,traitSetup:answer.traitSetup,rev},handlePowerRequest);
      return;
    }
    const roller = rollerOf(card, r);
    if (!roller?.isOwner) return;
    const { trait, label } = rowTrait(card, r, roller);
    const pen = card.power.kind === "resist" ? resistPen(card.power, r) : 0;
    const body = (card.power.kind === "opposed" ? resultLine("Beat", `<b>${esc(r.total)}</b>`) : resultLine("TN", "<b>4</b>"))
      + (pen ? resultLine("Raise against you", `<b>${esc(signed(pen))}</b>`) : "");
    const { askRoll } = await import("./rollui.js");
    const mods = await previewModifiers(roller, trait, { additionalMods: resistMods(card.power, roller),schContext:{verb:card.power.evade?"evade":"resist-power",power:card.power.swid} });
    const answer = await askRoll({ title: `${card.power.evade?"Evade":"Resist"} ${card.itemName}`, subtitle: `${r.name} · ${label} ${traitDieLabel(roller, trait)}`,
      img: portraitOf(roller), body, mods, label: "Roll", paid: false, free: false, declineLabel:card.power.evade?"Cannot Evade":null, mid: message.id });
    if (!answer) return;
    const { request } = await import("./turns.js");
    const rev = message.getFlag(MODULE_ID, "card")?.revision ?? 0;
    await request({ power: true, action: answer.declined&&card.power.evade?"pwaive":"presist", mid: message.id, index: i, flat: answer.flat, edgeChoices:answer.edgeChoices, rev }, handlePowerRequest);
  } catch (e) { ui.notifications.error(e.message); }
  finally { asking.delete(key); }
}

/** Whether this user sees a resist button: the roller's owner rolls and rerolls, the caster's owner picks for Dispel. */
export function contestButtonVisible(card, act, i) {
  if (game.user.isGM) return true;
  const r = card.power?.recipients?.[i];
  if (!r || r.manualOpposition) return false;
  if (act === "pdispel") return !!fromUuidSync(card.actorUuid)?.isOwner;
  if (act === "pfear") return !!fromUuidSync(r.tokenUuid)?.actor?.isOwner;
  return !!rollerOf(card, r)?.isOwner;
}

/** Client side: the Resist button reopens the popup; the Fear Table button runs SWPF's own Fear dialog. */
export async function powerClientAction(message, act, i) {
  const card = message.getFlag(MODULE_ID, "card");
  const r = card?.power?.recipients?.[i];
  if (!r) return false;
  if (act === "presist") { await openResist(message, i); return true; }
  if(act==="pwaive"){
    const {request}=await import("./turns.js");
    await request({power:true,action:act,mid:message.id,index:i,rev:card.revision??0},handlePowerRequest);
    return true;
  }
  if (act === "pfear") {
    const actor = fromUuidSync(r.tokenUuid)?.actor;
    const dialog = game.swpfCore?.macros?.coreFearDialog;
    if (typeof dialog === "function") await dialog(actor);
    else ui.notifications.warn("SWPF's Fear Table dialog is not available. Roll the Fear Table by hand.");
    return true;
  }
  if (act === "preroll" || act === "preroll-free") {
    if(r.manualOpposition){
      if(!game.user.isGM)return false;
      const {askRoll,flatOf}=await import("./rollui.js");
      const answer=await askRoll({title:card.itemName+" · Reroll",subtitle:r.name+" · "+r.roll.label,img:card.img,body:"",
        initial:flatOf(r.roll),mods:r.roll.mods,paid:false,free:false,label:"Reroll",mid:message.id,traitSetup:r.traitSetup});
      if(!answer)return true;
      const {request}=await import("./turns.js");
      await request({power:true,action:"preroll",mid:message.id,index:i,flat:answer.flat,traitSetup:answer.traitSetup,free:true,rev:card.revision??0},handlePowerRequest);
      return true;
    }
    const roller = rollerOf(card, r);
    const { askRoll, flatOf } = await import("./rollui.js");
    const answer = await askRoll({ inspiration:inspirationContext(roller,card.power.swid==="dispel"?null:r.tokenUuid,message.id+"-resist-"+i,message,"card",card.revision??0),benny: act === "preroll", freeLabel:elvenFreeLabel(roller,!card.power.evade&&r.hostile&&card.power.swid!=="dispel"), title: `${card.itemName} · Reroll`, subtitle: `${r.name} · ${r.roll.label}`,
      img: portraitOf(roller), body: "", initial: flatOf(r.roll), mods: r.roll.mods ?? r.roll.modifiers, mid: message.id });
    if (!answer) return true;
    const { request } = await import("./turns.js");
    await request({ power: true, action: "preroll", mid: message.id, index: i, flat: answer.flat, free: !!answer.free, rev: card.revision ?? 0 }, handlePowerRequest);
    return true;
  }
  return false;
}

// ---------- card rendering ----------

export function powerCaption(card) {
  const p = card.power;
  if (!p || p.turnDamage) return "";
  if(p.weaponArea)return "Area damage";
  if(p.itemUse)return p.itemUse.spent?"Item use · 1 spent":"Item use · not spent";
  if(p.spellstrike)return "Spellstrike · "+p.spent+" PP (already paid)";
  if (p.cantrip) return "Cantrip";
  if (p.godMode) return p.nominalCost!=null?`God Mode · cost ${p.nominalCost} PP (free)`:"God Mode · no PP";
  if (p.creature) return "no PP";
  return `${p.spent} PP${p.shorted ? ` (shorted ${p.shorted})` : ""}`;
}

export function powerLocked(card) {
  const p = card.power;
  return !!p && (p.innate || !!p.deviation || (p.reflections??[]).some(r=>r.accepted) || !!p.backlash?.applied || (p.recipients ?? []).some((r) => r.applied));
}

function effectText(card, r) {
  if(r.applied==="Reflected · resolve manually")return r.applied;
  const p = card.power;
  const raise = r.raise;
  if(r.nativeApplied)return r.nativeApplied;
  if(p.choices?.nativeEffect)return p.choices.nativeEffectName??"Apply effect";
  if(p.kind==="manual-effect"){
    if(p.choices?.spiritualWeapon){const a=p.choices.spiritualWeapon;return "Spiritual Weapon · "+a.trait+" · "+(raise?a.raise:a.success).damage.replace(/@spi/gi,"Spirit");}
    if(p.swid==="light-darkness")return (raise?"Raise":"Success")+" · "+titleCase(p.choices.choice||"light")+" (manual placement)";
    if(p.swid==="soundsilence")return raise?"Raise · complete silence (manual placement)":"Success · Silence (manual placement)";
    if(p.swid==="barrier"){
      const mod=name=>p.mods.some(m=>new RegExp("^"+name+"(?: |$)","i").test(m.name));
      const size=mod("Size")?2:1,hard=(raise?12:10)+(mod("Hardened")?2:0);
      const item=cardPowerItem(card);
      const contact=mod("Deadly")?(nativePowerDamage(item,"Deadly")?.override||"2d6"):mod("Damage")?(nativePowerDamage(item,"Damage")?.override||"2d4"):null;
      return (raise?"Raise":"Success")+" · "+(raise?10:5)*size+"″ × "+size+"″ · Hardness "+hard+(contact?" · Contact "+contact:"")+" (manual)";
    }
    const strong=p.mods.some(m=>/^power$/i.test(m.name));
    return (raise?"Raise":"Success")+" · Strength "+(strong?(raise?"d12+2":"d12"):raise?"d12":"d10")+" (manual)";
  }
  if(p.kind==="summon"){
    if(p.summon?.zombie)return raise?"Raise · +1 Trait die step (manual)":"Success · raise corpse manually";
    return raise?(p.summon?.resilient?"Raise · Resilient (manual)":"Raise · summon manually"):"Success · summon manually";
  }
  switch (p.swid) {
    case "darksight":return p.mods.some(m=>/^greater darksight$/i.test(m.name))?"Ignore illumination and 4 Invisibility penalties":"Ignore "+(raise?6:4)+" illumination penalty points";
    case "farsight":return p.mods.some(m=>/^greater farsight$/i.test(m.name))?"Ignore range penalties":raise?"Halve range penalties":"Farsight (sight range manual)";
    case "soundsilence":return raise?"Complete silence · hearing unavailable":"Silence · hearing Notice −4";
    case "warriors-gift":return r.giftNames?.length?r.giftNames.join(", "):"Choose "+(p.mods.some(m=>/^power$/i.test(m.name))?"2 Combat Edges":"1 Combat Edge")+(raise?" · Improved if available":"");
    case "protection": return raise ? "Protection · Toughness" : "Protection · Armor";
    case "deflection": return raise ? "Deflect melee and ranged attacks" : `Deflect ${p.choices.choice ?? "melee"} attacks`;
    case "boostlower-trait": return `${p.choices.aspect === "lower" ? "Lower" : "Boost"} ${p.choices.traitName ?? "Trait"} ${raise ? "two die types" : "one die type"}`;
    case "arcane-protection": return `Hostile powers ${raise ? -4 : -2}`;
    case "smite": {
      const w = fromUuidSync(r.tokenUuid)?.actor?.items?.get(r.weaponId);
      const greater = p.mods.some((m) => /^greater smite/i.test(m.name));
      return `Damage +${(raise ? 4 : 2) + (greater ? 2 : 0)}${w && !r.weaponName ? " (" + w.name + ")" : ""}`;
    }
    case "healing": return raise ? "Heal 2 Wounds" : "Heal 1 Wound";
    case "entangle": return raise ? "Bound" : "Entangled";
    case "confusion": {
      const greater = p.mods.some((m) => /^greater confusion/i.test(m.name)) ? ", Shaken" : "";
      return (raise ? "Distracted, Vulnerable" : p.choices.choice === "vulnerable" ? "Vulnerable" : "Distracted") + greater;
    }
    case "blind": return raise ? "Blind · Raise" : "Blind";
    case "damage-field": {
      const greater = p.mods.some((m) => /^greater damage field/i.test(m.name));
      const more = p.mods.some((m) => /^damage$/i.test(m.name));
      const item=cardPowerItem(card);
      const action=greater?nativePowerDamage(item,"Greater Damage Field"):more?nativePowerDamage(item,"Damage"):null;
      return "Damage Field "+(action?.override||(greater?"3d6":more?"2d6":item?.system.damage||"2d4"))+(action?.isHeavyWeapon||!action&&greater?" Heavy":"");
    }
    case "relief": return p.choices.choice === "numb" ? `Ignore ${raise ? 2 : 1} penalty` : (raise ? "Remove 2 conditions" : "Remove 1 condition");
    case "fly": return raise?"Fly · Raise":"Fly";
    case "burrow": return raise ? "Burrow at full Pace" : "Burrow at half Pace";
    case "invisibility": return raise ? "Invisibility · Raise" : "Invisibility";
    case "slothspeed": return p.choices.choice === "sloth" ? (raise ? "Sloth: half Pace, moving is an action" : "Sloth: half Pace") : (raise ? "Speed: double Pace, no running penalty" : "Speed: double Pace");
  }
  return raise ? "Raise" : "Success";
}

// These adjustments apply after activation, not to the PP-spending casting result.
function targetDetail(card,r,{area=false}={}) {
  const act=activation(card), p=card.power, base=act.best;
  if(p.deviation&&area)return resultLine(esc(r.name),"In deviated blast · no raise damage");
  const total=Number.isFinite(base)?base+(r.mod||0):null;
  const result=!act.success?(p.weaponArea?"Miss":"Not activated"):total<4?(area?"Miss":"Resisted"):total>=8?"Raise":area?"Hit":"Success";
  const mods=r.modifiers?.length?modRows(r.modifiers):(r.modLabels??[]).map(s=>pair(s,"")).join("");
  return `<details class="sch-rowdetail"><summary class="sch-drow"><span>${area?esc(r.name):"Casting against target"}</span><span>${total!=null?esc(total)+" · ":""}${result}</span></summary><div class="sch-detail">${pair(p.weaponArea?"Attack result":"Casting result",Number.isFinite(base)?base:"Critical Failure")}${mods}${pair("Target-adjusted total",total??"—")}${pair("TN",4)}${!act.success?pair("Outcome",p.weaponArea?"Attack missed":"Power did not activate"):""}</div></details>`;
}
function secondaryDetails(r) {
  return [["Havoc distance",r.hurlEvidence],["PP drained",r.drainEvidence]].filter(([,e])=>e).map(([label,e])=>
    `<details class="sch-rowdetail"><summary class="sch-drow"><span>${label}</span><span>${esc(e.total)}</span></summary><div class="sch-detail">${evidenceRows(e,label)}</div></details>`).join("");
}

export function renderPowerPart(card) {
  const p = card.power;
  if (!p || p.turnDamage) return "";
  const lines = [];
  if(p.weaponArea)lines.push(resultLine("Area",`<span>${(p.targets??[]).length} under the template, ${card.hits.length} hit</span>`));
  else if (p.innate) lines.push(resultLine(p.spellstrike?"Spellstrike · no second roll":p.itemUse?"Item activation":p.godMode?"God Mode · no cast roll or PP":p.creature ? "Innate power" : p.noRoll ? "No arcane roll" : "Mystic Powers", `<b class="sch-success">${p.raiseChosen ? "Raise" : "Success"}</b>`));
  else if (p.cantrip) lines.push(resultLine("Cantrip", `<b class="${p.activated ? "sch-success" : "sch-fail"}">${p.activated ? (p.raise ? "Raise" : "Success") : "Fails"}</b>`));
  else if (!p.activated) lines.push(resultLine("Power", '<b class="sch-fail">Does not activate</b>'));
  else if (p.kind === "damage" && card.target && !card.hits.length) lines.push(resultLine("Power", '<b class="sch-success">Activates, misses</b>'));
  else if (p.area && p.kind === "damage") lines.push(resultLine("Area", `<span>${(p.targets ?? []).length} under the template, ${card.hits.length} hit</span>`));
  else if (p.area && !p.recipients?.length) lines.push(resultLine("Area", `<span>${esc((p.targets ?? []).map((t) => t.name).join(", ") || "no one")}</span>`));
  if(p.godMode&&p.nominalCost!=null)lines.push(resultLine("Power Points",esc("Cost "+p.nominalCost+" · 0 spent")));
  if(p.spellstrike)lines.push(resultLine("Power Points",esc(p.spent+" PP already paid on attack")));
  if(p.targetModifiers?.length && card.target) {
    const act=activation(card);
    lines.push(`<details class="sch-rowdetail"><summary class="sch-drow"><span>Activation / hit</span><span>${Number.isFinite(act.best)?esc(act.best):"Critical Failure"} / ${card.critfail?"Critical Failure":esc(Math.max(...card.dice.filter(d=>!d.discarded).map(d=>d.result)))}</span></summary><div class="sch-detail">${pair("Activation result",Number.isFinite(act.best)?act.best:"Critical Failure")}${modRows(p.targetModifiers)}${pair("Hit TN",card.tnLabel)}</div></details>`);
  }
  if(p.itemUse&&!p.weaponArea)lines.push(resultLine("Item",p.itemUse.spent?"1 dose / charge used":"Not consumed"));
  if(p.weaponArea&&p.itemUse?.spent)lines.push(resultLine("Item","1 charge / item used"));
  if(p.weaponArea&&p.itemUse?.manual)lines.push(resultLine("Item",esc(p.itemUse.manual)));
  if(p.weaponArea&&p.manualEvade)lines.push(resultLine("Evade","Special Evade rule · resolve manually."));
  if(deviationAvailable(card))lines.push(resultLine("Missed area attack",'<button class="sch-btn" data-sch-act="deviate" data-sch-vis="owner">Roll deviation</button>'));
  if(p.weaponArea&&card.critfail&&p.deviationPlan)lines.push(resultLine("Deviation","Critical failure · GM adjudicates landing."));
  if(p.deviation){
    lines.push(resultLine("Deviation",esc(p.deviation.distance+"″ · "+p.deviation.clock+" o’clock")));
    lines.push(`<details class="sch-rowdetail"><summary class="sch-drow"><span>Deviation dice</span><span>${esc(p.deviation.rolled)} × ${esc(p.deviationPlan.multiplier)}</span></summary><div class="sch-detail">${evidenceRows(p.deviation.distanceEvidence)}${evidenceRows(p.deviation.directionEvidence)}${pair("Maximum distance",p.deviationPlan.distance/2+"″")}</div></details>`);
  }
  if(p.weaponArea&&p.followup)lines.push(resultLine("Next turn",esc(p.followup)));
  if (!p.itemUse&&!p.cantrip&&!p.creature&&p.payableCost!=null) lines.push(`<details class="sch-rowdetail"><summary class="sch-drow"><span>Power Points</span><span>${esc(p.spent)} spent</span></summary><div class="sch-detail">${p.summon?pair(p.summon.name+" (base)",p.summon.cost)+(p.summon.extraCost?pair((p.summon.zombie?"Additional Zombies":"Additional Allies")+" ("+(p.summon.count-1)+")",p.summon.extraCost):""):""}${pair("Full cost",p.cost)}${p.mods?.length?p.mods.map(m=>pair(m.name+" (included)",signed(m.cost))).join(""):""}${p.shorted?pair("Shorting",signed(-p.shorted)):""}${p.channelingDiscount?pair("Channeling",signed(-p.channelingDiscount)):""}${!p.activated?pair("Failed activation cost",1):""}${pair("Payable",p.payableCost)}${pair("Spent",p.spent)}</div></details>`);
  if(p.activated&&p.summon?.zombie)lines.push(resultLine("Duration",p.mods.some(m=>/^permanent$/i.test(m.name))?"Permanent · invested PP (manual)":"One hour · manual duration"));
  if(p.swid==="planar-binding"&&card.critfail)lines.push(resultLine("Binding","Creature may appear unbound (GM decision)"));
  if(["soundsilence","light-darkness"].includes(p.swid)&&p.choices?.choice)lines.push(resultLine("Mode",esc(titleCase(p.choices.choice.replaceAll("-"," ")))));
  lines.push(powerModifierTags(p));
  const rows = (p.recipients ?? []).map((r, i) => {
    if (!p.activated) return isContest(p)?contestRow(card,r,i):`<div class="sch-prow"><div class="sch-dmg-target">${esc(r.name)}</div>${["summon","manual-effect"].includes(p.kind)?"":targetDetail(card,r)}</div>`;
    if (isContest(p)) return contestRow(card, r, i);
    const actor = fromUuidSync(r.tokenUuid)?.actor;
    let right = "";
    let below = "";
    if (!r.success) right = `<b class="sch-fail">Resisted</b>`;
    else if (r.applied) right = `<span class="sch-applied" title="${esc(r.applied)}"><i class="fa-solid fa-check"></i></span>`;
    else if(!p.summon?.zombie) {
      // Smite with several readied weapons: the choices under the recipient.
      const ws = p.swid === "smite" && !r.weaponId && !p.choices?.spiritualWeapon ? readied(actor) : [];
      if (ws.length) below = `<div class="sch-pweapons">${ws.map((w) => `<button type="button" class="sch-btn sch-small" data-sch-act="pweapon" data-r="${i}" data-w="${esc(w.id)}">${esc(w.name)}</button>`).join("")}</div>`;
      else right = `<button type="button" class="sch-btn sch-apply" data-sch-act="papply" data-r="${i}" title="${["summon","manual-effect"].includes(p.kind)?"Track duration for":"Apply to"} ${esc(r.name)}"><i class="fa-solid fa-check"></i></button>`;
    }
    // MG: recipient name and effect on separate rows; weapon choices stay side by side below.
    const recipientName = r.weaponName ? `${r.name} · ${r.weaponName}` : r.name;
    return `<div class="sch-prow"><div class="sch-dmg-target">${esc(recipientName)}</div><div class="sch-peffect"><span class="sch-dmg-res ${r.success ? (r.raise ? "sch-raise" : "sch-success") : "sch-fail"}">${esc(r.success ? effectText(card, r) : "")}</span><span class="sch-pright">${right}</span></div>${["summon","manual-effect"].includes(p.kind)?"":targetDetail(card,r)}${below}</div>`;
  }).join("");
  if (rows) lines.push(`<div class="sch-dmg">${rows}</div>`);
  if(p.area&&p.kind==="damage"&&!p.evade) lines.push(...(p.targets??[]).map(r=>targetDetail(card,r,{area:true})));
  const open = isContest(p) ? p.recipients.filter((r) => !r.applied && contestApplies(card, r, rowOutcome(p, r))).length
    : (p.recipients ?? []).filter((r) => !p.summon?.zombie && r.success && !r.applied && (p.swid !== "smite" || r.weaponId || p.choices?.spiritualWeapon)).length;
  if (open > 1&&p.swid!=="warriors-gift") lines.push('<button type="button" class="sch-btn sch-big" data-sch-act="papply-all" data-sch-vis="applyall">Apply to all</button>');
  for(const r of p.reflections??[])if(r.accepted)lines.push(resultLine("Reflection",esc(r.name+" · "+r.cost+" PP · resolve against caster manually")));
  if (p.backlash) {
    const what = p.itemUse?"Fatigue":p.cantrip ? "1 PP, or Fatigue at 0 PP" : "Fatigue, active powers end";
    lines.push(resultLine("Backlash", p.backlash.applied ? `<span class="sch-applied"><i class="fa-solid fa-check"></i> ${esc(p.backlash.applied)}</span>`
      : `<span>${esc(what)}</span><button type="button" class="sch-btn sch-apply" data-sch-act="pbacklash" title="Apply Backlash"><i class="fa-solid fa-check"></i></button>`, "sch-fail"));
  }
  return lines.join("");
}

// ---------- applying (GM side) ----------

function powerFlag(card, extra = {}) {
  const combat = game.combat;
  return { [MODULE_ID]: { power: { caster: card.actorUuid, swid: card.power.swid, item: card.itemId,
    cast: combat ? { round: combat.round, turn: combat.turn } : null, ...lastingFields(card), ...(card.power.swid==="soundsilence"&&card.power.choices?.choice==="silence"?{areaSlot:"silence"}:{}), ...extra } } };
}

function effectData(card, r, name, changes, extra = {}) {
  // origin: the caster's power item (Foundry's convention for "this effect comes from that item").
  const origin = fromUuidSync(card.actorUuid)?.items?.get(card.itemId)?.uuid ?? card.actorUuid;
  const data = { name, img: card.img, origin, flags: powerFlag(card, { hostile:!!r?.hostile,...extra }), disabled: false };
  const list = changes.map((c) => ({ key: c.key, value: c.value, type: c.type ?? "add", phase: "initial", priority: null }));
  if (game.release?.generation < 14) data.changes = list.map((c) => ({ key: c.key, value: c.value, mode: c.type === "override" ? 5 : 2 }));
  else data.system = { changes: list };
  return data;
}

async function trackManualCast(card,r,name){
  const caster=fromUuidSync(card.actorUuid);
  if(!caster||r.applied)return;
  if(!caster.effects.some(e=>{const f=e.getFlag(MODULE_ID,"power");return f?.castId===card.power.castId&&f?.recordSlot;})){
    const d=effectData(card,r,name,[],{recordSlot:"1",recordName:name,name:card.itemName});
    if(CONST.ACTIVE_EFFECT_SHOW_ICON?.NEVER!=null)d.showIcon=CONST.ACTIVE_EFFECT_SHOW_ICON.NEVER;
    await createPowerEffect(card,caster,d);
  }
  r.applied="Duration recorded";
}
async function applySilence(card,r,actor){
  const area=card.power.choices.choice==="silence";
  const d=effectData(card,r,r.raise?"Silence · complete (hearing unavailable)":"Silence · hearing Notice",[{key:"@Skill{Notice}[system.die.modifier]",value:-4}],{silence:true,complete:!!r.raise,...(area?{areaSlot:"silence"}:{})});
  d.system.conditionalEffect=true;await createPowerEffect(card,actor,d);
}
async function applyRecipient(card, r) {
  const p = card.power;
  if (isContest(p)) return applyContest(card, r);
  if(p.kind==="manual-effect"){
    const spiritual=p.choices?.spiritualWeapon;
    if(spiritual){
      const caster=fromUuidSync(card.actorUuid);
      if(!caster||!r.success||r.applied)return;
      const active=caster.effects.some(e=>{const f=e.getFlag(MODULE_ID,"power");return f?.castId===p.castId&&f.spiritualWeapon;});
      if(!active)await createPowerEffect(card,caster,effectData(card,r,"Spiritual Weapon",[],{recordSlot:"1",recordName:"Spiritual Weapon",name:"Spiritual Weapon",spiritualWeapon:{trait:spiritual.trait,...(r.raise?spiritual.raise:spiritual.success)}}));
      r.applied="Spiritual Weapon available in Combat";return;
    }
    if(r.success)await trackManualCast(card,r,r.name);return;
  }
  // A summon has no real target. Apply only registers a duration on the caster.
  // Never create a creature, actor, token, or any of its mechanical effects.
  if(p.kind==="summon"){
    const caster=fromUuidSync(card.actorUuid);
    if(!caster||!r.success||r.applied||!r.summonSlot||p.summon?.zombie)return;
    const existing=caster.effects.find(e=>{const f=e.getFlag(MODULE_ID,"power");return f?.castId===p.castId&&f?.summonSlot===r.summonSlot;});
    if(!existing){
      const d=effectData(card,r,"Summon: "+r.name,[],{summonSlot:r.summonSlot,summonName:r.name,name:card.itemName+" · "+p.summon.name});
      if(CONST.ACTIVE_EFFECT_SHOW_ICON?.NEVER!=null)d.showIcon=CONST.ACTIVE_EFFECT_SHOW_ICON.NEVER;
      await createPowerEffect(card,caster,d);
    }
    r.applied="Duration recorded";
    return;
  }
  const actor = fromUuidSync(r.tokenUuid)?.actor;
  if (!actor || !r.success || r.applied) return;
  if(p.choices?.nativeEffect){const d=await swpfEffect(card,r,e=>e.id===p.choices.nativeEffect);if(!d)return;await createPowerEffect(card,actor,d);r.applied=d.name;await applyModEffects(card,actor);return;}
  const raise = r.raise;
  const create = async d=>{await createPowerEffect(card,actor,d);if(["protection","deflection","blind","fly","invisibility","burrow","slothspeed","damage-field"].includes(p.swid))r.nativeApplied=effectSummary(d);};
  switch (p.swid) {
    case "darksight":{
      const greater=p.mods.some(m=>/^greater darksight$/i.test(m.name));
      await create(effectData(card,r,"Darksight",[],{darksight:greater||raise?6:4,greaterDarksight:greater?1:0}));
      break;
    }
    case "farsight":{
      const greater=p.mods.some(m=>/^greater farsight$/i.test(m.name));
      await create(effectData(card,r,"Farsight",[],{farsight:greater?2:raise?1:0}));
      break;
    }
    case "soundsilence":await applySilence(card,r,actor);break;
    case "warriors-gift":return; // Explicit selection in the common Combat Edge picker.
    case "protection": {
      const key=raise?"system.stats.toughness.value":"system.stats.toughness.armor";
      const d=await swpfEffect(card,r,e=>changeList(e).some(c=>c.key===key));if(!d)return;await create(d);break;
    }
    case "deflection": {
      const both = raise ? ["Melee", "Ranged"] : [p.choices.choice === "ranged" ? "Ranged" : "Melee"];
      const effects=[];for(const k of both){const d=await swpfEffect(card,r,e=>changeList(e).some(c=>c.key===`system.stats.globalMods.targetAttack${k}`));if(!d)return;effects.push(d);}
      const d=effects[0];for(const other of effects.slice(1))changeList(d).push(...changeList(other));d.name=both.length>1?"Deflection · Melee and Ranged":d.name;await create(d);
      break;
    }
    case "boostlower-trait": {
      const [kind, id] = String(p.choices.trait ?? "").split(":");
      const key = kind === "attr" ? `system.attributes.${id}.die.sides` : `@Skill{${id}}[system.die.sides]`;
      const lower = p.choices.aspect === "lower";
      const step = (raise ? 4 : 2) * (lower ? -1 : 1);
      await create(effectData(card, r, `${lower ? "Lower" : "Boost"} ${p.choices.traitName}`, [{ key, value: step }]));
      break;
    }
    case "arcane-protection": {
      const greater = p.mods.some((m) => /^greater arcane protection/i.test(m.name));
      await create(effectData(card, r, "Arcane Protection", [], { arcaneProtection: (raise ? 4 : 2) + (greater ? 2 : 0) }));
      break;
    }
    case "smite": {
      const w = actor.items.get(r.weaponId);
      if (!w) return warn("The selected Smite weapon is no longer available.");
      const greater = p.mods.some((m) => /^greater smite/i.test(m.name));
      // SWADE matches an item by ID or name. IDs keep two identically named weapons separate.
      const changes = [{ key: `@Weapon{${w.id}}[system.actions.dmgMod]`, value: (raise ? 4 : 2) + (greater ? 2 : 0) }];
      if (greater) changes.push({ key: `@Weapon{${w.id}}[system.isHeavyWeapon]`, value: true, type: "override" });
      await create(effectData(card, r, `Smite (${w.name})`, changes, { weaponId: w.id, weaponName: w.name }));
      break;
    }
    case "healing": {
      // SWPF healing: one Wound, two with a raise. An Extra returns to action Shaken (SWPF macro healWounds
      // clears Incapacitated once Wounds are back within the maximum).
      const wounds = Number(actor.system.wounds?.value) || 0;
      const max = Number(actor.system.wounds?.max) || 0;
      const down = actor.statuses?.has("incapacitated");
      if (!actor.isWildcard && down) {
        await removeStatus(actor, "incapacitated");
        await ensureStatus(actor, "shaken");
      } else {
        const left = Math.max(0, wounds - (raise ? 2 : 1));
        await actor.update({ "system.wounds.value": left });
        if (down && left <= max) await removeStatus(actor, "incapacitated");
      }
      break;
    }
    case "entangle": {
      // SWPF Entangle: Damage (+2) 2d4, Deadly (+4) 2d6 at the end of the victim's turn.
      const deadly = p.mods.some((m) => /^deadly/i.test(m.name));
      const dmg = deadly || p.mods.some((m) => /^damage/i.test(m.name))
        ? { formula: nativePowerDamage(cardPowerItem(card),deadly?"Deadly":"Damage")?.override??(deadly?"2d6":"2d4"), caster: card.actorUuid, item: card.itemId, itemData:p.itemUse?.data??null, label: `${card.itemName} · ${deadly ? "Deadly" : "Damage"}` } : null;
      await entangle(actor, raise, dmg);
      break;
    }
    case "damage-field": {
      const greater = p.mods.some((m) => /^greater damage field/i.test(m.name));
      const more = p.mods.some((m) => /^damage$/i.test(m.name));
      const area = p.mods.some((m) => /^area (of )?effect/i.test(m.name));
      const item=cardPowerItem(card);
      const action=greater?nativePowerDamage(item,"Greater Damage Field"):more?nativePowerDamage(item,"Damage"):null;
      const df = { formula: action?.override || (greater ? "3d6" : more ? "2d6" : item?.system.damage||"2d4"), heavy: action?!!action.isHeavyWeapon||!!p.dmgAction?.isHeavyWeapon:greater||!!p.dmgAction?.isHeavyWeapon, ap: Number(p.dmgAction?.ap) || 0, area };
      await create(effectData(card, r, "Damage Field", [], { damageField: df }));
      break;
    }
    case "confusion": {
      const list = raise ? ["distracted", "vulnerable"] : [p.choices.choice === "vulnerable" ? "vulnerable" : "distracted"];
      if (p.mods.some((m) => /^greater confusion/i.test(m.name))) list.push("shaken");
      for (const id of list) await ensureStatus(actor, id);
      break;
    }
    case "blind": {
      // SWPF conditional sight penalty; HUD offers a deselectable chip, shake-off reminder remains.
      const d = await swpfEffect(card,r,e=>raise?/raise|[-−]4/i.test(e.name):!/raise|[-−]4/i.test(e.name));
      if(!d)return;
      d.flags[MODULE_ID].power.blind=Math.abs(Number(changeList(d)[0]?.value)||0);
      d.statuses = ["blind"];
      await create(d);
      break;
    }
    case "relief": {
      if (p.choices.choice === "numb") {
        const n = raise ? 2 : 1;
        const w = Math.min(n, Number(actor.system.wounds?.value) || 0);
        const changes = [];
        if (w) changes.push({ key: "system.wounds.ignored", value: w });
        if (n - w) changes.push({ key: "system.fatigue.ignored", value: n - w });
        await create(effectData(card, r, "Relief (Numb)", changes));
      } else {
        const stunnedMod = p.mods.some((m) => /^stunned/i.test(m.name));
        const order = [...(stunnedMod ? ["stunned"] : []), "shaken", "distracted", "vulnerable"];
        const present = order.filter((s) => actor.statuses?.has(s)).slice(0, raise ? 2 : 1);
        for (const s of present) await removeStatus(actor, s);
        r.removed = present;
      }
      break;
    }
    case "fly": {
      const d = await swpfEffect(card, r, (e) => /raise/i.test(e.name) === !!raise);
      if (!d) return;
      if (swift(p)) for (const c of changeList(d)) if (c.key === "system.pace.fly") c.value = Number(c.value) * 2;
      await create(d);
      break;
    }
    case "burrow": {
      // SWPF has fixed Paces for Pace 6 and 8; the half or full Pace of this recipient is set on SWPF's effect.
      const ground = Number(actor.system.pace?.ground) || 6;
      const d = await swpfEffect(card, r, (e) => /raise/i.test(e.name) === !!raise);
      if (!d) return;
      for (const c of changeList(d)) if (c.key === "system.pace.burrow") c.value = raise ? ground : Math.ceil(ground / 2);
      d.name = `Burrow (Pace ${raise ? ground : Math.ceil(ground / 2)})`;
      await create(d);
      break;
    }
    case "invisibility": {
      const d = await swpfEffect(card, r, (e) => /raise/i.test(e.name) === !!raise);
      if (!d) return;
      await create(d);
      break;
    }
    case "slothspeed": {
      const sloth = p.choices.choice === "sloth";
      const d = await swpfEffect(card, r, (e) => /speed/i.test(e.name));
      if (!d) return;
      if (sloth) {
        // SWPF has no Sloth effect: SWPF's Speed effect at half (round up is the GM's), shaken off with Spirit
        // at the end of each of the target's turns, as Lower Trait.
        for (const c of changeList(d)) if (c.key === "system.pace.ground") c.value = 0.5;
        d.name = raise ? "Sloth (moving is an action)" : "Sloth";
      }
      await create(d);
      break;
    }
    default: return;
  }
  r.applied = effectText(card, r);
  await applyModEffects(card, actor);
}

// ---------- SWPF item effects (0.9.5) ----------

function effectSummary(d){
  const names={"system.stats.toughness.armor":"Armor","system.stats.toughness.value":"Toughness","system.stats.globalMods.targetAttackMelee":"Melee attacks","system.stats.globalMods.targetAttackRanged":"Ranged attacks","system.stats.globalMods.targetAttack":"Attacks","system.stats.globalMods.trait":"Trait","system.pace.fly":"Fly Pace","system.pace.burrow":"Burrow Pace","system.pace.ground":"Pace"};
  const rows=changeList(d).filter(c=>names[c.key]).map(c=>names[c.key]+" "+(c.type==="multiply"?"×":c.type==="override"?"":Number(c.value)>0?"+":"")+c.value);
  const df=d.flags?.[MODULE_ID]?.power?.damageField;if(df)rows.push(df.formula+(df.heavy?" Heavy":""));
  return d.name+(rows.length?" · "+rows.join(", "):"");
}
function changeList(d) {
  return game.release?.generation < 14 ? (d.changes ??= []) : ((d.system ??= {}).changes ??= []);
}
const swift = (p) => (p.mods ?? []).some((m) => /^swift flight/i.test(m.name));

/** The SWPF power item: the caster's own copy, else the one in SWPF Core's powers compendium. */
async function swpfItem(card) {
  const own = cardPowerItem(card);
  if (own?.effects?.size) return own;
  const pack = game.packs.get("swpf-core-rules.swpf-powers");
  if (!pack) return own;
  const index = await pack.getIndex({ fields: ["system.swid"] });
  const hit = index.find((x) => x.system?.swid === card.power.swid);
  return hit ? pack.getDocument(hit._id) : own;
}

/**
 * Copy one of SWPF's effects for this power (pick chooses which) as a recipient effect: the module's power flag and
 * origin, enabled, no transfer, no duration of its own (the caster's marker carries the Duration).
 */
async function swpfEffect(card, r, pick) {
  const item = await swpfItem(card);
  const src = item?.effects?.find?.(pick) ?? [...(item?.effects ?? [])].find(pick);
  if (!src) {
    ui.notifications.warn(`${card.itemName}: SWPF's effect for this result was not found. Apply it by hand.`);
    return null;
  }
  const d = src.toObject();
  delete d._id;
  const base = effectData(card, r, d.name, []);
  return { ...d, name: d.name, img: card.img || d.img, origin: base.origin, flags: foundry.utils.mergeObject(d.flags ?? {}, base.flags),
    disabled: false, transfer: false, duration: {}, start: undefined };
}

/** Growth/Shrink: SWPF's effect for the number of steps; Shrink stops at Size −2 and Strength d4 (SWPF text). */
async function growthEffect(card, r, actor) {
  const p = card.power;
  const shrink = p.choices.choice === "shrink";
  const size = Number(actor.system.stats?.size) || 0;
  const steps = shrink ? Math.min(p.choices.size ?? 1, Math.max(0, size + 2)) : (p.choices.size ?? 1);
  if (!steps) { ui.notifications.warn(`${r.name} is already Size −2 or smaller.`); return null; }
  const d = await swpfEffect(card, r, (e) => /^shrink/i.test(e.name) === shrink &&
    (game.release?.generation < 14 ? e.changes : e.system?.changes ?? []).some((c) => c.key === "system.stats.size" && Math.abs(Number(c.value)) === steps));
  if (!d) return null;
  const list = changeList(d);
  const keepStrength = shrink && (p.mods ?? []).some((m) => /^power$/i.test(m.name));
  const sides = Number(actor.system.attributes?.strength?.die?.sides) || 4;
  for (let i = list.length - 1; i >= 0; i--) {
    if (list[i].key !== "system.attributes.strength.die.sides" || !shrink) continue;
    const v = keepStrength ? 0 : -Math.min(2 * steps, Math.max(0, sides - 4));
    if (v) list[i].value = v; else list.splice(i, 1);
  }
  // Power (+2): Strength and Toughness stay as they were.
  if (keepStrength) list.push({ key: "system.stats.toughness.value", value: steps, type: "add", phase: "initial", priority: null });
  d.name = `${shrink ? "Shrink −" : "Growth +"}${steps} Size`;
  return d;
}

/** Create a recipient effect: reminders for shake-offs and Damage Field (SWADE expiry, turnfx.js), then the marker. */
async function createPowerEffect(card, actor, d) {
  const other=existingExternalPower(actor,d);
  if(other)throw Error(`The native effect "${other.name}" is already active. End that effect before applying the Action Bar cast to the same target.`);
  const at = bearerAt(actor);
  if (at && (d.flags?.[MODULE_ID]?.power?.shake || d.flags?.[MODULE_ID]?.power?.damageField)) {
    d.statuses = [REMIND, ...(d.statuses ?? [])];
    Object.assign(d, turnDuration(1, "turnEnd", at));
  }
  if (d.start === undefined) delete d.start;
  await actor.createEmbeddedDocuments("ActiveEffect", [d]);
  await ensureMarker(card);
}

// ---------- common Power Modifiers on the target (0.9.5) ----------

/** SWPF Power Modifiers with an effect SWADE can carry. Glow's Illumination part stays with the GM. */
const MOD_FX = {
  Hinder: [{ key: "system.pace.ground", value: -2 }],
  Hurry: [{ key: "system.pace.ground", value: 2 }],
  Glow: [{ key: "@Skill{Stealth}[system.die.modifier]", value: -2 }],
  Shroud: [{ key: "system.stats.globalMods.targetAttack", value: -1 }, { key: "@Skill{Stealth}[system.die.modifier]", value: 1 }],
};

/** Whether the cast power is Instant (Sloth, Lower Trait and the rest). */
export function isInstant(card) {
  const p = card.power;
  if (p.swid === "boostlower-trait") return p.choices?.aspect === "lower";
  if (p.swid === "slothspeed") return p.choices?.choice === "sloth";
  if(p.swid==="soundsilence")return ["sound","sound-test"].includes(p.choices?.choice);
  const item = cardPowerItem(card);
  return /^\s*instant/i.test(String(item?.system?.duration ?? ""));
}

/**
 * SWPF Power Modifiers: "last for the Duration of the spell, or until the end of the target's next turn in the case
 * of Instant powers." Non-Instant: an effect of the cast (ends with it, Maintain extends it). Instant: a SWADE
 * one-round duration at the target's turn end (two when it is the target's own turn now), in combat only.
 * Hinder and Hurry are not cumulative: a newer one replaces the older.
 */
export async function applyModEffects(card, actor) {
  const p = card.power;
  if (!actor || !p) return;
  const names = (p.mods ?? []).map((m) => m.name).filter((n) => MOD_FX[n]);
  if (!names.length) return;
  const instant = isInstant(card);
  const at = instant ? bearerAt(actor) : null;
  if (instant && !at) return;
  const old = actor.effects.filter((e) => names.some((n) => e.getFlag?.(MODULE_ID, "modfx") === n ||
    (["Hinder", "Hurry"].includes(n) && ["Hinder", "Hurry"].includes(e.getFlag?.(MODULE_ID, "modfx"))))).map((e) => e.id);
  if (old.length) await actor.deleteEmbeddedDocuments("ActiveEffect", old,{schEnding:true});
  const own = game.combat?.combatant?.id === at?.combatant;
  const list = names.map((n) => {
    const d = effectData(card, { tokenUuid: actor.uuid }, `${n} (${card.itemName})`, MOD_FX[n]);
    if (instant) {
      d.flags = { [MODULE_ID]: { modfx: n } };
      Object.assign(d, turnDuration(own ? 2 : 1, "turnEnd", at));
    } else d.flags[MODULE_ID].modfx = n;
    return d;
  });
  await actor.createEmbeddedDocuments("ActiveEffect", list);
  if (!instant) await ensureMarker(card);
}

/**
 * SWPF Entangled carries Distracted, Bound Distracted and Vulnerable (as the Grapple maneuver applies them). Bound
 * replaces Entangled; an existing Bound stays.
 */
async function entangle(actor, bound, dmg = null) {
  const had = actor.effects.find((x) => x.statuses?.has("bound") || x.statuses?.has("entangled"));
  await entangleStatus(actor, bound, dmg);
  if (!dmg) return;
  // An Entangled/Bound status already there (or kept when Bound stays) gets the damage reminder added.
  const e = actor.effects.find((x) => x.statuses?.has("bound") || x.statuses?.has("entangled"));
  if (!e || e.getFlag(MODULE_ID, "entangleDamage")) return;
  const at = bearerAt(actor);
  const upd = { [`flags.${MODULE_ID}.entangleDamage`]: dmg };
  if (at && e === had) Object.assign(upd, { statuses: [REMIND, ...e.statuses], ...turnDuration(1, "turnEnd", at) });
  await e.update(upd);
}

async function entangleStatus(actor,bound,dmg=null){
  await applyEntangled(actor,bound,{configure:effect=>{
    const at=dmg&&bearerAt(actor);
    if(dmg)foundry.utils.setProperty(effect,`flags.${MODULE_ID}.entangleDamage`,dmg);
    if(at){effect.statuses=[REMIND,...effect.statuses];Object.assign(effect,turnDuration(1,"turnEnd",at));}
  }});
}

/** Backlash (SWPF Activation): a level of Fatigue and every active power of the caster ends. */
async function applyBacklash(card) {
  const p = card.power;
  const actor = fromUuidSync(card.actorUuid);
  if (!actor || !p.backlash || p.backlash.applied) return;
  const fatigue = async () => {
    const v = (Number(actor.system.fatigue?.value) || 0) + 1;
    await actor.update({ "system.fatigue.value": v });
    if (v > (Number(actor.system.fatigue?.max) || 2)) await ensureStatus(actor, "incapacitated");
  };
  if(p.itemUse){await fatigue();p.backlash.applied="Fatigue";return;}
  if (p.cantrip) {
    // SWPF Cantrips: lose 1 PP, or Fatigue with no PP.
    const pool = Number(actor.system.powerPoints?.[p.pool]?.value) || 0;
    if (pool > 0) { await changePP(actor,p.pool,-1); p.backlash.applied = "1 PP lost"; }
    else { await fatigue(); p.backlash.applied = "Fatigue"; }
    return;
  }
  await fatigue();
  const ended = await endCasts(runningCasts(actor).map((g) => g.key));
  p.backlash.applied = `Fatigue${ended ? `, ${ended} power${ended === 1 ? "" : "s"} ended` : ""}`;
}


/** Card requests for powers, run by the GM: Apply, Apply all, Backlash, Smite weapon. */
export async function handlePowerRequest(req, user) {
  if (!game.user.isGM) return;
  if (req.action === "parea") {
    const msg = game.messages.get(req.mid);
    const card = msg?.getFlag(MODULE_ID, "card");
    if (!card?.power || !req.geom || !canvas?.scene?.createEmbeddedDocuments) return;
    const region = regionData(req.geom, `${card.itemName} (${card.actorName})`, game.combat?.started ? game.combat : null);
    // A lasting area cast keeps its Region until the power ends (0.8.0).
    if (card.power.castId) region.flags[MODULE_ID].cast = card.power.castId;
    await canvas.scene.createEmbeddedDocuments("Region", [region]);
    return;
  }
  const { saveCard } = await import("./card.js");
  const message = game.messages.get(req.mid);
  const original = message?.getFlag(MODULE_ID, "card");
  if (!original?.power || (original.revision ?? 0) !== req.rev) {if(req.action==="preflect")throw Error("The power card changed. Reopen Reflection.");return;}
  const card = foundry.utils.deepClone(original);
  const caster = fromUuidSync(card.actorUuid);
  const owns = (a) => !!a && (user.isGM || a.testUserPermission(user, "OWNER"));
  const r = card.power.recipients?.[req.index];
  const mayApply = (rec) => owns(caster) || owns(fromUuidSync(rec?.tokenUuid)?.actor);
  if(req.action==="deviate"){
    if(!owns(caster)||!deviationAvailable(card))return;
    await resolveDeviation(card,message,user);
    await saveCard(message,card);
    return;
  }
  if(req.action==="preflect"){
    const candidate=reflectionTargets(card).find(([uuid])=>uuid===req.target),a=fromUuidSync(req.target)?.actor;
    if(!candidate||!owns(a))throw Error("Reflection is no longer available.");
    if(req.accept){
      await reflectPower(a,card.power.cost,card.itemName);
      for(const row of card.power.recipients??[])if(row.tokenUuid===req.target){row.applied="Reflected · resolve manually";row.waiting=false;row.promptFor=null;}
      for(const h of card.hits??[])if((h.target??card.target)?.tokenUuid===req.target&&!h.applied)h.applied="Reflected";
    }
    (card.power.reflections??=[]).push({uuid:req.target,name:candidate[1],accepted:!!req.accept,cost:req.accept?card.power.cost:0});
    await saveCard(message,card);
    return;
  }

  if(req.action==="pgift"&&card.power.swid==="warriors-gift"&&r&&owns(caster)){
    const {grantWarriorsGift}=await import("./edge-abilities.js");
    const gift=await grantWarriorsGift(card,r,req.edges,req.weapons);
    try{
      await createPowerEffect(card,gift.actor,effectData(card,r,"Warrior's Gift · "+gift.names.join(", "),gift.changes,{giftItems:gift.items}));
    }catch(e){await gift.actor.deleteEmbeddedDocuments("Item",gift.items);throw e;}
    r.giftNames=gift.names;r.applied=gift.names.join(", ");
    await applyModEffects(card,gift.actor);
  }else if (req.action === "papply" && r && mayApply(r)) await applyRecipient(card, r);
  else if (req.action === "papply-all" && (user.isGM || (game.settings.get(MODULE_ID, "playersApplyAll") && owns(caster)))) {
    for (const rec of card.power.recipients) if (rec.success && !rec.applied) await applyRecipient(card, rec);
  } else if (req.action === "pbacklash" && owns(caster)) await applyBacklash(card);
  // MG: a choice made on the card is the Apply (Smite's weapon); no second click.
  else if (req.action === "pweapon" && r && mayApply(r) && !r.applied && !card.power.choices?.spiritualWeapon) { r.weaponId = req.weapon; await applyRecipient(card, r); }
  else if (isContest(card.power) && !handleContest(req, card, r, owns, caster, user)) return;
  else if (isContest(card.power)) {
    await contestStep(req, card, r, message);
  } else return;
  if (isContest(card.power)) await finishRows(card, message);
  await saveCard(message, card);
}

/** Who may ask for which resist step. */
function handleContest(req, card, r, owns, caster, user) {
  const p = card.power;
  if (req.action === "presolve") return owns(caster) && p.activated;
  if (!r) return false;
  if(r.manualOpposition){
    if(!user.isGM)return false;
    if(req.action==="presist")return needsRoll(p,r)||(r.waiting&&r.success&&!r.roll);
    if(req.action==="preroll")return !!r.roll&&!rowLocked(card,req.index)&&(!r.roll.crit||game.settings.get("swade","dumbLuck"));
    return false;
  }
  const roller = rollerOf(card, r);
  if (req.action === "presist"||req.action==="pwaive"&&p.evade) return (needsRoll(p,r)||r.waiting&&r.success&&!r.roll&&!r.waived)&&!rowLocked(card,req.index)?owns(roller):false;
  if (req.action === "preroll") return !!r.roll && (!p.evade||r.success) && !rowLocked(card, req.index) && owns(roller);
  if (req.action === "pdispel") return p.swid === "dispel" && !r.dispel && r.success && owns(caster);
  return false;
}

async function contestStep(req, card, r, message) {
  const p = card.power;
  if (req.action === "presolve") return resolveRows(card, message);
  if(req.action==="pwaive"&&p.evade){r.waived=true;r.waiting=false;r.promptFor=null;return;}
  if (req.action === "presist") return rollRow(card, req.index, message, req.flat || 0,req.edgeChoices,req.traitSetup);
  if (req.action === "preroll") { if(r.manualOpposition)return rollRow(card,req.index,message,req.flat||0,{},req.traitSetup); r.roll = await reroll(rollerOf(card, r), r.roll, message, req.flat, !!req.free); return; }
  if (req.action === "pdispel") {
    const g = dispelChoices(r).find((x) => x.key === req.key);
    if (!g) return;
    r.dispel = { ...g, trait: dispelTrait(g) };
    return resolveRows(card, message);
  }
}

/** Spend a Benny to regain 5 Power Points (SWPF Recharging: a free action). */
export async function rechargePP(actor, item, key) {
  const p=item?(magusPower(actor,item)?magusPool(actor):ppPool(actor,item)):rechargePools(actor).find(p=>p.key===key);
  if(!p||p.max<=0||key!=null&&p.key!==key)return;
  return rechargePool(actor,p.key,recallAmount(actor,item,p.key));
}
