// Shared HTML primitives. Raw body/heading markup is produced by trusted
// renderers; labels and data attributes are escaped once here.
export const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
export function chip(attr,value,text,on=false,small="",{disabled=false,extraClass="",title=null}={}) {
  return `<button type="button" class="sch-chip${extraClass?" "+extraClass:""}${on?" on":""}" data-${attr}="${esc(value)}"${disabled?" disabled":""}${title!=null?' title="'+esc(title)+'"':""}>${esc(text)}${small?`<small>${esc(small)}</small>`:""}</button>`;
}
export function row(label,body,{bodyClass="sch-chips",rawLabel=false}={}) {
  return body?`<div class="sch-row"><div class="sch-rl">${rawLabel?label:esc(label)}</div><div class="${bodyClass}">${body}</div></div>`:"";
}
export function panel(heading,rows,{headingHtml=null}={}) {
  return `<section class="sch-half sch-right sch-rows">${headingHtml??`<div class="sch-heading">${heading}</div>`}<div class="sch-rowlist">${Array.isArray(rows)?rows.join(""):rows}</div></section>`;
}

// Hardness uses the same row/chip primitives as other Action Bar choices.
const MATERIAL_HARDNESS=[[4,"Rope"],[6,"Bow"],[8,"Polearm / thin wood"],[10,"Shield / sword / thick wood"],[12,"Iron lock / shackles"]];
export function hardnessControls(preset=null,custom="") {
  return row("Hardness",`<input data-object-hardness type="text" inputmode="numeric" placeholder="Custom" value="${esc(custom)}" aria-label="Custom object Hardness" title="Enter custom Hardness, or select a material. Leave both blank for damage only.">`+
    MATERIAL_HARDNESS.map(([n,name])=>chip("hardness",n,name+" "+n,preset===n)).join(""));
}
