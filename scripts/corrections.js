// Explicit GM adjustments, on the existing HUD controls. They never roll or spend resources.
import {MODULE_ID} from "./config.js";
import {esc,signed} from "./extras.js";
import {showPopup,closePopup} from "./popups.js";
import {heading,cardHtml,resultLine,portraitOf} from "./view.js";
import {modeData} from "./card.js";

export async function correctionLog(actor,title,detail){
  return ChatMessage.implementation.create({...modeData(),speaker:ChatMessage.implementation.getSpeaker({actor,token:actor.token}),
    content:cardHtml(heading(title+" · Correction",actor.name,portraitOf(actor)),resultLine(esc(detail)))});
}
export function correctionPopup(actor,title,body,apply,label="Apply"){
  if(!game.user.isGM)return;
  const el=document.createElement("section");el.className="sch-card sch-prompt sch-confirm";
  el.setAttribute("role","dialog");
  el.innerHTML=heading(title,actor.name,portraitOf(actor))+body+
    `<footer><button class="sch-btn" data-confirm>${esc(label)}</button><button class="sch-btn sch-dismiss">Cancel</button></footer>`;
  el.querySelector(".sch-dismiss").onclick=()=>closePopup(el);
  el.querySelector("[data-confirm]").onclick=async()=>{
    const b=el.querySelector("[data-confirm]");b.disabled=true;
    try{await apply(el);closePopup(el);globalThis.swadeActionBar?.render();}
    catch(error){ui.notifications.warn(error.message);b.disabled=false;}
  };
  showPopup(el,{front:true});return el;
}
export function openSupportCorrection(actor,id){
  const entry=actor.getFlag(MODULE_ID,"support")?.[id];
  if(!entry||!game.user.isGM)return;
  correctionPopup(actor,"Support · "+entry.key,`<div class="sch-row"><label>Bonus <input type="number" min="-2" max="2" step="1" value="${entry.value}" data-value></label><span>0 removes it</span></div>`,async el=>{
    const current=actor.getFlag(MODULE_ID,"support")?.[id];
    if(!current)throw Error("This bonus was already used. Grant a manual Support result instead.");
    const value=Number(el.querySelector("[data-value]").value);
    if(![-2,-1,0,1,2].includes(value))throw Error("Choose a bonus between −2 and +2.");
    if(value)await actor.setFlag(MODULE_ID,"support."+id,{...current,value});else await actor.unsetFlag(MODULE_ID,"support."+id);
    await correctionLog(actor,"Support",current.key+": "+signed(current.value)+" → "+(value?signed(value):"removed"));
  });
}
