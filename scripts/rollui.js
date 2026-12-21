import {nativeRuleModifier,rawRollMods} from "./native-data.js";
import {inspirationButtons,inspirationAvailable,useInspiration} from "./inspiration.js";
import {bindEdgeChoices,popupEdgeChoices} from "./edge-mods.js";
import {hasEdge} from "./swade.js";
// Roll popups: the reroll dialog and the flat modifier control. Card markup lives in view.js.
import {esc,signed} from "./extras.js";
import {showPopup,closePopup} from "./popups.js";
import {bennyIcon,heading,modChips} from "./view.js";
export {bennyIcon,portrait,heading,summary,diceHtml,dieResult,modChips} from "./view.js";

export function flatOf(r) {
  return (r?.modifiers??r?.mods??[]).reduce((n,m)=>m.label==="Modifier"&&Number.isFinite(Number(m.value))?n+Number(m.value):n,0);
}
export function validFlat(value) {
  if(!Number.isSafeInteger(value)) throw Error("The modifier must be a whole number.");
  return value;
}
// SWADE rerolls clone the original terms. Append only the change, following
// TraitRoll.applyReroll's resetFormula path, and keep a single displayed value.
export function setFlat(roll,record,value) {
  const delta=validFlat(value)-flatOf(record);
  if(!delta) return;
  const {OperatorTerm,NumericTerm}=foundry.dice.terms;
  roll.terms.push(new OperatorTerm({operator:delta<0?"-":"+"}),
    new NumericTerm({number:Math.abs(delta),options:{flavor:"Modifier"}}));
  const mods=rawRollMods(roll,record.mods??record.modifiers??[]).filter(m=>m.label!=="Modifier");
  if(value) mods.push({label:"Modifier",value});
  roll.modifiers=mods;
  roll.resetFormula();
}

export function adjustment(el,initial=0) {
  const box=document.createElement("div");
  box.className="sch-adjust";
  box.innerHTML='<span>Modifier</span><button type="button" aria-label="Subtract one">−</button><button type="button" title="Reset to zero"></button><button type="button" aria-label="Add one">+</button>';
  const [minus,number,plus]=box.querySelectorAll("button");
  const set=n=>{el.flat=n;number.textContent=signed(n);};
  set(initial);
  minus.onclick=()=>set(el.flat-1);
  plus.onclick=()=>set(el.flat+1);
  number.onclick=()=>set(0);
  box.addEventListener("wheel",e=>{
    e.preventDefault();e.stopPropagation();set(el.flat-Math.sign(e.deltaY));
  },{passive:false});
  el.append(box);
}

/**
 * Prepare a reroll as SWADE's chat buttons do. Benny: Benny-only bonuses (Elan, bennyDamage) are added.
 * Free: no Benny, and those bonuses are taken out again if the kept roll carried them.
 */
export function prepareReroll(roll,actor,free,kind="bennyTrait") {
  const previousMode=roll.rerollMode;
  const native=actor?.system?.stats?.globalMods?.[kind]??[];
  const known=new Set(native.map(m=>m.label));
  if(kind==="bennyDamage")known.add("No Mercy");
  const mods=rawRollMods(roll);
  const tagged=mods.filter(m=>m.schBennyKind===kind);
  const terms=roll.terms;
  const removed=new Set();
  function removeTerm(index){
    if(index<1||!(terms[index-1] instanceof foundry.dice.terms.OperatorTerm))return false;
    terms.splice(index-1,2);return true;
  }
  // Old chat cards have no source tags. Only remove the last contribution
  // with a Benny label, and only if the previous roll was actually paid.
  const legacy=!tagged.length&&roll.options?.schRerollPaid===undefined&&previousMode==="benny";
  for(const entry of [...tagged].reverse()){
    let i=terms.findLastIndex(t=>t.options?.schBennyKey===entry.schBennyKey);
    if(i<0)i=terms.findLastIndex(t=>t.options?.flavor===entry.label);
    if(i>=0)removeTerm(i);
    removed.add(entry);
  }
  if(legacy)for(const label of known){
    const entry=mods.findLast(m=>m.label===label);
    const i=terms.findLastIndex(t=>t.options?.flavor===label);
    if(entry&&i>=0&&removeTerm(i))removed.add(entry);
  }
  roll.modifiers=mods.filter(m=>!removed.has(m));
  roll.rerollMode=free?"free":"benny";
  roll.options.schRerollPaid=!free;
  if(!free){
    const list=native.filter(m=>!m.ignore);
    if(kind==="bennyDamage"&&hasEdge(actor,"no-mercy")&&!nativeRuleModifier(actor,"no-mercy",native))
      list.push({label:"No Mercy",value:2,ruleId:"no-mercy"});
    for(const [index,m] of list.entries()){
      // SWADE's method uses display label identity. A unique temporary label
      // lets it append each distinct source; restore the real label immediately.
      const key=kind+":"+(m.effectID??m.ruleId??"native")+":"+index;
      const marker="sch-benny-"+key;
      const copy={...m,label:marker,schBennyKind:kind,schBennyKey:key};
      const before=roll.terms.length;
      roll.applyReroll?.({system:{stats:{globalMods:{[kind]:[copy]}}}});
      if(roll.terms.length>before){
        for(const term of roll.terms.slice(before)){
          if(term.options?.flavor===marker){term.options.flavor=m.label;term.options.schBennyKind=kind;term.options.schBennyKey=key;}
        }
        roll.modifiers=rawRollMods(roll).map(x=>x.label===marker?{...copy,label:m.label}:x);
      }
    }
  }
  roll.resetFormula?.();
  return roll;
}

let pending;
/** The reroll popup. Resolves {flat, free} (free: a free reroll, no Benny) or null when cancelled. */
/** mods: the modifiers that already apply (the roll being rerolled, or a preview), shown as chips. */
export function askRoll({title,subtitle,img,icon,body,initial=0,label="Reroll",paid=true,free=paid,benny=true,mid,mods,inspiration=null,cancelLabel="Cancel",freeMenu=false,freeLabel="Free reroll",traitSetup=null,declineLabel=null}) {
  if(pending?.spending)return Promise.resolve(null);
  pending?.cancel();
  return new Promise(resolve=>{
    const el=document.createElement("section");
    pending=el;
    el.className="sch-card sch-prompt sch-confirm";
    el.setAttribute("role","dialog");
    el.setAttribute("aria-label",title);
    el.dataset.message=mid;
    el.innerHTML=heading(title,subtitle,img,icon)+(body??"")+modChips(mods);
    bindEdgeChoices(el);
    // Shared optional setup for an actorless Trait roll, on the ordinary
    // centred roll popup. No compendium or temporary actor needed.
    const manual=traitSetup?{sides:traitSetup.sides??6,wild:!!traitSetup.wild}:null;
    if(manual){
      const setup=document.createElement("div");
      setup.className="sch-adjust sch-modchips";
      setup.innerHTML='<span>Trait die</span>'+[4,6,8,10,12].map(n=>'<button type="button" class="sch-chip" data-manual-die="'+n+'">d'+n+'</button>').join("")+'<button type="button" class="sch-chip" data-manual-wild>Wild d6</button>';
      const draw=()=>{setup.querySelectorAll("[data-manual-die]").forEach(b=>b.classList.toggle("on",Number(b.dataset.manualDie)===manual.sides));setup.querySelector("[data-manual-wild]").classList.toggle("on",manual.wild);};
      setup.querySelectorAll("[data-manual-die]").forEach(b=>b.onclick=()=>{manual.sides=Number(b.dataset.manualDie);draw();});
      setup.querySelector("[data-manual-wild]").onclick=()=>{manual.wild=!manual.wild;draw();};
      draw();el.append(setup);
    }
    adjustment(el,initial);
    const footer=document.createElement("footer");
    const freeButton=()=>`<button class="sch-btn" data-free title="A reroll an ability grants: no Benny spent, no Benny bonuses">${esc(freeLabel)}</button>`;
    function drawFooter(freeOnly=false){
      footer.innerHTML=(free?freeButton():"")+
        (free&&(!benny||freeOnly)?inspirationButtons(inspiration):"")+
        (declineLabel&&!freeOnly?`<button class="sch-btn" data-decline>${esc(declineLabel)}</button>`:"")+
        (benny&&!freeOnly?`<button class="sch-btn" data-confirm>${paid?bennyIcon():""}${esc(label)}</button>`:"")+
        `<button class="sch-btn sch-dismiss">${esc(freeOnly?"Back":cancelLabel)}</button>`;
      const decline=footer.querySelector("[data-decline]");
      if(decline)decline.onclick=()=>done({declined:true});
      const confirm=footer.querySelector("[data-confirm]");
      if(confirm)confirm.onclick=()=>done({flat:el.flat,free:false,edgeChoices:popupEdgeChoices(el),...(manual?{traitSetup:manual}:{})});
      const freeBtn=footer.querySelector("[data-free]");
      if(freeBtn)freeBtn.onclick=()=>{
        if(freeMenu&&benny&&!freeOnly&&inspirationAvailable(inspiration))return drawFooter(true);
        done({flat:el.flat,free:true,edgeChoices:popupEdgeChoices(el)});
      };
      footer.querySelectorAll("[data-inspiration]").forEach(b=>b.onclick=async()=>{
        el.spending=true;el.querySelectorAll("button").forEach(x=>x.disabled=true);
        try{await useInspiration(inspiration,b.dataset.inspiration);done({flat:el.flat,free:true,edgeChoices:popupEdgeChoices(el)});}
        catch(e){ui.notifications.warn(e.message);el.spending=false;el.querySelectorAll("button").forEach(x=>x.disabled=false);}
      });
      footer.querySelector(".sch-dismiss").onclick=freeOnly?()=>drawFooter(false):el.cancel;
    }
    el.append(footer);
    function done(value) {
      window.removeEventListener("keydown",key,true);
      closePopup(el);
      pending=null;
      resolve(value);
    }
    function key(e) {
      if(e.key==="Escape"){e.stopImmediatePropagation();e.preventDefault();if(!el.spending)done(null);}
    }
    el.cancel=()=>{if(!el.spending)done(null);};
    drawFooter();
    window.addEventListener("keydown",key,true);
    showPopup(el,{front:true});
  });
}
