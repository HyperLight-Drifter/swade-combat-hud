// One place for every popup: a host in the middle of the screen that shows one popup at a time.
// Popups the user opens (reroll, confirm) go to the front; popups the game raises
// (Soak, resisting a Push, recovery, Conviction) wait their turn in arrival order.
const queue = [];
let host = null;

function hostEl() {
  if (!host?.isConnected) {
    host = document.createElement("div");
    host.id = "sch-prompts";
    document.body.append(host);
  }
  return host;
}

/**
 * MG 2026-12-20: popups open in the middle of the screen (above the bar was too low to notice): horizontally centred
 * on the bar (the canvas area), the top at 30% of the window height, never overlapping the bar.
 */
export function placePopups() {
  if (!host?.isConnected) return;
  const bar = document.getElementById("sch-bar")?.getBoundingClientRect();
  const visible = bar && bar.height > 0 && bar.width > 0;
  const top = Math.round(window.innerHeight * 0.3);
  const floor = visible ? bar.top - 8 : window.innerHeight - 16;
  host.style.top = `${top}px`;
  host.style.bottom = "";
  host.style.left = visible ? `${Math.round(bar.left + bar.width / 2)}px` : "50%";
  host.style.maxHeight = `${Math.max(160, Math.round(floor - top))}px`;
}

function update() {
  const h = hostEl();
  queue.forEach((el, i) => {
    el.hidden = i > 0;
    if (el.parentElement !== h) h.append(el);
  });
  h.hidden = !queue.length;
  placePopups();
}

/** Show a popup element. front: shown now, ahead of any queued popup. */
export function showPopup(el, { front = false } = {}) {
  if (queue.includes(el)) return update();
  if (front) queue.unshift(el);
  else queue.push(el);
  update();
}

/** Close a popup; the next one in the queue appears. */
export function closePopup(el) {
  const i = queue.indexOf(el);
  if (i >= 0) queue.splice(i, 1);
  el?.remove();
  if (host) update();
}

export function installPopups() {
  window.addEventListener("resize", placePopups);
}
