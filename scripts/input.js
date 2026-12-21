// Canvas input while an action is loaded. Foundry never sees these clicks, so a loaded click can't
// select another token, start a drag or open a sheet.
//   left click on a token   = add or remove it as a target
//   double click anywhere   = perform (a token under the cursor is added first, never removed)
//   right click (no drag)   = cancel; right drag still pans the map
//   Esc                     = cancel (keybinding, main.js)

const DRAG_PX = 6;

/** Foundry's canvas element (<canvas id="board"> in every version; PIXI v7 calls it app.view, v8 app.canvas). */
export function boardEl() {
  return document.getElementById("board") ?? canvas?.app?.canvas ?? canvas?.app?.view ?? null;
}
const DOUBLE_MS = 450;

/** The visible token under a client point, topmost first. */
export function tokenAt(clientX, clientY) {
  if (!canvas?.ready) return null;
  let p;
  if (typeof canvas.canvasCoordinatesFromClient === "function") p = canvas.canvasCoordinatesFromClient({ x: clientX, y: clientY });
  else {
    const r = boardEl().getBoundingClientRect();
    p = canvas.stage.worldTransform.applyInverse({ x: clientX - r.left, y: clientY - r.top });
  }
  const hits = (canvas.tokens?.placeables ?? [])
    .filter((t) => t.visible && (game.user.isGM || !t.document.hidden))
    .filter((t) => t.bounds?.contains(p.x, p.y));
  if (!hits.length) return null;
  // Topmost: highest elevation, then the one drawn last.
  hits.sort((a, b) => (a.document.elevation ?? 0) - (b.document.elevation ?? 0) || (a.zIndex ?? 0) - (b.zIndex ?? 0));
  return hits.at(-1);
}

/** Canvas coordinates of a pointer event. */
export function canvasPoint(ev) {
  if (!canvas?.ready || !ev) return null;
  if (typeof canvas.canvasCoordinatesFromClient === "function") return canvas.canvasCoordinatesFromClient({ x: ev.clientX, y: ev.clientY });
  const r = boardEl().getBoundingClientRect();
  return canvas.stage.worldTransform.applyInverse({ x: ev.clientX - r.left, y: ev.clientY - r.top });
}

export function installInput(bar) {
  const onBoard = (ev) => canvas?.ready && ev.target === boardEl();
  const active = () => ["loaded", "busy"].includes(bar.stateMode);
  let rightDown = null;
  let lastClick = { t: 0, x: 0, y: 0 };

  const block = (ev) => {
    ev.stopPropagation();
    ev.stopImmediatePropagation();
    ev.preventDefault();
  };

  window.addEventListener("pointerdown", (ev) => {
    if (!active() || !onBoard(ev)) return;
    if (ev.button === 0) return block(ev);
    if (ev.button === 2) rightDown = { x: ev.clientX, y: ev.clientY };
  }, { capture: true });

  // Left button: swallow the rest of the gesture so Foundry's drag/select code never starts.
  for (const type of ["mousedown", "mouseup"]) {
    window.addEventListener(type, (ev) => {
      if (active() && onBoard(ev) && ev.button === 0) block(ev);
    }, { capture: true });
  }

  window.addEventListener("pointerup", (ev) => {
    if (ev.button !== 2 || !rightDown) return;
    const moved = Math.hypot(ev.clientX - rightDown.x, ev.clientY - rightDown.y) > DRAG_PX;
    rightDown = null;
    if (moved || bar.stateMode !== "loaded" || !onBoard(ev)) return;
    bar.cancel();
    // Foundry opens the Token HUD on a right click over a token; close it after its handler ran.
    setTimeout(() => canvas.hud?.token?.close?.(), 0);
  }, { capture: true });

  window.addEventListener("click", (ev) => {
    if (!active() || !onBoard(ev) || ev.button !== 0) return;
    block(ev);
    if (bar.stateMode !== "loaded") return;
    if (bar.distributing) {
      lastClick = { t:0, x:0, y:0 };
      bar.distribute(tokenAt(ev.clientX,ev.clientY));
      return;
    }
    // The browser's click count, with a timer as backup in case it is reset by the blocked mousedown.
    const now = performance.now();
    const near = Math.hypot(ev.clientX - lastClick.x, ev.clientY - lastClick.y) <= DRAG_PX * 2;
    const isDouble = ev.detail >= 2 || (now - lastClick.t <= DOUBLE_MS && near);
    lastClick = isDouble ? { t: 0, x: 0, y: 0 } : { t: now, x: ev.clientX, y: ev.clientY };
    const token = tokenAt(ev.clientX, ev.clientY);
    if (isDouble) bar.perform(token, ev);
    else bar.toggleTarget(token, ev);
  }, { capture: true });

  window.addEventListener("dblclick", (ev) => {
    if (active() && onBoard(ev)) block(ev);
  }, { capture: true });

  window.addEventListener("pointermove", (ev) => {
    if (bar.stateMode === "loaded") bar.updateBadge(ev);
  }, { capture: true, passive: true });
}
