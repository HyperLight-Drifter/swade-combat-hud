import {nativeRuleModifier,nativeRuleChange} from "./native-data.js";
// One range/eligibility rule for active and passive Leadership. No persistent aura.
import {distanceInSquares,hasEdge} from "./swade.js";
export const commandRange=a=>hasEdge(a,"command-presence")?10:5;
export function commandEligible(source,target,{checkRange=true}={}){
  const a=source?.actor,b=target?.actor;
  return !!(a&&b&&source!==target&&a.uuid!==b.uuid&&source.document.disposition===target.document.disposition&&
    source.document.disposition!==0&&(!b.isWildcard||hasEdge(a,"natural-leader"))&&(!checkRange||distanceInSquares(source,target)<=commandRange(a)));
}
export function leadershipToken(actor,token=null){
  if(token?.actor?.uuid===actor?.uuid)return token;
  const tokens=(canvas?.tokens?.placeables??[]).filter(t=>t.actor?.uuid===actor?.uuid);
  return tokens.find(t=>t.controlled)??(tokens.length===1?tokens[0]:null);
}
export function leadershipBonus(actor,id,token=null){
  if(id==="fervor"&&nativeRuleModifier(actor,id,actor.system?.stats?.globalMods?.damage??[]))return null;
  if(id==="hold-the-line"&&nativeRuleChange(actor,id,"system.stats.toughness.value"))return null;
  const recipient=leadershipToken(actor,token);
  if(!recipient)return null;
  const leader=(canvas?.tokens?.placeables??[]).find(t=>!t.document.hidden&&!t.actor?.system.status?.isIncapacitated&&
    hasEdge(t.actor,id)&&commandEligible(t,recipient));
  if(!leader)return null; // Non-stacking bonuses; one qualifying source is sufficient.
  return {label:({"command":"Command","fervor":"Fervor","hold-the-line":"Hold the Line"})[id]+" ("+leader.name+")",value:1};
}
