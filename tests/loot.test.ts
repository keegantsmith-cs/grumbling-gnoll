// Treasure math: splitting and spending coins.
import { test } from "node:test";
import assert from "node:assert/strict";
import { COINS, cleanCoins, mergeLoot, noCoins, spendCoins, splitCoins, totalCp, type Coins } from "../shared/loot.ts";

const c = (o: Partial<Coins>): Coins => ({ ...noCoins(), ...o });

test("coins split evenly and nothing is lost", () => {
  for (const [pile, n] of [[c({ gp: 100 }), 4], [c({ gp: 5 }), 2], [c({ pp: 3, gp: 7, sp: 9, cp: 11 }), 3], [c({ cp: 2 }), 5], [c({ ep: 3 }), 2], [c({ gp: 1 }), 7]] as [Coins, number][]) {
    const shares = splitCoins(pile, n);
    assert.equal(shares.length, n);
    assert.equal(shares.reduce((s, x) => s + totalCp(x), 0), totalCp(pile), `no copper lost splitting ${JSON.stringify(pile)} by ${n}`);
    const worth = shares.map(totalCp);
    assert.ok(Math.max(...worth) - Math.min(...worth) <= 10, "shares are within a silver of each other");
  }
});

test("an odd gold piece is changed into silver", () => {
  const [a, b] = splitCoins(c({ gp: 5 }), 2);
  assert.deepEqual(a, c({ gp: 2, sp: 5 }));
  assert.deepEqual(b, c({ gp: 2, sp: 5 }));
});

test("a single person gets the whole pile, and splitting by zero is refused", () => {
  assert.deepEqual(splitCoins(c({ gp: 12, cp: 3 }), 1)[0], c({ gp: 12, cp: 3 }));
  assert.throws(() => splitCoins(c({ gp: 1 }), 0));
});

test("leftover copper goes one each to the first people", () => {
  const shares = splitCoins(c({ cp: 7 }), 3);
  assert.deepEqual(shares.map((s) => s.cp), [3, 2, 2]);
});

test("typed amounts are cleaned: no negatives, decimals or junk", () => {
  assert.deepEqual(cleanCoins({ gp: -5, sp: 2.9, cp: "abc", pp: "7", ep: 1e12 }), c({ sp: 2, pp: 7, ep: 1_000_000 }));
  assert.deepEqual(cleanCoins(null), noCoins());
});

test("spending makes change and refuses to go below zero", () => {
  assert.deepEqual(spendCoins(c({ gp: 10 }), c({ gp: 3 })), c({ gp: 7 }));
  const afterSilver = spendCoins(c({ gp: 1 }), c({ sp: 3 }))!;
  assert.equal(totalCp(afterSilver), 70);
  assert.equal(spendCoins(c({ gp: 1 }), c({ gp: 2 })), null);
  for (const k of COINS) assert.ok(afterSilver[k] >= 0);
  const mixed = spendCoins(c({ pp: 1, cp: 4 }), c({ gp: 5, cp: 6 }))!;
  assert.equal(totalCp(mixed), 1004 - 506);
  for (const k of COINS) assert.ok(mixed[k] >= 0);
});

test("treasure that arrives while a player edits their sheet is added to the draft, keeping their own edits", () => {
  const item = (name: string, qty: number) => ({ name, qty, weight: 0, equipped: false, attuned: false, notes: "" });
  const before = { currency: c({ gp: 9 }), inventory: [item("Torch", 2)] };
  const after = { currency: c({ gp: 14, sp: 3 }), inventory: [item("Torch", 2), item("Rope", 1)] };
  const draft = { currency: c({ gp: 9, cp: 4 }), inventory: [item("Torch", 1)] }; // the player already used a torch and found 4 cp
  const merged = mergeLoot(draft, before, after);
  assert.deepEqual(merged.currency, c({ gp: 14, sp: 3, cp: 4 }));
  assert.deepEqual(merged.inventory.map((i) => `${i.name}x${i.qty}`), ["Torchx1", "Ropex1"]);
  // spending also carries over, and never below zero
  assert.deepEqual(mergeLoot(draft, { currency: c({ gp: 9 }), inventory: [] }, { currency: c({ gp: 1 }), inventory: [] }).currency, c({ gp: 1, cp: 4 }));
});
