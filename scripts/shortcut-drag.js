// Shortcuts are a HUD-local pointer gesture, not a native HTML drag operation.
// The bar itself is stable even when Foundry document updates replace its children.
const THRESHOLD=6;
const block=ev=>{
  ev.preventDefault();
  ev.stopImmediatePropagation();
};
export function installShortcutDrag(root,{candidate,valid,drop}) {
  let drag=null,ghost=null,highlight=null,suppressClick=false;
  const sourceAt=target=>target?.closest?.("[data-sch-shortcut-source]");
  const clearHighlight=()=>{highlight?.classList.remove("sch-drop");highlight=null;};
  const cancel=()=>{
    if(!drag)return;
    const {pointerId,active}=drag;
    drag=null;
    clearHighlight();
    ghost?.remove();ghost=null;
    if(active){
      document.body.classList.remove("sch-shortcut-dragging");
      if(root.hasPointerCapture?.(pointerId)){
        try{root.releasePointerCapture(pointerId);}catch{/* Pointer may already have ended. */}
      }
      // The browser may still emit a click for a completed/cancelled drag.
      // Keep blocking it until the next real pointerdown, not a fixed timeout.
      suppressClick=true;
    }
  };
  const slotAt=ev=>{
    const slot=document.elementFromPoint(ev.clientX,ev.clientY)?.closest("[data-shortcut]");
    return slot&&root.contains(slot)&&!slot.disabled?slot:null;
  };
  const begin=()=>{
    drag.active=true;
    suppressClick=true;
    // Capture only after movement: a stationary press must remain a normal click.
    try{root.setPointerCapture(drag.pointerId);}catch{/* Window listeners still handle the gesture. */}
    document.body.classList.add("sch-shortcut-dragging");
    ghost=document.createElement("div");
    ghost.className="sch-shortcut-ghost";
    ghost.setAttribute("aria-hidden","true");
    const {img,icon,label,id}=drag.data.entry;
    if(img){
      const image=document.createElement("img");image.src=img;image.alt="";image.draggable=false;ghost.appendChild(image);
    }else if(icon){
      const glyph=document.createElement("i");glyph.className=icon;ghost.appendChild(glyph);
    }
    const caption=document.createElement("span");caption.textContent=label||id;ghost.appendChild(caption);
    document.body.appendChild(ghost);
  };
  window.addEventListener("pointerdown",ev=>{
    if(!ev.isPrimary||ev.button!==0)return;
    cancel();suppressClick=false;
    const source=sourceAt(ev.target);
    if(!source||!root.contains(source)||source.disabled)return;
    // The single-power heading also contains the usual modifier buttons.
    // Pressing a counter is not a request to drag the whole power.
    const control=ev.target.closest("button,input,select,textarea,a");
    if(control&&control!==source)return;
    const data=candidate(source);
    if(!data||!valid(data))return;
    drag={data,pointerId:ev.pointerId,x:ev.clientX,y:ev.clientY,active:false};
  },true);
  window.addEventListener("pointermove",ev=>{
    if(!drag||ev.pointerId!==drag.pointerId)return;
    if(!(ev.buttons&1)||!valid(drag.data)){cancel();return;}
    if(!drag.active){
      if(Math.hypot(ev.clientX-drag.x,ev.clientY-drag.y)<THRESHOLD)return;
      begin();
    }
    block(ev);
    ghost.style.left=(ev.clientX+12)+"px";
    ghost.style.top=(ev.clientY+12)+"px";
    const slot=slotAt(ev);
    if(slot!==highlight){clearHighlight();highlight=slot;highlight?.classList.add("sch-drop");}
  },{capture:true,passive:false});
  window.addEventListener("pointerup",ev=>{
    if(!drag||ev.pointerId!==drag.pointerId||ev.button!==0)return;
    if(!drag.active){cancel();return;}
    block(ev);
    const data=drag.data,slot=valid(data)?slotAt(ev):null;
    const index=slot?Number(slot.dataset.shortcut):null;
    cancel();
    if(index!==null)drop(data,index);
  },true);
  window.addEventListener("pointercancel",ev=>{if(ev.pointerId===drag?.pointerId)cancel();},true);
  root.addEventListener("lostpointercapture",ev=>{if(ev.target===root&&ev.pointerId===drag?.pointerId)cancel();});
  window.addEventListener("blur",()=>cancel());
  window.addEventListener("keydown",ev=>{
    if(ev.key==="Escape"&&drag?.active){block(ev);cancel();}
  },true);
  // Capture before the HUD's canvas-click listener. Dragging over the map
  // must not target a token, cast a power, or start a Foundry canvas gesture.
  for(const type of ["click","dblclick","mouseup"]){
    window.addEventListener(type,ev=>{
      if(suppressClick&&(type==="mouseup"?ev.button===0:ev.detail>0))block(ev);
    },true);
  }
  // Suppress an image's built-in browser drag as well.
  window.addEventListener("dragstart",ev=>{if(sourceAt(ev.target)&&root.contains(ev.target))block(ev);},true);
  return {cancel};
}
