import {row as renderRow,panel as renderPanel,hardnessControls} from "./components.js";
import {enchantBane,magusMapHint,spellstrikeEligible,magusPower,trueMagus} from "./magus.js";
import {shortcutSlots,shortcutFromSelection,putShortcut,sameSelection,shortcutRemovalClick} from "./shortcuts.js";
import {installShortcutDrag} from "./shortcut-drag.js";
import {nativeChoice} from "./native-actions.js";
import {itemPowerMode,resolveItemPower,itemPowerDoc} from "./item-powers.js";
import {openSupportCorrection} from "./corrections.js";
import {leadershipBonus} from "./leadership.js";
import {visionPenalty,illuminationMod} from "./ancestries.js";
import {tacticianRequest,tacticianCards} from "./tactician.js";
import { choiceChips, toggleChoice } from "./edge-mods.js";
import { hasInventory, hasAbilities, abilityPanel, abilityBadge, targetedAbility, abilityAllowsSelf, loadAbility, performAbility, resetEncounterAbility, resetNativeEncounter, chooseAbilityAction, openAbilityCorrection } from "./edge-abilities.js";
import { checkRows, checkBadge, isCheck, performCheck, supportChip, counters } from "./checks.js";
import { enraged, supportFor, convAvailable } from "./extras.js";
import { ensureStatus, removeStatus } from "./status.js";
import { assign, modes, perTarget, retained, startMulti, finishSweep } from "./multi.js";
import { turnOptions, turnCommand } from "./turns.js";
// The action bar: left half = actions, right half = rows for the chosen action.
import { ATTACK_ROWS, CHIPS, MODULE_ID, VERBS, COMBAT_MANEUVERS, normalizeDisarm } from "./config.js";
import {
  activeChips, currentActor, currentToken, isLocked, memoryFor,
  resetAction, runningValue, state, toggleChip, chooseHardnessPreset, editHardness, preselectRan, consumeRan, preselectBlind, preselectZones, sightTrait,
} from "./state.js";
import { actionTraitName, additionalActions, getTrait, readiedWeapons, rollClass, traitLabel, rollEvidence, show3d } from "./swade.js";
import { placePopups } from "./popups.js";
import { heading, summary, cardHtml } from "./view.js";
import { itemOf, improvisedItems, spiritualWeapons, isSpiritualWeapon } from "./improvised.js";
import { buildAttackContext, performAttack, postDamageOnly } from "./attack.js";
import { signed, sumMods, resolveObjectHardness } from "./rules.js";
import { chipMod } from "./config.js";
import { boardEl, canvasPoint } from "./input.js";
import { activePanel, endFromBar, endOnActor, openCastCorrection } from "./lasting.js";
import { areaOf, areaTargets, castPower, castAreaItem, powerBadge, powerItems, powerPanel, powerFollowups, rechargePP, rechargePools, recipientCost, targetlessPower, settlePower, shapeOf, toggleMod, setupItemPower } from "./powers.js";
import { clearPreview, covers, drawPreview, nativeTemplateArea, SHAPES } from "./templates.js";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/** "@str+d8" -> "Str+d8" */
function prettyDamage(f) {
  return String(f ?? "").replace(/@(\w{3})/g, (_, a) => a[0].toUpperCase() + a.slice(1));
}

function selectedMode(mode) {
  const selected = state.multiMode;
  return selected && selected.kind === mode.kind && selected.key === mode.key && selected.count === mode.count;
}

export class ActionBar {
  constructor() {
    this.el = null;
    this.badge = null;
    this.input = null; // set by main.js
  }

  get loaded() {
    return state.mode === "loaded";
  }

  get stateMode() {
    return state.mode;
  }

  get distributing() { return !!this.pool; }

  #modes(actor,item) {
    return state.breakThings?[]:modes(buildAttackContext({actor, token:this.token, item, actionKey:"formula", damageKey:state.damageKey, chips:[]}));
  }

  #configure(ctx) {
    ctx.disarm=!!state.disarm;
    if(state.breakThings){
      ctx.breakThings=true;
      ctx.objectHardness=resolveObjectHardness(state.hardnessCustom,state.hardnessPreset);
      for(const id of [...ctx.chips])if(["called","itemscale","cover"].includes(CHIPS[id]?.row)||["touch","drop","nonlethal"].includes(id))ctx.chips.delete(id);
    }
    ctx.edgeChoices={...state.edgeChoices};
    ctx.flat=state.flat;
    ctx.flatDamage=state.flatDamage;
    ctx.support=supportFor(ctx.actor,ctx.trait,state.skipSupport);
    return ctx;
  }

  #weapon(actor,item,disarm=!!state.disarm) {
    const {breakThings,hardnessPreset,hardnessCustom}=state;
    resetAction();
    Object.assign(state,{verb:"attack",actorUuid:actor.uuid,itemId:item.id,mode:"loaded",disarm,breakThings,hardnessPreset,hardnessCustom});
    if(disarm) state.chips.add("limb");
    preselectRan(actor);
    this.#defaults(actor,item);
    preselectBlind(actor, true);
    preselectZones(actor, this.token);
  }

  #power(actor) {
    return state.magicPower?itemPowerDoc(actor,state.magicPower):state.powerId ? actor?.items?.get(state.powerId) ?? null : null;
  }

  /** The loaded power when it uses a template. */
  #areaPower() {
    if (state.mode !== "loaded" || state.pdamage || state.disarm || state.breakThings) return null;
    const item = state.verb==="attack"?itemOf(this.actor,state.itemId):state.magicPower||state.verb==="power"?this.#power(this.actor):state.verb==="inventory"?nativeChoice(this.actor,state.abilityId,state.abilityChoice).item:null;
    if(state.verb==="inventory"&&!state.magicPower&&!["trait","damage"].includes(nativeChoice(this.actor,state.abilityId,state.abilityChoice).action?.type))return null;
    return item && shapeOf(item) ? item : null;
  }

  /** Redraw the template at the pinned spot, else at the pointer, and target everyone under it. */
  #aimArea(point = null) {
    const item = this.#areaPower();
    if (!item) { clearPreview(); return; }
    const anchor = areaOf(item).anchor;
    const at = anchor === "self" ? null : (state.pin ?? point ?? this.aim ?? null);
    if (!at && anchor !== "self") { clearPreview(); return; }
    const { geom, tokens } = areaTargets(this.actor, this.token, item, at, state.excluded);
    drawPreview(geom);
    if (state.pin || anchor === "self") {
      const want = new Set(tokens);
      for (const t of [...game.user.targets]) if (!want.has(t)) t.setTarget(false, { releaseOthers: false });
      for (const t of want) if (!t.isTargeted) t.setTarget(true, { releaseOthers: false });
    }
  }

  #loadPower(actor, id) {
    const item = actor.items.get(id);
    if (!item) return;
    const spellstrike=state.spellstrikeWeapon;
    if(spellstrike){
      if(!magusPower(actor,item))return;
      Object.assign(state,{verb:"power",actorUuid:actor.uuid,powerId:id,mode:"loaded",pmods:new Set(),pweapons:new Map(),shape:null,pin:null,excluded:new Set(),pchoice:null,ptrait:null,aspect:null,pcastAction:null,psize:1,shorting:0,cantrip:false,godMode:false,mraise:false});
      clearPreview();return;
    }
    resetAction();
    Object.assign(state, { verb: "power", actorUuid: actor.uuid, powerId: id, mode: "loaded" });
    if(targetlessPower(item))clearTargets();
    // SWPF lists some powers as cantrip-only; preselect, never lock.
    if (/\(cantrip/i.test(item.name)) state.cantrip = true;
    // SWPF Innate Powers: a "major" ability casts as with a raise.
    if (item.system.innate && /^major\b/i.test(item.name)) state.mraise = true;
    preselectRan(actor);
    // Blind: powers cast at someone else get the Illumination preselect; Self powers don't.
    preselectBlind(actor, !/^self/i.test(String(item.system.range ?? "").trim()));
    if (!/^self/i.test(String(item.system.range ?? "").trim())) preselectZones(actor, this.token);
  }

  /** Bolt with Rate of Fire: the multi-die cursor, then PP settle on the card before the dice are assigned. */
  async startPowerPool(ctx, mode) {
    const message = await startMulti(ctx, mode);
    if (!message) return false;
    await settlePower(message);
    consumeRan(ctx.actor);
    this.cancel();
    const card = message.getFlag(MODULE_ID, "card");
    if (card.multi?.pending && this.token === ctx.token) await this.resumeAttack(message);
    return message;
  }

  #defaults(actor,item) {
    this.#dropUnusableChips(actor);
    const swid=this.#swid(actor,item);
    if(["fighting","athletics"].includes(swid)&&!state.noWild&&enraged(actor)&&
       !state.chips.has("desp2")&&!state.chips.has("desp4")) state.chips.add("wild");
    if(!this.#canAim(swid,item)) {
      state.chips.delete("aim2");state.chips.delete("aim4");
    }
  }

  #canAim(swid,item) {
    return ["shooting","athletics"].includes(swid) ||
      (swid==="unskilled-attempt" && (item.system.isRanged || String(item.system.range??"").includes("/")));
  }

  async #startPool(actor, mode) {
    const item = itemOf(actor,state.itemId);
    if (!item || !mode || this.assigning) return;
    const chips = activeChips(actor);
    const ctx = buildAttackContext({actor, token:this.token, item, actionKey:mode.key ?? "formula",
      damageKey:state.damageKey, chips});
    for (const id of chips) if (CHIPS[id]?.skills && !CHIPS[id].skills.includes(ctx.swid)) ctx.chips.delete(id);
    state.mode = "busy";
    this.render();
    try {
      const message = await startMulti(this.#configure(ctx), mode);
      if (!message) { state.mode = "loaded"; return; }
      consumeRan(actor);
      this.cancel();
      const card = message.getFlag(MODULE_ID,"card");
      if (card.multi.pending && this.token === ctx.token) await this.resumeAttack(message);
    } catch (e) {
      this.cancel();
      console.error(MODULE_ID,e);
      ui.notifications.error(e.message);
    } finally { this.render(); }
  }

  suspendMessage(id) {
    if (this.pool?.message.id === id) this.cancel();
  }

  async resumeAttack(message) {
    if (this.assigning || state.mode === "busy") return;
    const card = message.getFlag(MODULE_ID,"card");
    if (!card?.multi?.pending || !message.canUserModify(game.user,"update")) return;
    const token = fromUuidSync(card.tokenUuid)?.object;
    if (!token?.actor?.isOwner || !itemOf(token.actor,card.itemId) || token.document.parent !== canvas.scene) {
      return ui.notifications.warn("Return to the attacker's scene with the original weapon.");
    }
    this.cancel({silent:true});
    if (this.token !== token) token.control({releaseOthers:true});
    if (this.token !== token) return ui.notifications.warn("Select the attacking token first.");
    if (card.multi.kind === "sweep") {
      state.mode = "busy";
      try { await finishSweep(message); } finally { this.cancel(); }
      return;
    }
    const next = card.multi.rows.length;
    this.pool = { message, dice:retained(card), next, name:card.multi.name, chain:Promise.resolve() };
    Object.assign(state,{mode:"loaded",verb:"attack",actorUuid:card.actorUuid,itemId:card.itemId,
      actionKey:card.actionKey,damageKey:card.damageKey,disarm:!!card.disarm,chips:new Set(next ? [] : card.multi.local)});
    if(state.disarm)normalizeDisarm(state.chips);
    this.render();
  }

  // Consume each click synchronously, including rapid repeat clicks. Serialize
  // document updates so later assignments cannot overwrite earlier ones.
  // A click on empty ground (no token) spends the die against TN 4 with no target.
  distribute(target) {
    const pool = this.pool;
    if (!pool || (target && target === this.token) || pool.next >= pool.dice.length) return;
    if (!target?.actor) target = null;
    const index = pool.next++;
    const local = [...state.chips].filter(perTarget);
    const {flat,flatDamage}=state;
    state.flat=state.flatDamage=0;
    state.chips.clear();
    if(state.disarm)normalizeDisarm(state.chips);
    const last = pool.next === pool.dice.length;
    if (last) state.mode = "busy";
    this.render();
    pool.chain = pool.chain.then(async () => {
      if (!pool.failed) await assign(pool.message,target,local,index,flat,flatDamage);
    }).catch(e => {
      pool.failed = true;
      if (this.pool === pool) this.cancel();
      console.error(MODULE_ID,e);
      ui.notifications.error(e.message);
    }).finally(() => {
      if (last && this.pool === pool) this.cancel();

    });
    this.assigning = pool.chain;
    const tail = pool.chain;
    tail.then(() => { if (this.assigning === tail) this.assigning = null; });
    return tail;
  }

  mount() {
    if (this.el) return;
    this.el = document.createElement("div");
    this.el.id = "sch-bar";
    this.el.addEventListener("click", ev => this.#onClick(ev).catch(e=>ui.notifications.error(e.message)));
    this.el.addEventListener("input",ev=>{
      if(ev.target.matches("[data-manual-damage]"))state.manualDamage=ev.target.value;
      if(ev.target.matches("[data-object-hardness]")){
        editHardness(ev.target.value);
        for(const chip of this.el.querySelectorAll("[data-hardness]"))chip.classList.remove("on");
      }
      if(ev.target.matches("[data-manual-ap]"))state.manualAP=Math.max(0,Math.min(100,Number(ev.target.value)||0));
    });
    this.el.addEventListener("wheel",ev=>{
      const key=ev.target.closest("[data-counter]")?.dataset.counter;
      if(!key||!ev.deltaY||state.mode==="busy") return;
      ev.preventDefault();ev.stopPropagation();
      state[key]-=Math.sign(ev.deltaY);
      this.render();
    },{passive:false});
    this.shortcutGesture=installShortcutDrag(this.el,{
      candidate:source=>this.#shortcutCandidate(source),
      valid:drag=>drag.actor===this.actor?.uuid&&this.actor?.isOwner!==false&&!this.actor?.system.status?.isIncapacitated&&state.mode!=="busy",
      drop:(drag,index)=>this.#saveShortcut(index,drag.entry,drag.from??null).catch(e=>ui.notifications.error(e.message)),
    });
    window.addEventListener("pointerdown",ev=>{if(ev.button!==2||!ev.target.closest?.("#sch-bar [data-shortcut]"))this.shortcutRemove=null;},true);
    this.el.addEventListener("contextmenu",ev=>{
      const slot=ev.target.closest("[data-shortcut]");
      if(slot){
        ev.preventDefault();ev.stopPropagation();
        const actor=this.actor,index=Number(slot.dataset.shortcut),entry=shortcutSlots(actor)[index];
        if(ev.button!==2||!actor||!entry||slot.disabled||state.mode==="busy"){this.shortcutRemove=null;return;}
        const {remove,pending}=shortcutRemovalClick(this.shortcutRemove,actor.uuid,index,entry,performance.now());
        this.shortcutRemove=pending;
        if(remove)this.#saveShortcut(index,null).catch(e=>ui.notifications.error(e.message));
        return;
      }
      this.shortcutRemove=null;
      if(!ev.target.closest(".sch-right")||!this.loaded||this.pool||!["attack","power","abilities","inventory","grapple","break-free","push","deal-damage"].includes(state.verb)) return;
      ev.preventDefault();ev.stopPropagation();
      const verb=["grapple","break-free","push","deal-damage"].includes(state.verb)?"attack":state.verb;
      resetAction();
      Object.assign(state,{verb,mode:"choosing",actorUuid:this.actor.uuid});
      this.render();
    });
    document.body.appendChild(this.el);
    this.badge = document.createElement("div");
    this.badge.id = "sch-badge";
    this.badge.hidden = true;
    document.body.appendChild(this.badge);
    document.body.classList.add("sch-hotbar-replaced");
    window.addEventListener("resize", () => this.#place());
    this.render();
  }

  /** Use the bottom edge up to the sidebar. */
  #place() {
    if (!this.el) return;
    const l = Math.round(document.getElementById("ui-middle")?.getBoundingClientRect()?.left ?? 220) + 8;
    let r = 8;
    const middle = document.getElementById("ui-middle")?.getBoundingClientRect();
    if (middle?.width) {
      r = Math.round(window.innerWidth - middle.right + 8);
    } else {
      const sidebar = (ui.sidebar?.element ?? document.getElementById("sidebar"))?.getBoundingClientRect();
      if (sidebar?.width) r = Math.round(window.innerWidth - sidebar.left + 8);
    }
    this.el.style.width = "100%";
    this.el.style.left = `${l}px`;
    this.el.style.maxWidth = `${Math.max(320, window.innerWidth - l - r)}px`;
  }

  get actor() {
    return currentActor();
  }

  get token() {
    return currentToken();
  }

  onActorChange() {
    this.shortcutGesture?.cancel();
    this.shortcutRemove=null;
    if (state.mode !== "idle" && state.actorUuid !== this.actor?.uuid) this.cancel();
    else this.render();
  }

  /** Re-render when a document that matters to the shown actor changes. */
  maybeRender(doc) {
    const a = this.actor;
    if (!a) return;
    const owner = doc?.parent ?? doc;
    if (owner === a || owner?.uuid === a.uuid || doc === a) {
      if (a.system.status?.isIncapacitated && ["loaded","choosing"].includes(state.mode)) this.cancel();
      else this.render();
    }
  }

  // ---------- rendering ----------

  render() {
    if (!this.el) return;
    this.#place();
    const actor = this.actor;
    queueMicrotask(placePopups);
    const scroll=this.el.querySelector(".sch-rowlist")?.scrollTop;
    this.el.innerHTML = `${this.#left(actor)}${this.#right(actor)}`;
    for(const btn of this.el.querySelectorAll(".sch-right button")){
      if(!btn.disabled&&shortcutFromSelection(state.verb,btn)){btn.dataset.schShortcutSource="";btn.title=btn.title||"Drag to a shortcut slot";}
    }
    // A single power is opened directly by the Power button in the current HUD.
    // Its heading provides the same shortcut source without adding a selection click.
    if(actor&&state.verb==="power"&&powerItems(actor).length===1&&state.powerId){
      const title=this.el.querySelector(".sch-right .sch-heading");
      if(title){title.dataset.schShortcutSource="";title.dataset.shortcutPower=state.powerId;title.title="Drag to a shortcut slot";}
    }
    for(const source of this.el.querySelectorAll("[data-sch-shortcut-source]")){
      source.draggable=false;
      for(const img of source.querySelectorAll("img"))img.draggable=false;
    }
    const list=this.el.querySelector(".sch-rowlist");
    if(list && scroll) list.scrollTop=scroll;
    document.body.classList.toggle("sch-loaded", this.loaded);
    this.updateBadge();
  }

  #icon(v) {
    if (game.modules.get("swpf-core-rules")?.active && v.img) return `<img src="${v.img}" alt="">`;
    return `<i class="${v.fa}"></i>`;
  }

  #left(actor) {
    const blocked = !actor || actor.system.status?.isIncapacitated;
    const verbButton = (v) => {
      const on = state.verb === v.id&&!state.spellstrikeWeapon || v.id==="attack"&&!!state.spellstrikeWeapon || v.id==="attack"&&["grapple","break-free","push","deal-damage"].includes(state.verb) ? " on" : "";
      const disabled = blocked || v.phase ? " disabled" : "";
      const title = v.phase ? `${v.label}: comes in phase ${v.phase}` : v.label;
      return `<button type="button" class="sch-verb${on}" data-verb="${v.id}"${disabled} title="${esc(title)}">${this.#icon(v)}<span>${v.label}</span></button>`;
    };
    const verbs=VERBS.filter(v=>(v.id!=="abilities"||actor&&hasAbilities(actor))&&(v.id!=="power"||actor&&(powerItems(actor).length||rechargePools(actor).length))).map(verbButton).join("");
    const mem = actor ? memoryFor(actor) : null;
    const { current: myTurn, held, canHold } = turnOptions(this.token);
    const holdLabel = held ? (myTurn ? "Resume" : "Act next") : "Hold";
    const interrupt = held && !myTurn ? '<button type="button" class="sch-verb" data-cmd="interrupt" title="Opposed Athletics"'+ (canHold ? '' : ' disabled') +'><i class="fa-solid fa-bolt"></i><span>Interrupt</span></button>' : "";
    return `<section class="sch-half sch-left"><div class="sch-lbl">Actions</div><div class="sch-verbs">${verbs}
      <span class="sch-sep"></span>
      ${convAvailable(actor)?`<button class="sch-verb${actor.system.details.conviction.active?" on":""}" data-cmd="conviction" title="Conviction"${!actor.system.details.conviction.active&&!actor.system.details.conviction.value?" disabled":""}><i class="fa-solid fa-fire"></i><span>Conv. ${actor.system.details.conviction.value}</span></button>`:""}
      <button type="button" class="sch-verb sch-small${mem?.ran ? " on" : ""}" data-cmd="run"${!blocked ? "" : " disabled"} title="Run: roll the running die. Your actions this turn get the Ran ${actor ? signed(runningValue(actor)) : "\u22122"} modifier."><i class="fa-solid fa-person-running"></i><span>Run</span></button>
      <button type="button" class="sch-verb" data-cmd="hold"${canHold ? "" : " disabled"} title="${holdLabel}"><i class="fa-solid fa-pause"></i><span>${holdLabel}</span></button>${interrupt}
    </div>${this.#shortcutRow(actor,blocked)}</section>`;
  }

  #shortcutRow(actor,blocked) {
    const slots=shortcutSlots(actor);
    return `<div class="sch-shortcuts" aria-label="Character shortcuts">${slots.map((entry,i)=>{
      const item=entry?.kind==="item"?itemOf(actor,entry.id):entry?.kind==="power"?actor.items.get(entry.id):entry?.kind==="edgeAbility"&&entry.id.startsWith("native:")?actor.items.get(entry.id.slice(7)):null;
      const name=item?.name??entry?.label??"Empty shortcut";
      const img=item?.img??entry?.img;
      const icon=img?`<img src="${esc(img)}" alt="">`:entry?.icon?`<i class="${esc(entry.icon)}"></i>`:"";
      return `<button type="button" class="sch-shortcut${entry?"":" sch-empty-slot"}" data-shortcut="${i}" ${entry&&!blocked?" data-sch-shortcut-source":""}${blocked?" disabled":""} title="${esc(entry?name:"")}" aria-label="${esc(entry?name:"Empty shortcut slot "+(i+1))}">${icon}${entry?`<span>${esc(name)}</span>`:""}</button>`;
    }).join("")}</div>`;
  }

  #shortcutCandidate(source){
    const actor=this.actor;
    if(!actor||source.disabled||state.mode==="busy"||actor.isOwner===false||actor.system.status?.isIncapacitated)return null;
    let drag;
    if(source.dataset.shortcut!=null){
      const from=Number(source.dataset.shortcut),entry=shortcutSlots(actor)[from];
      if(entry)drag={entry,from};
    }else if(source.dataset.shortcutPower){
      const id=source.dataset.shortcutPower,item=actor.items.get(id);
      if(item)drag={entry:{verb:"power",kind:"power",id,label:item.name,img:item.img}};
    }else{
      const entry=shortcutFromSelection(state.verb,source);
      if(entry)drag={entry};
    }
    return drag?{...drag,actor:actor.uuid}:null;
  }

  async #saveShortcut(index,entry,from=null){
    const actor=this.actor;
    if(!actor||actor.isOwner===false||state.mode==="busy"||this.shortcutSaving)return;
    this.shortcutSaving=true;
    this.shortcutRemove=null;
    try{
      await actor.setFlag(MODULE_ID,"shortcuts",putShortcut(shortcutSlots(actor),index,entry,from));
    }finally{
      this.shortcutSaving=false;
      this.render();
    }
  }
  async #openShortcut(index){
    const actor=this.actor,entry=shortcutSlots(actor)[index];
    if(!entry||!actor||actor.system.status?.isIncapacitated)return;
    // Re-open the real selection list, then invoke its exact action. This
    // also rechecks inventory quantity, readied weapons, and ability eligibility.
    this.cancel({keepTargets:true,silent:true});
    Object.assign(state,{verb:entry.verb,mode:"choosing",actorUuid:actor.uuid});
    this.render();
    const button=[...this.el.querySelectorAll(".sch-right button")].find(b=>sameSelection(entry,b)&&!b.disabled);
    if(!button){ui.notifications.warn("That shortcut is no longer available for this character.");return;}
    await this.#onClick({target:button});
  }

  #right(actor) {
    if (!actor) return "";
    if(["abilities","inventory"].includes(state.verb)&&!state.magicPower) return abilityPanel(actor,this.token);
    if(state.verb==="deal-damage")return `<section class="sch-half sch-right sch-rows"><div class="sch-heading">Deal Damage</div><div class="sch-row"><label>Damage <input data-manual-damage type="text" value="${esc(state.manualDamage)}" placeholder="2d6 or 12" maxlength="80"></label><label>AP <input data-manual-ap type="number" min="0" max="100" value="${state.manualAP}" style="width:4em"></label><button class="sch-chip${state.manualHeavy?" on":""}" data-option="manualHeavy">Heavy Weapon</button></div><div class="sch-row">Double-click the target.</div></section>`;
    if(isCheck(state.verb)) return checkRows(actor,this.token);
    if ((state.verb === "power"||state.magicPower) && !this.pool) return powerPanel(actor, this.token, this.#power(actor));
    if (state.verb !== "attack") return activePanel(actor);
    const item = state.itemId ? itemOf(actor,state.itemId) : null;
    if(!item) {
      // Readied weapons first; improvised weapons always start their own row underneath.
      const pick=w=>`<button type="button" class="sch-verb sch-weapon" data-item="${esc(w.id)}"><img src="${esc(w.img)}" alt=""><span>${esc(w.name.replace(/^Improvised Weapon/,"Improvised"))}</span></button>`;
      const real=[...readiedWeapons(actor),...(!state.disarm?spiritualWeapons(actor):[])].map(pick).join("");
      const maneuvers=COMBAT_MANEUVERS.map(v=>`<button type="button" class="sch-verb sch-weapon${(v.id==="defend"&&actor.statuses?.has("defending")||v.id==="disarm"&&state.disarm||v.id==="break-things"&&state.breakThings)?" on":""}" data-verb="${v.id}" title="${esc(v.label)}">${this.#icon(v)}<span>${v.label}</span></button>`).join("");
      return `<section class="sch-half sch-right sch-rows" aria-label="Combat"><div class="sch-chips sch-combat-maneuvers">${maneuvers}</div>${real?`<div class="sch-chips">${real}</div>`:""}<div class="sch-chips sch-improv">${improvisedItems(actor).map(pick).join("")}</div></section>`;
    }
    const title = `<img src="${esc(item.img)}" alt=""><span>${state.breakThings?"Break Things · ":state.disarm?"Disarm · ":""}${esc(this.pool?.name??item.name)}${isSpiritualWeapon(item)?" · "+esc(item.system.actions.trait)+" · "+esc(prettyDamage(item.system.damage)):""}</span>${counters(true)}`;
    const rows = [];
    if(state.breakThings)rows.push(hardnessControls(state.hardnessPreset,state.hardnessCustom));
    if(!this.pool&&!state.disarm&&!state.breakThings&&spellstrikeEligible(actor,item,this.#swid(actor,item))&&!state.multiMode&&state.actionKey==="formula")rows.push(`<div class="sch-row"><div class="sch-rl">Options</div><button class="sch-chip" data-spellstrike="start">Spellstrike</button></div>`);
    const area=!state.disarm&&!state.breakThings&&nativeTemplateArea(item);
    if(area)rows.push(`<div class="sch-row"><div class="sch-rl">Area</div><div class="sch-chips">${Object.keys(area.shapes).map(key=>`<button class="sch-chip${shapeOf(item)===key?" on":""}" data-pshape="${key}">${SHAPES[key].label}</button>`).join("")}</div></div>`);
    if(isSpiritualWeapon(item))rows.push('<div class="sch-row">Limited free action · Position, movement, Gang Up and Scale are manual.</div>');
    const fervor=this.#swid(actor,item)==="fighting"?leadershipBonus(actor,"fervor",this.token):null;
    const bane=enchantBane(actor,item);if(bane)rows.push(`<div class="sch-row"><div class="sch-rl">Damage</div><button class="sch-chip sch-contextual${state.edgeChoices["magus:bane"]?" on":""}" data-edge-choice="magus:bane">Bane (${esc(bane.detail)})<small>die +1 step, AP +2</small></button></div>`);
    if(fervor)rows.push(`<div class="sch-row"><div class="sch-rl">Damage</div><button class="sch-chip sch-contextual${state.edgeChoices["leadership:fervor"]!==false?" on":""}" data-edge-choice="leadership:fervor">${esc(fervor.label)} +1</button></div>`);
    for (const row of ATTACK_ROWS) {
      const chips = this.#rowChips(row.id, actor, item);
      if (!chips) continue;
      rows.push(renderRow(row.label,chips));
      if (!item) break; // only the weapon row until a weapon is chosen
    }
    if(!this.pool) {
      const t=buildAttackContext({actor,token:this.token,item,actionKey:state.actionKey,damageKey:state.damageKey,chips:[]}).trait;
      const targets=[...game.user.targets], c={verb:"attack",item,source:this.token,target:targets.length===1?targets[0]:null,multi:!!state.multiMode,aim:state.chips.has("aim2")||state.chips.has("aim4"),drop:state.chips.has("drop")};
      for(const [label,body] of [["Edges",choiceChips(actor,t,c,state.edgeChoices)],["Damage edges",choiceChips(actor,t,c,state.edgeChoices,true)]])
        if(body)rows.push(renderRow(label,body));
    }
    return renderPanel(title,rows);
  }

  /** The skill swid the loaded attack will use, for filtering chips. */
  #swid(actor, item) {
    if (!item) return null;
    try {
      return buildAttackContext({ actor, token: this.token, item, actionKey: state.actionKey, damageKey: state.damageKey, chips: [] }).swid;
    } catch (e) {
      return null;
    }
  }

  #rowChips(rowId, actor, item) {
    if (this.pool && ["weapon","mode","damage","rof","multi"].includes(rowId)) return null;
    if(rowId==="weapon") return null;
    if (!item) return null;
    if (rowId === "rof") {
      if(state.breakThings)return null;
      const choices = this.#modes(actor,item);
      if (!choices.some(m=>m.kind==="rof") || state.actionKey !== "formula") return null;
      return `<button type="button" class="sch-chip${state.multiMode ? "" : " on"}" data-mode="formula">1</button>` +
        choices.map((m,i)=>m.kind==="rof" ? `<button type="button" class="sch-chip${selectedMode(m) ? " on" : ""}" data-pool="${i}">${m.count}</button>` : "").join("");
    }
    if (rowId === "mode") {
      const choices = this.#modes(actor,item);
      const special = choices.map((m,i)=>m.kind==="rof" ? "" :
        `<button type="button" class="sch-chip sch-item${selectedMode(m) ? " on" : ""}" data-pool="${i}">${esc(m.name)}<small>${m.kind==="sweep" ? (m.penalty || "") : m.count}</small></button>`).join("");
      // The weapon's own attack (named by the skill it rolls) and its alternatives: skill switches such as a
      // throw, Frenzy, and so on. Entries that would roll exactly the own attack (empty "New Action" items,
      // a second Athletics on a thrown weapon) are left out.
      const baseTrait = getTrait(actionTraitName(item, null, actor), actor);
      const acts = additionalActions(item, "trait").filter((a) => {
        if (choices.some(m=>m.key===a.key)) return false;
        const changes = a.modifier || a.dice || a.resourcesUsed || a.isHeavyWeapon;
        return changes || getTrait(actionTraitName(item, a, actor), actor) !== baseTrait;
      });
      if (!acts.length && !special) return null;
      const base = `<button type="button" class="sch-chip sch-item${state.actionKey==="formula" || (baseTrait?.system?.swid && this.#swid(actor,item) === baseTrait.system.swid) ? " on" : ""}" data-mode="formula">${esc(traitLabel(baseTrait))}</button>`;
      return base + special + acts.map((a) => `<button type="button" class="sch-chip sch-item${state.actionKey === a.key ? " on" : ""}" data-mode="${a.key}">${esc(a.name)}${a.dice ? `<small>RoF ${a.dice}</small>` : ""}</button>`).join("");
    }
    if (rowId === "damage") {
      const acts = additionalActions(item, "damage");
      if (!acts.length) return null;
      const base = `<button type="button" class="sch-chip sch-item${state.damageKey === "damage" ? " on" : ""}" data-dmg="damage">Normal<small>${esc(prettyDamage(item.system.damage))}</small></button>`;
      return base + acts.map((a) => `<button type="button" class="sch-chip sch-item${state.damageKey === a.key ? " on" : ""}" data-dmg="${a.key}">${esc(a.name)}${a.override ? `<small>${esc(prettyDamage(a.override))}</small>` : ""}</button>`).join("");
    }
    const swid = this.#swid(actor, item);
    const on = activeChips(actor);
    const mem = memoryFor(actor);
    const html = Object.entries(CHIPS)
      .filter(([id, def]) => def.row === rowId && (!this.pool || perTarget(id)))
      .filter(([id,def])=>!state.breakThings||(!["called","itemscale","cover"].includes(def.row)&&!["touch","drop","nonlethal"].includes(id)))
      .filter(([id,def])=>state.disarm
        ? id!=="touch"&&(def.row!=="called"||["limb","hand","disarmItem"].includes(id))&&(def.row!=="itemscale"||state.chips.has("disarmItem"))
        : id!=="disarmItem"&&def.row!=="itemscale")
      .filter(([id, def]) => !def.skills || def.skills.includes(swid))
      .filter(([id]) => id !== "ran" || mem.ran)
      .filter(([id]) => !["aim2","aim4"].includes(id) || this.#canAim(swid,item))
      .map(([id, def]) => {
        const locked = isLocked(actor, id);
        let hint = def.hint;
        if (!hint && def.attack) {
          const targets=[...game.user.targets],t=targets.length===1?targets[0]:null;
          const val=id==="ran"?runningValue(actor):magusMapHint(actor,id,def.attack.value);
          hint=def.row==="light"?(visionPenalty(actor,val,this.token,t)===0?"ignored":signed(visionPenalty(actor,val,this.token,t))):signed(val);
        }
        return `<button type="button" class="sch-chip${on.has(id) ? " on" : ""}" data-chip="${id}"${locked ? " disabled" : ""}>${esc(def.text)}${hint ? `<small>${esc(hint)}</small>` : ""}</button>`;
      }).join("");
    if(rowId==="options"&&!this.pool) {
      const t=buildAttackContext({actor,token:this.token,item,actionKey:state.actionKey,damageKey:state.damageKey,chips:[]}).trait;
      return html+supportChip(actor,t);
    }
    return html || null;
  }

  // ---------- badge (follows the cursor while loaded) ----------

  badgeText() {
    if(["abilities","inventory"].includes(state.verb)&&!state.magicPower) return abilityBadge(this.actor);
    if(state.verb==="deal-damage")return "Deal Damage · "+esc(state.manualDamage||"enter damage");
    if(isCheck(state.verb)) return checkBadge(this.actor);
    if ((state.verb === "power"||state.magicPower) && !this.pool) return powerBadge(this.actor, this.token, this.#power(this.actor));
    if (this.pool) return this.pool.dice.slice(this.pool.next).map(d =>
      `<b class="sch-cursor-die">${esc(d.result)}</b>`).join("");
    const actor = this.actor;
    const item = itemOf(actor,state.itemId);
    if (!item) return "";
    const on = activeChips(actor);
    const parts = [`<i>${esc(item.name)}</i>`];
    const mods = [];
    for (const id of on) {
      const def = CHIPS[id];
      if (!def) continue;
      if (def.attack) {
        const m = chipMod(def.attack);
        const targets=[...game.user.targets],t=targets.length===1?targets[0]:null;
        const adjusted=def.row==="light"?illuminationMod(actor,m,this.token,t):id==="ran"?{...m,value:runningValue(actor)}:m;if(adjusted.value)mods.push(adjusted);
      }
      if (["wild", "nonlethal", "touch", "drop"].includes(id) || def.group === "called") parts.push(esc(def.text));
    }
    if (on.has("wild")) mods.push({ value: 2 });
    const t=buildAttackContext({actor,token:this.token,item,actionKey:state.actionKey,damageKey:state.damageKey,chips:[]}).trait;
    const net = sumMods(mods)+(state.flat||0)+(supportFor(actor,t,state.skipSupport)?.value||0);
    if (net) parts.push(signed(net));
    const n = game.user.targets.size;
    if (state.multiMode) parts.push(esc(state.multiMode.name));
    else parts.push(n ? `${n} target` : "no target");
    return parts.join(" \u00b7 ");
  }

  updateBadge(ev) {
    if (ev && this.#areaPower()) {
      this.aim = canvasPoint(ev);
      if (!state.pin) this.#aimArea(this.aim);
    }
    if (!this.badge) return;
    if (!this.loaded) {
      this.badge.hidden = true;
      return;
    }
    this.badge.innerHTML = this.badgeText();
    if (ev) {
      this.badge.style.left = `${ev.clientX + 18}px`;
      this.badge.style.top = `${ev.clientY + 16}px`;
      this.badge.hidden = !(canvas?.ready && ev.target === boardEl());
    }
  }

  // ---------- actions ----------

  async #onClick(ev) {
    const btn = ev.target.closest("button");
    if (!btn || btn.disabled || state.mode === "busy") return;
    const actor = this.actor;
    if (!actor) return;
    const d = btn.dataset;
    if(d.shortcut!=null)return this.#openShortcut(Number(d.shortcut));
    if(d.correctCast){await openCastCorrection(actor,d.correctCast);return this.render();}
    if(d.correctAbility){await openAbilityCorrection(actor,d.correctAbility);return this.render();}
    if(d.correctSupport){openSupportCorrection(actor,d.correctSupport);return;}
    if(d.supportManual){state.supportManual=state.supportManual===Number(d.supportManual)?0:Number(d.supportManual);return this.render();}
    if(d.edgeChoice) {toggleChoice(state.edgeChoices,d.edgeChoice,!btn.classList.contains("on"));return this.render();}
    if(d.edgeAbility) {
      const owned=state.verb==="inventory"&&d.edgeAbility.startsWith("native:")?actor.items.get(d.edgeAbility.slice(7)):null;
      if(owned&&itemPowerMode(owned)){
        state.mode="busy";this.render();
        try{
          const data=await resolveItemPower(owned);
          if(this.actor!==actor)return;
          if(data){
            resetAction();Object.assign(state,{verb:"inventory",actorUuid:actor.uuid,magicPower:data,powerId:owned.id,mode:"loaded"});
            setupItemPower(this.#power(actor));preselectRan(actor);
            if(targetlessPower(this.#power(actor)))clearTargets();
            this.render();this.#aimArea();return;
          }
          ui.notifications.warn("No unique linked power. Add a link to the intended Power item in the item's description; native item actions remain available.");
        }catch(e){ui.notifications.warn(e.message);}
      }
      state.shape=null;state.pin=null;state.excluded=new Set();
      loadAbility(actor,this.token,d.edgeAbility);
      if(owned&&nativeTemplateArea(owned)){const {choices}=nativeChoice(actor,d.edgeAbility,null);const first=choices.find(a=>a.type==="trait")??choices.find(a=>a.type==="damage");if(first)chooseAbilityAction(actor,first.id);}
      this.render();this.#aimArea();return;
    }
    if(d.abilityChoice) {chooseAbilityAction(actor,d.abilityChoice);this.render();this.#aimArea();return;}
    if(d.abilityTrait) {state.abilityTrait=d.abilityTrait;return this.render();}
    if(d.abilitySkill) {state.abilitySkill=d.abilitySkill;state.edgeChoices={};return this.render();}
    if(d.abilityPool) {state.abilityPool=d.abilityPool;return this.render();}
    if(d.abilityFatigue) {state.abilityFatigue=Number(d.abilityFatigue);return this.render();}
    if(d.itemEncounterReset) {await resetNativeEncounter(actor);return this.render();}
    if(d.abilityReset) {await resetEncounterAbility(actor,d.abilityReset);return this.render();}
    if(d.tacticianDraw||d.tacticianDiscard){
      state.mode="busy";this.render();
      try{
        await tacticianRequest(actor,this.token,d.tacticianDraw?"draw":"discard",{card:d.tacticianDiscard});
        if(d.tacticianDiscard&&!tacticianCards(actor)?.some(c=>!c.used))return this.cancel();
      }finally{if(state.mode==="busy"){state.mode="loaded";this.render();}}
      return;
    }
    if(d.step!=null) {
      const key=btn.closest("[data-counter]").dataset.counter;
      state[key]=Number(d.step)?state[key]+Number(d.step):0;
      return this.render();
    }
    if(d.testWeapon) {state.testItem=d.testWeapon;state.rate=1;return this.render();}
    if(d.rate) {state.rate=Number(d.rate);return this.render();}
    if(d.trait) {state.trait=d.trait;state.rate=1;state.skipSupport=false;
      preselectBlind(this.actor, sightTrait(state.verb, this.actor?.items?.get(d.trait)));return this.render();}
    if(d.option) {state[d.option]=!state[d.option];return this.render();}
    if(d.recipient) {state.recipientKey=d.recipient;return this.render();}
    if(d.choice) {state.choice=d.choice;return this.render();}
    if(d.defense) {state.defense=d.defense;return this.render();}
    if(d.cmd==="conviction") {
      if(this.spending || (actor.system.details.conviction.active ? game.combat?.started : !actor.system.details.conviction.value)) return;
      this.spending=true;
      try {await actor.toggleConviction(false);} finally {this.spending=false;this.render();}
      return;
    }
    if(d.hardness){chooseHardnessPreset(d.hardness);return this.render();}
    if(d.verb==="break-things"){
      state.breakThings=!state.breakThings;state.disarm=false;
      editHardness("");
      clearTargets();clearPreview();
      return this.render();
    }
    if(d.verb==="disarm") {
      state.breakThings=false;
      state.disarm=!state.disarm;
      return this.render();
    }
    if(d.verb==="defend") {
      if(this.turnPending) return;
      this.turnPending=true;
      this.cancel();
      try {
        if(actor.statuses.has("defending")) await removeStatus(actor,"defending");
        else await ensureStatus(actor,"defending");
      } finally {
        this.turnPending=false;
        if(this.actor===actor)Object.assign(state,{verb:"attack",mode:"choosing",actorUuid:actor.uuid});
        this.render();
      }
      return;
    }
    if (d.pool != null) {
      const item = itemOf(actor,state.itemId);
      const mode = item && this.#modes(actor,item)[Number(d.pool)];
      if (!mode) return;
      state.multiMode = selectedMode(mode) ? null : mode;
      state.actionKey = state.multiMode?.key ?? "formula";
      this.#defaults(actor,item);
      return this.render();
    }
    if(d.spellstrike==="start"){
      const w=itemOf(actor,state.itemId);
      if(!spellstrikeEligible(actor,w,this.#swid(actor,w)))return;
      state.spellstrikeWeapon=w.id;state.spellstrikeTrue=trueMagus(actor);state.spellstrikeWeaponDamage=state.flatDamage;state.flatDamage=0;state.chips.delete("touch");
      state.verb="power";state.powerId=null;state.mode="choosing";
      return this.render();
    }
    if(d.spellstrike==="back"){
      const id=state.spellstrikeWeapon;
      state.flatDamage=state.spellstrikeWeaponDamage??0;state.spellstrikeWeapon=null;state.verb="attack";state.itemId=id;state.powerId=null;state.mode="loaded";
      state.shape=null;state.pin=null;clearPreview();return this.render();
    }
    if(d.spellstrike==="true"){state.spellstrikeTrue=!state.spellstrikeTrue;return this.render();}
    if (d.power) { this.#loadPower(actor, d.power); this.render(); this.#aimArea(); return; }
    if (d.pend || d.eend) {
      try { await (d.pend ? endFromBar(actor, d.pend) : endOnActor(actor, d.eend)); } catch (e) { ui.notifications.error(e.message); }
      return this.render();
    }
    if(d.pshape&&this.#areaPower()&&!state.magicPower&&state.verb!=="power"){state.shape=d.pshape;state.pin=null;state.excluded=new Set();clearTargets();clearPreview();this.render();this.#aimArea();return;}
    if (state.verb === "power"||state.magicPower) {
      const item = this.#power(actor);
      if (d.pweapon && item?.system.swid === "smite") { state.pweapons.set(d.pweapon, !btn.classList.contains("on")); return this.render(); }
      if (d.pmod && item) { toggleMod(item, d.pmod); if(targetlessPower(item))clearTargets();return this.render(); }
      if (d.pshape) {
        state.shape = d.pshape;
        state.pin = null;
        state.excluded = new Set();
        clearTargets();
        clearPreview();
        this.render();
        this.#aimArea();
        return;
      }
      if (d.aspect) { state.aspect = d.aspect; return this.render(); }
      if (d.ptrait) { state.ptrait = state.ptrait === d.ptrait ? null : d.ptrait; return this.render(); }
      if(d.psilence){state.psilenceUnwilling.set(d.psilence,!btn.classList.contains("on"));return this.render();}
      if (d.pchoice) { state.pchoice = d.pchoice; if(["light-darkness","soundsilence"].includes(item?.system.swid))state.pmods=new Set([...state.pmods].filter(k=>!/^s:(Area Effect|True Darkness|Targeted|Alarm|Greater SOUND)/i.test(k))); if(targetlessPower(item))clearTargets();return this.render(); }
      if (d.psize) { state.psize = Number(d.psize); return this.render(); }
      if (d.pcastTrait) { state.pcastTrait = d.pcastTrait; return this.render(); }
      if(d.pcastAction){state.pcastAction=state.pcastAction===d.pcastAction?null:d.pcastAction;return this.render();}
      if(d.pdamage){state.pdamage=state.pdamage===d.pdamage?null:d.pdamage;clearPreview();clearTargets();return this.render();}
      if(d.godMode){state.godMode=!state.godMode;state.cantrip=false;state.shorting=0;state.mraise=false;return this.render();}
      if (d.cantrip) { state.cantrip = !state.cantrip; state.godMode=false; return this.render(); }
      if (d.mraise) { state.mraise = !state.mraise; return this.render(); }
      if (d.recharge) { await rechargePP(actor, item, d.recharge); return this.render(); }

    }
    if (d.verb) return this.#chooseVerb(d.verb, actor);
    if (d.cmd === "run") { if (this.pool) this.cancel(); return this.#run(actor); }
    if (["hold","resume","interrupt"].includes(d.cmd)) {
      if (this.turnPending) return;
      this.turnPending = true;
      const cmd = d.cmd === "hold" && turnOptions(this.token).held ? "resume" : d.cmd;
      try {
        this.cancel();
        await turnCommand(this.token, cmd);
      } catch (e) { ui.notifications.error(e.message); }
      finally { this.turnPending = false; this.render(); }
      return;
    }
    if (d.item) {
      const item=itemOf(actor,d.item);
      if(item) this.#weapon(actor,item);
      this.render();this.#aimArea();return;
    }
    if (d.mode) {
      state.multiMode=null;
      state.actionKey=state.actionKey===d.mode?"formula":d.mode;
      this.#defaults(actor,itemOf(actor,state.itemId));
      return this.render();
    }
    if (d.dmg) {
      state.damageKey = state.damageKey === d.dmg ? "damage" : d.dmg;
      return this.render();
    }
    // Wild Attack taken earlier sits on the actor as SWADE's status; clicking the chip removes the status.
    if (d.chip === "wild" && actor.statuses?.has("wild-attack")) {
      state.noWild=true;
      state.chips.delete("wild");
      await actor.toggleStatusEffect("wild-attack", { active: false });
      return this.render();
    }
    if (d.chip) {
      if(state.disarm&&["called","itemscale"].includes(CHIPS[d.chip]?.row)&&state.chips.has(d.chip))return;
      toggleChip(actor, d.chip);
      if(state.disarm)normalizeDisarm(state.chips);
      if(d.chip==="wild") state.noWild=!state.chips.has("wild");
      return this.render();
    }
  }

  #dropUnusableChips(actor) {
    const item = itemOf(actor,state.itemId);
    const swid = this.#swid(actor, item);
    for (const id of [...state.chips]) {
      const def = CHIPS[id];
      if (def?.skills && !def.skills.includes(swid)) state.chips.delete(id);
    }
  }

  #chooseVerb(verb, actor) {
    if (state.verb === verb) return this.cancel();
    this.cancel({ keepTargets: true, silent: true });
    state.verb = verb;
    state.actorUuid = actor.uuid;
    if (verb === "attack") {
      state.mode="choosing";
    } else if (verb === "power") {
      const list = powerItems(actor);
      if (list.length === 1) this.#loadPower(actor, list[0].id);
      else state.mode = "choosing";
    } else if(["abilities","inventory"].includes(verb)) {
      state.mode="choosing";
    } else if(verb==="deal-damage"){
      state.mode="loaded";
    } else if(isCheck(verb)) {
      state.mode="loaded";
      if(verb==="push") state.trait="strength";
      if(verb==="grapple"||verb==="break-free") state.trait="athletics";
      if(verb==="test") state.defense="agility";
      preselectRan(actor);
    }
    this.render();
  }

  /**
   * Load an action from the actor's sheet (sheet.js): control that token, then the same state a click on the bar
   * gives: a weapon loaded for an attack, a power loaded, or Trait with the skill or attribute chosen.
   */
  async loadFrom(token, { kind, id }) {
    const actor = token?.actor;
    if (!actor) return;
    if (this.token !== token) token.control({ releaseOthers: true });
    this.cancel({ keepTargets: true, silent: true });
    if (kind === "weapon") {
      const item = actor.items.get(id);
      if (!item) return;
      state.verb = "attack";
      state.actorUuid = actor.uuid;
      this.#weapon(actor, item);
    } else if (kind === "power") {
      this.#loadPower(actor, id);
    } else {
      Object.assign(state, { verb: "trait", actorUuid: actor.uuid, mode: "loaded", trait: id });
      preselectRan(actor);
      preselectBlind(actor, sightTrait("trait", actor.items.get(id)));
    }
    preselectZones(actor, this.token);
    this.render();
    if (kind === "power") this.#aimArea();
  }

  /** Cancel and return to the default state. */
  cancel({ keepTargets = false, silent = false } = {}) {
    this.shortcutGesture?.cancel();
    this.pool = null;
    clearPreview();
    resetAction();
    if (!keepTargets) clearTargets();
    if (!silent) this.render();
  }

  /** Single click on a token while loaded: add or remove it as a target. Distribution uses its own click handler. */
  toggleTarget(token, ev = null) {
    const areaItem = this.#areaPower();
    if (areaItem && !this.pool) {
      // A click places (or moves) the template; with Selective, a click on someone under it excludes or includes them.
      const point = canvasPoint(ev) ?? this.aim;
      const anchor = areaOf(areaItem).anchor;
      if (token && state.pmods.has("g:selective") && (state.pin || anchor === "self")) {
        const { geom } = areaTargets(this.actor, this.token, areaItem, anchor === "self" ? null : state.pin);
        if (geom && covers(geom, token)) {
          const id = token.document.uuid;
          if (state.excluded.has(id)) state.excluded.delete(id); else state.excluded.add(id);
          this.#aimArea();
          return this.render();
        }
      }
      // Moving keeps Selective exclusions, so a double-click to cast doesn't bring them back.
      if (anchor !== "self" && point) state.pin = { x: point.x, y: point.y };
      this.#aimArea();
      return this.render();
    }
    if (!this.loaded || !token || state.multiMode || this.pool) return;
    if (state.verb === "power"||state.magicPower) {
      // Powers may target the caster; Additional Recipients lets the click add targets instead of replacing them.
      const item = this.#power(this.actor);
      if (!item||targetlessPower(item)&&!state.pdamage&&!state.spellstrikeWeapon) return;
      if (token.isTargeted) token.setTarget(false, { releaseOthers: false });
      else token.setTarget(true, { releaseOthers: !!state.spellstrikeWeapon||state.pdamage||recipientCost(item) == null });
      return this.render();
    }
    if(["abilities","inventory"].includes(state.verb)&&!state.magicPower) {
      if(!targetedAbility(this.actor,state.abilityId)||(token===this.token&&!abilityAllowsSelf(this.actor,state.abilityId))) return;
      token.setTarget(!token.isTargeted,{releaseOthers:!token.isTargeted});
      if(state.abilityId==="mercy")state.abilityChoice=null;
      return this.render();
    }
    if (token === this.token && state.verb!=="deal-damage" || state.verb==="trait" || state.breakThings) return;
    if (token.isTargeted) token.setTarget(false, { releaseOthers: false });
    else token.setTarget(true, { releaseOthers: true });
    if(isCheck(state.verb)) this.render();else this.updateBadge();
  }

  /** A multi-attack starts with the whole double-click. Only subsequent clicks assign dice. */
  async perform(token, ev = null) {
    if (!this.loaded || this.pool) return;
    const actor = this.actor;
    const item = itemOf(actor,state.itemId);
    if (!actor || actor.system.status?.isIncapacitated) return;
    const templateItem=this.#areaPower();
    if(templateItem&&templateItem.type!=="power"){
      const aim=state.pin??canvasPoint(ev)??this.aim;
      const native=state.verb==="inventory"?nativeChoice(actor,state.abilityId,state.abilityChoice):null;
      const ctx=native?{actor,token:this.token,item:templateItem,chips:new Set(state.chips),flat:state.flat,flatDamage:state.flatDamage,edgeChoices:{...state.edgeChoices}}:this.#configure(buildAttackContext({actor,token:this.token,item:templateItem,actionKey:state.actionKey,damageKey:state.damageKey,chips:activeChips(actor)}));
      state.mode="busy";this.render();
      try{if(await castAreaItem(actor,this.token,templateItem,aim,ctx,native?.choices)){consumeRan(actor);this.cancel();return;}}
      catch(e){console.error(MODULE_ID,e);ui.notifications.warn(e.message);}
      state.mode="loaded";this.render();return;
    }
    if(["abilities","inventory"].includes(state.verb)&&!state.magicPower) {
      const target=targetedAbility(this.actor,state.abilityId)?(token&&(token!==this.token||abilityAllowsSelf(this.actor,state.abilityId))?token:[...game.user.targets][0]):null;
      if(target&&!target.isTargeted) target.setTarget(true,{releaseOthers:true});
      state.mode="busy";this.render();
      try {const ok=await performAbility(actor,this.token,target,ev);if(ok) this.cancel();else {state.mode="loaded";this.render();}}
      catch(e){state.mode="loaded";this.render();ui.notifications.warn(e.message);}
      return;
    }
    if(state.verb==="deal-damage"){
      const target=token??[...game.user.targets][0];
      if(!target?.actor)return ui.notifications.warn("Choose a target token.");
      state.mode="busy";
      try{await postDamageOnly({actor,token:this.token,target,item:{id:"schManualDamage",name:"Deal Damage",img:"icons/svg/blood.svg",system:{}},manual:{formula:state.manualDamage,ap:state.manualAP,heavy:state.manualHeavy}});this.cancel();}
      catch(e){state.mode="loaded";this.render();ui.notifications.warn(e.message);}
      return;
    }
    if(isCheck(state.verb)) {
      const target=token && token!==this.token?token:[...game.user.targets][0];
      state.mode="busy";
      try {
        await performCheck(actor,this.token,target);
        if(!state.supportManual)consumeRan(actor);
        this.cancel();
      } catch(e) {state.mode="loaded";this.render();ui.notifications.warn(e.message);}
      return;
    }
    if (state.verb === "power"||state.magicPower) {
      const power = this.#power(actor);
      if (!power) return;
      state.mode = "busy";
      this.render();
      let ok = false;
      try {
        if(state.pdamage){const action=powerFollowups(power).find(a=>a.key===state.pdamage);if(!action)throw Error("Damage action unavailable.");const target=token??[...game.user.targets][0];if(!target?.actor)throw Error("Choose a target token.");if(!target.isTargeted)target.setTarget(true,{releaseOthers:true});ok=await postDamageOnly({actor,token:this.token,item:power,action,target,power:true,flat:state.flat,edgeChoices:state.edgeChoices});}
        else {
        const area = shapeOf(power) ? areaOf(power) : null;
        let aim = null;
        if (area && area.anchor !== "self") {
          aim = state.pin ?? canvasPoint(ev) ?? this.aim;
          if (!state.pin && aim) { state.pin = aim; this.#aimArea(); }
        }
        ok = await castPower(this, actor, this.token, power, token, aim);
        }
      } catch (err) {
        console.error(`${MODULE_ID} | power failed`, err);
        ui.notifications.error(`Power failed: ${err.message}. See the console (F12).`);
      }
      if (this.pool) return;
      if (ok) { if(!state.godMode&&!state.pdamage)consumeRan(actor); this.cancel(); }
      else { state.mode = "loaded"; this.render(); }
      return;
    }
    if(!item) return;
    if (state.multiMode) {
      // Recheck the item and Edges in case they changed during configuration.
      const mode = this.#modes(actor,item).find(selectedMode);
      if (mode) return this.#startPool(actor, mode);
      state.multiMode = null;
      state.actionKey = "formula";
      this.#dropUnusableChips(actor);
      this.render();
      return ui.notifications.warn("That attack mode is no longer available.");
    }
    if(state.breakThings)clearTargets();
    else if (token && token !== this.token && !token.isTargeted) token.setTarget(true, { releaseOthers: true });
    const ctx = buildAttackContext({
      actor, token: this.token, item, actionKey: state.actionKey, damageKey: state.damageKey, chips: activeChips(actor),
    });
    state.mode = "busy";
    this.render();
    let ok = false;
    try {
      ok = await performAttack(this.#configure(ctx));
    } catch (err) {
      console.error(`${MODULE_ID} | attack failed`, err);
      ui.notifications.error(`Attack failed: ${err.message}. See the console (F12).`);
    }
    if (ok) {
      consumeRan(actor);
      this.cancel();
    } else {
      state.mode = "loaded";
      this.render();
    }
  }

  /** Run: the system's running die roll without its dialog, then Ran preselected on the next action only. */
  async #run(actor) {
    const mem = memoryFor(actor);
    if (mem.ran) {
      ui.notifications.info(`${actor.name} already ran this turn.`);
      return;
    }
    const system = actor.system;
    const keys = ["ground", "fly", "swim", "burrow"].filter((k) => !!system.pace?.[k]);
    const paceKey = system.pace?.base && system.pace[system.pace.base] ? system.pace.base : keys[0];
    if (!paceKey) return;
    let pace = system.pace[paceKey];
    const running = system.pace.running ?? { die: 6, mod: 0 };
    const mods = [];
    if (running.mod) mods.push({ label: game.i18n.localize("SWADE.Modifier"), value: running.mod });
    if (system.encumbered) {
      pace += 2;
      mods.push({ label: game.i18n.localize("SWADE.Encumbered"), value: -2 });
    }
    const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
    const paceLabel = `${game.i18n.localize("SWADE.Pace")} (${game.i18n.localize(`SWADE.Movement.Pace.${cap(paceKey)}.Label`)})`;
    mods.unshift({ label: paceLabel, value: pace });
    // As RollDialog builds it: the die, then each modifier as a labelled term.
    const modFormula = mods.map((m) => `${Number(m.value) < 0 ? "" : "+"}${m.value}[${m.label}]`).join("");
    const SwadeRoll = rollClass("SwadeRoll");
    const roll = new SwadeRoll(`1d${running.die}[${game.i18n.localize("SWADE.RunningDie")}]${modFormula}`, actor.getRollData(false), {
      rollType: "running",
    });
    roll.modifiers = mods;
    await roll.evaluate();
    const {modeData}=await import("./card.js");
    const mode=modeData();
    await show3d(roll,mode);
    await ChatMessage.implementation.create({...mode,
      speaker: ChatMessage.implementation.getSpeaker({ actor, token: this.token?.document }),
      sound:CONFIG.sounds.dice,
      content: cardHtml(heading(game.i18n.localize("SWADE.Running"),actor.name,this.token?.document?.texture?.src??actor.img),
        summary({total:roll.total,parts:[],modifiers:mods,evidence:rollEvidence(roll)},{caption:paceLabel,neutral:true})),
    });
    mem.ran = true;
    mem.ranPending = true;
    if(this.loaded) state.chips.add("ran");

    this.render();
  }
}

export function clearTargets() {
  for (const t of [...(game.user?.targets ?? [])]) t.setTarget(false, { releaseOthers: false });
}
