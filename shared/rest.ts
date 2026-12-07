// Short rest and long rest rules for a character sheet, as plain functions (no database, easy to test).
// Everything returns a NEW sheet plus a list of plain-language lines saying what changed.
import { derive, hitDicePools, mod, type CharacterData } from "./character.ts";

/** Just the values that change during play. Saved before a rest so the rest can be undone. */
export interface PlayState {
  hp: { current: number; temp: number };
  deathSaves: { successes: number; failures: number };
  spellSlotsUsed: number[];
  pactSlotsUsed: number;
  resourcesUsed: Record<string, number>;
  hitDiceUsed: Record<string, number>;
  exhaustion: number;
  conditions: string[];
}

export function snapshotPlay(d: CharacterData): PlayState {
  return JSON.parse(JSON.stringify({
    hp: { current: d.hp.current, temp: d.hp.temp },
    deathSaves: d.deathSaves,
    spellSlotsUsed: d.spellSlotsUsed,
    pactSlotsUsed: d.pactSlotsUsed,
    resourcesUsed: Object.fromEntries(d.resources.map((r) => [r.id, r.used])),
    hitDiceUsed: d.hitDiceUsed,
    exhaustion: d.exhaustion,
    conditions: d.conditions,
  }));
}

/** Put a saved snapshot back (undo). Uses for features that no longer exist are ignored. */
export function restorePlay(d: CharacterData, s: PlayState): CharacterData {
  const max = derive(d).maxHp;
  return {
    ...d,
    hp: { ...d.hp, current: Math.max(0, Math.min(max > 0 ? max : Infinity, Math.round(Number(s.hp?.current)) || 0)), temp: Math.max(0, Math.round(Number(s.hp?.temp)) || 0) },
    deathSaves: { successes: clamp(s.deathSaves?.successes, 0, 3), failures: clamp(s.deathSaves?.failures, 0, 3) },
    spellSlotsUsed: Array.from({ length: 9 }, (_, i) => clamp(s.spellSlotsUsed?.[i], 0, 9)),
    pactSlotsUsed: clamp(s.pactSlotsUsed, 0, 4),
    resources: d.resources.map((r) => (r.id in (s.resourcesUsed ?? {}) ? { ...r, used: clamp(s.resourcesUsed[r.id], 0, r.max) } : r)),
    hitDiceUsed: Object.fromEntries(Object.entries(s.hitDiceUsed ?? {}).filter(([k, v]) => /^d\d+$/.test(k) && Number(v) > 0).map(([k, v]) => [k, clamp(v, 0, 40)])),
    exhaustion: clamp(s.exhaustion, 0, 6),
    conditions: Array.isArray(s.conditions) ? [...new Set(s.conditions.map((x) => String(x).trim().slice(0, 30)).filter(Boolean))].slice(0, 20) : d.conditions,
  };
}

function clamp(v: unknown, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, Math.round(Number(v)) || 0));
}

/** Hit dice still available, by die size. */
export function hitDiceLeft(d: CharacterData): { die: number; total: number; left: number }[] {
  return hitDicePools(d).map((p) => ({ ...p, left: Math.max(0, p.total - (d.hitDiceUsed[`d${p.die}`] ?? 0)) }));
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export interface RestResult { data: CharacterData; lines: string[]; warning?: string }

/**
 * Short rest. The player chooses how many hit dice to spend (`spend`, by die size, e.g. { d8: 2 }); each one heals
 * a roll of that die plus Constitution (never less than 0). Pact Magic slots and "short rest" features come back.
 * Spell slots, long-rest features and exhaustion do not.
 */
export function shortRest(d: CharacterData, spend: Record<string, number> = {}, rng: () => number = Math.random): RestResult {
  const dv = derive(d);
  const next: CharacterData = JSON.parse(JSON.stringify(d));
  const lines: string[] = [];
  const conMod = mod(Number(d.abilities.con) || 10);
  let healed = 0;
  const spentBits: string[] = [];
  for (const pool of hitDiceLeft(d)) {
    const key = `d${pool.die}`;
    const n = Math.max(0, Math.min(pool.left, Math.round(Number(spend[key])) || 0));
    if (!n) continue;
    let rolled = 0;
    for (let i = 0; i < n; i++) rolled += Math.max(0, Math.floor(rng() * pool.die) + 1 + conMod);
    healed += rolled;
    next.hitDiceUsed[key] = (next.hitDiceUsed[key] ?? 0) + n;
    spentBits.push(`${n}${key}`);
  }
  if (spentBits.length) {
    const before = next.hp.current;
    next.hp.current = Math.min(dv.maxHp, before + healed);
    const gained = next.hp.current - before;
    lines.push(`Spent ${spentBits.join(" + ")}: rolled ${healed} (with Constitution), healed ${gained} HP${gained < healed ? " (up to your maximum)" : ""}.`);
    if (gained > 0 && before <= 0) { next.deathSaves = { successes: 0, failures: 0 }; next.conditions = next.conditions.filter((c) => c.toLowerCase() !== "unconscious"); }
  } else {
    lines.push("No hit dice spent.");
  }
  if (dv.pact.count > 0 && next.pactSlotsUsed > 0) {
    lines.push(`Pact Magic: ${plural(next.pactSlotsUsed, "slot")} back (level ${dv.pact.level}).`);
    next.pactSlotsUsed = 0;
  }
  for (const r of next.resources) {
    if (r.reset === "short" && r.used > 0) { lines.push(`${r.name || "Feature"}: ${plural(r.used, "use")} back.`); r.used = 0; }
  }
  return { data: next, lines };
}

/**
 * Long rest. Full HP, temporary HP gone, spell and pact slots back, "short" and "long" features back, death saves cleared,
 * exhaustion down by 1. Hit dice: 2014 gives back half your total (at least 1); 2024 gives back all of them.
 * A character at 0 HP gets a warning: the rules say you need at least 1 HP to start a long rest.
 */
export function longRest(d: CharacterData): RestResult {
  const dv = derive(d);
  const next: CharacterData = JSON.parse(JSON.stringify(d));
  const lines: string[] = [];
  let warning: string | undefined;
  if (d.hp.current <= 0) warning = "This character is at 0 hit points. By the rules you need at least 1 hit point to start a long rest, so check with your DM.";
  if (next.hp.current < dv.maxHp) lines.push(`HP back to full: ${dv.maxHp} (was ${next.hp.current}).`);
  if (next.hp.current <= 0 && dv.maxHp > 0) next.conditions = next.conditions.filter((c) => c.toLowerCase() !== "unconscious");
  next.hp.current = dv.maxHp;
  if (next.hp.temp > 0) { lines.push(`Temporary HP (${next.hp.temp}) gone.`); next.hp.temp = 0; }
  if (next.deathSaves.successes || next.deathSaves.failures) { lines.push("Death saves cleared."); next.deathSaves = { successes: 0, failures: 0 }; }
  const slotBits = next.spellSlotsUsed.map((n, i) => (n > 0 ? `${n} level ${i + 1}` : "")).filter(Boolean);
  if (slotBits.length) lines.push(`Spell slots back: ${slotBits.join(", ")}.`);
  next.spellSlotsUsed = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  if (dv.pact.count > 0 && next.pactSlotsUsed > 0) { lines.push(`Pact Magic: ${plural(next.pactSlotsUsed, "slot")} back.`); }
  next.pactSlotsUsed = 0;
  for (const r of next.resources) {
    if ((r.reset === "short" || r.reset === "long") && r.used > 0) { lines.push(`${r.name || "Feature"}: ${plural(r.used, "use")} back.`); r.used = 0; }
  }
  // Hit dice
  const pools = hitDiceLeft(d);
  const totalDice = pools.reduce((n, p) => n + p.total, 0);
  const spentTotal = pools.reduce((n, p) => n + (p.total - p.left), 0);
  if (spentTotal > 0) {
    let back = d.rulesVersion === "2024" ? spentTotal : Math.min(spentTotal, Math.max(1, Math.floor(totalDice / 2)));
    const gotBits: string[] = [];
    for (const p of pools) { // the biggest dice come back first
      const spent = p.total - p.left;
      const give = Math.min(spent, back);
      if (give > 0) { next.hitDiceUsed[`d${p.die}`] = spent - give; if (!next.hitDiceUsed[`d${p.die}`]) delete next.hitDiceUsed[`d${p.die}`]; back -= give; gotBits.push(`${give}d${p.die}`); }
    }
    lines.push(`Hit dice back: ${gotBits.join(" + ")}${d.rulesVersion === "2024" ? "" : " (half your total, at least 1)"}.`);
  }
  // Hit dice spent for dice sizes the character no longer has are dropped
  for (const k of Object.keys(next.hitDiceUsed)) if (!pools.some((p) => `d${p.die}` === k)) delete next.hitDiceUsed[k];
  if (next.exhaustion > 0) { next.exhaustion -= 1; lines.push(`Exhaustion down to ${next.exhaustion}.`); }
  if (!lines.length) lines.push("Nothing needed resetting.");
  return { data: next, lines, warning };
}
