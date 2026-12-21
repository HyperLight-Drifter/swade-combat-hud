// Treat a consumable as a delivery mechanism for a native power, not a second power implementation.
import {MODULE_ID} from "./config.js";
const norm=s=>String(s??"").trim().toLowerCase();
export function itemPowerMode(item){
  if(item?.type!=="consumable")return null;
  const c=norm(item.system.category);
  return /^(potion|potions)$/.test(c)?"potion":/^(scroll|scrolls)$/.test(c)?"scroll":/^(wand|wands)$/.test(c)?"wand":null;
}
export function itemPowerRefs(item){
  const description=String(item?.system?.description??"");
  // The actual SWPF item link is labelled "See power". The shared Craft
  // paragraph can contain example links to entirely different powers.
  const labelled=description.match(/see power\s*:[\s\S]*?(?=<\/p>|<\/div>|$)/i)?.[0];
  const html=labelled??description.split(/(?:<strong>|<b>)?\s*Craft\s*:/i)[0];
  const refs=[...html.matchAll(/@(?:Compendium|UUID)\[([^\]]+)\]|data-uuid=["']([^"']+)["']/gi)].map(m=>m[1]??m[2]);
  return [...new Set(refs.filter(r=>/\.swpf-powers\.|(?:^|\.)Item\./i.test(r)))];
}
async function resolvePower(ref){
  const r=ref.startsWith("Compendium.")||ref.startsWith("Item.")||ref.startsWith("Actor.")?ref:"Compendium."+ref;
  let d;try{d=await fromUuid(r);}catch{}
  if(d?.type==="power")return d;
  // SWPF legacy links use the item name rather than a document ID.
  const m=r.match(/^Compendium\.([^\.]+\.[^\.]+)\.(?:Item\.)?(.+)$/);
  if(!m)return null;
  const pack=game.packs.get(m[1]);if(!pack)return null;
  const index=await pack.getIndex();
  const hit=[...index].filter(x=>norm(x.name)===norm(m[2]));
  if(hit.length!==1)return null;
  d=await pack.getDocument(hit[0]._id);return d?.type==="power"?d:null;
}
export async function resolveItemPower(item){
  const mode=itemPowerMode(item);if(!mode)return null;
  const docs=new Map();
  for(const ref of itemPowerRefs(item)){const d=await resolvePower(ref);if(d)docs.set(d.uuid,d);}
  // An unlinked variant whose title names exactly one power before a modifier suffix.
  if(!docs.size){
    const whole=String(item.name).replace(/^(?:potion|scroll|wand) of (?:minor |major )?/i,"").split(/[,(]/)[0].trim();
    if(whole){const d=await resolvePower("swpf-core-rules.swpf-powers."+whole);if(d)docs.set(d.uuid,d);}
  }
  if(docs.size!==1)return null;
  const source=[...docs.values()][0],data=source.toObject();
  const originalName=data.name;
  data._id=item.id;data.name=item.name;data.img=item.img;data.system.innate=false;
  data.flags={...(data.flags??{}),[MODULE_ID]:{...(data.flags?.[MODULE_ID]??{}),itemPower:{mode,id:item.id,source:source.uuid,powerName:originalName,major:/\bmajor\b/i.test(item.name),notes:String(item.system.notes??"")}}};
  return data;
}
export const itemPowerMeta=item=>item?.getFlag?.(MODULE_ID,"itemPower")??item?.flags?.[MODULE_ID]?.itemPower??null;
export function itemPowerDoc(actor,data){
  if(!actor||!data)return null;
  return new CONFIG.Item.documentClass(foundry.utils.deepClone(data),{parent:actor});
}
export function cardPowerItem(card,actor=fromUuidSync(card.actorUuid)){
  return card.power?.itemUse?.data?itemPowerDoc(actor,card.power.itemUse.data):actor?.items?.get(card.itemId);
}
export function availableItemCharges(item){
  const q=Number(item?.system?.quantity)||0;
  if(!q)return 0;
  const c=item.system.charges?.hasCharges?(item.system.charges.default??item.system.charges.charges?.[0]):null;
  return c?(q-1)*(Number(c.max)||0)+(Number(c.value)||0):q;
}
export function itemCastData(item){
  const meta=itemPowerMeta(item);
  return meta?{...meta,data:item.toObject(),spent:false}:null;
}
export function shouldConsume(mode,success,critfail){
  return mode==="wand"||mode==="potion"||mode==="weapon"||mode==="area-item"||mode==="scroll"&&(success||critfail);
}
