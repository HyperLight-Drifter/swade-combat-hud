// SWADE's direct @Weapon changes are merged into one prepared action field
// instead of carrying the conditional metadata that trait/global effects have.
// Recover native additive changes by source, not by enchantment name or prose.
const path=(damage)=>damage?"dmgMod":"traitMod";
const valueOf=(item,damage)=>item?.system?.actions?.[path(damage)];
const nonempty=v=>v!=null&&v!==""&&v!==0&&v!=="0";
const changePattern=/^@Weapon\{(.+)\}\[system\.actions\.(dmgMod|traitMod)\]$/i;
function activeEffects(actor,item){
  // Applied effects includes transferable effects of equipped items, and is
  // Foundry's authoritative list. Still respect explicit disabled/suppressed state.
  const source=actor?.appliedEffects??[...(actor?.effects??[]),...Array.from(actor?.items??[]).flatMap(i=>[...(i.effects??[])].filter(e=>e.transfer!==false))];
  const unique=new Map();
  // SWADE also applies non-transferred "modifier" effects directly on the item.
  // Include them when reconstructing the field so a passive crafted bonus isn't lost.
  const direct=[...(item?.effects??[])].filter(e=>e.type==="modifier");
  for(const e of [...source,...direct]){
    if(!e||e.disabled||e.isSuppressed||e.active===false||e.parent?.documentName==="Item"&&e.transfer===false&&!direct.includes(e))continue;
    unique.set(e.uuid??(e.parent?.uuid+":"+e.id),e);
  }
  return [...unique.values()];
}
export function weaponActionEffects(actor,item,damage=false){
  if(item?.type!=="weapon")return null;
  const target=actor?.items?.get?.(item.id)??item;
  const entries=[];
  let found=false, unsupported=false;
  for(const e of activeEffects(actor,target)){
    const changes=e.system?.changes??e.changes??[];
    for(const [index,ch] of Array.from(changes).entries()){
      const match=String(ch.key??"").match(changePattern);
      const direct=e.type==="modifier"&&e.parent?.id===target.id&&ch.key==="system.actions."+path(damage);
      if(!direct&&(!match||match[2].toLowerCase()!==path(damage).toLowerCase()))continue;
      const name=direct?target.id:match[1].trim();
      if(name!==target.id&&name!==target.name)continue;
      found=true;
      if(ch.type!=="add"&&ch.mode!==2){unsupported=true;continue;}
      // For a same-named copy of an enchanted weapon, use the actual bearing
      // weapon when the effect was attached to such a weapon by name.
      const owner=e.parent;
      if(owner?.type==="weapon"&&name===owner.name&&owner.id!==target.id)continue;
      if(!nonempty(ch.value))continue;
      entries.push({label:e.name??target.name,value:ch.value,ignore:!!e.system?.conditionalEffect,
        effectID:e.id,edgeKey:"weapon-effect:"+(e.uuid??(owner?.uuid+":"+e.id))+":"+path(damage)+":"+index,schOwner:actor?.uuid,
        schScope:"weapon:"+target.id,schRule:null});
    }
  }
  if(!found||unsupported)return null;
  const raw=target._source??target.toObject?.(true);
  if(!raw?.system?.actions)return null; // never guess which portion of the prepared value is original
  return {base:valueOf(raw,damage),entries};
}
export function weaponEffectPreview(actor,item,damage=false){
  return weaponActionEffects(actor,item,damage)?.entries??[];
}
export function itemTraitModifiers(item){
  const mods=[...(item?.traitModifiers??[])], scoped=weaponActionEffects(item?.actor,item,false);
  if(!scoped)return mods;
  // SWADE's getter places the prepared item trait modifier first.
  if(valueOf(item,false))mods.shift();
  if(nonempty(scoped.base))mods.unshift({label:item.name+" "+game.i18n.localize("SWADE.ItemTraitMod"),value:scoped.base});
  return [...mods,...scoped.entries];
}
export function itemDamageModifiers(item){
  const original=game.swade.itemChatCardHelper.getDamageMod(item);
  const scoped=weaponActionEffects(item?.actor,item,true);
  if(!scoped)return original?[original]:[];
  const out=[];
  if(nonempty(scoped.base))out.push({label:String(scoped.base).startsWith("@")?"":item.name+" "+game.i18n.localize("SWADE.ItemDmgMod"),value:scoped.base});
  return [...out,...scoped.entries];
}
