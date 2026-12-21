import {onCombatEvent} from "./combat-events.js";
// Area templates for powers, sized in squares (SWPF: 1 square = 1" on the battlemat), whatever the scene's
// grid units. SWADE 6.0.4 sizes its presets in scene units, so on 5 ft maps a Small Blast becomes 1 ft wide.
// Shapes follow SWADE's presets (regionPresets): blasts radius 1/2/3, Cone 9" with a 22.5° opening and a
// semicircular end, Stream 12" x 1".
import { MODULE_ID } from "./config.js";
import { regionStillNeeded } from "./lasting.js";

export const SHAPES = {
  sbt: { kind: "circle", r: 1, label: "Small" },
  mbt: { kind: "circle", r: 2, label: "Medium" },
  lbt: { kind: "circle", r: 3, label: "Large" },
  cone: { kind: "cone", len: 9, label: "Cone" },
  stream: { kind: "stream", len: 12, w: 1, label: "Stream" },
};

/** Native template flags, or an explicitly named shape on a damage action/item. */
export function nativeTemplateArea(item,{includePowers=false}={}) {
  if(!item||item.type==="power"&&!includePowers)return null;
  const shapes={};
  const flags=item.system?.templates??{};
  for(const [key,flag] of [["sbt","small"],["mbt","medium"],["lbt","large"],["cone","cone"],["stream","stream"]])if(flags[flag])shapes[key]=0;
  if(!Object.keys(shapes).length&&item.type!=="weapon"&&Object.values(item.system?.actions?.additional??{}).some(a=>a.type==="damage"&&a.override)){
    const description=String(item.system.description??"").split(/<[^>]*>\s*Craft\s*:/i)[0].replace(/<[^>]*>/g," ");
    const names=Object.values(item.system.actions.additional).filter(a=>a.type==="damage").map(a=>a.name).join(" ");
    const raw=[description,item.system.notes,names].join(" ");
    for(const [key,rx] of [["sbt",/\b(?:small blast template|sbt)\b/i],["mbt",/\b(?:medium blast template|mbt)\b/i],["lbt",/\b(?:large blast template|lbt)\b/i],["cone",/\bcone template\b/i],["stream",/\bstream template\b/i]])if(rx.test(raw))shapes[key]=0;
  }
  const base=Object.keys(shapes)[0];
  return base?{base,shapes,anchor:"point",native:true}:null;
}
const gs = () => canvas.grid.size;

function tokenRect(t) {
  return { x: t.document.x, y: t.document.y, w: t.w, h: t.h };
}
function center(t) {
  return { x: t.document.x + t.w / 2, y: t.document.y + t.h / 2 };
}

/**
 * The template's geometry in pixels.
 * anchor "point": a blast centred on the point. "self": a blast centred on the caster.
 * "caster": a cone or stream from the caster's edge toward the point.
 */
export function geometry(key, anchor, casterToken, point) {
  const s = SHAPES[key];
  if (!s) return null;
  const c = center(casterToken);
  if (s.kind === "circle") {
    const at = anchor === "self" || !point ? c : point;
    return { key, kind: "circle", x: at.x, y: at.y, r: s.r * gs() };
  }
  let dx = (point?.x ?? c.x + 1) - c.x, dy = (point?.y ?? c.y) - c.y;
  const len = Math.hypot(dx, dy) || 1;
  dx /= len; dy /= len;
  const px = -dy, py = dx;
  const half = Math.max(casterToken.w, casterToken.h) / 2;
  const o = { x: c.x + dx * half, y: c.y + dy * half };
  const pts = [];
  if (s.kind === "stream") {
    const L = s.len * gs(), w = s.w * gs() / 2;
    pts.push(o.x + px * w, o.y + py * w, o.x + dx * L + px * w, o.y + dy * L + py * w,
      o.x + dx * L - px * w, o.y + dy * L - py * w, o.x - px * w, o.y - py * w);
  } else {
    // Total length 9": the straight part plus the end semicircle whose diameter is the chord.
    const t = Math.tan((22.5 / 2) * Math.PI / 180);
    const Lt = s.len * gs() / (1 + t), w = Lt * t;
    const e = { x: o.x + dx * Lt, y: o.y + dy * Lt };
    pts.push(o.x, o.y);
    const a0 = Math.atan2(py, px);
    for (let i = 0; i <= 16; i++) {
      const a = a0 - (Math.PI * i) / 16;
      pts.push(e.x + Math.cos(a) * w, e.y + Math.sin(a) * w);
    }
  }
  return { key, kind: "polygon", points: pts, origin: o, angle: Math.atan2(dy, dx) * 180 / Math.PI };
}

function rectPoints(r, eps) {
  return [[r.x + eps, r.y + eps], [r.x + r.w - eps, r.y + eps], [r.x + r.w - eps, r.y + r.h - eps], [r.x + eps, r.y + r.h - eps]];
}

/** Separating axis test for two convex polygons given as [[x, y], ...]. */
function convexOverlap(a, b) {
  for (const poly of [a, b]) {
    for (let i = 0; i < poly.length; i++) {
      const [x1, y1] = poly[i], [x2, y2] = poly[(i + 1) % poly.length];
      const nx = y2 - y1, ny = x1 - x2;
      const proj = (p) => p.map(([x, y]) => x * nx + y * ny);
      const pa = proj(a), pb = proj(b);
      if (Math.max(...pa) <= Math.min(...pb) || Math.max(...pb) <= Math.min(...pa)) return false;
    }
  }
  return true;
}

/** SWPF Area Effect Attacks: "any target even partially beneath the template", on the token's footprint. */
export function covers(geom, token) {
  const r = tokenRect(token);
  const eps = 0.5;
  if (geom.kind === "circle") {
    const cx = Math.max(r.x, Math.min(geom.x, r.x + r.w)), cy = Math.max(r.y, Math.min(geom.y, r.y + r.h));
    return Math.hypot(geom.x - cx, geom.y - cy) < geom.r - eps;
  }
  const poly = [];
  for (let i = 0; i < geom.points.length; i += 2) poly.push([geom.points[i], geom.points[i + 1]]);
  return convexOverlap(poly, rectPoints(r, eps));
}

/** Tokens under the template that the user can see. The caster of a cone or stream is never inside it. */
export function tokensUnder(geom, casterToken) {
  return (canvas.tokens?.placeables ?? []).filter((t) => t.actor && t.visible !== false &&
    (game.user.isGM || !t.document.hidden) && !(geom.kind === "polygon" && t === casterToken) && covers(geom, t));
}

/** Distance in squares from the caster's footprint to a point (blast centres must be in range). */
export function squaresTo(casterToken, point) {
  const r = tokenRect(casterToken);
  const cx = Math.max(r.x, Math.min(point.x, r.x + r.w)), cy = Math.max(r.y, Math.min(point.y, r.y + r.h));
  return Math.max(Math.abs(point.x - cx), Math.abs(point.y - cy)) / gs();
}

// ---------- drawing (local preview) ----------

let gfx = null;

export function drawPreview(geom) {
  if (!geom || typeof PIXI === "undefined") return;
  const layer = canvas?.controls ?? canvas?.interface;
  if (!layer) return;
  if (!gfx || gfx.destroyed) {
    gfx = new PIXI.Graphics();
    gfx.eventMode = "none";
    layer.addChild(gfx);
  }
  gfx.clear();
  const color = 0xe07a1f;
  if (typeof gfx.drawCircle === "function") {
    gfx.lineStyle(2, color, 0.9);
    gfx.beginFill(color, 0.18);
    if (geom.kind === "circle") gfx.drawCircle(geom.x, geom.y, geom.r);
    else gfx.drawPolygon(geom.points);
    gfx.endFill();
  } else {
    if (geom.kind === "circle") gfx.circle(geom.x, geom.y, geom.r);
    else gfx.poly(geom.points);
    gfx.fill({ color, alpha: 0.18 }).stroke({ width: 2, color, alpha: 0.9 });
  }
}

export function clearPreview() {
  gfx?.clear?.();
}

// ---------- shared template (Region, created by the GM) ----------

/** Region data for the template, so every client sees where it landed. */
export function regionData(geom, name, combat) {
  const shape = geom.kind === "circle"
    ? { type: "circle", x: geom.x, y: geom.y, radius: geom.r }
    : { type: "polygon", points: geom.points };
  const data = {
    name, color: game.user.color?.css ?? game.user.color ?? "#e07a1f", shapes: [shape],
    visibility: globalThis.CONST?.REGION_VISIBILITY?.ALWAYS ?? 2,
    flags: { [MODULE_ID]: { area: true, at: combat ? { id: combat.id, round: combat.round, turn: combat.turn } : null } },
  };
  if (canvas.level?.id) data.levels = [canvas.level.id];
  return data;
}

/** GM: templates go when the turn moves on (design: end of the caster's turn), unless a lasting cast still runs. */
export function installAreaCleanup() {
  onCombatEvent("updateCombat", async (combat, changes) => {
    if (!game.user.isGM || !("turn" in changes || "round" in changes)) return;
    const scene = canvas?.scene;
    const ids = (scene?.regions ?? []).filter((r) => {
      const at = r.getFlag?.(MODULE_ID, "at");
      return r.getFlag?.(MODULE_ID, "area") && at && at.id === combat.id && (at.round !== combat.round || at.turn !== combat.turn) && !regionStillNeeded(r);
    }).map((r) => r.id);
    if (ids.length) await scene.deleteEmbeddedDocuments("Region", ids);
  });
}
