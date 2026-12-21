// Specialized HUD workflows and their already covered Core macro routes.
// All other native item actions are discovered directly from prepared data.
// GUI-only Core macros remain available outside the HUD as manual workflows.
export const specialAbilities=[
  ["magus-arcana","Magus Arcana",null,"fa-wand-sparkles"],
  ["rage","Rage","barbarian","fa-fire"],
  ["inspire-heroics","Inspire Heroics",null,"fa-music"],
  ["martial-flexibility","Martial Flexibility","fighter","fa-khanda"],
  ["jack-of-all-trades","Jack of All Trades",null,"fa-book-open"],
  ["tactician","Tactician",null,"fa-chess"],
  ["inspire","Inspire",null,"fa-flag"],
  ["mercy","Mercy",null,"fa-hand-holding-heart"],
  ["common-bond","Common Bond",null,"fa-handshake"],
  ["soul-drain","Soul Drain",null,"fa-droplet"],
  ["smite-evil","Smite Evil","paladin","fa-sun"],
  ["detect-evil","Detect Evil","paladin","fa-eye"],
];

export const coveredMacros = new Map([
  // SWPF's native macros for the two workflows the HUD already implements.
  ["Compendium.swpf-core-rules.swpf-macros.Macro.tIGwvew9FpC9QvCf","tactician"],
  ["Compendium.swpf-core-rules.swpf-macros.Macro.H8QKcDac4f9VNsXw","jack-of-all-trades"],
]);
