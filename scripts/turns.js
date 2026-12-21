import {traitOutcome} from "./roll-results.js";
import { MODULE_ID } from "./config.js";
import { getTrait, rollTrait, traitDice, confirmExtraCritfail, show3d, rollEvidence } from "./swade.js";
import { heading, summary, resultLine, cardHtml } from "./view.js";

// Player requests go through the player's own User document. Foundry supplies the
// initiating userId to updateUser. Never authorize a GM action from a claimed socket id.
let queue = Promise.resolve();
const pending = new Map();
const channel = 'module.' + MODULE_ID;
function enqueue(task) {
  const result = queue.then(task);
  queue = result.catch(() => {});
  return result;
}
export function installRequests(handler) {
  game.socket.on(channel, reply => {
    if (reply?.recipient === game.user.id) pending.get(reply.nonce)?.(reply.error);
  });
  Hooks.on("updateUser", (user, change, options, userId) => {
    if (game.user !== game.users.activeGM || user.id !== userId || !user.active) return;
    const raw = change.flags?.[MODULE_ID]?.request;
    if (typeof raw !== "string" || raw.length > 4096) return;
    let req;
    try { req = JSON.parse(raw); } catch { return; }
    if (!req?.nonce) return;
    const reply = error => game.socket.emit(channel, { recipient: user.id, nonce: req.nonce, error });
    enqueue(() => req.turnAction ? handleTurn(req, user) : handler(req, user))
      .then(() => reply(null), err => { console.error(MODULE_ID, err); reply(err.message); });
  });
}

export async function request(data, handler = handleTurn) {
  if (game.user.isGM) return enqueue(() => handler(data, game.user));
  if (!game.users.activeGM) throw Error("An active GM is needed to update combat and shared cards.");
  const nonce = foundry.utils.randomID();
  return new Promise((resolve, reject) => {
    const done = error => {
      clearTimeout(timer);
      pending.delete(nonce);
      if (error) reject(Error(error)); else resolve();
    };
    const timer = setTimeout(() => done("No GM response. Check the card or tracker before retrying."), 45000);
    pending.set(nonce, done);
    game.user.setFlag(MODULE_ID, "request", JSON.stringify({ ...data, nonce })).catch(e => done(e.message));
  });
}

function eligible(c) {
  const s = c?.actor?.system.status;
  return !!s && !c.turnLost && !c.isDefeated && !s.isIncapacitated && !s.isShaken && !s.isStunned;
}
export function turnOptions(token) {
  const fight = game.combat;
  const c = token?.combatant;
  if (!fight?.started || !c || c.parent !== fight || fight.system.awaitingNextRound ||
      !(game.user.isGM || c.isOwner)) return {};
  const current = fight.combatant === c;
  const held = !!c.roundHeld;
  return { current, held, canHold: eligible(c) && (current || held), c };
}
export function turnCommand(token, turnAction) {
  const { c } = turnOptions(token);
  if (!c) return;
  return request({ turnAction, id: c.id, combat: c.parent.id, round: c.parent.round, active: c.parent.combatant?.id });
}

async function athletics(c) {
  const a = c.actor;
  const skill = getTrait("athletics", a);
  const result = await rollTrait(a, skill, { flavour: "Interrupt", additionalMods: [] });
  if (!result) throw Error("Interrupt cancelled.");
  const { roll } = result;
  const {dice,crit,confirm,total}=await traitOutcome(a,roll);
  return {total,crit,dice,confirm,mods:result.modifiers??[],evidence:rollEvidence(roll)};
}
async function interrupt(c, other) {
  const fight = c.parent;
  if (c.hasJoker && c.roundHeld === fight.round) return c.actNow();
  const a = await athletics(c);
  const b = await athletics(other);
  if (fight.combatant !== other || !c.roundHeld || !eligible(c)) throw Error("Turn changed during interrupt.");
  const diff = (a.crit || b.crit) ? Number(b.crit) - Number(a.crit) : a.total - b.total;
  const order = diff > 0 ? "Acts first" : diff < 0 ? "Acts after" : "Simultaneous";
  const line = (r, who) => summary(r, { caption: who.name + " · Athletics", label: "Athletics", neutral: true });
  await ChatMessage.implementation.create({
    speaker: ChatMessage.implementation.getSpeaker({actor:c.actor,token:c.token}),
    content: cardHtml(heading("Interrupt", c.name + " \u2192 " + other.name, c.token?.texture?.src ?? c.actor.img),
      line(a, c), line(b, other), resultLine("<b>" + order + "</b>"))
  });
  // There is no simultaneous tracker slot. On a tie keep the current token first.
  if (fight.combatant !== other || !c.roundHeld) return;
  if (diff > 0) await c.actNow(); else await c.actAfterCurrentCombatant();
}

async function handleTurn(req, user) {
  const fight = game.combat;
  const c = fight?.combatants.get(req.id);
  if (!fight?.started || !c || fight.id !== req.combat || fight.round !== req.round ||
      fight.combatant?.id !== req.active || fight.system.awaitingNextRound ||
      !(user.isGM || c.actor?.testUserPermission(user, "OWNER"))) return;
  const current = c === fight.combatant;
  if (!eligible(c)) return;
  if (req.turnAction === "hold" && current && !c.roundHeld) {
    if (c.actor.statuses.has("holding")) throw Error("This actor already has a Hold effect.");
    await c.toggleHold();
    if (fight.combatant === c && c.roundHeld) await fight.nextTurn();
    return;
  }
  if (!c.roundHeld) return;
  if (req.turnAction === "resume") return current ? c.toggleHold() : c.actAfterCurrentCombatant();
  if (req.turnAction === "interrupt" && !current && fight.combatant?.actor) return interrupt(c, fight.combatant);
}
