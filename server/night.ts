// "Last orders": fun awards for the night, worked out ONLY from what players are already allowed to see:
// the player-safe fight summaries (no monsters, nothing hidden, damage to monsters as rolled) and public dice rolls by players.
// DM rolls, whispers, secret rolls, hidden creatures and the DM's own numbers are never used.
import { all, one, parseJSON, type Row } from "./db.ts";
import { summarize, type CombatantStats } from "./stats.ts";
import { totalGp, type Coins } from "../shared/loot.ts";

export interface Award { key: string; icon: string; title: string; names: string[]; detail: string }
export interface NightCard { awards: Award[]; fights: number; rounds: number; felled: number; startedAt: string; endedAt?: string }

/** When tonight started: the end of the last night, but never more than 36 hours back. */
export function nightStart(campaignId: number): string {
  const last = one("SELECT ended_at FROM nights WHERE campaign_id = ? ORDER BY id DESC LIMIT 1", campaignId)?.ended_at as string | undefined;
  const cap = one("SELECT datetime('now', '-36 hours') AS t")!.t as string;
  return last && last > cap ? last : cap;
}

function top<T>(rows: T[], score: (r: T) => number, nameOf: (r: T) => string): { names: string[]; value: number } | null {
  let best = 0;
  for (const r of rows) best = Math.max(best, score(r));
  if (best <= 0) return null;
  return { names: [...new Set(rows.filter((r) => score(r) === best).map(nameOf))], value: best };
}

export function buildNight(campaignId: number): NightCard {
  const since = nightStart(campaignId);
  const fights = all("SELECT * FROM fights WHERE campaign_id = ? AND (ended_at IS NOT NULL OR id = (SELECT MAX(id) FROM fights WHERE campaign_id = ?)) AND started_at > ? ORDER BY id", campaignId, campaignId, since);
  // Add up each player character across the night's fights, using the player-safe summaries only
  const byChar = new Map<string, CombatantStats>();
  let rounds = 0, felled = 0, counted = 0;
  for (const f of fights) {
    const s = summarize(f, true);
    if (!s.combatants.length) continue;
    counted++; rounds += s.rounds; felled += s.totals.kills;
    for (const c of s.combatants) {
      if (c.side !== "pc") continue;
      const t = byChar.get(c.key);
      if (!t) { byChar.set(c.key, { ...c, deathSaves: { ...c.deathSaves } }); continue; }
      t.dealt += c.dealt; t.taken += c.taken; t.healed += c.healed; t.crits += c.crits; t.fumbles += c.fumbles; t.kills += c.kills; t.downed += c.downed;
      if (c.biggestHit > t.biggestHit) { t.biggestHit = c.biggestHit; t.biggestHitWith = c.biggestHitWith; }
    }
  }
  const crew = [...byChar.values()];

  // Natural 20s and 1s from public dice rolls by players (never the DM's, never secret or whispered rolls)
  const rolls = all(
    `SELECT c.body, c.user_id FROM chat c WHERE c.campaign_id = ? AND c.kind = 'roll' AND c.whisper_to IS NULL AND c.created_at > ?
       AND c.user_id IS NOT NULL AND c.user_id != (SELECT dm_user_id FROM campaigns WHERE id = ?)`, campaignId, since, campaignId,
  );
  const nat = new Map<number, { n20: number; n1: number }>();
  for (const r of rolls) {
    const crit = parseJSON<Row>(r.body, {}).crit;
    if (crit !== "success" && crit !== "fail") continue;
    const e = nat.get(r.user_id) ?? { n20: 0, n1: 0 };
    if (crit === "success") e.n20++; else e.n1++;
    nat.set(r.user_id, e);
  }
  const heroOf = (userId: number) => (one("SELECT name FROM characters WHERE campaign_id = ? AND owner_id = ? AND status = 'approved' ORDER BY id LIMIT 1", campaignId, userId)?.name ?? one("SELECT display_name FROM users WHERE id = ?", userId)?.display_name ?? "Someone") as string;
  const natRows = [...nat].map(([u, v]) => ({ name: heroOf(u), ...v }));

  // Toasts raised tonight (the DM is never an award winner, but can raise and receive mugs)
  const toastRows = all(
    `SELECT t.from_user_id AS f, t.to_user_id AS r FROM toasts t WHERE t.campaign_id = ? AND t.created_at > ?`, campaignId, since,
  );
  const dmId = one("SELECT dm_user_id FROM campaigns WHERE id = ?", campaignId)?.dm_user_id;
  const tally = (key: "f" | "r") => { const m = new Map<number, number>(); for (const t of toastRows) if (t[key] !== dmId) m.set(t[key], (m.get(t[key]) ?? 0) + 1); return [...m].map(([u, n]) => ({ name: heroOf(u), n })); };

  const awards: Award[] = [];
  const add = (key: string, icon: string, title: string, r: { names: string[]; value: number } | null, detail: (v: number) => string) => { if (r) awards.push({ key, icon, title, names: r.names, detail: detail(r.value) }); };
  add("blow", "💥", "Mightiest blow", top(crew, (c) => c.biggestHit, (c) => c.name), (v) => `${v} damage in one hit`);
  add("damage", "⚔️", "Hardest hitter", top(crew, (c) => c.dealt, (c) => c.name), (v) => `${v} damage all night`);
  add("healer", "💚", "Keeper of the hearth", top(crew, (c) => c.healed, (c) => c.name), (v) => `${v} hit points healed`);
  add("tank", "🛡️", "Took one for the team", top(crew, (c) => c.taken, (c) => c.name), (v) => `${v} damage soaked up`);
  add("felled", "☠️", "Foe-felling", top(crew, (c) => c.kills, (c) => c.name), (v) => `${v} foe${v === 1 ? "" : "s"} felled`);
  add("floor", "🪦", "Kissed the floor", top(crew, (c) => c.downed, (c) => c.name), (v) => `knocked down ${v} time${v === 1 ? "" : "s"}`);
  add("toasted", "🍻", "Toast of the table", top(tally("r"), (r) => r.n, (r) => r.name), (v) => `${v} mug${v === 1 ? "" : "s"} raised to them`);
  add("cheer", "🥂", "Biggest cheerleader", top(tally("f"), (r) => r.n, (r) => r.name), (v) => `raised ${v} mug${v === 1 ? "" : "s"} to others`);
  add("nat20", "🔥", "Luck of the dice", top(natRows, (r) => r.n20, (r) => r.name), (v) => `${v} natural 20${v === 1 ? "" : "s"}`);
  add("grumble", "🍺", "The Gnoll's Grumble", top(natRows, (r) => r.n1, (r) => r.name), (v) => `${v} natural 1${v === 1 ? "" : "s"}. The dice are grumbling.`);
  return { awards, fights: counted, rounds, felled, startedAt: since };
}

/** What one player earned tonight, for their eyes only. */
export function personalLines(campaignId: number, userId: number, since: string): string[] {
  const rows = all(
    `SELECT l.* FROM loot_log l JOIN characters c ON c.id = l.character_id
     WHERE l.campaign_id = ? AND c.owner_id = ? AND l.kind = 'award' AND l.created_at > ?`, campaignId, userId, since,
  );
  if (!rows.length) return [];
  const gp = rows.reduce((n, r) => n + totalGp({ pp: r.pp, gp: r.gp, ep: r.ep, sp: r.sp, cp: r.cp } as Coins), 0);
  const items = rows.flatMap((r) => parseJSON<{ name: string; qty: number }[]>(r.items, []).map((i) => i.name));
  return [`💰 You came away with ${gp ? `${Math.round(gp * 100) / 100} gp` : ""}${gp && items.length ? " and " : ""}${items.join(", ")}.`];
}
