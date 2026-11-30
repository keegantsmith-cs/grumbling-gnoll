// Treasure math: splitting and spending coins.
import { test } from "node:test";
import assert from "node:assert/strict";
import { COINS, cleanCoins, noCoins, spendCoins, splitCoins, totalCp, type Coins } from "../shared/loot.ts";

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
