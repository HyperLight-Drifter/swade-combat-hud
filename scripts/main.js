import {loadNativeRules} from "./rules.js";
import {loadNativeChips} from "./config.js";
import {handleTactician,renderTactician} from "./tactician.js";
import {handleInspiration} from "./inspiration.js";
import {installEdgeAbilities,handleAbility} from "./edge-abilities.js";
import {installRecovery,finishBleeding} from "./recovery.js";
import {loadNetworking} from "./edge-mods.js";
import {handleCheck,renderCheck,installDefense} from "./checks.js";
import {installExpiry} from "./extras.js";
// SWADE Action Bar initialization and system hooks.
import { MODULE_ID } from "./config.js";
import { ActionBar } from "./bar.js";
import { installInput } from "./input.js";
import { onRenderChatMessage, handleCardRequest, installSoakPrompt } from "./card.js";
import { handlePowerRequest, installResistPrompt } from "./powers.js";
import { installAreaCleanup } from "./templates.js";
import { installLasting, handleLastingRequest } from "./lasting.js";
import { installReminders } from "./turnfx.js";
import { installSheetClicks } from "./sheet.js";
import { onDefaultAttackMods } from "./swade.js";
import { preselectZones, resetTurnMemory, state } from "./state.js";

import { installRequests } from "./turns.js";
import { installPopups } from "./popups.js";
import { loadImprovised } from "./improvised.js";
let bar = null;

Hooks.once("init", () => {
  game.settings.register(MODULE_ID, "enabled", {
    name: "Use the action bar",
    hint: "Replaces the macro hotbar with the action bar on this computer.",
    scope: "client",
    config: true,
    type: Boolean,
    default: true,
    requiresReload: true,
  });
  game.settings.register(MODULE_ID, "playersApplyAll", {
    name: "Players can use Apply to all",
    hint: "Off: only the GM sees Apply to all on attack cards. On: the attacker's owner sees it too, and the GM's client applies the damage (a GM must be online).",
    scope: "world",
    config: true,
    type: Boolean,
    default: false,
  });

  game.keybindings.register(MODULE_ID, "cancel", {
    name: "Cancel the loaded action",
    editable: [{ key: "Escape" }],
    precedence: CONST.KEYBINDING_PRECEDENCE.PRIORITY,
    onDown: () => {
      if (!bar || state.mode === "idle" || state.mode === "busy") return false;
      bar.cancel();
      return true;
    },
  });

  // Cover and Illumination chips join the system's own non-stacking choice (worse one wins).
  Hooks.on("swadeCalculateDefaultAttackMods", onDefaultAttackMods);
  Hooks.on("renderChatMessageHTML", onRenderChatMessage);
  Hooks.on("renderChatMessageHTML", renderCheck);
  Hooks.on("renderChatMessageHTML",renderTactician);
});

Hooks.once("ready", () => {
  if(game.system.id!=="swade")return;
  loadNativeRules();loadNativeChips();
  installAreaCleanup();
  installLasting();
  installEdgeAbilities();
  installReminders();
  installResistPrompt();
  installRequests((req,user)=>req.tactician?handleTactician(req,user):req.inspiration?handleInspiration(req,user):req.edgeAbility?handleAbility(req,user):req.bleedingEffect?finishBleeding(req,user):req.check?handleCheck(req,user):req.lasting?handleLastingRequest(req,user):req.power?handlePowerRequest(req,user):handleCardRequest(req,user));
  installPopups();
  loadImprovised();
  loadNetworking();
  installDefense();
  installExpiry();
  installSoakPrompt();
  if (game.system.id !== "swade") return;
  if (!game.settings.get(MODULE_ID, "enabled")) return;

  installRecovery();
  bar = new ActionBar();
  bar.mount();
  installInput(bar);
  installSheetClicks();
  globalThis.swadeActionBar = bar;

  if (game.user.isGM && game.modules.get("betterrolls-swade2")?.active) {
    ui.notifications.warn("SWADE Action Bar: Better Rolls 2 is active. Both modules post attack cards; disable one of them to test the action bar.", { permanent: true });
  }

  const rerender = () => bar.render();
  Hooks.on("controlToken", () => bar.onActorChange());
  Hooks.on("canvasReady", () => bar.onActorChange());
  Hooks.on("targetToken", (user) => {
    if (user !== game.user) return;
    // SWADE map zones (attack-modifier Regions) under a single target preselect cover and lighting.
    if (state.mode === "loaded" && preselectZones(bar.actor, bar.token)) return bar.render();
    if (state.mode === "loaded" && ["attack","power","abilities","inventory","deal-damage","test","support","push","grapple"].includes(state.verb)) return bar.render();
    bar.updateBadge();
  });
  Hooks.on("updateActor", (doc) => bar.maybeRender(doc));
  for (const h of ["createActiveEffect", "updateActiveEffect", "deleteActiveEffect", "createItem", "updateItem", "deleteItem"]) {
    Hooks.on(h, (doc) => bar.maybeRender(doc));
  }
  Hooks.on("updateCombat", (combat, change) => {
    if ("turn" in change || "round" in change) {
      resetTurnMemory();
      if (state.mode === "loaded" || state.mode === "choosing") bar.cancel({ keepTargets: false });
      else rerender();
    }
  });
  Hooks.on("updateCombatant", rerender);
  Hooks.on("combatStart", () => { resetTurnMemory(); rerender(); });
  Hooks.on("deleteCombat", () => {
    resetTurnMemory();
    rerender();
  });
  Hooks.on("collapseSidebar", rerender);
  Hooks.on("renderSidebar", rerender);
});
