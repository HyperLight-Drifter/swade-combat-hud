// Pure rules helpers. No Foundry globals here, so this file can be unit-tested in Node.
// Sources: SWPF core rules compendium (Situational Rules, Combat, Gear) and the SWADE 6.0.4 system code
// (calcWounds, TraitRoll.successes), which these functions mirror.

const equipFallback={STORED:0,CARRIED:1,OFF_HAND:2,EQUIPPED:3,MAIN_HAND:4,TWO_HANDS:5};
export const EQUIP=Object.fromEntries(Object.keys(equipFallback).map(k=>[k,equipFallback[k]]));
export function loadNativeRules(){Object.assign(EQUIP,globalThis.CONFIG?.SWADE?.CONST?.EQUIP_STATE??{});}

/** Break Things activation is independent of the optional Hardness. Old cards
 * identify the same action by a stored numeric Hardness. */
export function isBreakThings(record) {
  return record?.breakThings===true||record?.objectHardness!=null;
}
export function resolveObjectHardness(custom,preset) {
  const value=String(custom??"").trim();
  if(!value)return preset??null;
  if(!/^\d+$/.test(value)||!Number.isSafeInteger(Number(value)))throw Error("Enter a nonnegative whole-number Hardness.");
  return Number(value);
}
export function objectBreakOutcome(total,hardness) {
  return hardness==null?null:total>=hardness?"Broken":"Not broken";
}

/** "d8" -> 8, "" -> null */
export function parseDie(str) {
  const m = String(str ?? "").match(/d(\d+)/i);
  return m ? Number(m[1]) : null;
}

/** d4 -> 1, d6 -> 2, ... d12 -> 5 */
export function dieStep(sides) {
  return Math.round(sides / 2) - 1;
}

/**
 * SWPF Gear, Minimum Strength, ranged weapons: -1 attack per die step between Strength and the minimum.
 * @returns a negative number or 0
 */
export function minStrAttackPenalty(minStr, strSides) {
  const min = parseDie(minStr);
  if (!min || !strSides || strSides >= min) return 0;
  return -(dieStep(min) - dieStep(strSides));
}

/**
 * SWPF Gear, Minimum Strength, melee and thrown weapons: the weapon's damage die is limited by the
 * user's Strength die ("Str+d8" with Strength d4 rolls d4+d4). @str itself is left alone.
 * @returns the capped formula, or null when nothing changes
 */
export function capDamageFormula(formula, strSides) {
  if (!formula || !strSides) return null;
  let changed = false;
  const out = String(formula).replace(/(?<![@\w])(\d*)d(\d+)/gi, (all, n, faces) => {
    if (Number(faces) > strSides) {
      changed = true;
      return `${n}d${strSides}`;
    }
    return all;
  });
  return changed ? out : null;
}

/** Number of raises of a result against a TN (0 = plain success). Negative = failure. */
export function raisesOver(result, tn) {
  if (result < tn) return -1;
  return Math.floor((result - tn) / 4);
}

/**
 * Judge each kept trait die against a TN.
 * @param {{result:number, discarded?:boolean, wild?:boolean}[]} dice
 * @returns {{hits:{index:number,result:number,raise:boolean}[], best:number}}
 */
export function judgeDice(dice, tn, critfail = false) {
  const kept = dice.map((d, index) => ({ ...d, index })).filter((d) => !d.discarded);
  const best = kept.reduce((m, d) => Math.max(m, d.result), -Infinity);
  if (critfail) return { hits: [], best };
  const hits = kept
    .filter((d) => d.result >= tn)
    .map((d) => ({ index: d.index, result: d.result, raise: d.result >= tn + 4 }))
    .sort((a, b) => b.result - a.result);
  return { hits, best };
}

/** Compare two judged attacks. >0 when a is better. Used to keep the best roll after a reroll. */
export function compareJudged(a, b) {
  if (a.critfail !== b.critfail) return a.critfail ? -1 : 1;
  if (a.hits.length !== b.hits.length) return a.hits.length - b.hits.length;
  const ra = a.hits.filter((h) => h.raise).length;
  const rb = b.hits.filter((h) => h.raise).length;
  if (ra !== rb) return ra - rb;
  return a.best - b.best;
}

/**
 * Toughness and armor at a hit location.
 * Torso (default) uses the sheet values, as SWADE's calcWounds does.
 * Other locations: base Toughness (without armor) + that location's armor. If the actor wears no armor
 * items (statblock or natural armor), the sheet armor is assumed to cover every location.
 * Face (open helmet): bypasses the helmet, so worn head armor is ignored.
 */
export function defenseAt({ toughness, armor, hasArmorItems, locArmor = 0 }, location = "torso") {
  toughness = Number(toughness) || 0;
  armor = Number(armor) || 0;
  if (!location || location === "torso") return { toughness, armor };
  const base = toughness - armor;
  if (!hasArmorItems) return { toughness, armor };
  if (location === "face") return { toughness: base, armor: 0 };
  const a = Number(locArmor) || 0;
  return { toughness: base + a, armor: a };
}

/**
 * Damage against Toughness, mirroring SWADE 6.0.4 calcWounds.
 * status: 0 nothing, 1 Shaken, 2 Wounds.
 */
export function damageResult({
  damage, toughness, armor = 0, ap = 0, isShaken = false, hardy = false,
  heavyArmor = false, heavyWeapon = false, woundCap = false,
}) {
  if (heavyArmor && !heavyWeapon) {
    return { effT: toughness, excess: -Infinity, wounds: 0, status: 0, doubleShaken: false, heavyBlocked: true };
  }
  const apNeg = Math.min(Number(ap) || 0, Number(armor) || 0);
  const effT = toughness - apNeg;
  const excess = damage - effT;
  let wounds = Math.floor(excess / 4);
  const capped = woundCap && wounds > 4;
  if (capped) wounds = 4;
  let status = 0;
  let doubleShaken = false;
  if (excess >= 0 && excess < 4) {
    status = 1;
    if (isShaken && wounds === 0 && !hardy) {
      wounds = 1;
      status = 2;
      doubleShaken = true;
    }
  } else if (excess >= 4) {
    status = 2;
  }
  if (status < 2) wounds = 0;
  return { effT, excess, wounds, status, doubleShaken, heavyBlocked: false, capped, hardyBlocked:!!(hardy&&isShaken&&excess>=0&&excess<4) };
}

/** Short outcome text for a damage result. */
export function outcomeText(res, { isWildcard = true, woundsValue = 0, woundsMax = 3 } = {}) {
  if (res.heavyBlocked) return "no effect (Heavy Armor)";
  if (res.status === 0) return "no effect";
  if (res.status === 1) return "Shaken";
  if (!isWildcard && woundsValue + res.wounds > woundsMax) return "Incapacitated";
  if (isWildcard && woundsValue + res.wounds > woundsMax) return `${res.wounds} ${res.wounds === 1 ? "Wound" : "Wounds"}, Incapacitated`;
  return `${res.wounds} ${res.wounds === 1 ? "Wound" : "Wounds"}`;
}

/**
 * Gap in grid squares between two token rectangles (0 = touching or overlapping).
 * Adjacent = gap below one square on both axes.
 */
export function isAdjacent(a, b, gridSize) {
  const gapX = Math.max(0, Math.max(a.x, b.x) - Math.min(a.x + a.width, b.x + b.width));
  const gapY = Math.max(0, Math.max(a.y, b.y) - Math.min(a.y + a.height, b.y + b.height));
  const eps = gridSize * 0.05;
  return gapX < gridSize - eps && gapY < gridSize - eps;
}

/** Signed string for display, e.g. -2 -> "−2", 4 -> "+4". */
export function signed(v) {
  const n = Number(v);
  if (Number.isNaN(n)) return String(v);
  return n < 0 ? `\u2212${Math.abs(n)}` : `+${n}`;
}

/** Sum of numeric modifier values (dice expressions are ignored). */
export function sumMods(mods) {
  return mods.reduce((acc, m) => {
    const n = Number(m.value);
    return Number.isFinite(n) ? acc + n : acc;
  }, 0);
}
