// Common result evidence for all Trait workflows. Individual actions decide
// whether to keep a die set, a scalar roll, or a damage result.
import {show3d,traitDice,confirmExtraCritfail,recordModifiers,rollEvidence,rollSnapshot} from "./swade.js";
export async function traitOutcome(actor,roll,mode,{display=true}={}){
  if(display)await show3d(roll,mode);
  const dice=traitDice(roll);
  let crit=!!roll.isCritfail,confirm=null,confirmation=null;
  if(crit&&!actor.isWildcard&&!roll.groupRoll){
    const checked=await confirmExtraCritfail(roll);
    crit=checked.critfail;confirmation=checked.confirm;
    if(confirmation){confirm=confirmation.total;if(display)await show3d(confirmation,mode);}
  }
  return {dice,crit,confirm,confirmation,total:Math.max(...dice.filter(d=>!d.discarded).map(d=>d.result))};
}
export async function record(actor,label,roll,mods,mode){
  const {dice,crit,confirm,total}=await traitOutcome(actor,roll,mode);
  return {inspirationId:foundry.utils.randomID(),label,roll:roll.toJSON(),mods:recordModifiers(mods),dice,crit,confirm,evidence:rollEvidence(roll),total};
}
export function keepTrait(old,next){
  if(!old)return next;
  const take=next.crit||old.crit||next.total>old.total;
  return {...(take?next:old),inspirationId:old.inspirationId,
    history:[...old.history??[],take?old.total:next.total],
    pastRolls:[...old.pastRolls??[],{...rollSnapshot(take?old:next),label:"Not kept · "+old.label}]};
}
