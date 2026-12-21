// SWPF-only supplemental definitions. Native power data and action values
// take priority wherever available; these entries describe the HUD workflows
// and fill gaps where the supplied content only contains rule text.
/** SWPF Power Modifiers page: the modifiers any power may take. `needs` limits them to powers they fit. */
export const GENERIC_MODS = [
  { key: "adaptable", name: "Adaptable Caster", cost: 1 },
  { key: "ap1", name: "AP 2", cost: 1, group: "ap", ap: 2, needs: "damage" },
  { key: "ap2", name: "AP 4", cost: 2, group: "ap", ap: 4, needs: "damage" },
  { key: "ap3", name: "AP 6", cost: 3, group: "ap", ap: 6, needs: "damage" },
  { key: "fatigue", name: "Fatigue", cost: 2, needs: "harm" },
  { key: "glow", name: "Glow", cost: 1, group: "glow" },
  { key: "shroud", name: "Shroud", cost: 1, group: "glow" },
  { key: "heavy", name: "Heavy Weapon", cost: 2, heavy: true, needs: "damage" },
  { key: "hinder", name: "Hinder", cost: 1, group: "pace" },
  { key: "hurry", name: "Hurry", cost: 1, group: "pace" },
  { key: "lingering", name: "Lingering Damage", cost: 2, needs: "damage" },
  { key: "range2", name: "Range x2", cost: 1, group: "range", range: 2, needs: "ranged" },
  { key: "range3", name: "Range x3", cost: 2, group: "range", range: 3, needs: "ranged" },
  { key: "selective", name: "Selective", cost: 1, needs: "area" },
];

/**
 * Area powers. Profiles from each power's SWPF text: Blast is a Medium Blast (Small +0, Large +1); Burst a Cone or
 * Stream from the caster; Mass Healing (Epic) a Medium (+2) or Large (+3) Blast on the caster, allies only. Any
 * other power with an "Area of Effect (+a/+b)" modifier gets Medium (+a) or Large (+b) at a point.
 */
export const AREAS = {
  blast: { base: "mbt", shapes: { sbt: 0, mbt: 0, lbt: 1 }, anchor: "point" },
  burst: { base: "cone", shapes: { cone: 0, stream: 0 }, anchor: "caster" },
  // Havoc: a Medium Blast anywhere in range or a Cone from the caster; Area Effect (+1) a Large Blast.
  havoc: { base: "mbt", shapes: { mbt: 0, cone: 0, lbt: 1 }, anchor: "point" },
  // Confusion: Medium Blast; Small for +0, Large for +1.
  confusion: { base: "mbt", shapes: { sbt: 0, mbt: 0, lbt: 1 }, anchor: "point" },
  // Entangle: Medium (+2), Large (+3) or the Stream Template (+3).
  entangle: { base: null, shapes: { mbt: 2, lbt: 3, stream: 3 }, anchor: "point" },
  // Destroy Undead (SWPF Cleric edge): a Medium Blast centred on the cleric; only undead are affected.
  "destroy-undead": { base: "mbt", shapes: { mbt: 0 }, anchor: "self", undead: true },
};
/**
 * Powers whose effect the module applies. Damage values and costs come from each power's SWPF text; where the
 * module data disagrees with the book (MG: Boost/Lower Additional Recipients is +1, the item heading says +2),
 * the profile wins.
 */
export const PROFILES = {
  bolt: { kind: "damage", attack: true, hostile: true, damage: "2d6",
    mods: { "Damage": { damage: "3d6" }, "Greater Bolt": { damage: "4d6", heavy: true }, "Rate of Fire": { rof: 2 } } },
  blast: { kind: "damage", damage: "2d6", mods: { "Damage": { damage: "3d6" }, "Greater Blast": { damage: "4d6", heavy: true } } },
  burst: { kind: "damage", damage: "2d6", mods: { "Damage": { damage: "3d6" }, "Greater Burst": { damage: "4d6", heavy: true } } },
  protection: { kind: "effect" },
  darksight: {kind:"effect"},
  farsight: {kind:"effect"},
  barrier: {kind:"manual-effect"},
  "light-darkness":{kind:"manual-effect",choice:[["light","Light"],["darkness","Darkness"]]},
  telekinesis: {kind:"opposed",resist:"spirit",generic:true,choice:[["willing","Willing"],["unwilling","Unwilling"]],hostileChoice:"unwilling",manualTool:true},
  "warriors-gift": {kind:"effect"},
  deflection: { kind: "effect", choice: [["melee", "Melee"], ["ranged", "Ranged"]] },
  "boostlower-trait": { kind: "effect", aspect: true, recipients: 1 },
  "arcane-protection": { kind: "effect" },
  smite: { kind: "effect", recipients: 1 },
  healing: { kind: "effect" },
  relief: { kind: "effect", choice: [["recover", "Recover"], ["numb", "Numb"]] },
  // 0.7.5. Effects without a resist roll: Entangle (Entangled, Bound on a raise), Confusion (Distracted or
  // Vulnerable, both on a raise), Blind (-2 to sight, -4 on a raise).
  entangle: { kind: "effect" },
  confusion: { kind: "effect", choice: [["distracted", "Distracted"], ["vulnerable", "Vulnerable"]] },
  blind: { kind: "effect" },
  // 0.8.1 Damage Field: 2d4 to adjacent beings at the end of the recipient's turn; Damage 2d6; Greater 3d6 Heavy;
  // Area of Effect (+2) a Medium Blast on the recipient, caster immune.
  "damage-field": { kind: "effect" },
  // 0.9.5 release 3: SWPF's own item effects copied onto the recipient (swpfEffect). Growth/Shrink: unwilling
  // targets oppose with Spirit, allies roll nothing; 2 PP per step of Size. Empathy: arcane skill vs Spirit,
  // and SWPF's effect raises the caster's own social skills, so it goes on the caster.
  fly: { kind: "effect" },
  burrow: { kind: "effect" },
  invisibility: { kind: "effect" },
  slothspeed: { kind: "effect", choice: [["speed", "Speed"], ["sloth", "Sloth"]], hostileChoice: "sloth" },
  growthshrink: { kind: "opposed", resist: "spirit", generic: true, choice: [["growth", "Growth"], ["shrink", "Shrink"]], hostileChoice: "shrink", size: true },
  empathy: { kind: "opposed", resist: "spirit" },
  // Resisted: each victim rolls the trait, at -2 when the cast got a raise against it (each power's text).
  stun: { kind: "resist", resist: "vigor", raisePen: -2 },
  slumber: { kind: "resist", resist: "spirit", raisePen: -2 },
  fear: { kind: "resist", resist: "spirit", raisePen: -2 },
  havoc: { kind: "resist", resist: "strength", raisePen: -2 },
  // Destroy Undead: no arcane roll, 2 PP; every undead in the template rolls Spirit or takes a Wound (Soak allowed).
  "destroy-undead": { kind: "resist", resist: "spirit", raisePen: 0, noRoll: true },
  // Opposed: the caster's total against the victim's roll.
  banish: { kind: "opposed", resist: "spirit" },
  "drain-power-points": { kind: "opposed", resist: "spirit" },
  dispel: { kind: "opposed", dispel: true },
};

