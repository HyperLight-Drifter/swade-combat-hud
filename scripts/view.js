// One card model for every roll: chat cards (attack, check, recovery, interrupt) and popups.
// A card is: heading, roll blocks (dice up front, details on click), result lines, notes.
import {esc,signed} from "./extras.js";

export function bennyIcon() {
  const img=game.settings.get("swade","bennyImage3DFront") || "systems/swade/assets/benny/benny-chip-front.png";
  return '<img src="'+esc(img)+'" alt="1 Benny">';
}
/** The token image for an actor (its own token, a token on this scene, then the prototype), else the portrait. */
export function portraitOf(actor) {
  return actor?.token?.texture?.src || actor?.getActiveTokens?.()[0]?.document?.texture?.src || actor?.prototypeToken?.texture?.src || actor?.img || "";
}

export function portrait(doc) {
  return doc?.texture?.src || doc?.actor?.img || "";
}

/** Portrait, title (+ action, + description that opens on click), subtitle, item or verb icon. */
export function heading(title,subtitle,img,icon,{action="",description=""}={}) {
  const name=esc(title)+(action?` <span class="sch-action">${esc(action)}</span>`:"");
  const titleHtml=description?`<a class="sch-name sch-toggle" data-sch-toggle="desc">${name}</a>`:`<strong class="sch-name">${name}</strong>`;
  return `<header class="sch-head sch-prompt-head">${img?`<img class="sch-portrait" alt="" src="${esc(img)}">`:""}<div class="sch-title">${titleHtml}<div class="sch-trait">${esc(subtitle)}</div></div>${icon?`<img class="sch-itemimg" alt="" src="${esc(icon)}">`:""}</header>`+
    (description?`<div class="sch-desc sch-collapsed" data-sch-part="desc">${description}</div>`:"");
}

export function faces(list,sides) {
  return (list??[]).map(f=>`<span class="sch-face${sides&&f===sides?" sch-ace":""}${f===1?" sch-one":""}">${esc(f)}</span>`).join("");
}
export const pair=(label,value,extra="")=>`<div class="sch-drow ${extra}"><span>${esc(label)}</span><span>${esc(value)}</span></div>`;
const pairHtml=(label,html,extra="")=>`<div class="sch-drow ${extra}"><span>${esc(label)}</span><span>${html}</span></div>`;
// Keep the stored SWADE labels and formula intact; only change how raise damage is presented.
function rollLabel(label) {
  const native=game.i18n?.localize?.("SWADE.BonusDamage");
  return label==="Bonus Damage"||label==="SWADE.BonusDamage"||(label!=null&&label===native) ? "Raise Bonus Damage":label;
}
function displayFormula(formula) {
  return String(formula??"").replace(/\[([^\]]+)\]/g,(_,label)=>"["+rollLabel(label)+"]");
}
const bareFormula=value=>String(value??"").replace(/\[[^\]]*\]/g,"").replace(/\s+/g,"").replace(/^\+/,"").replace(/^d(?=\d)/i,"1d").toLowerCase();
function representedDiceTerms(e) {
  // New evidence identifies direct die terms. Older stored rolls can be recognized by
  // a simple dice formula and their matching labelled die total. Compound terms are never hidden.
  const dice=[...(e?.dice??[])];
  return (e?.terms??[]).filter(t=>{
    if(t.isDie===false||t.isDie==null&&!/^\d*d\d+(?:x\d*)?$/i.test(bareFormula(t.formula)))return false;
    const i=dice.findIndex(d=>d.label===t.label&&Number(d.total)===Number(t.value));
    if(i<0)return false;
    dice.splice(i,1);
    return true;
  });
}
export function modRows(mods,evidence=null) {
  const represented=representedDiceTerms(evidence);
  return (mods??[]).filter(m=>{
    if(m.evidence||Number.isFinite(Number(m.value)))return true;
    const i=represented.findIndex(t=>t.label===m.label&&bareFormula(t.formula)===bareFormula(m.value)&&t.operator!=="-");
    if(i<0)return true;
    represented.splice(i,1);
    return false;
  }).map(m=>pair(rollLabel(m.label||"Modifier"),Number.isFinite(Number(m.value))&&m.value!==""?signed(Number(m.value)):m.value)
    +(m.evidence?evidenceRows(m.evidence,m.label):"")).join("");
}
function faceEvidence(d) {
  return d.results?.length ? d.results.map(f => f.discarded
    ? `<s class="sch-dropped" title="Not kept">${faces([f.value],d.sides)}</s>`
    : faces([f.value],d.sides)).join("") : faces(d.faces,d.sides);
}
export function evidenceRows(e, label="Die", mods=[]) {
  if(!e) return "";
  const shown=new Set(representedDiceTerms(e));
  const flat=[...mods];
  const remaining=(e.terms??[]).filter(t=>{
    if(shown.has(t))return false;
    const i=flat.findIndex(m=>m.label===t.label&&Number.isFinite(Number(m.value))&&Number(m.value)===(t.operator==="-"?-t.value:t.value));
    if(i<0)return true;
    flat.splice(i,1);
    return false;
  });
  return pair("Formula",displayFormula(e.formula))+ (e.dice??[]).map(d=>pairHtml(rollLabel(d.label||label)+(d.sides?" d"+d.sides:""),
    faceEvidence(d)+(d.total!=null?` <small>= ${esc(d.total)}</small>`:""),d.discarded?"sch-dropped":"")).join("")
    +remaining.map(t=>pair(rollLabel(t.label), (t.operator==="-"?"−":t.operator==="+"?"+":t.operator+" ")+t.value)).join("")
    +pair("Roll total",e.total);
}
export function detailRoll(r,label="Die",{history=true}={}) {
  const raw=r.evidence?evidenceRows(r.evidence,label,r.mods??r.modifiers??[]):(r.parts??r.dice??[]).map(d=>pairHtml((d.wild?"Wild":rollLabel(d.label||label))+(d.sides?" d"+d.sides:""),
    d.faces?.length?faceEvidence(d):esc(d.die??d.result),d.discarded?"sch-dropped":"")).join("");
  const past=r.history??r.earlier??[];
  const oldTotals=past.slice(0,Math.max(0,past.length-(r.pastRolls??[]).filter(x=>String(x.label??"").startsWith("Not kept")).length));
  const legacy=history&&oldTotals.length?pair("Earlier totals",oldTotals.join(" · "),"sch-dropped"):"";
  const retained=r.evidence&&r.dice?.length?r.dice.map((d,i)=>pair(d.wild?"Wild die total":(label||"Trait")+" die "+(i+1)+" total",d.result,d.discarded?"sch-dropped":"")).join(""):"";
  return raw+modRows(r.mods??r.modifiers,r.evidence)+retained+(r.confirm!=null?pair("Critical Failure check d6",r.confirm):"")
    +(r.extras??[]).map(x=>pair(rollLabel(x.label),x.total)+evidenceRows(x.evidence,x.label)).join("")
    +(!r.evidence&&r.formula?pair("Formula",displayFormula(r.formula)):"")
    +(r.extras?.length?pair("Combined total",r.total):"")
    +(r.apEvidence?(r.apEvidence.mods?.length||r.apEvidence.base!==(r.ap??0)?pair("Base AP",r.apEvidence.base)+modRows(r.apEvidence.mods)+pair("Total AP",r.ap??0):r.ap?pair("AP",r.ap):""):r.ap?pair("AP",r.ap):"")
    +(r.heavy?pair("Heavy Weapon","Yes"):"")
    +(r.formulaNote?pair(r.formulaNote.label,r.formulaNote.value):"")
    +(r.assignments??[]).map(a=>pair(a.target?.name??"Ground",a.result+" vs "+a.tnLabel)+pair("Attack die",a.base??"")+modRows(a.mods)).join("")
    +(r.targets??[]).map(t=>pair(t.name,t.result)+modRows(t.modifiers)).join("")
    +legacy+(history?pastRollDetails(r.pastRolls):"");
}
export function pastRollDetails(list,caption="Not kept") {
  return (list??[]).map(r=>`<details class="sch-rowdetail sch-dropped"><summary class="sch-drow"><span>${esc(r.label??caption)}</span><span>${esc(r.total??r.dice?.filter(d=>!d.discarded).map(d=>d.result).join(", ")??"")}${r.crit||r.critfail?" · Critical Failure":""}</span></summary><div class="sch-detail">${detailRoll(r,r.label??"Die")}${r.tnLabel||r.tn!=null?pair("TN",r.tnLabel??r.tn):""}${r.versus?pair("Toughness",r.versus.toughness)+pair("Armor",r.versus.armor)+pair("Effective Toughness",r.versus.effT)+pair("Outcome",r.versus.text)+(r.versus.hardyBlocked?pair("Hardy","Prevents additional Wound"):"")+(r.versus.doubleShaken?pair("Already Shaken","+1 Wound"):"")+(r.versus.capped?pair("Wound Cap",4):""):""}</div></details>`).join("");
}

/** Chips for the modifiers that already apply to a roll (the flat "Modifier" has its own control). */
export function modChips(mods) {
  const list=(mods??[]).filter(m=>m&&m.label!=="Modifier"&&m.value!==0&&m.value!==""&&m.value!=null);
  if(!list.length) return "";
  const v=m=>Number.isFinite(Number(m.value))?signed(Number(m.value)):String(m.value);
  return `<div class="sch-modchips" aria-label="Modifiers that apply">${list.map(m=>m.edgeKey&&m.defaultOn!==undefined?`<button type="button" class="sch-chip sch-contextual${m.defaultOn?" on":""}" data-edge-choice="${esc(m.edgeKey)}">${esc(m.label)} <b>${esc(v(m))}</b></button>`:`<span class="sch-modchip">${esc(m.label||"Modifier")} <b>${esc(v(m))}</b></span>`).join("")}</div>`;
}

/** Result class and icon of one kept die against the TN (Better Rolls 2's colours and icons). */
export function dieResult(d, card) {
  if (card.multi && !d.discarded && !card.critfail) return { cls:"",icon:"",text:"Attack die" };
  if (d.discarded) return { cls: "sch-dropped", icon: "", text: "dropped" };
  if (card.critfail) return { cls: "sch-fail", icon: "fa-solid fa-skull", text: "Critical Failure" };
  const diff = d.result - card.tn;
  if (d.result >= (card.raiseAt ?? card.tn+4)) {
    const raises = 1+Math.floor((d.result-(card.raiseAt ?? card.tn+4))/4);
    return { cls: "sch-raise", icon: "fa-solid fa-check-double", text: raises > 1 ? `${raises} raises` : "Raise" };
  }
  if (diff >= 0) return { cls: "sch-success", icon: "fa-solid fa-check", text: card.target ? "Hit" : "Success" };
  return { cls: "sch-fail", icon: diff <= -4 ? "fa-solid fa-angles-down" : "fa-solid fa-xmark", text: card.target ? "Miss" : "Failure" };
}

export function diceHtml(card) {
  return card.dice.map((d) => {
    const r = dieResult(d, card);
    return `<div class="sch-die ${r.cls}" title="${esc(r.text)}"><b>${esc(d.result)}</b>${r.icon ? `<i class="${r.icon}"></i>` : "<i></i>"}<small>${d.wild ? "Wild" : ""}</small></div>`;
  }).join("");
}

/**
 * A roll block: caption and dice up front, the reroll button(s) beside them, details on click.
 * r: {dice, mods|modifiers, crit|critfail, confirm, history} or a damage record {parts, total, modifiers}.
 */
export function summary(r,{label="",tn=4,raiseAt=tn+4,caption="",button="",neutral=false,crit=r.crit??r.critfail,
  tnLabel="",target=false,extra=""}={}) {
  const damage=!!r.parts;
  const dice=damage?[{result:r.total}]:r.dice??[];
  const cells=diceHtml({dice,tn,raiseAt,critfail:crit,multi:neutral,target});
  const sides=dice.find(d=>!d.wild)?.sides;
  const title=[caption, sides && !/\bd\d+/i.test(caption) ? "d"+sides : "", crit?"Critical failure":""].filter(Boolean).join(" · ");
  const detail=detailRoll(r,label||r.label||"Die")+(neutral?"":pair("TN",tnLabel||tn))+extra;
  return `<div class="sch-rollbox sch-unified"><details><summary><span class="sch-caption">${esc(title)}</span><div class="sch-dice">${cells}</div></summary><div class="sch-detail">${detail}</div></details>${button}</div>`;
}

/** The Free reroll button, then the Benny reroll button (MG: free first). freeAttrs: the free button's data attributes. */
export function rerollPair(bennyHtml,freeAttrs,small=false) {
  return `<span class="sch-rr"><button type="button" class="sch-free${small?" sch-small":""}" ${freeAttrs} title="Free reroll: no Benny spent"><i class="fa-solid fa-rotate-right"></i></button>${bennyHtml}</span>`;
}

/** A result line: label left, value (or a button) right. html values are trusted markup. */
export function resultLine(label,html="",cls="") {
  return `<div class="sch-drow sch-result ${cls}"><span>${label}</span>${html}</div>`;
}
export function notes(list) {
  const items=list.filter(Boolean);
  return items.length?`<div class="sch-notes">${items.map(esc).join(" · ")}</div>`:"";
}
export function cardHtml(...parts) {
  return `<div class="sch-card">${parts.join("")}</div>`;
}
