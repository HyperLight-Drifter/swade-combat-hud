import {spendBennyFor as payBenny} from "./resources.js";
import {nativeRuleChange} from "./native-data.js";
import {leadershipBonus} from "./leadership.js";
import {inspirationContext,inspirationAvailable} from "./inspiration.js";
import {bindEdgeChoices,popupEdgeChoices} from "./edge-mods.js";
import {hasEdge} from "./swade.js";
// SWADE 6.0.4 SwadeActiveEffect.expire routes to the first owner.
// Use that dispatch so turn changes never create a second recovery roll.
import {rollTrait,previewModifiers} from "./swade.js";
import {modeData} from "./card.js";
import {record,reroll} from "./checks.js";
import {payer} from "./wounds.js";
import {ensureStatus,markDefeated} from "./status.js";
import {request} from "./turns.js";
import {showPopup,closePopup} from "./popups.js";
import {resultLine,cardHtml,modChips} from "./view.js";
import {heading,summary,bennyIcon,adjustment,flatOf,askRoll} from "./rollui.js";
import {esc} from "./extras.js";
import {portraitOf} from "./view.js";

const kinds={
  shaken:["Unshake","spirit","unShakeBonus","removeShaken"],
  stunned:["Stunned recovery","vigor","unStunBonus","removeStunned"],
  "bleeding-out":["Bleeding Out","vigor",null,"bleedOut"]
};
const live=e=>e.parent?.effects.get(e.id)===e && !e.disabled;
const level=r=>r.crit||r.total<4?0:r.total<8?1:2;

function outcome(id,n) {
  if(id==="shaken") return n?"Recovered":"Still Shaken";
  if(id==="stunned") return n?"Recovered · Vulnerable until the end of "+(n===2?"this turn":"next turn"):"Still Stunned";
  return ["Death","Still Bleeding Out","Stabilized"][n];
}

// Resolves {flat, free} (free: a free reroll), or null to accept the result.
function choose(effect,body,unshake,flat,canFree,canPay,mods,r) {
  const inspiration=inspirationContext(effect.parent,null,r.inspirationId);
  return new Promise(resolve=>{
    const el=document.createElement("section");
    el.className="sch-card sch-prompt sch-recovery";
    el.setAttribute("role","dialog");
    el.setAttribute("aria-label",kinds[effect.statusId][0]);
    // MG: the Modifier control on every reroll popup, Unshake too, so a Free reroll can be adjusted.
    el.innerHTML=body+modChips(mods);
    adjustment(el,flat);
    const gm=payer(effect.parent)===game.user?" (GM)":"";
    el.insertAdjacentHTML("beforeend","<footer>"+(canFree?'<button class="sch-btn" data-free title="A reroll an ability grants: no Benny spent, no Benny bonuses">Free reroll</button>':"")+
      (canPay?`<button class="sch-btn" data-pay>${bennyIcon()}${unshake?"Remove Shaken":"Reroll"}${gm}</button>`:"")+
      `<button class="sch-btn" data-keep>${unshake?"Remain Shaken":"Accept"}</button></footer>`);
    function finish(answer) {
      Hooks.off("deleteActiveEffect",onDelete);
      closePopup(el);
      resolve(answer);
    }
    const onDelete=Hooks.on("deleteActiveEffect",e=>{if(e===effect) finish(null);});
    const pay=el.querySelector("[data-pay]");
    if(pay) pay.onclick=()=>finish({flat:el.flat??0,free:false});
    const free=el.querySelector("[data-free]");
    if(free) free.onclick=async()=>{
      if(!inspirationAvailable(inspiration))return finish({flat:el.flat??flat??0,free:true});
      const answer=await askRoll({title:kinds[effect.statusId][0],subtitle:effect.parent.name,img:portraitOf(effect.parent),
        body:summary(r,{caption:r.label}),initial:el.flat??flat??0,mods,paid:false,free:true,benny:false,inspiration});
      if(answer)finish(answer);
    };
    el.querySelector("[data-keep]").onclick=()=>finish(null);
    showPopup(el);
  });
}

// Defeat changes the tracker too. Authorize the owner against the live
// bleeding effect, never an arbitrary actor id supplied by a client.
export async function finishBleeding(req,user) {
  const e=await fromUuid(req.bleedingEffect);
  if(!game.user.isGM||e?.statusId!=="bleeding-out"||!live(e)||
     !(user.isGM||e.parent.testUserPermission(user,"OWNER"))) throw Error("Bleeding Out is no longer available.");
  await markDefeated(e.parent);
}

async function vulnerable(actor,n) {
  // SWPF Stunned. SWADE's bundled Vulnerable ends with Stunned.
  const data=foundry.utils.deepClone(game.swade.util.getStatusEffectDataById("vulnerable"));
  data.duration={units:"rounds",value:n===2?1:2,expiry:"turnEnd"};
  const old=actor.effects.get(data._id);
  if(!old) return ensureStatus(actor,data);
  // Never shorten a separate, longer Vulnerable effect.
  if(old.duration?.units==="rounds" && old.duration.expiry==="turnEnd" &&
      old.updateDuration().remaining<data.duration.value) {
    await old.update({"duration.value":data.duration.value,start:old.constructor.getEffectStart()});
  }
}

// MG 2026-12-20: the popup comes first with a Roll button (as SWADE's own Shaken dialog); nothing rolls by itself.
// Shaken also offers a Benny straight away (SWPF: a Benny removes Shaken at any time).
function begin(effect,title,label,canPay,mods) {
  return new Promise(resolve=>{
    const a=effect.parent;
    const el=document.createElement("section");
    el.className="sch-card sch-prompt sch-recovery";
    el.setAttribute("role","dialog");
    el.setAttribute("aria-label",title);
    const gm=payer(a)===game.user?" (GM)":"";
    el.innerHTML=heading(title,a.name,portraitOf(a),effect.img)+modChips(mods);
    bindEdgeChoices(el);
    adjustment(el,0);
    el.insertAdjacentHTML("beforeend",`<footer><button class="sch-btn" data-roll>Roll ${esc(label)}</button>`+
      (canPay?`<button class="sch-btn" data-pay>${bennyIcon()}Remove Shaken${gm}</button>`:"")+`</footer>`);
    const finish=answer=>{Hooks.off("deleteActiveEffect",onDelete);closePopup(el);resolve(answer);};
    const onDelete=Hooks.on("deleteActiveEffect",e=>{if(e===effect) finish(null);});
    el.querySelector("[data-roll]").onclick=()=>{begin.flat=el.flat??0;begin.edgeChoices=popupEdgeChoices(el);finish("roll");};
    const pay=el.querySelector("[data-pay]");
    if(pay) pay.onclick=()=>finish("benny");
    showPopup(el);
  });
}
async function recover(effect) {
  const a=effect.parent,id=effect.statusId;
  if(!live(effect)) return;
  const [title,key,bonus]=kinds[id];
  const attribute=a.system.attributes[key];
  const nativeReflex=bonus&&nativeRuleChange(a,"combat-reflexes",`system.attributes.${key}.${bonus}`);
  const value=bonus?(Number(attribute[bonus])||0)+(hasEdge(a,"combat-reflexes")&&!nativeReflex?2:0):attribute.bleedOut?.modifier;
  const ignoreWounds=!bonus&&(!!attribute.bleedOut?.ignoreWounds||hasEdge(a,"hard-to-kill"));
  const command=bonus&&!nativeRuleChange(a,"command",`system.attributes.${key}.${bonus}`)?leadershipBonus(a,"command"):null;
  const baseMods=[{label:title,value},...(command?[command]:[])];
  const preview=await previewModifiers(a,key,{additionalMods:baseMods,ignoreWounds});
  if(command)for(const m of preview)if(m.label===command.label){m.edgeKey="leadership:command";m.defaultOn=true;}
  const first=await begin(effect,title,key==="spirit"?"Spirit":"Vigor",id==="shaken"&&!!payer(a),preview);
  if(!first||!live(effect)) return;
  if(first==="benny") {
    const source=payer(a);
    if(source && await payBenny(a)) {
      await effect.delete();
      await ChatMessage.implementation.create({...modeData(),speaker:ChatMessage.implementation.getSpeaker({actor:a,token:a.token}),
        content:cardHtml(heading(title,a.name,portraitOf(a),effect.img)+resultLine("<b>Recovered · Benny spent</b>"))});
      return;
    }
  }
  const mode=modeData();
  const mods=baseMods.filter(m=>m!==command||begin.edgeChoices?.["leadership:command"]!==false);
  if(begin.flat) mods.push({label:"Modifier",value:begin.flat});
  const result=await rollTrait(a,key,{title,flavour:title,additionalMods:mods,ignoreWounds,schEdges:begin.edgeChoices});
  if(!result||!live(effect)) return;
  const label=key==="spirit"?"Spirit":"Vigor";
  let r=await record(a,label,result.roll,result.modifiers,mode);
  const head=heading(title,a.name,portraitOf(a),effect.img);
  const body=text=>head+summary(r,{caption:label})+resultLine(`<b>${esc(text)}</b>`);
  const unshake=id==="shaken";
  let spent=false;
  // Same as every other roll: the popup offers a Benny (when there is one) and a free reroll, also at 0 Bennies.
  while(live(effect)&&level(r)<(unshake?1:2)) {
    const canFree=!r.crit||game.settings.get("swade","dumbLuck");
    const canPay=!!payer(a)&&(unshake||canFree);
    if(!canFree&&!canPay) break;
    const answer=await choose(effect,body(outcome(id,level(r))),unshake,flatOf(r),canFree,canPay,r.mods??r.modifiers,r);
    if(!answer||!live(effect)) break;
    const {flat,free}=answer;
    if(free) {
      const next=await reroll(a,r,mode,flat,true);
      if(next===r) break;
      r=next;
      continue;
    }
    const source=payer(a);
    if(!source) break;
    if(unshake) {
      spent=await payBenny(a);
      if(spent) break;
    } else {
      const next=await reroll(a,r,mode,flat);
      if(next===r) break;
      r=next;
    }
  }
  if(!live(effect)) return;
  const n=level(r);
  let text=spent?"Recovered · Benny spent":outcome(id,n);
  if(id==="bleeding-out"&&!n) {
    try {
      if(game.user.isGM) await markDefeated(a);
      else await request({bleedingEffect:effect.uuid},finishBleeding);
    } catch(err) {
      text="Failed · GM must check defeat";
      ui.notifications.error(err.message);
    }
  } else if(spent||n>0&&(id!=="bleeding-out"||n===2)) {
    if(id==="stunned") await vulnerable(a,n);
    await effect.delete();
  } else await effect.resetDuration();
  await ChatMessage.implementation.create({...mode,speaker:ChatMessage.implementation.getSpeaker({actor:a,token:a.token}),
    content:cardHtml(body(text)),sound:CONFIG.sounds.dice});
}

const running=new WeakMap();
let queue=Promise.resolve();
export function installRecovery() {
  const callbacks=game.swade.effectCallbacks;
  for(const [id,config] of Object.entries(kinds)) {
    const original=callbacks.get(id);
    // Leave another module's replacement intact.
    if(original?.name!==config[3]) continue;
    // expire() dispatches on statuses.first(). toggleActiveEffect can append
    // "stunned" after its companion "vulnerable" on the stock effect.
    if(id==="stunned") Hooks.on("preCreateActiveEffect",e=>{
      if(e.id==="stunned000000000" && e.statusId==="vulnerable" && e.statuses.has(id))
        e.updateSource({statuses:[id,...[...e.statuses].filter(s=>s!==id)]});
    });
    callbacks.set(id,e=>{
      if(!e.parent?.system?.attributes?.[config[1]]||e.parent.type==="vehicle") return original(e);
      if(running.has(e)) return running.get(e);
      const job=queue.then(()=>recover(e)).catch(err=>{
        console.error("SWADE Action Bar",err);
        ui.notifications.error(config[0]+" · "+err.message);
      }).finally(()=>running.delete(e));
      running.set(e,job);
      queue=job;
      return job;
    });
  }
}
