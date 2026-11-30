// Treasure math: splitting coins fairly among the party. Used by the server (to apply loot) and the Loot screen (to preview it).

export const COINS = ["pp", "gp", "ep", "sp", "cp"] as const;
export type Coin = (typeof COINS)[number];
export type Coins = Record<Coin, number>;

/** What each coin is worth in copper pieces (5e rules). */
export const COIN_CP: Coins = { pp: 1000, gp: 100, ep: 50, sp: 10, cp: 1 };

export const noCoins = (): Coins => ({ pp: 0, gp: 0, ep: 0, sp: 0, cp: 0 });

/** Whole, non-negative coin counts (anything else becomes 0). */
export function cleanCoins(input: unknown, max = 1_000_000): Coins {
  const out = noCoins();
  const src = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  for (const c of COINS) {
    const n = Math.floor(Number(src[c]));
    out[c] = Number.isFinite(n) && n > 0 ? Math.min(n, max) : 0;
  }
  return out;
}

export const totalCp = (c: Coins) => COINS.reduce((s, k) => s + c[k] * COIN_CP[k], 0);
export const totalGp = (c: Coins) => Math.round((totalCp(c) / 100) * 100) / 100;
export const hasCoins = (c: Coins) => COINS.some((k) => c[k] > 0);

/**
 * Split a pile of coins evenly between `n` people, keeping the coins real:
 * each coin type is shared out whole, and whatever doesn't divide is changed into the next smaller coin
 * (so 5 gp between 2 people gives 2 gp each and the last gp becomes 10 sp, 5 each). Anything still left at the
 * very end (fewer copper than people) goes one copper each to the first people in the list.
 * Nothing is ever lost: the shares always add back up to the total.
 */
export function splitCoins(pile: Coins, n: number): Coins[] {
  if (!Number.isInteger(n) || n < 1) throw new Error("Need at least one person to split between");
  const shares: Coins[] = Array.from({ length: n }, noCoins);
  const left = { ...pile };
  const down: Record<Coin, [Coin, number] | null> = { pp: ["gp", 10], gp: ["sp", 10], ep: ["sp", 5], sp: ["cp", 10], cp: null };
  for (const c of COINS) {
    const each = Math.floor(left[c] / n);
    for (const s of shares) s[c] += each;
    const rest = left[c] - each * n;
    left[c] = 0;
    const next = down[c];
    if (next) left[next[0]] += rest * next[1];
    else for (let i = 0; i < rest; i++) shares[i].cp += 1; // only copper can be left over here
  }
  return shares;
}

export function addCoins(a: Coins, b: Coins): Coins {
  const out = noCoins();
  for (const c of COINS) out[c] = (Number(a[c]) || 0) + (Number(b[c]) || 0);
  return out;
}

/** Take coins away, "making change" from bigger coins when needed. Returns null if the purse can't cover it. */
export function spendCoins(purse: Coins, cost: Coins): Coins | null {
  if (totalCp(purse) < totalCp(cost)) return null;
  const have: Coins = { ...noCoins(), ...purse };
  // pay each coin type from the same type first
  const owe = noCoins();
  for (const c of COINS) {
    const paid = Math.min(have[c], cost[c]);
    have[c] -= paid;
    owe[c] = cost[c] - paid;
  }
  let oweCp = totalCp(owe);
  // then use the smallest coins that cover the rest, breaking larger ones when we have to
  for (const c of [...COINS].reverse()) {
    if (oweCp <= 0) break;
    const need = Math.ceil(oweCp / COIN_CP[c]);
    const use = Math.min(have[c], need);
    have[c] -= use;
    oweCp -= use * COIN_CP[c];
  }
  if (oweCp < 0) {
    // we overpaid: hand the change back in the biggest coins that fit
    let change = -oweCp;
    for (const c of COINS) {
      if (c === "ep") continue;
      const k = Math.floor(change / COIN_CP[c]);
      have[c] += k;
      change -= k * COIN_CP[c];
    }
  }
  return have;
}

export function describeCoins(c: Coins): string {
  const parts = COINS.filter((k) => c[k] > 0).map((k) => `${c[k].toLocaleString("en-US")} ${k}`);
  return parts.length ? parts.join(", ") : "no coins";
}

interface Carrier { currency: Coins; inventory: { name: string; qty: number; weight: number; equipped: boolean; attuned: boolean; notes: string }[] }

/**
 * A player is editing a sheet when the DM hands out (or the player spends) treasure. `before` and `after` are the official sheet
 * before and after that change; this applies the same difference to the player's draft so submitting it can't undo the treasure.
 */
export function mergeLoot<T extends Carrier>(draft: T, before: Carrier, after: Carrier): T {
  const currency = { ...noCoins(), ...(draft.currency as Coins) };
  for (const k of COINS) currency[k] = Math.max(0, currency[k] + ((after.currency?.[k] ?? 0) - (before.currency?.[k] ?? 0)));
  const key = (n: string) => n.trim().toLowerCase();
  const inventory = draft.inventory.map((i) => ({ ...i }));
  for (const it of after.inventory ?? []) {
    const was = (before.inventory ?? []).filter((x) => key(x.name) === key(it.name)).reduce((s, x) => s + (Number(x.qty) || 0), 0);
    const gained = (Number(it.qty) || 0) - was;
    if (gained <= 0) continue;
    const have = inventory.find((x) => key(x.name) === key(it.name) && !x.equipped && !x.attuned);
    if (have) have.qty = Math.min(9999, (Number(have.qty) || 0) + gained);
    else inventory.push({ name: it.name, qty: gained, weight: 0, equipped: false, attuned: false, notes: "" });
  }
  return { ...draft, currency, inventory };
}
