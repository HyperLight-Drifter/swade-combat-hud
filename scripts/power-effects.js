// Native effects, even when created from the stock Core macros, remain
// authoritative. Recognize only the actual macro payload and target scope.
import {liveEffect} from "./native-data.js";
const changes=e=>e.system?.changes??e.changes??[];
const flag=e=>e.getFlag?.("swade-combat-hud","power")??e.flags?.["swade-combat-hud"]?.power;
const references=(actor,key,kind)=>{
  const m=String(key).match(/^@(Weapon|Skill)\{(.+)\}\[(.+)\]$/);
  if(!m||m[1]!==kind)return null;
  const items=Array.from(actor?.items??[]).filter(i=>i.type===kind.toLowerCase()&&(i.id===m[2]||i.name===m[2]));
  return {items:items.map(i=>i.id),field:m[3],reference:m[2]};
};
export function smiteEffectFor(actor,item){
  if(!actor||!item)return null;
  return Array.from(actor.appliedEffects??actor.effects??[]).find(e=>{
    if(!liveEffect(e))return false;
    const f=flag(e);
    if(f?.swid==="smite")return f.weaponId===item.id;
    if(e.name!=="Smite Modifiers"&&f?.swid!=="smite")return false;
    return changes(e).some(c=>{
      const r=references(actor,c.key,"Weapon");
      return r?.field==="system.actions.dmgMod"&&(r.items.includes(item.id)||r.reference===item.id||r.reference===item.name);
    });
  });
}
function sameTrait(actor,a,b){
  if(a===b)return true;
  const x=references(actor,a,"Skill"),y=references(actor,b,"Skill");
  return !!(x&&y&&x.field===y.field&&x.items.some(id=>y.items.includes(id)));
}
export function existingExternalPower(actor,data){
  const f=flag(data);
  if(!f)return null;
  if(f.swid==="smite"){
    const e=smiteEffectFor(actor,actor.items.get(f.weaponId));
    return e&&!flag(e)?e:null;
  }
  if(f.swid==="boostlower-trait"){
    const next=changes(data)[0];
    if(!next)return null;
    return Array.from(actor.effects??[]).find(e=>liveEffect(e)&&!flag(e)&&
      /^(Boost|Lower) /i.test(e.name)&&changes(e).some(c=>sameTrait(actor,c.key,next.key)&&Math.sign(Number(c.value))===Math.sign(Number(next.value))));
  }
  return null;
}
