// Canonical content identity and native modifier provenance. Semantic rules can
// explicitly identify their source through an origin or flags.swade-combat-hud.ruleId.
// An exact effect name matching an owned rule is a compatibility fallback, NOT
// a general label/value deduplicator. Unknown or independent effects are retained.
export const ruleId = s => String(s ?? "").toLowerCase().replace(/[^a-z0-9]/g,"");
export const liveEffect = e => !!e && !e.disabled && !e.isSuppressed && !e.duration?.expired && e.active!==false;
export function ruleItem(actor,id,{types=["edge","ability","hindrance"],byName=false}={}) {
  const items=Array.from(actor?.items??[]).filter(i=>types.includes(i.type));
  return items.find(i=>i.system?.swid===id)??(byName?items.find(i=>ruleId(i.name)===ruleId(id)):undefined);
}
export function actorRank(a) {
  const n=Math.max(0,Number(a?.system?.advances?.value)||0);
  return globalThis.game?.swade?.util?.getRankFromAdvance?.(n)??Math.min(4,Math.floor(n/4));
}
export function effectsOf(a) {
  return [...a?.appliedEffects??[],...a?.effects??[],...Array.from(a?.items??[]).flatMap(i=>[...i.effects??[]])];
}
function originOf(e) {
  if(e?.parent?.documentName==="Item")return e.parent;
  try {return e?.origin&&typeof fromUuidSync==="function"?fromUuidSync(e.origin):null;}catch{return null;}
}
export function effectOwnsRule(a,e,id) {
  if(!liveEffect(e))return false;
  const explicit=e.getFlag?.("swade-combat-hud","ruleId")??e.flags?.["swade-combat-hud"]?.ruleId??e.flags?.["swade-combat-hud"]?.power?.swid;
  if(explicit)return ruleId(explicit)===ruleId(id);
  const source=originOf(e);
  if(source?.documentName==="Item"||source?.type&&source?.system?.swid)return source.system?.swid===id;
  const item=ruleItem(a,id,{byName:true});
  if(item?.effects?.some(x=>x===e||x.uuid&&x.uuid===e.uuid))return true;
  // Actor-level custom equivalents: exact semantic name of an owned rule,
  // not a loose substring or numerical equality. Explicit ruleId handles renames.
  return !!item && [item.name,id].some(n=>ruleId(n)===ruleId(e.name));
}
export function modifierOwnsRule(a,m,id) {
  if(m?.schOwner&&a?.uuid&&m.schOwner!==a.uuid)return false;
  if(m?.edgeKey==="rule:"+id||m?.ruleId===id)return true;
  if(!m?.effectID)return false;
  return effectsOf(a).some(e=>e.id===m.effectID&&(!m.effectUuid||!e.uuid||m.effectUuid===e.uuid)&&effectOwnsRule(a,e,id));
}
export function nativeRuleModifier(a,id,mods=[]) {
  return mods.some(m=>modifierOwnsRule(a,m,id));
}
export function nativeRuleChange(a,id,key) {
  return effectsOf(a).some(e=>effectOwnsRule(a,e,id)&&
    (e.parent?.documentName!=="Item"||e.transfer!==false)&&
    (e.system?.changes??e.changes??[]).some(c=>c.key===key));
}
// Preserve data that can trace a contribution to a single native effect/scope.
export function modifierRecord(m) {
  const out={label:m.label,value:m.value};
  for(const key of ["effectID","effectUuid","edgeKey","legacyEdgeKey","schBennyKind","schBennyKey","schOwner","schScope","schRule","ruleId","ignore","evidence"])
    if(m[key]!==undefined)out[key]=m[key];
  return out;
}

export function rawRollMods(roll,fallback=[]){
  return roll?.options?.modifiers??roll?.modifiers??fallback;
}
