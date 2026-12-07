// Short rules reference printed on the sheet's quick-reference page. Text from the free SRD 5.1 (2014 rules) and
// SRD 5.2 (2024 rules), both by Wizards of the Coast, CC-BY-4.0 (see srd/NOTICE.md). Nothing beyond the SRD.

export const SRD_ATTRIBUTION = "Rules text: System Reference Document 5.1 and 5.2 (c) Wizards of the Coast LLC, CC-BY-4.0.";

export interface ConditionRule { name: string; text: string[] }

/** SRD 5.1 conditions (2014 rules). */
export const CONDITIONS_2014: ConditionRule[] = [
  { name: "Blinded", text: ["Can't see and automatically fails any ability check that requires sight.", "Attack rolls against you have advantage, and your attack rolls have disadvantage."] },
  { name: "Charmed", text: ["Can't attack the charmer or target the charmer with harmful abilities or magical effects.", "The charmer has advantage on any ability check to interact socially with you."] },
  { name: "Deafened", text: ["Can't hear and automatically fails any ability check that requires hearing."] },
  { name: "Frightened", text: ["Disadvantage on ability checks and attack rolls while the source of fear is in line of sight.", "Can't willingly move closer to the source of its fear."] },
  { name: "Grappled", text: ["Speed becomes 0, and can't benefit from any bonus to speed.", "Ends if the grappler is incapacitated, or if an effect removes you from the grappler's reach."] },
  { name: "Incapacitated", text: ["Can't take actions or reactions."] },
  { name: "Invisible", text: ["Impossible to see without magic or a special sense (heavily obscured for hiding). Location can still be detected by noise or tracks.", "Attack rolls against you have disadvantage, and your attack rolls have advantage."] },
  { name: "Paralyzed", text: ["Incapacitated, can't move or speak.", "Automatically fails Strength and Dexterity saving throws.", "Attack rolls against you have advantage.", "Any hit from within 5 feet is a critical hit."] },
  { name: "Petrified", text: ["Turned to stone (with what you wear and carry); weight x10, stops aging.", "Incapacitated, can't move or speak, unaware of surroundings.", "Attack rolls against you have advantage. Automatically fails Strength and Dexterity saves.", "Resistance to all damage. Immune to poison and disease (already in the body is suspended)."] },
  { name: "Poisoned", text: ["Disadvantage on attack rolls and ability checks."] },
  { name: "Prone", text: ["Only movement option is to crawl, unless you stand up (which ends the condition).", "Disadvantage on your attack rolls.", "Attacks against you have advantage from within 5 feet, otherwise disadvantage."] },
  { name: "Restrained", text: ["Speed becomes 0, and can't benefit from any bonus to speed.", "Attack rolls against you have advantage, and your attack rolls have disadvantage.", "Disadvantage on Dexterity saving throws."] },
  { name: "Stunned", text: ["Incapacitated, can't move, can speak only falteringly.", "Automatically fails Strength and Dexterity saving throws.", "Attack rolls against you have advantage."] },
  { name: "Unconscious", text: ["Incapacitated, can't move or speak, unaware of surroundings. Drops what it holds and falls prone.", "Automatically fails Strength and Dexterity saving throws. Attack rolls against you have advantage.", "Any hit from within 5 feet is a critical hit."] },
];

/** SRD 5.1 exhaustion table (2014). */
export const EXHAUSTION_2014: string[] = [
  "Disadvantage on ability checks", "Speed halved", "Disadvantage on attack rolls and saving throws",
  "Hit point maximum halved", "Speed reduced to 0", "Death",
];

/** SRD 5.2 conditions (2024 rules): the ones that read differently from 2014. The rest match 2014. */
const CONDITIONS_2024_CHANGES: Record<string, string[]> = {
  Grappled: ["Speed is 0 and can't increase.", "Disadvantage on attack rolls against any target other than the grappler.", "The grappler can drag or carry you (costing it extra movement).", "Ends if the grappler is incapacitated, or if you are moved out of its reach."],
  Incapacitated: ["Can't take any action, Bonus Action or Reaction. Concentration is broken. Can't speak.", "If incapacitated when you roll Initiative, you have disadvantage on the roll."],
  Invisible: ["If invisible when you roll Initiative, you have advantage on the roll.", "Not affected by effects that need to see you (unless the creator can see you).", "Attack rolls against you have disadvantage, and your attack rolls have advantage."],
  Paralyzed: ["Incapacitated. Speed is 0 and can't increase.", "Automatically fails Strength and Dexterity saves. Attack rolls against you have advantage.", "Any hit from within 5 feet is a critical hit."],
  Petrified: ["Turned to stone (with what you wear and carry); weight x10, stops aging.", "Incapacitated. Speed is 0 and can't increase. Unaware of surroundings.", "Attack rolls against you have advantage. Automatically fails Strength and Dexterity saves.", "Resistance to all damage. Immune to the Poisoned condition."],
  Prone: ["Only movement options are to crawl, or spend half your Speed to stand up (can't if Speed is 0).", "Disadvantage on your attack rolls.", "Attacks against you have advantage from within 5 feet, otherwise disadvantage."],
  Stunned: ["Incapacitated. Automatically fails Strength and Dexterity saves.", "Attack rolls against you have advantage."],
  Unconscious: ["Incapacitated and Prone; drops what it holds. Speed is 0 and can't increase. Unaware of surroundings.", "Attack rolls against you have advantage. Automatically fails Strength and Dexterity saves.", "Any hit from within 5 feet is a critical hit."],
};
export const CONDITIONS_2024: ConditionRule[] = CONDITIONS_2014.map((c) => ({ name: c.name, text: CONDITIONS_2024_CHANGES[c.name] ?? c.text }));

/** What the six levels of exhaustion do, in the words of each rule set. */
export function exhaustionRule(rules: "2014" | "2024"): { title: string; lines: string[] } {
  return rules === "2024"
    ? { title: "Exhaustion (levels 1-6)", lines: ["Each level: d20 Tests are reduced by 2 x your level, and your Speed is reduced by 5 ft x your level.", "You die at level 6. A long rest removes 1 level."] }
    : { title: "Exhaustion (levels 1-6)", lines: EXHAUSTION_2014.map((t, i) => `${i + 1}: ${t}.`).concat(["Effects add up. A long rest (with food and drink) removes 1 level."]) };
}

/** One condition's definition, for the "one tap away" lookup on the online sheet. */
export function conditionRule(name: string, rules: "2014" | "2024"): ConditionRule | null {
  const n = name.trim().toLowerCase();
  if (n === "exhaustion") { const e = exhaustionRule(rules); return { name: "Exhaustion", text: e.lines }; }
  return (rules === "2024" ? CONDITIONS_2024 : CONDITIONS_2014).find((c) => c.name.toLowerCase() === n) ?? null;
}

export const COMBAT_ACTIONS: { name: string; text: string }[] = [
  { name: "Attack", text: "Make one melee or ranged attack (more with Extra Attack)." },
  { name: "Cast a Spell", text: "Cast a spell with a casting time of 1 action." },
  { name: "Dash", text: "Gain extra movement equal to your speed for the turn." },
  { name: "Disengage", text: "Your movement doesn't provoke opportunity attacks this turn." },
  { name: "Dodge", text: "Attacks against you have disadvantage (if you can see the attacker), and you have advantage on Dexterity saves, until your next turn." },
  { name: "Help", text: "Give an ally advantage on their next ability check or attack roll against a creature within 5 feet of you." },
  { name: "Hide", text: "Make a Dexterity (Stealth) check to hide." },
  { name: "Ready", text: "Choose a trigger and a response; use your reaction when the trigger happens." },
  { name: "Search", text: "Make a Wisdom (Perception) or Intelligence (Investigation) check to find something." },
  { name: "Use an Object", text: "Interact with a second object, or use an object's special feature." },
];

export const COMBAT_RULES: { name: string; text: string }[] = [
  { name: "Opportunity attack", text: "When a creature you can see leaves your reach, use your reaction to make one melee attack against it." },
  { name: "Two-weapon fighting", text: "Attack with a light melee weapon, then use your bonus action to attack with a different light melee weapon in the other hand. Add your ability modifier to that damage only if it is negative." },
  { name: "Grapple / Shove", text: "Instead of one attack: a Strength (Athletics) check against the target's Strength (Athletics) or Dexterity (Acrobatics). Grapple: target is grappled. Shove: knock it prone or push it 5 feet. Target can be at most one size larger." },
  { name: "Cover", text: "Half cover: +2 to AC and Dexterity saves. Three-quarters cover: +5. Total cover: can't be targeted directly." },
  { name: "Death saves", text: "At 0 HP, roll d20 each turn: 10+ is a success, 9 or less a failure; natural 20 = back up with 1 HP, natural 1 = two failures. Three successes: stable. Three failures: dead. Damage at 0 HP is one failure (a critical hit, two)." },
  { name: "Advantage / disadvantage", text: "Roll two d20s and take the higher (advantage) or lower (disadvantage). They cancel out if you have both." },
  { name: "Resting", text: "Short rest: at least 1 hour; spend hit dice to heal. Long rest: at least 8 hours; regain all HP and half your hit dice (all of them in the 2024 rules)." },
];

export const WEAPON_MASTERY: { name: string; text: string }[] = [
  { name: "Cleave", text: "After a melee hit, make a melee attack against a second creature within 5 feet of the first (no ability modifier to damage). Once per turn." },
  { name: "Graze", text: "On a miss, deal damage equal to the ability modifier you used for the attack." },
  { name: "Nick", text: "The extra attack of the Light property can be made as part of the Attack action. Once per turn." },
  { name: "Push", text: "On a hit, push a Large or smaller creature up to 10 feet straight away from you." },
  { name: "Sap", text: "On a hit, the target has disadvantage on its next attack roll before the start of your next turn." },
  { name: "Slow", text: "On a hit that deals damage, reduce the target's Speed by 10 feet until the start of your next turn." },
  { name: "Topple", text: "On a hit, the target makes a Constitution save (DC 8 + the attack modifier + your Proficiency Bonus) or falls prone." },
  { name: "Vex", text: "On a hit that deals damage, you have advantage on your next attack roll against that creature before the end of your next turn." },
];
