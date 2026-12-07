// Short rest, long rest and undo: the rules, worked out by plain functions.
import { test } from "node:test";
import assert from "node:assert/strict";
import { blankCharacter, derive, normalizeCharacter, cleanResources, diffCharacter, type CharacterData } from "../shared/character.ts";
import { hitDiceLeft, longRest, restorePlay, shortRest, snapshotPlay } from "../shared/rest.ts";

function hero(over: Partial<CharacterData> = {}, rules: "2014" | "2024" = "2014"): CharacterData {
  const c = blankCharacter(rules);
  c.classes = [{ name: "Fighter", subclass: "", level: 4 }];
  c.abilities = { str: 16, dex: 12, con: 14, int: 10, wis: 10, cha: 10 }; // Con +2
  return { ...c, ...over };
}
const always = (v: number) => () => v; // rng: 0 -> lowest face, 0.999 -> highest face

test("old sheets without the new fields still open with sensible empties", () => {
  const old = JSON.parse(JSON.stringify(blankCharacter()));
  delete old.resources; delete old.conditions; delete old.exhaustion; delete old.hitDiceUsed;
  const n = normalizeCharacter(old);
  assert.deepEqual([n.resources, n.conditions, n.exhaustion, n.hitDiceUsed], [[], [], 0, {}]);
});

test("feature uses are tidied: at least 1, at most 99, never more spent than the maximum, unique ids", () => {
  const r = cleanResources([{ id: "a", name: "Rage", max: 3, used: 9, reset: "long" }, { id: "a", name: "Ki", max: 0, used: -2, reset: "weird" }]);
  assert.equal(r[0].used, 3);
  assert.equal(r[1].max, 1);
  assert.equal(r[1].used, 0);
  assert.equal(r[1].reset, "long");
  assert.notEqual(r[0].id, r[1].id);
});

test("short rest: spending hit dice heals d(die) + Con each, capped at max HP, and uses up the dice", () => {
  const c = hero({ hp: { current: 10, temp: 0, max: 40 } });
  const out = shortRest(c, { d10: 2 }, always(0.5)); // d10 roll of 6, +2 Con = 8 each
  assert.equal(out.data.hp.current, 26);
  assert.equal(out.data.hitDiceUsed.d10, 2);
  assert.equal(hitDiceLeft(out.data)[0].left, 2);
  const capped = shortRest({ ...c, hp: { current: 36, temp: 0, max: 40 } }, { d10: 2 }, always(0.999));
  assert.equal(capped.data.hp.current, 40);
});

test("short rest: you can't spend more hit dice than you have left, or ones you don't have", () => {
  const out = shortRest(hero(), { d10: 9, d6: 3 }, always(0));
  assert.equal(out.data.hitDiceUsed.d10, 4);
  assert.equal(out.data.hitDiceUsed.d6, undefined);
});

test("short rest: a low roll with a negative Constitution modifier never heals less than 0", () => {
  const c = hero({ abilities: { str: 10, dex: 10, con: 3, int: 10, wis: 10, cha: 10 }, hp: { current: 5, temp: 0, max: 30 } });
  const out = shortRest(c, { d10: 1 }, always(0));
  assert.equal(out.data.hp.current, 5);
});

test("short rest: gives back Pact Magic slots and 'short rest' features, but not spell slots, long-rest features or exhaustion", () => {
  const c = hero({
    classes: [{ name: "Warlock", subclass: "", level: 5 }, { name: "Wizard", subclass: "", level: 2 }],
    pactSlotsUsed: 2, spellSlotsUsed: [2, 0, 0, 0, 0, 0, 0, 0, 0], exhaustion: 2,
    resources: [
      { id: "s", name: "Second Wind", max: 1, used: 1, reset: "short", note: "" },
      { id: "l", name: "Rage", max: 3, used: 2, reset: "long", note: "" },
      { id: "m", name: "Weekly boon", max: 1, used: 1, reset: "manual", note: "" },
    ],
  });
  const out = shortRest(c).data;
  assert.equal(out.pactSlotsUsed, 0);
  assert.deepEqual(out.spellSlotsUsed, [2, 0, 0, 0, 0, 0, 0, 0, 0]);
  assert.equal(out.resources.find((r) => r.id === "s")!.used, 0);
  assert.equal(out.resources.find((r) => r.id === "l")!.used, 2);
  assert.equal(out.resources.find((r) => r.id === "m")!.used, 1);
  assert.equal(out.exhaustion, 2);
});

test("short rest: healing from 0 HP clears death saves and Unconscious", () => {
  const c = hero({ hp: { current: 0, temp: 0, max: 30 }, deathSaves: { successes: 2, failures: 1 }, conditions: ["Unconscious", "Poisoned"] });
  const out = shortRest(c, { d10: 1 }, always(0.5)).data;
  assert.ok(out.hp.current > 0);
  assert.deepEqual(out.deathSaves, { successes: 0, failures: 0 });
  assert.deepEqual(out.conditions, ["Poisoned"]);
});

test("long rest: full HP, temp HP gone, slots back, death saves cleared, short and long features back, manual ones stay", () => {
  const c = hero({
    classes: [{ name: "Wizard", subclass: "", level: 5 }, { name: "Warlock", subclass: "", level: 2 }],
    hp: { current: 3, temp: 7, max: null }, deathSaves: { successes: 1, failures: 2 },
    spellSlotsUsed: [4, 2, 1, 0, 0, 0, 0, 0, 0], pactSlotsUsed: 2,
    resources: [
      { id: "s", name: "Second Wind", max: 1, used: 1, reset: "short", note: "" },
      { id: "l", name: "Arcane Recovery", max: 1, used: 1, reset: "long", note: "" },
      { id: "m", name: "Weekly boon", max: 1, used: 1, reset: "manual", note: "" },
    ],
  });
  const out = longRest(c);
  assert.equal(out.data.hp.current, derive(c).maxHp);
  assert.equal(out.data.hp.temp, 0);
  assert.deepEqual(out.data.spellSlotsUsed, Array(9).fill(0));
  assert.equal(out.data.pactSlotsUsed, 0);
  assert.deepEqual(out.data.deathSaves, { successes: 0, failures: 0 });
  assert.equal(out.data.resources.find((r) => r.id === "s")!.used, 0);
  assert.equal(out.data.resources.find((r) => r.id === "l")!.used, 0);
  assert.equal(out.data.resources.find((r) => r.id === "m")!.used, 1);
  assert.ok(out.lines.length >= 4);
});

test("long rest, 2014: hit dice come back up to half your total (at least 1), biggest dice first", () => {
  const c = hero({ classes: [{ name: "Fighter", subclass: "", level: 4 }, { name: "Wizard", subclass: "", level: 4 }], hitDiceUsed: { d10: 4, d6: 4 } });
  const out = longRest(c).data; // 8 dice total, half = 4, d10s first
  assert.equal(out.hitDiceUsed.d10, undefined);
  assert.equal(out.hitDiceUsed.d6, 4);
  const one = longRest(hero({ classes: [{ name: "Fighter", subclass: "", level: 1 }], hitDiceUsed: { d10: 1 } })).data; // half of 1 = 0, but at least 1
  assert.equal(one.hitDiceUsed.d10, undefined);
});

test("long rest, 2024: all hit dice come back", () => {
  const c = hero({ hitDiceUsed: { d10: 4 } }, "2024");
  assert.deepEqual(longRest(c).data.hitDiceUsed, {});
});

test("long rest: exhaustion goes down by 1 and never below 0; a character at 0 HP gets a warning", () => {
  assert.equal(longRest(hero({ exhaustion: 3 })).data.exhaustion, 2);
  assert.equal(longRest(hero({ exhaustion: 0 })).data.exhaustion, 0);
  const down = longRest(hero({ hp: { current: 0, temp: 0, max: 30 } }));
  assert.match(down.warning ?? "", /at least 1 hit point/);
});

test("long rest on a character with nothing to reset says so, and a sheet at full health stays the same", () => {
  const c = hero({ hp: { current: 40, temp: 0, max: 40 } });
  const out = longRest(c);
  assert.deepEqual(out.lines, ["Nothing needed resetting."]);
  assert.deepEqual(out.data, c);
});

test("rests never change the original sheet they were given", () => {
  const c = hero({ hp: { current: 5, temp: 0, max: 40 }, exhaustion: 2 });
  const copy = JSON.parse(JSON.stringify(c));
  shortRest(c, { d10: 1 }); longRest(c);
  assert.deepEqual(c, copy);
});

test("undo puts back exactly what the rest changed, and ignores uses for features that are gone", () => {
  const c = hero({
    hp: { current: 5, temp: 3, max: 40 }, spellSlotsUsed: [1, 0, 0, 0, 0, 0, 0, 0, 0], exhaustion: 2, hitDiceUsed: { d10: 2 }, conditions: ["Unconscious"],
    resources: [{ id: "r", name: "Rage", max: 3, used: 2, reset: "long", note: "" }],
  });
  const snap = snapshotPlay(c);
  const rested = longRest(c).data;
  assert.notDeepEqual(rested.hp, c.hp);
  assert.deepEqual(restorePlay(rested, snap), c);
  // the feature was removed in the meantime
  const without = { ...rested, resources: [] };
  assert.deepEqual(restorePlay(without, snap).resources, []);
  // nonsense in the snapshot can't push values out of range
  const bad = restorePlay(rested, { ...snap, exhaustion: 99, resourcesUsed: { r: 50 }, hp: { current: 9999, temp: -4 } });
  assert.equal(bad.exhaustion, 6);
  assert.equal(bad.resources[0].used, 3);
  assert.equal(bad.hp.current, derive(c).maxHp);
  assert.equal(bad.hp.temp, 0);
});

test("uses spent, conditions and slots don't show up as 'changes' for the DM to approve", () => {
  const a = hero({ resources: [{ id: "r", name: "Rage", max: 3, used: 0, reset: "long", note: "" }] });
  const b = { ...a, hp: { ...a.hp, current: 3 }, conditions: ["Prone"], exhaustion: 1, spellSlotsUsed: [1, 0, 0, 0, 0, 0, 0, 0, 0], resources: [{ ...a.resources[0], used: 2 }] };
  assert.deepEqual(diffCharacter(a, b), []);
  assert.equal(diffCharacter(a, { ...b, resources: [{ ...a.resources[0], max: 9 }] }).length, 1);
});

test("long rest, 2014: half of an odd total rounds down; never more than were spent; multiclass dice pooled by size", () => {
  // Fighter 3 (d10) + Wizard 2 (d6) = 5 dice, half rounds down to 2
  const c = hero({ classes: [{ name: "Fighter", subclass: "", level: 3 }, { name: "Wizard", subclass: "", level: 2 }], hitDiceUsed: { d10: 3, d6: 2 } });
  assert.deepEqual(hitDiceLeft(c).map((p) => [p.die, p.total, p.left]), [[10, 3, 0], [6, 2, 0]]);
  assert.deepEqual(longRest(c).data.hitDiceUsed, { d10: 1, d6: 2 });
  // only 1 spent, so only 1 comes back even though half is 2
  assert.deepEqual(longRest(hero({ hitDiceUsed: { d10: 1 } })).data.hitDiceUsed, {});
  // same class twice shares one pool
  const twice = hero({ classes: [{ name: "Fighter", subclass: "", level: 2 }, { name: "Fighter", subclass: "", level: 3 }] });
  assert.equal(hitDiceLeft(twice).length, 1);
  assert.equal(hitDiceLeft(twice)[0].total, 5);
});

test("2024 sheets: short rest hit dice, Pact Magic and exhaustion work the same way", () => {
  const c = hero({ classes: [{ name: "Warlock", subclass: "", level: 3 }], pactSlotsUsed: 2, exhaustion: 2, hp: { current: 5, temp: 0, max: 30 } }, "2024");
  const s = shortRest(c, { d8: 1 }, always(0.5)); // d8 roll of 5 + 2 Con = 7
  assert.equal(s.data.hp.current, 12);
  assert.equal(s.data.pactSlotsUsed, 0);
  assert.equal(s.data.exhaustion, 2);
  assert.equal(longRest(c).data.exhaustion, 1);
});

test("long rest: temporary HP are gone and HP never ends above max", () => {
  const out = longRest(hero({ hp: { current: 40, temp: 9, max: 40 } })).data;
  assert.equal(out.hp.temp, 0);
  assert.equal(out.hp.current, 40);
});
