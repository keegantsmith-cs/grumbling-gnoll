// Encounter stats: every hit, miss, damage, heal, knockdown and death save during a fight, with who did what to whom.
// The DM sees everything. Players only ever get a "player-safe" summary of fights the DM has shared:
// no hidden or fogged creatures, no monster HP, and damage to monsters counted as rolled (so resistances aren't given away).
import { all, one, parseJSON, run, type Row } from "./db.ts";
import { fogOf, tokenVisible } from "./realtime.ts";
import { bardMoment, heroesStanding } from "./bard.ts";

export type StatKind = "attack" | "save" | "damage" | "heal" | "temp" | "down" | "kill" | "death" | "deathsave";
type Side = "pc" | "ally" | "monster";

export interface StatInput {
  kind: StatKind;
  actor?: Row | null;
  target?: Row | null;
  action?: string;
  /** Effective amount (after resistance etc.), or HP actually healed */
  amount?: number;
  /** Damage as rolled, before the target's defenses */
  raw?: number;
  /** attack: hit | miss | crit | fumble; save: success | fail; deathsave: success | fail | revived | dead | stable */
  outcome?: string;
  manual?: boolean;
}

const sideOf = (t: Row): Side => (t.character_id ? "pc" : t.controlled_by ? "ally" : "monster");
/** Hidden, or in fog players can't see through, at the moment it happened */
const secretOf = (t: Row) => !!t.hidden || !tokenVisible(t, false, fogOf(t.map_id));
const baseName = (n: string) => String(n).replace(/\s+\d+$/, "").replace(/\s*\(\d+\)$/, "");

function currentRound(cid: number): number {
  const s = parseJSON<{ round?: number; entries?: unknown[] }>(one("SELECT initiative FROM campaigns WHERE id = ?", cid)?.initiative, {});
  return s.entries?.length ? Number(s.round) || 1 : 0;
}
const initiativeActive = (cid: number) => currentRound(cid) > 0;

export function openEncounter(cid: number): Row | undefined {
  return one("SELECT * FROM fights WHERE campaign_id = ? AND ended_at IS NULL ORDER BY id DESC LIMIT 1", cid);
}

/** The fight in progress, starting one if needed. Healing and hand-edited HP never start a fight on their own. */
export function ensureEncounter(cid: number): number {
  const open = openEncounter(cid);
  if (open) return open.id;
  return Number(run("INSERT INTO fights (campaign_id) VALUES (?)", cid).lastInsertRowid);
}

export function recordStat(cid: number, ev: StatInput) {
  try {
    const starts = ev.kind === "attack" || ev.kind === "save" || ev.kind === "damage";
    let eid: number | undefined = openEncounter(cid)?.id;
    if (!eid) {
      if (!starts && !initiativeActive(cid)) return; // e.g. healing after a short rest: not part of a fight
      eid = ensureEncounter(cid);
    }
    const a = ev.actor, t = ev.target;
    // A player character going down is a big moment (only their name is passed on)
    if (ev.kind === "down" && t?.character_id) bardMoment(cid, { type: "down", hero: String(t.name) });
    run(
      `INSERT INTO fight_events (fight_id, round, kind, actor_token_id, actor_name, actor_character_id, actor_side, actor_secret,
         target_token_id, target_name, target_character_id, target_side, target_secret, action, amount, raw, outcome, manual)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      eid, currentRound(cid), ev.kind,
      a?.id ?? null, a ? String(a.name).slice(0, 60) : null, a?.character_id ?? null, a ? sideOf(a) : null, a ? (secretOf(a) ? 1 : 0) : 0,
      t?.id ?? null, t ? String(t.name).slice(0, 60) : null, t?.character_id ?? null, t ? sideOf(t) : null, t ? (secretOf(t) ? 1 : 0) : 0,
      ev.action ? String(ev.action).slice(0, 80) : null, Math.max(0, Math.round(ev.amount ?? 0)), Math.max(0, Math.round(ev.raw ?? ev.amount ?? 0)),
      ev.outcome ?? null, ev.manual ? 1 : 0,
    );
  } catch (e) {
    // Stats must never get in the way of the game itself
    console.error("encounter stats:", e);
  }
}

/** The turn order was cleared: the fight is over. */
export function endEncounter(cid: number): number | null {
  const open = openEncounter(cid);
  if (!open) return null;
  const n = one("SELECT COUNT(*) AS n FROM fight_events WHERE fight_id = ?", open.id)!.n as number;
  if (!n) { run("DELETE FROM fights WHERE id = ?", open.id); return null; } // nothing happened: don't keep an empty fight
  run("UPDATE fights SET ended_at = datetime('now') WHERE id = ?", open.id);
  const standing = heroesStanding(cid);
  if (standing.length) bardMoment(cid, { type: "victory", heroes: standing });
  return open.id;
}

// ---------- summaries ----------

export interface CombatantStats {
  key: string; name: string; side: Side; characterId: number | null;
  dealt: number; taken: number; healed: number; healingReceived: number; tempGiven: number;
  attacks: number; hits: number; misses: number; crits: number; fumbles: number;
  kills: number; knockdowns: number; downed: number; died: boolean; biggestHit: number; biggestHitWith: string;
  deathSaves: { successes: number; failures: number };
}

export interface EncounterSummary {
  id: number; name: string; startedAt: string; endedAt: string | null; shared: boolean; rounds: number;
  combatants: CombatantStats[];
  defeated: { name: string; by: string | null; side: Side }[];
  highlights: string[];
  totals: { dealt: number; healed: number; crits: number; misses: number; knockdowns: number; kills: number };
}

/** Add up an encounter's events. `forPlayers` gives the safe version described at the top of this file. */
export function summarize(enc: Row, forPlayers: boolean): EncounterSummary {
  const events = all("SELECT * FROM fight_events WHERE fight_id = ? ORDER BY id", enc.id);
  const map = new Map<string, CombatantStats>();
  const keyOf = (id: number | null, name: string | null, charId: number | null) => (charId ? `c${charId}` : id ? `t${id}` : `n${name}`);
  const get = (e: Row, who: "actor" | "target"): CombatantStats | null => {
    const name = e[`${who}_name`];
    if (!name) return null;
    const side = e[`${who}_side`] as Side;
    // Players' summary lists their own side only (player characters and allies they control)
    if (forPlayers && (side === "monster" || e[`${who}_secret`])) return null;
    const key = keyOf(e[`${who}_token_id`], name, e[`${who}_character_id`]);
    let s = map.get(key);
    if (!s) {
      s = { key, name, side, characterId: e[`${who}_character_id`] ?? null, dealt: 0, taken: 0, healed: 0, healingReceived: 0, tempGiven: 0, attacks: 0, hits: 0, misses: 0, crits: 0, fumbles: 0, kills: 0, knockdowns: 0, downed: 0, died: false, biggestHit: 0, biggestHitWith: "", deathSaves: { successes: 0, failures: 0 } };
      map.set(key, s);
    }
    return s;
  };
  const defeated: EncounterSummary["defeated"] = [];
  let rounds = 0;
  for (const e of events) {
    rounds = Math.max(rounds, e.round ?? 0);
    const a = get(e, "actor"), t = get(e, "target");
    switch (e.kind) {
      case "attack":
        if (a) {
          a.attacks++;
          if (e.outcome === "hit" || e.outcome === "crit") a.hits++;
          else if (e.outcome === "miss" || e.outcome === "fumble") a.misses++; // "unknown": no AC to compare with
          if (e.outcome === "crit") a.crits++;
          if (e.outcome === "fumble") a.fumbles++;
        }
        break;
      case "damage": {
        // Players see damage to their own side as dealt (it was announced to everyone); damage to monsters as rolled
        const shown = forPlayers && e.target_side !== "pc" ? e.raw : e.amount;
        if (a) { a.dealt += shown; if (shown > a.biggestHit) { a.biggestHit = shown; a.biggestHitWith = e.action ?? ""; } }
        // A creature the DM handed to a player is shown to other players only as a rough health word, so its HP lost stays out
        if (t && !(forPlayers && t.side === "ally")) t.taken += e.amount;
        break;
      }
      case "heal":
        if (a) a.healed += e.amount;
        if (t && !(forPlayers && t.side === "ally")) t.healingReceived += e.amount;
        break;
      case "temp":
        if (a) a.tempGiven += e.amount;
        break;
      case "kill":
      case "down":
      case "death":
        if (a) { if (e.kind === "down") a.knockdowns++; else a.kills++; }
        if (t) { if (e.kind === "down") t.downed++; else t.died = true; }
        // Players never learn who an unseen creature was
        if (e.kind !== "down" && !(forPlayers && e.target_secret)) defeated.push({ name: e.target_name, by: forPlayers && e.actor_secret ? null : e.actor_name ?? null, side: e.target_side });
        break;
      case "deathsave":
        if (a) { if (e.outcome === "failure" || e.outcome === "dead") a.deathSaves.failures++; else a.deathSaves.successes++; }
        break;
    }
  }
  const combatants = [...map.values()].sort((x, y) => (x.side === y.side ? y.dealt - x.dealt : x.side === "pc" ? -1 : y.side === "pc" ? 1 : x.side === "ally" ? -1 : 1));
  const crew = combatants.filter((c) => c.side !== "monster");
  const best = (f: (c: CombatantStats) => number) => crew.reduce<CombatantStats | null>((b, c) => (f(c) > 0 && (!b || f(c) > f(b)) ? c : b), null);
  const highlights: string[] = [];
  const dmg = best((c) => c.dealt), heal = best((c) => c.healed), kills = best((c) => c.kills), big = best((c) => c.biggestHit), crit = best((c) => c.crits), tank = best((c) => c.taken);
  if (dmg) highlights.push(`⚔ Most damage: ${dmg.name} (${dmg.dealt})`);
  if (big) highlights.push(`💥 Biggest hit: ${big.name}, ${big.biggestHit}${big.biggestHitWith ? ` with ${big.biggestHitWith}` : ""}`);
  if (kills) highlights.push(`☠ Most foes felled: ${kills.name} (${kills.kills})`);
  if (heal) highlights.push(`💚 Top healer: ${heal.name} (${heal.healed} HP)`);
  if (crit) highlights.push(`🎯 Most critical hits: ${crit.name} (${crit.crits})`);
  if (tank) highlights.push(`🛡 Took the most punishment: ${tank.name} (${tank.taken})`);
  const sum = (f: (c: CombatantStats) => number) => crew.reduce((n, c) => n + f(c), 0);
  return {
    id: enc.id, name: encounterName(enc, events, forPlayers), startedAt: enc.started_at, endedAt: enc.ended_at ?? null, shared: !!enc.shared, rounds,
    combatants, defeated, highlights,
    totals: { dealt: sum((c) => c.dealt), healed: sum((c) => c.healed), crits: sum((c) => c.crits), misses: sum((c) => c.misses), knockdowns: crew.reduce((n, c) => n + c.downed, 0), kills: sum((c) => c.kills) },
  };
}

/** The DM's name for the fight, or "Fight with Goblin ×3, Wolf" from the (visible) monsters in it. */
function encounterName(enc: Row, events: Row[], forPlayers: boolean): string {
  if (enc.name) return enc.name;
  const foes = new Map<string, Set<string>>();
  for (const e of events) {
    for (const w of ["actor", "target"] as const) {
      if (e[`${w}_side`] !== "monster" || !e[`${w}_name`] || (forPlayers && e[`${w}_secret`])) continue;
      const b = baseName(e[`${w}_name`]);
      if (!foes.has(b)) foes.set(b, new Set());
      foes.get(b)!.add(e[`${w}_name`]);
    }
  }
  if (!foes.size) return `Encounter on ${String(enc.started_at).slice(0, 10)}`;
  return `Fight with ${[...foes.entries()].slice(0, 4).map(([b, s]) => (s.size > 1 ? `${b} ×${s.size}` : b)).join(", ")}${foes.size > 4 ? "…" : ""}`;
}

/** Campaign-wide totals per player character, over the given encounters. */
export function campaignTotals(encs: Row[], forPlayers: boolean) {
  const totals = new Map<number, { characterId: number; name: string; encounters: number; dealt: number; taken: number; healed: number; kills: number; knockdowns: number; downed: number; crits: number; hits: number; misses: number; biggestHit: number }>();
  for (const enc of encs) {
    for (const c of summarize(enc, forPlayers).combatants) {
      if (c.side !== "pc" || !c.characterId) continue;
      const t = totals.get(c.characterId) ?? { characterId: c.characterId, name: c.name, encounters: 0, dealt: 0, taken: 0, healed: 0, kills: 0, knockdowns: 0, downed: 0, crits: 0, hits: 0, misses: 0, biggestHit: 0 };
      t.encounters++; t.dealt += c.dealt; t.taken += c.taken; t.healed += c.healed; t.kills += c.kills; t.knockdowns += c.knockdowns;
      t.downed += c.downed; t.crits += c.crits; t.hits += c.hits; t.misses += c.misses; t.biggestHit = Math.max(t.biggestHit, c.biggestHit);
      t.name = c.name;
      totals.set(c.characterId, t);
    }
  }
  return [...totals.values()].sort((a, b) => b.dealt - a.dealt);
}

/** A short text version, for chat/Discord and the AI session recap. */
export function summaryText(s: EncounterSummary, forPlayers: boolean): string {
  const lines = [`**${s.name}**: ${s.rounds ? `${s.rounds} round${s.rounds === 1 ? "" : "s"}` : "no rounds counted"}`];
  if (s.highlights.length) lines.push(...s.highlights);
  const rows = s.combatants.filter((c) => !forPlayers || c.side !== "monster");
  for (const c of rows) {
    const bits = [`dealt ${c.dealt}`, `took ${c.taken}`];
    if (c.healed) bits.push(`healed ${c.healed}`);
    if (c.attacks) bits.push(`${c.hits}/${c.attacks} hits`);
    if (c.crits) bits.push(`${c.crits} crit${c.crits === 1 ? "" : "s"}`);
    if (c.kills) bits.push(`${c.kills} felled`);
    if (c.downed) bits.push(`dropped ${c.downed}×`);
    if (c.died) bits.push("died");
    lines.push(`- ${c.name}: ${bits.join(", ")}`);
  }
  const foes = s.defeated.filter((d) => d.side === "monster");
  if (foes.length) lines.push(`Defeated: ${foes.map((d) => `${d.name}${d.by ? ` (by ${d.by})` : ""}`).join(", ")}`);
  return lines.join("\n");
}
