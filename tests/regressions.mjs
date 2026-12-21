import assert from "node:assert/strict";
globalThis.game={i18n:{localize:k=>k==="SWADE.Modifier"?"Modifier":k},settings:{get:()=>false},user:{isGM:true,bennies:5,spendBenny:async()=>true},swade:{util:{}}};
globalThis.ui={notifications:{warn(){},info(){}}};
globalThis.CONFIG={SWADE:{rollModifiers:{range:{modifiers:{medium:{label:"Medium",value:-2},long:{label:"Long",value:-4},extreme:{label:"Extreme",value:-8}}},cover:{modifiers:{light:{label:"SWADE.Cover.Light",value:-2},medium:{label:"SWADE.Cover.Medium",value:-4}}},trait:{modifiers:{targetVulnerable:{label:"SWADE.TargetVulnerable",value:"+2"}}}}}};
globalThis.canvas={ready:true,grid:{isGridless:true,distance:5,measurePath:([a,b])=>({distance:Math.abs(a.x-b.x)*5})},tokens:{placeables:[]}};
globalThis.Hooks={on(){},once(){},call(){},callAll(){}};
globalThis.foundry={utils:{deepClone:structuredClone,randomID:()=>"id"},dice:{terms:{}}};
let passed=0;
function test(name,fn){return Promise.resolve().then(fn).then(()=>{passed++;console.log("PASS",name);});}
const {magusRollMods,recallAmount}=await import("../scripts/magus.js");
const {applyEdgeMods}=await import("../scripts/edge-mods.js");
const {nativeRuleModifier,nativeRuleChange,rawRollMods}=await import("../scripts/native-data.js");
const {arcaneResistance,castCost}=await import("../scripts/powers.js");
const {adjustTargetMods,assignedModifiers,resolveDefense,recordModifiers}=await import("../scripts/swade.js");
const {powerPool,castPayable,settlePP,changePP,rechargePool,payer,spendBennyFor}=await import("../scripts/resources.js");
const {prepareReroll}=await import("../scripts/rollui.js");
const {row,chip,panel}=await import("../scripts/components.js");
const {applyEntangled}=await import("../scripts/status.js");
const {existingExternalPower,smiteEffectFor}=await import("../scripts/power-effects.js");
const {state}=await import("../scripts/state.js");
const {keepTrait}=await import("../scripts/roll-results.js");
const actor=(items=[],effects=[])=>({uuid:"Actor.A",type:"npc",name:"Test",items,effects,appliedEffects:effects,system:{stats:{globalMods:{},toughness:{value:8,armor:2}},status:{},powerPoints:{general:{value:10,max:20}},attributes:{smarts:{die:{sides:8}}},wounds:{value:0,max:3}},itemTypes:{armor:[],shield:[]},getFlag(){},statuses:new Set()});
const edge=(swid,name=swid)=>({type:"edge",documentName:"Item",system:{swid},name,effects:[]});
const trait={id:"F",name:"Fighting",system:{swid:"fighting",attribute:"agility",die:{modifier:0},effects:[]}};
await test("Arcane Accuracy preserves native modifier and genuine base",()=>{
 const a=actor([edge("magus")],[{id:"acc",getFlag:()=>({kind:"accuracy",value:1})}]);
 const mods=[{label:"Arcane Accuracy (+1)",effectID:"acc",value:1},{label:"Fighting Modifier",value:2}];
 assert.deepEqual(magusRollMods(a,trait,mods),mods);
});
await test("Native Alertness, actor-level equivalent and independent source",()=>{
 const e=edge("alertness","Alertness"),notice={id:"N",name:"Notice",system:{swid:"notice",attribute:"smarts",effects:[]}};
 const native={id:"E",uuid:"Actor.A.Item.I.ActiveEffect.E",name:"Alertness",parent:e,system:{changes:[{key:"@Skill{Notice}[system.die.modifier]",value:2}]}};
 e.effects=[native];let a=actor([e],[native]);
 const mod={label:"Alertness",value:2,effectID:"E"};
 assert.equal(applyEdgeMods(a,notice,[mod],{verb:"trait"}).length,1);
 e.effects=[];native.parent=a;native.uuid="Actor.A.ActiveEffect.E";
 assert.equal(applyEdgeMods(a,notice,[mod],{verb:"trait"}).length,1);
 const independent={id:"X",uuid:"Actor.A.ActiveEffect.X",name:"Another source",parent:a};
 a.effects.push(independent);
 assert.equal(applyEdgeMods(a,notice,[mod,{...mod,effectID:"X"}],{verb:"trait"}).length,2);
 native.name="Renamed";native.flags={"swade-combat-hud":{ruleId:"alertness"}};
 assert(nativeRuleModifier(a,"alertness",[mod]));
 native.disabled=true;
 assert(!nativeRuleModifier(a,"alertness",[mod]));
 assert.equal(applyEdgeMods(a,notice,[],{verb:"trait"})[0].value,2);
});
await test("Native Arcane Resistance avoids second damage/attack contribution",()=>{
 const e=edge("arcane-resistance","Arcane Resistance"),f={id:"E",name:"Arcane Resistance",parent:e},a=actor([e],[f]);
 const m={effectID:"E",label:"Custom resistance",value:-3};
 a.system.stats.globalMods.targetDamage=[m];a.system.stats.globalMods.targetAttack=[m];
 assert.equal(arcaneResistance(a,{damage:true}).length,0);
 assert.equal(arcaneResistance(a,{existing:[m]}).length,0);
 assert.equal(arcaneResistance(a)[0].value,-3);
 a.system.stats.globalMods={};assert.equal(arcaneResistance(a)[0].value,-2);
});
await test("Native recovery source identity, not display label",()=>{
 const e=edge("combat-reflexes"),f={id:"E",parent:e,name:"Renamed",system:{changes:[{key:"system.attributes.spirit.unShakeBonus",value:2}]}},a=actor([e],[f]);
 assert(nativeRuleChange(a,"combat-reflexes","system.attributes.spirit.unShakeBonus"));
 assert(!nativeRuleChange(a,"combat-reflexes","system.attributes.vigor.unStunBonus"));
});
await test("Drop and prone normalization use identical policy on native and assigned attacks",async()=>{
 const a=actor(),b=actor();b.uuid="Actor.B";
 const src={uuid:"Token.S",actor:a,object:{center:{x:0,y:0}},elevation:0};
 const tgt={uuid:"Token.T",actor:b,object:{center:{x:2,y:0}},elevation:0,hasStatusEffect:id=>id==="prone",regions:[{behaviors:[{type:"attackModifiers",system:{cover:"light"}}]}]};
 const item={type:"weapon",actor:a,system:{range:"12/24/48"}};
 const token={document:src,actor:a},target={document:tgt,actor:b};
 const base=()=>({additionalMods:[{label:"SWADE.TargetVulnerable",value:"+2"}],bestNonStackingMods:{bestCover:{label:"SWADE.Cover.MediumProne",value:-4}}});
 const single=base();adjustTargetMods(src,tgt,item,true,false,single.additionalMods,single.bestNonStackingMods,{drop:true,actor:a,source:token,target});
 assert.equal(single.additionalMods.length,0);assert.equal(single.bestNonStackingMods.bestCover.value,-2);
 game.swade.util.getDefaultAttackModifiers=(_s,t)=>t?base():{additionalMods:[],bestNonStackingMods:{}};
 const assigned=await assignedModifiers({actor:a,token,item,trait,swid:"shooting",chips:new Set(["drop"])},target,{});
 assert.deepEqual(assigned.map(m=>m.value),[-2]);
 tgt.object.center.x=3;const far=base();adjustTargetMods(src,tgt,item,true,false,far.additionalMods,far.bestNonStackingMods,{drop:true,actor:a});
 assert.equal(far.bestNonStackingMods.bestCover.value,-4);
});
await test("Defense snapshot consistent and recalculated",()=>{
 const a=actor();const res=resolveDefense(a,{damage:12,ap:2,heavy:false,excludeLeadership:true});
 assert.equal(res.def.toughness,8);assert.equal(res.result.wounds,1);
 a.system.stats.toughness.value=12;assert.equal(resolveDefense(a,{damage:12,ap:0,excludeLeadership:true}).result.wounds,0);
});
await test("Native PP cost and named pool; shorting and Spell Recall",()=>{
 const a=actor();a.system.powerPoints.named={value:0,max:0};
 const item={id:"P",name:"Custom Power",type:"power",actor:a,effects:[{id:"E",name:"Native modifier",type:"modifier",active:true}],system:{swid:"custom-power",arcane:"named",pp:2,ppModifiers:{cost:3},description:"",actions:{},range:"Sm"}};
 assert.equal(powerPool(a,item).key,"named");assert.equal(castCost(a,item,[]).cost,3);
 assert.deepEqual(castPayable({cost:5,shorted:2,success:true,raise:true,channeling:true}),{cost:2,discount:1});
 assert.deepEqual(castPayable({cost:5,success:false}),{cost:1,discount:0});
 const m=actor([edge("magus"),edge("spell-recall")]);item.system.arcane="Magus";item.system.actions.trait="Spellcasting";
 assert.equal(recallAmount(m,item),10);
});
function mutable(a){a.update=async changes=>{for(const [path,value] of Object.entries(changes)){let dest=a;const parts=path.split(".");for(const p of parts.slice(0,-1))dest=dest[p]??={};dest[parts.at(-1)]=value;}};return a;}
await test("PP settlement spends/refunds only change; concurrent payment no negative",async()=>{
 const a=mutable(actor());assert.equal(await settlePP(a,"general",5),5);assert.equal(a.system.powerPoints.general.value,5);
 assert.equal(await settlePP(a,"general",1,5),1);assert.equal(a.system.powerPoints.general.value,9);
 await Promise.all([changePP(a,"general",-5),changePP(a,"general",-5)]);
 assert.equal(a.system.powerPoints.general.value,0);
});
await test("One Benny payer; full pool not charged; Spell Recall recharge",async()=>{
 const a=mutable(actor());a.bennies=1;a.spendBenny=async()=>{if(!a.bennies)return false;a.bennies--;return true;};
 globalThis.ChatMessage={implementation:{create:async()=>{},getSpeaker:()=>({})}};
 await rechargePool(a,"general",10);assert.equal(a.system.powerPoints.general.value,20);assert.equal(a.bennies,0);
 assert.equal(await rechargePool(a,"general",10),null);
 a.hasPlayerOwner=true;assert.equal(payer(a),null);assert.equal(await spendBennyFor(a),false);
});
await test("Source-aware rerolls preserve independent equal labels and remove exactly Benny terms",()=>{
 class Op{constructor(){this.options={};}}foundry.dice.terms.OperatorTerm=Op;
 const regular={label:"Same",value:2,effectID:"regular"};
 const r={options:{modifiers:[regular]},terms:[{options:{}},new Op(),{options:{flavor:"Same"}}],resetFormula(){},get modifiers(){return this.options.modifiers.map(({label,value})=>({label,value}));},set modifiers(v){this.options.modifiers=v;},get rerollMode(){return this.options.rerollMode;},set rerollMode(v){this.options.rerollMode=v;},applyReroll(a){for(const m of a.system.stats.globalMods.bennyTrait??[]){if(this.modifiers.some(x=>x.label===m.label))continue;this.options.modifiers.push(m);this.terms.push(new Op(),{options:{flavor:m.label}});}}};
 const a=actor();a.system.stats.globalMods.bennyTrait=[{label:"Same",value:2,effectID:"B1"},{label:"Same",value:2,effectID:"B2"}];
 prepareReroll(r,a,false);assert.equal(rawRollMods(r).length,3);assert.equal(r.terms.length,7);
 prepareReroll(r,a,false);assert.equal(rawRollMods(r).length,3);assert.equal(r.terms.length,7);
 prepareReroll(r,a,true);assert.deepEqual(rawRollMods(r),[regular]);assert.equal(r.terms.length,3);
 assert.equal(recordModifiers([regular])[0].effectID,"regular");
});
await test("Native Smite effect identified by weapon, not just label",()=>{
 const sword={id:"s",name:"Sword",type:"weapon"},axe={id:"a",name:"Axe",type:"weapon"},a=actor([sword,axe]);
 a.items.get=id=>a.items.find(i=>i.id===id);
 const f={name:"Smite Modifiers",system:{changes:[{key:"@Weapon{Sword}[system.actions.dmgMod]",value:2}]}};
 a.effects.push(f);assert.equal(smiteEffectFor(a,sword),f);assert.equal(smiteEffectFor(a,axe),undefined);
 assert.equal(existingExternalPower(a,{flags:{"swade-combat-hud":{power:{swid:"smite",weaponId:"s"}}}}),f);
});
await test("Shared templates preserve control attributes and escaping",()=>{
 assert.equal(chip("chip","k","<X>",true),'<button type="button" class="sch-chip on" data-chip="k">&lt;X&gt;</button>');
 assert(panel("Head",[row("Test","Content")]).includes('class="sch-rowlist"'));
});
await test("Trait scalar history keeps best and critical failure",()=>{
 const old={label:"Fighting",total:8,crit:false,inspirationId:"old"},next={label:"Fighting",total:4,crit:false};
 assert.equal(keepTrait(old,next).total,8);assert.equal(keepTrait(old,{...next,crit:true}).crit,true);
});
await test("Shared Entangled/Bound escalation keeps SWPF companion statuses",async()=>{
 game.swade.util.getStatusEffectDataById=id=>({id,statuses:["vulnerable"],flags:{swade:{related:[]}}});
 const a=actor();a.toggleActiveEffect=async d=>{a.last=d;a.statuses.add(d.id);a.effects.push({id:d.id,statuses:new Set([d.id,...d.statuses])});};
 a.deleteEmbeddedDocuments=async(_type,ids)=>{a.effects=a.effects.filter(e=>!ids.includes(e.id));for(const id of ids)a.statuses.delete(id);};
 await applyEntangled(a,false);assert.deepEqual(a.last.statuses,["distracted"]);
 await applyEntangled(a,true);assert.deepEqual(a.last.statuses,["distracted","vulnerable"]);assert(!a.statuses.has("entangled"));
});
await test("Ongoing damage uses native target, damage and AP, excluding new Joker/Conviction",async()=>{
 const {rollDamage}=await import("../scripts/swade.js");
 const handlers=new Map();
 Hooks.on=(name,fn)=>{handlers.set(name,fn);return name;};
 Hooks.off=(name)=>handlers.delete(name);
 foundry.dice.terms.PoolTerm=class {};
 class DamageRoll{
   constructor(formula,_data,options={}){this.formula=formula;this.options=options;this.terms=[];}
   async evaluate(){this._evaluated=true;this.total=8;return this;}
 }
 CONFIG.Dice={rolls:[DamageRoll]};
 const a=actor(),b=actor(),c=actor();b.uuid="Actor.B";c.uuid="Actor.C";
 a.system.stats.globalMods={damage:[{label:"Native damage",value:2}],ap:[{label:"Native AP",value:1}]};
 b.system.stats.globalMods.targetDamage=[{label:"Native defense",value:-2}];
 let chosen=new Set();
 const token=(id,a)=>({actor:a,document:{uuid:id},setTarget(on){if(on)chosen.add(this);else chosen.delete(this);}});
 const t=token("Token.B",b),other=token("Token.C",c);chosen.add(other);game.user.targets=chosen;
 const item={type:"power",actor:a,system:{ap:1,damage:"2d6"},getRollData:()=>({}),async rollDamage(opts){
  assert(chosen.has(t)&&!chosen.has(other));
  const mods=[...a.system.stats.globalMods.damage,...b.system.stats.globalMods.targetDamage,{label:"SWADE.Joker",value:2},{label:"SWADE.Conv",value:"1d6x"}];
  const base=new DamageRoll(opts.dmgOverride,{},{});handlers.get("swadeRollDamage")(a,this,base,mods,opts);
  return base;
 }};
 const result=await rollDamage(item,{dmgOverride:"2d4",ap:1,schContext:{verb:"power",item,target:t,ongoing:true}});
 assert.equal(result.roll.ap,2);assert.equal(result.roll.formula,"2d4+2[Native damage]-2[Native defense]");assert(chosen.has(other)&&!chosen.has(t));
});
await test("Lifecycle dispatcher serializes domain callbacks and survives errors",async()=>{
 const {onCombatEvent}=await import("../scripts/combat-events.js");
 let installed=0,dispatch,log=[];
 Hooks.on=(event,fn)=>{installed++;dispatch=fn;};
 onCombatEvent("updateCombat",async()=>{log.push("one");await Promise.resolve();log.push("two");});
 onCombatEvent("updateCombat",()=>log.push("three"));
 assert.equal(installed,1);dispatch({id:"test"});
 await new Promise(resolve=>setTimeout(resolve,0));assert.deepEqual(log,["one","two","three"]);
});
const {detailRoll}=await import("../scripts/view.js");
const {rollEvidence}=await import("../scripts/swade.js");
const {powerPanel,rechargePools,rechargePP,powerModifierTags,additionalPowerModifiers}=await import("../scripts/powers.js");
await test("Damage details show the actual dice and raise bonus once, preserving independent modifiers",()=>{
 const die=(label,sides,total)=>({flavor:label,faces:sides,results:[{result:total,active:true}],total,formula:"1d"+sides+"x["+label+"]"});
 const strength=die("Strength",8,1),base=die("Base Damage",8,6),raise=die("Bonus Damage",6,1);
 const op={operator:"+"};
 const evaluated={flavor:"Computed adjustment",formula:"(2*3)[Computed adjustment]",total:6};
 const roll={total:15,formula:"1d8x[Strength] + 1d8x[Base Damage] + 1d6x[Bonus Damage] + (2*3)[Computed adjustment] + 1[Bonus Damage]",
 terms:[strength,op,base,op,raise,op,evaluated,op,{flavor:"Bonus Damage",formula:"1[Bonus Damage]",total:1}],dice:[strength,base,raise]};
 const e=rollEvidence(roll);
 const r={evidence:e,mods:[{label:"Bonus Damage",value:"+1d6x"},{label:"Bonus Damage",value:1}],ap:1,apEvidence:{base:1,mods:[]}};
 const copy=structuredClone(r),html=detailRoll(r);
 assert.deepEqual(r,copy); assert.equal(e.terms[2].isDie,true);
 assert.match(html,/1d6x\[Raise Bonus Damage\]/);
 assert.match(html,/Raise Bonus Damage d6/);
 assert.doesNotMatch(html,/ · evaluated|>\+1d6x<|Base AP|Total AP/);
 assert.match(html,/Computed adjustment<\/span><span>\+6/);
 assert.match(html,/Raise Bonus Damage<\/span><span>\+1/);
 assert.match(html,/>AP<\/span><span>1/);
 assert.match(detailRoll({...r,ap:2,apEvidence:{base:1,mods:[{label:"Penetration",value:1}]}}),/Total AP<\/span><span>2/);
 // Previously posted cards have no isDie annotation.
 for(const t of e.terms)delete t.isDie;
 assert.doesNotMatch(detailRoll(r),/>\+1d6x<| · evaluated/);
});
await test("Power cards capture native and HUD modifier choices in one visible list",()=>{
 const a=actor(),item={type:"power",actor:a,system:{swid:"example",range:"Sm",description:"<ul><li>Additional Recipients (+1): Adds a recipient.</li></ul>",actions:{additional:{cast:{type:"trait",name:"Greater Casting",modifier:"+2"}}}},effects:[{type:"modifier",active:true,name:"Selective"},{type:"modifier",active:false,name:"Not selected"}]};
 const prev=state.pcastAction; state.pcastAction="cast";
 const displayModifiers=additionalPowerModifiers(item,[{},{}]);
 state.pcastAction=prev;
 const p={mods:[{name:"Selective",cost:1},{name:"Armor Piercing",cost:1},{name:"Medium Blast Template",cost:1}],displayModifiers};
 const html=powerModifierTags(p);
 assert.equal((html.match(/>Selective</g)||[]).length,1);
 for(const name of ["Armor Piercing","Medium Blast Template","Greater Casting","Additional Recipients ×1"])assert(html.includes(name),name);
 assert(!html.includes("Not selected"));
 assert.equal(powerModifierTags({mods:[]}),"");
});
await test("Recharge from selection without a cast or combat, using the exact pool and Spell Recall",async()=>{
 const a=mutable(actor([edge("magus"),edge("spell-recall")]));
 a.system.powerPoints={general:{value:0,max:0},Magus:{value:6,max:20},Cleric:{value:2,max:10}};
 a.bennies=2;a.spendBenny=async()=>{if(!a.bennies)return false;a.bennies--;return true;};
 globalThis.ChatMessage={implementation:{create:async()=>{},getSpeaker:()=>({})}};
 assert.deepEqual(rechargePools(a).map(p=>p.key),["Magus","Cleric"]);
 const html=powerPanel(a,null,null);
 assert.match(html,/data-recharge="Magus"[^>]*>[^]*?\+10 PP/);
 assert.match(html,/data-recharge="Cleric"[^>]*>[^]*?\+5 PP/);
 assert.doesNotMatch(html,/data-recharge="general"/);
 await rechargePP(a,null,"Magus"); assert.equal(a.system.powerPoints.Magus.value,16);
 const item={type:"power",system:{arcane:"Cleric",actions:{trait:"Faith"}}};
 await rechargePP(a,item,"Cleric");assert.equal(a.system.powerPoints.Cleric.value,7);
 assert.equal(a.bennies,0);
 assert.equal(await rechargePP(a,null,"missing"),undefined);
});
const {deviationPlan,deviationLanding,evadeMode,evadeOutcome}=await import("../scripts/area-rules.js");
const {escapeEffect,escapeOutcome,applyEscape}=await import("../scripts/status.js");
const {outcome:checkOutcome,handleCheck}=await import("../scripts/checks.js");
const {areaHits,deviationAvailable}=await import("../scripts/powers.js");
const {targetNumber,rollHitDamage}=await import("../scripts/attack.js");
const {MODULE_ID}=await import("../scripts/config.js");
await test("Deviation eligibility, range multiplier, clock direction and half-distance cap",()=>{
 const spec={shape:{kind:"circle"},trait:"athletics",weapon:true,distance:10,source:{x:0,y:0},geom:{kind:"circle",x:1000,y:0,r:200},range:{short:5,medium:10,long:20},gridSize:100,sceneId:"S"};
 const p=deviationPlan(spec);
 assert.equal(p.dice,1);assert.equal(p.multiplier,2);
 const landing=deviationLanding(p,6,6);assert.equal(landing.distance,5);assert.equal(landing.geom.x,500);assert(Math.abs(landing.geom.y)<1e-8);assert.equal(landing.geom.r,200);
 assert.equal(deviationLanding(p,1,3).geom.y,200);
 assert.equal(deviationPlan({...spec,trait:"shooting",distance:15}).dice,2);
 assert.equal(deviationPlan({...spec,trait:"shooting",distance:15}).multiplier,3);
 assert.equal(deviationPlan({...spec,trait:"shooting",distance:25}).multiplier,4);
 assert.equal(deviationPlan({...spec,shape:{kind:"polygon"}}),null);
 assert.equal(deviationPlan({...spec,trait:"spellcasting"}),null);
 const card={power:{weaponArea:true,activated:false,deviationPlan:p},dice:[{result:2}],critfail:false,hits:[]};
 assert(deviationAvailable(card));assert(!deviationAvailable({...card,critfail:true}));assert(!deviationAvailable({...card,dice:[{result:4}]}));assert(!deviationAvailable({...card,power:{...card.power,deviation:landing}}));
});
await test("Evade only when explicit, no damage rows before failed or waived resist",async()=>{
 const item=description=>({system:{description}});
 assert.equal(evadeMode(item("Place a Cone Template. This can be Evaded.")),"negate");
 assert.equal(evadeMode(item("4d6 to anyone who fails to @UUID[Compendium.Pack.doc]{evade}.")),"negate");
 assert.equal(evadeMode(item("This cannot be evaded.")),null);
 assert.equal(evadeMode(item("All within a Blast Template take 3d6 damage.")),null);
 assert.equal(evadeMode(item("May be evaded; success takes half damage.")),"manual");
 assert.equal(evadeMode({...item("Custom"),flags:{[MODULE_ID]:{evade:true}}}),"negate");
 assert.equal(evadeOutcome({roll:{total:9,crit:true}}),"affected");
 assert.equal(evadeOutcome({roll:{total:4}}),"resisted");
 assert.equal(evadeOutcome({waived:true}),"affected");
 const target={actor:actor(),document:{uuid:"Token.T"},setTarget(){}};
 globalThis.fromUuidSync=()=>({object:target});
 game.user.targets=new Set();
 const p={evade:true,targets:[{tokenUuid:"Token.T"}],recipients:[{tokenUuid:"Token.T"}]};
 const dice=[{result:4}],old=[{target:{tokenUuid:"Token.T"},raise:false,damage:{total:7}}];
 assert.deepEqual(await areaHits({},p,dice,false,{},old),[]);
 p.recipients[0].roll={total:4};assert.deepEqual(await areaHits({},p,dice,false,{},old),[]);
 p.recipients[0].roll={total:3};assert.deepEqual(await areaHits({},p,dice,false,{},old),old);
 delete p.recipients[0].roll;p.recipients[0].waived=true;
 assert.deepEqual(await areaHits({},p,dice,false,{},old),old);
 p.deviation={};assert.deepEqual(await areaHits({},p,[{result:1}],false,{},old),old);
});
function statusActor(){
 const a=actor();const store=[];
 const refresh=()=>{a.statuses=new Set(store.flatMap(e=>[...e.statuses]));};
 const make=(id,statuses,flags={})=>({id,uuid:a.uuid+".ActiveEffect."+id,statuses:new Set(statuses),flags,getFlag:(scope,key)=>flags[scope]?.[key]});
 a.effects=store;store.get=id=>store.find(e=>e.id===id);
 a.toggleActiveEffect=async d=>{store.push(make(d.id,[d.id,...d.statuses],d.flags));refresh();};
 a.deleteEmbeddedDocuments=async(_type,ids)=>{for(let i=store.length-1;i>=0;i--)if(ids.includes(store[i].id))store.splice(i,1);refresh();};
 a.addStatus=(id,statuses,flags)=>{store.push(make(id,statuses,flags));refresh();};
 return a;
}
await test("Break Free snapshots, opposed results, Apply and independent conditions",async()=>{
 const a=statusActor(),b=statusActor();b.uuid="Actor.B";
 a.addStatus("independent",["vulnerable"]);
 const flags={[MODULE_ID]:{grappler:b.uuid,other:"preserve"}};
 a.addStatus("bound",["bound","distracted","vulnerable"],flags);
 assert.equal(escapeEffect(a),null);assert.equal(escapeEffect(a,"Actor.Other"),null);
 const snap=escapeEffect(a,b.uuid);
 assert.equal(snap.bound,true);assert.equal(escapeOutcome(true,false),"Entangled");
 const c={v:"break-free",src:"Token.A",actor:a.uuid,target:"Token.B",recipient:"Grappler",name:"Victim",escape:snap,rev:0,first:{total:6,label:"Athletics",dice:[{result:6}]},second:{total:5,label:"Athletics",dice:[{result:5}]}};
 assert.equal(checkOutcome(c).win,true);assert.equal(checkOutcome(c).raise,false);
 assert.equal(checkOutcome({...c,second:{total:6}}).win,undefined);
 assert.equal(checkOutcome({...c,first:{total:9}}).raise,true);
 assert.equal(checkOutcome({...c,target:null,first:{total:8},second:null}).raise,true);
 let current=c;
 globalThis.fromUuidSync=id=>id==="Token.A"?{actor:a}:id==="Token.B"?{actor:b}:null;
 game.messages=new Map([["m",{getFlag:()=>current,update:async d=>{current=d["flags."+MODULE_ID+".check"];}}]]);
 await handleCheck({mid:"m",rev:0,op:"apply"},game.user);
 assert(current.done);assert(a.statuses.has("entangled"));assert(!a.statuses.has("bound"));assert(a.statuses.has("vulnerable"));
 assert.equal(a.effects.get("entangled").getFlag(MODULE_ID,"other"),"preserve");
 await assert.rejects(applyEscape(a,snap,true),/changed/);
 await applyEscape(a,escapeEffect(a,b.uuid),false);assert(!a.statuses.has("entangled"));assert(a.statuses.has("vulnerable"));
 const device=statusActor();device.addStatus("web",["bound","distracted","vulnerable"]);
 assert.equal(await applyEscape(device,escapeEffect(device),true),"Free");assert.equal(device.effects.length,0);
});
const {resetAction,chooseHardnessPreset,editHardness}=await import("../scripts/state.js");
const {resolveObjectHardness,isBreakThings,objectBreakOutcome}=await import("../scripts/rules.js");
const {hardnessControls}=await import("../scripts/components.js");
const {hitRecord,renderCard}=await import("../scripts/card.js");
await test("Hardness starts blank, material presets toggle off, custom value is separate and wins",()=>{
 resetAction();
 const html=()=>hardnessControls(state.hardnessPreset,state.hardnessCustom);
 const resolved=()=>resolveObjectHardness(state.hardnessCustom,state.hardnessPreset);
 assert.equal(resolved(),null);
 assert.match(html(),/data-object-hardness[^>]*value=""/);
 assert.doesNotMatch(html(),/sch-chip on/);
 chooseHardnessPreset(8);
 assert.equal(resolved(),8);
 assert.match(html(),/sch-chip on" data-hardness="8"/);
 assert.match(html(),/data-object-hardness[^>]*value=""/);
 chooseHardnessPreset(8);assert.equal(resolved(),null);assert.doesNotMatch(html(),/sch-chip on/);
 chooseHardnessPreset(4);editHardness("8");assert.equal(resolved(),8);
 assert.equal(state.hardnessPreset,null);assert.doesNotMatch(html(),/sch-chip on/);
 assert.match(html(),/data-object-hardness[^>]*value="8"/);
 assert.equal(resolveObjectHardness("17",4),17);
 chooseHardnessPreset(12);assert.equal(resolved(),12);assert.equal(state.hardnessCustom,"");
 editHardness("0");assert.equal(resolved(),0);assert.equal(state.hardnessPreset,null);
 editHardness("");assert.equal(resolved(),null);
 assert.throws(()=>resolveObjectHardness("-1",null),/Hardness/);
 assert.throws(()=>resolveObjectHardness("2.5",null),/Hardness/);
 assert.throws(()=>resolveObjectHardness("abc",null),/Hardness/);
 resetAction();assert.equal(resolved(),null);
});
await test("Break Things uses TN 2 and native damage adapter without Aces or raise die",async()=>{
 const handlers=new Map();
 Hooks.on=(name,fn)=>{handlers.set(name,fn);return name;};
 Hooks.off=(name)=>handlers.delete(name);
 class DamageRoll{
   constructor(formula,_data,options={}){this.formula=formula;this.options=options;this.terms=[];this.acing=options.acing;}
   async evaluate(){this._evaluated=true;this.total=10;return this;}
   toJSON(){return {formula:this.formula,total:this.total,acing:this.acing};}
 }
 CONFIG.Dice={rolls:[DamageRoll]};
 game.user.targets=new Set();
 game.swade.itemChatCardHelper={getDamageMod:()=>null,callActionHook(){}};
 const a=actor();
 const item={type:"weapon",actor:a,system:{damage:"2d6",ap:0},getRollData:()=>({}),async rollDamage(opts){
  assert.equal(opts.schNoAces,true);assert.equal(opts.additionalMods.length,0);assert.equal(opts.schContext.target,null);
  const base=new DamageRoll("2d6",{},{});handlers.get("swadeRollDamage")(a,this,base,opts.additionalMods,opts);
  return base;
 }};
 const ctx={actor:a,item,swid:"fighting",chips:new Set(),objectHardness:10};
 assert.equal(targetNumber(ctx,null).tn,2);assert.equal(targetNumber({...ctx,objectHardness:null},null).tn,4);
 const d=await rollHitDamage(ctx,null,true);
 assert.equal(d.roll.acing,false);assert.equal(d.roll.formula,"2d6");assert.equal(d.objectHardness,10);assert.equal(d.versus,null);
 const manual={...ctx,breakThings:true,objectHardness:null};
 assert.equal(targetNumber(manual,{actor:a}).tn,2);
 const m=await rollHitDamage(manual,{actor:a},true);
 assert.equal(m.roll.acing,false);assert.equal(m.versus,null);assert.equal(m.breakThings,true);
 assert.equal(m.objectHardness,null);
 assert(isBreakThings(m));assert(!isBreakThings({objectHardness:null}));
 assert.equal(objectBreakOutcome(10,null),null);
 assert.equal(objectBreakOutcome(10,10),"Broken");assert.equal(objectBreakOutcome(10,11),"Not broken");
 const card={itemName:"Sword",actorName:"Test",actionName:"Break Things",tn:2,tnLabel:"TN 2",dice:[{result:6}],chips:[],hits:[hitRecord({index:0,result:6,raise:true,damage:m},"Sword")]};
 assert.equal(card.hits[0].damage.breakThings,true);
 assert.equal(card.hits[0].damage.objectHardness,null);
 const html=renderCard(card);
 assert.match(html,/Hardness<\/span><span>Not specified/);
 assert.match(html,/No Aces or raise bonus/);
 assert.doesNotMatch(html,/Not broken|>Broken<|data-sch-act="apply"/);
 card.hits[0].damage.objectHardness=10;
 assert.match(renderCard(card),/>Broken</);
 card.hits[0].damage.objectHardness=11;
 assert.match(renderCard(card),/>Not broken</);
});
const {activeChips,isLocked,memoryFor,toggleChip}=await import("../scripts/state.js");
const {activateWildAttack}=await import("../scripts/attack.js");
const {rangeBandModifier}=await import("../scripts/swade.js");
const {sweepTargets}=await import("../scripts/multi.js");
const {commandEligible}=await import("../scripts/leadership.js");
const {rangeInfo,castPower}=await import("../scripts/powers.js");
await test("Ezren: one actual PP pool for named and newly added blank-label powers",async()=>{
 const wiz=edge("arcane-background-wizard","Arcane Background (Wizard)");
 const power=(name,arcane)=>({id:name,name,type:"power",system:{swid:name.toLowerCase(),pp:2,arcane,range:"Sm",actions:{trait:"Spellcasting"},description:""}});
 const bolt=power("Bolt","Wizard"),newPower=power("Stun","");
 const a=mutable(actor([wiz,bolt,newPower]));
 a.itemTypes={...a.itemTypes,edge:[wiz],power:[bolt,newPower]};
 a.system.powerPoints={general:{value:1,max:10},Wizard:{value:1,max:10}};
 a.bennies=2;a.spendBenny=async()=>{a.bennies--;return true;};
 globalThis.ChatMessage={implementation:{create:async()=>{},getSpeaker:()=>({})}};
 resetAction();
 assert.deepEqual(rechargePools(a).map(p=>p.key),["Wizard"]);
 assert.equal(castCost(a,newPower,[]).pool.key,"Wizard");
 assert.equal(powerPool(a,bolt).key,"Wizard");
 assert.equal(powerPool(a,newPower).key,"Wizard");
 const html=powerPanel(a,null,null);
 assert.equal((html.match(/data-recharge=/g)||[]).length,1);
 await rechargePP(a,null,"Wizard");
 assert.equal(a.system.powerPoints.Wizard.value,6);
 assert.equal(a.system.powerPoints.general.value,1);
 assert.equal(a.bennies,1);
 await rechargePP(a,newPower,"Wizard");
 assert.equal(a.system.powerPoints.Wizard.value,10);
 // Seasoned official pregen powers use blank arcane labels exclusively.
 bolt.system.arcane="";
 assert.deepEqual(rechargePools(a).map(p=>p.key),["general"]);
 assert.equal(powerPool(a,newPower).key,"general");
 // Explicitly independent general and Wizard pools, and distinct backgrounds, remain accessible.
 bolt.system.arcane="Wizard";newPower.system.arcane="general";
 assert.deepEqual(rechargePools(a).map(p=>p.key),["general","Wizard"]);
 assert.equal(powerPool(a,newPower).key,"general");
 newPower.system.arcane="";
 a.itemTypes.edge.push(edge("arcane-background-cleric"));
 assert.deepEqual(rechargePools(a).map(p=>p.key),["general","Wizard"]);
 assert.equal(powerPool(a,newPower).key,"general");
});
await test("Manual selection reset, native Wild Attack and actual running state are independent",async()=>{
 const a=actor();a.uuid="Actor.reset";
 a.toggleStatusEffect=async(id,{active})=>{assert.equal(id,"wild-attack");assert(active);a.statuses.add(id);a.statuses.add("vulnerable");};
 resetAction();const defaults=Object.keys(state).sort();
 Object.assign(state,{mode:"loaded",actorUuid:a.uuid,verb:"attack",itemId:"Sword",multiMode:{kind:"frenzy"},actionKey:"other",damageKey:"other",chips:new Set(["wild","coverH","map2"]),edgeChoices:{example:true},flat:3,flatDamage:2,shorting:2,pmods:new Set(["g:damage"]),shape:"cone",pin:{x:1,y:2},excluded:new Set(["a"]),hardnessCustom:"8",futureTransient:true});
 const ctx={actor:a,chips:activeChips(a)};
 await activateWildAttack(ctx);
 memoryFor(a).ranPending=true;
 resetAction();
 assert.deepEqual(Object.keys(state).sort(),defaults);
 assert.equal(state.mode,"idle");assert.equal(state.actorUuid,null);assert.equal(state.itemId,null);
 assert.equal(state.multiMode,null);assert.equal(state.actionKey,"formula");assert.equal(state.damageKey,"damage");
 assert.equal(state.flat,0);assert.equal(state.flatDamage,0);assert.equal(state.shorting,0);assert.equal(state.hardnessCustom,"");
 assert.equal(state.shape,null);assert.equal(state.pin,null);assert.equal(state.excluded.size,0);assert.equal(state.pmods.size,0);assert.deepEqual(state.edgeChoices,{});
 assert.equal(activeChips(a).size,0);assert(a.statuses.has("vulnerable"));assert(a.statuses.has("wild-attack"));
 assert(isLocked(a,"wild"));toggleChip(a,"wild");assert(!activeChips(a).has("wild"));
 assert.equal(memoryFor(a).ranPending,true);
});
await test("Distance selects range penalties and automatic recipients, never a manual distance limit",()=>{
 const bands={short:3,medium:6,long:12};
 assert.equal(rangeBandModifier(3,bands),null);assert.equal(rangeBandModifier(4,bands).value,-2);
 assert.equal(rangeBandModifier(8,bands).value,-4);assert.equal(rangeBandModifier(100,bands).value,-8);
 const token=(x,uuid)=>{const a=actor();a.uuid=uuid;return {actor:a,center:{x,y:0},visible:true,document:{uuid:"Token."+uuid,disposition:1,hidden:false,center:{x,y:0}}};};
 const src=token(0,"s"),near=token(1,"n"),far=token(20,"f");
 const old=canvas.tokens.placeables;canvas.tokens.placeables=[src,near,far];
 try{
   assert.deepEqual(sweepTargets({token:src,item:{system:{range:"",swid:"sword-long"}}}),[near]);
   assert(commandEligible(src,near));assert(!commandEligible(src,far));assert(commandEligible(src,far,{checkRange:false}));
   assert.equal(rangeInfo(src.actor,{system:{range:"Touch"}}).squares,1);
 }finally{canvas.tokens.placeables=old;}
});
await test("Far-away Touch and Smarts-range power targets reach ordinary PP validation",async()=>{
 const a=actor();a.system.powerPoints.general.value=0;
 const src={actor:a,name:"Caster",document:{uuid:"Token.caster",disposition:1,center:{x:0,y:0}}};
 const far={actor:actor(),name:"Far",isTargeted:true,document:{uuid:"Token.far",disposition:-1,center:{x:100,y:0}}};
 const previous=game.user.targets,oldWarn=ui.notifications.warn,alerts=[];
 game.user.targets=new Set([far]);ui.notifications.warn=s=>alerts.push(s);
 try{
   for(const range of ["Touch","Sm"]){
     resetAction();alerts.length=0;
     const item={type:"power",name:"Test",system:{swid:"example",range,pp:2,description:"",actions:{trait:"Spellcasting"}}};
     assert.equal(await castPower(null,a,src,item,far),false);
     assert.match(alerts[0],/Not enough Power Points/);
   }
 }finally{game.user.targets=previous;ui.notifications.warn=oldWarn;}
});
await import("../scripts/main.js");
console.log(`${passed} regression groups passed.`);
