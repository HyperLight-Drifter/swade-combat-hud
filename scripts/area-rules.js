import {MODULE_ID} from "./config.js";

// Reusable SWPF area-attack procedures. Geometry is expressed in the HUD's
// existing pixel-based blast template; distances and the range bands are in squares.
export function deviationPlan({shape,trait,weapon,description="",distance,source,geom,range,gridSize,sceneId}) {
  if(shape?.kind!=="circle"||!geom||!source||!Number.isFinite(distance)||distance<0||!(gridSize>0))return null;
  const thrown=trait==="athletics"&&(weapon||/\bthrow(?:n|s|ing)?\b/i.test(description));
  const fired=trait==="shooting"&&(weapon||/\b(?:projectile|fire[ds]?)\b/i.test(description));
  if(!thrown&&!fired)return null;
  const multiplier=range?distance>range.long?4:distance>range.medium?3:distance>range.short?2:1:1;
  return {dice:thrown?1:2,multiplier,distance,source:{x:source.x,y:source.y},original:{...geom},gridSize,sceneId};
}
export function deviationLanding(plan,distanceRoll,clock) {
  if(!Number.isFinite(distanceRoll)||distanceRoll<0||!Number.isInteger(clock)||clock<1||clock>12)throw Error("Invalid deviation dice.");
  const distance=Math.min(distanceRoll*plan.multiplier,plan.distance/2);
  // 12 o'clock points along the line from thrower to intended impact.
  const angle=Math.atan2(plan.original.y-plan.source.y,plan.original.x-plan.source.x)+clock*Math.PI/6;
  return {distance,clock,geom:{...plan.original,x:plan.original.x+Math.cos(angle)*distance*plan.gridSize,y:plan.original.y+Math.sin(angle)*distance*plan.gridSize}};
}

// Explicit text or an opt-in flag; never infer that all templates can be Evaded.
// Exceptional partial-damage rules require their bespoke adjudication.
export function evadeMode(item) {
  const hint=item?.flags?.[MODULE_ID]?.evade;
  if(hint===true||hint==="negate")return "negate";
  if(hint===false)return null;
  if(hint==="manual")return "manual";
  const raw=[item?.system?.description,item?.system?.notes].join(" ")
    .replace(/<[^>]*>/g," ").replace(/@(?:UUID|Compendium)\[[^\]]+\](?:\{([^}]+)\})?/g,"$1").split(/\bCraft\s*:/i)[0].replace(/\s+/g," ");
  if(!/\b(?:evade|evaded)\b/i.test(raw)||/\b(?:cannot|can not|can't|may not)\s+(?:be\s+)?evad(?:e|ed)\b/i.test(raw))return null;
  if(/\b(?:half damage|half the damage)\b/i.test(raw))return "manual";
  return /\b(?:(?:can|may|must|could)\s+(?:be\s+)?evad(?:e|ed)|fails? to evade|evade or take)\b/i.test(raw)?"negate":"manual";
}
export function evadeOutcome(row) {
  if(row?.waived)return "affected";
  if(!row?.roll)return "pending";
  return row.roll.crit||row.roll.total<4?"affected":"resisted";
}
