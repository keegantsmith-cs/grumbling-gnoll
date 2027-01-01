// The spotlight: which players have gone quiet, where their hero is standing on the map, and ideas to bring them in.
// Everything here is for the DM. Anything a player eventually reads is built from PUBLIC facts only
// (the hero's own sheet and markers already revealed on the map), and the DM edits and sends it.
import { all, one, parseJSON, type Row } from "./db.ts";
import { onlineUserIds } from "./realtime.ts";
import { derive, normalizeCharacter, classSummary, SKILLS, type RulesVersion } from "../shared/character.ts";
import { journalDigest } from "./journal.ts";

export interface AreaInfo {
  /** The DM's name for where the hero is, e.g. "Barracks (room 3)", or the map's name */
  name: string;
  source: "room" | "area" | "map" | "none";
  readAloud?: string; sensory?: string; dmNotes?: string;
  /** Markers close by: the DM sees all of them; `revealed` says whether players can already see it */
  nearby: { title: string; note: string; revealed: boolean }[];
}

/** Where a token is, in the DM's terms: the generated room it stands in, the nearest described area of an uploaded map, and markers close by. */
export function areaFor(map: Row | undefined, token: Row | undefined): AreaInfo {
  if (!map || !token) return { name: "no map on the table", source: "none", nearby: [] };
  const span = Math.max(Number(map.width) || 1, Number(map.height) || 1);
  const pois = parseJSON<Row[]>(map.pois, []);
  const nearby = pois
    .filter((p) => p.x != null && p.y != null && Math.hypot(Number(p.x) - token.x, Number(p.y) - token.y) <= span * 0.12)
    .slice(0, 4).map((p) => ({ title: String(p.title ?? p.label ?? "Marker"), note: String(p.note ?? ""), revealed: !!p.revealed }));
  const base = { nearby };
  const gen = parseJSON<{ rooms?: { label: string; name: string; x: number; y: number; w: number; h: number }[] } | null>(map.generated, null);
  if (gen?.rooms) {
    const cell = Number(map.grid_size) || 70;
    const cx = Math.floor(token.x / cell), cy = Math.floor(token.y / cell);
    const r = gen.rooms.find((q) => cx >= q.x && cx < q.x + q.w && cy >= q.y && cy < q.y + q.h);
    return { ...base, name: r ? `${r.name || "Room"} (room ${r.label})` : "a passage between rooms", source: "room" };
  }
  const areas = parseJSON<{ areas?: { label: string; name: string; x_pct: number; y_pct: number; read_aloud: string; sensory: string; dm_notes: string }[] }>(map.enrichment, {}).areas ?? [];
  let best: { a: (typeof areas)[number]; d: number } | null = null;
  for (const a of areas) {
    const d = Math.hypot((a.x_pct / 100) * map.width - token.x, (a.y_pct / 100) * map.height - token.y);
    if (!best || d < best.d) best = { a, d };
  }
  if (best && best.d <= span * 0.35) return { ...base, name: `${best.a.name} (${best.a.label})`, source: "area", readAloud: best.a.read_aloud, sensory: best.a.sensory, dmNotes: best.a.dm_notes };
  return { ...base, name: String(map.name), source: "map" };
}

export interface Quiet {
  characterId: number; name: string; userId: number; player: string; summary: string; online: boolean;
  /** minutes since they last said or rolled anything (null: nothing at all tonight) */
  quietMinutes: number | null; messages: number; rolls: number; atTable: boolean;
  area: AreaInfo;
  options: Option[];
}
export interface Option { kind: "roll" | "scene" | "action"; text: string; skill?: string; why?: string }

const SEARCHY = ["perception", "investigation", "insight", "survival", "arcana", "nature", "religion", "history", "medicine"];
const CLASS_SCENE: Record<string, string> = {
  Rogue: "you spot a shadow worth slipping into. Want to scout ahead?",
  Cleric: "something here stirs your faith. What do you do?",
  Paladin: "your oath hums quietly. What do you do?",
  Wizard: "the air carries a faint hum of magic. Do you look closer?",
  Sorcerer: "your blood hums with a faint, restless magic. What do you do?",
  Warlock: "your patron's presence prickles at the back of your mind. What do you do?",
  Fighter: "your instincts say to watch the exits. What's your move?",
  Barbarian: "your hackles rise and your hands tighten. What's your move?",
  Ranger: "you notice small signs others might miss. What do you do?",
  Druid: "the natural world around you has something to say. What do you do?",
  Bard: "the room feels like it's waiting for a story, or a song. What do you do?",
  Monk: "you feel perfectly still, and perfectly ready. What do you do?",
};

/** Free, instant ideas from the hero's own sheet and markers players can already see. Nothing here comes from the DM's notes. */
export function quickOptions(name: string, d: ReturnType<typeof normalizeCharacter>, revealedNearby: string[]): Option[] {
  const dv = derive(d);
  const top = SEARCHY.map((k) => ({ k, bonus: dv.skills[k] ?? 0 })).sort((a, b) => b.bonus - a.bonus).slice(0, 2);
  const out: Option[] = top.map((t) => {
    const sk = SKILLS.find((s) => s.key === t.k)!;
    return { kind: "roll", skill: t.k, text: `${sk.name} check`, why: `One of ${name}'s best skills (${t.bonus >= 0 ? "+" : ""}${t.bonus})` };
  });
  const cls = d.classes[0]?.name ?? "";
  const here = revealedNearby[0] ? `the ${revealedNearby[0]} is right in front of you` : (CLASS_SCENE[cls] ?? "you have a quiet moment to act");
  out.push({ kind: "scene", text: revealedNearby[0] ? `${name}, ${here}. What do you do?` : `${name}, ${CLASS_SCENE[cls] ? here : "you have a quiet moment to act. What do you do?"}` });
  out.push({ kind: "action", text: `${name}, the others are looking to you. What's your plan?` });
  return out;
}

/** Everyone approved in the party, quietest first (people who aren't online come last: they aren't quiet, they're away). */
export function quietPlayers(campaignId: number): Quiet[] {
  const c = one("SELECT rules_version, active_map_id FROM campaigns WHERE id = ?", campaignId)!;
  const rules = c.rules_version as RulesVersion;
  const map = c.active_map_id ? one("SELECT * FROM maps WHERE id = ?", c.active_map_id) : undefined;
  const online = onlineUserIds(campaignId);
  // checked in at the table tonight: here, even without the site open (and "quiet" can't be measured for them)
  const lastMark = new Map<number, string>();
  for (const r of all("SELECT user_id, how FROM attendance WHERE campaign_id = ? AND at >= datetime('now', '-12 hours') ORDER BY id", campaignId)) lastMark.set(r.user_id, r.how);
  const atTable = new Set([...lastMark].filter(([, how]) => how === "in_person").map(([id]) => id));
  const out: Quiet[] = [];
  for (const ch of all("SELECT c.id, c.name, c.owner_id, c.data, u.display_name AS player FROM characters c JOIN users u ON u.id = c.owner_id WHERE c.campaign_id = ? AND c.status = 'approved' ORDER BY c.id", campaignId)) {
    const d = normalizeCharacter(parseJSON(ch.data, {}), rules);
    const act = one(
      `SELECT COUNT(*) AS n, SUM(kind = 'roll') AS rolls, MAX(created_at) AS last, CAST((julianday('now') - julianday(MAX(created_at))) * 1440 AS INTEGER) AS mins
       FROM chat WHERE campaign_id = ? AND user_id = ? AND kind IN ('text', 'roll') AND created_at > datetime('now', '-6 hours')`, campaignId, ch.owner_id,
    )!;
    const token = map ? one("SELECT * FROM tokens WHERE map_id = ? AND character_id = ? LIMIT 1", map.id, ch.id) : undefined;
    const area = areaFor(map, token);
    out.push({
      characterId: ch.id, name: ch.name, userId: ch.owner_id, player: ch.player, summary: `Level ${derive(d).level} ${d.species} ${classSummary(d)}`.trim(),
      online: online.has(ch.owner_id), atTable: atTable.has(ch.owner_id), quietMinutes: act.n ? Math.max(0, Number(act.mins) || 0) : null,
      messages: Number(act.n) - Number(act.rolls ?? 0), rolls: Number(act.rolls ?? 0), area,
      options: quickOptions(ch.name, d, area.nearby.filter((p) => p.revealed).map((p) => p.title)),
    });
  }
  // online first; then people with nothing at all, then the longest silence
  const rank = (q: Quiet) => (q.online && !q.atTable ? 2 : q.atTable ? 1 : 0);
  return out.sort((a, b) => rank(b) - rank(a) || (b.quietMinutes ?? 9999) - (a.quietMinutes ?? 9999));
}

/** Facts for the AI idea: for the DM's eyes only, so it may use the DM's notes about this spot and this hero. Kept short to keep the cost tiny. */
export function ideaFacts(campaignId: number, characterId: number): { facts: string; name: string } {
  const q = quietPlayers(campaignId).find((x) => x.characterId === characterId);
  if (!q) throw new Error("That hero isn't in this party");
  const ch = one("SELECT data FROM characters WHERE id = ?", characterId)!;
  const d = normalizeCharacter(parseJSON(ch.data, {}), (one("SELECT rules_version FROM campaigns WHERE id = ?", campaignId)!.rules_version as RulesVersion));
  const dv = derive(d);
  const best = SKILLS.map((s) => ({ n: s.name, b: dv.skills[s.key] ?? 0 })).sort((a, b) => b.b - a.b).slice(0, 4).map((s) => `${s.n} ${s.b >= 0 ? "+" : ""}${s.b}`).join(", ");
  const recent = all("SELECT c.kind, c.body, u.display_name AS who FROM chat c LEFT JOIN users u ON u.id = c.user_id WHERE c.campaign_id = ? AND c.whisper_to IS NULL AND c.kind = 'text' ORDER BY c.id DESC LIMIT 8", campaignId)
    .reverse().map((r) => `${r.who ?? "DM/system"}: ${String(parseJSON<Row>(r.body, {}).text ?? "").replace(/\s+/g, " ").slice(0, 120)}`).join("\n");
  const a = q.area;
  const lines = [
    `Hero: ${q.name}, ${q.summary}. Best skills: ${best}.`,
    d.personality ? `Personality: ${String(d.personality).replace(/\s+/g, " ").slice(0, 250)}` : "",
    d.backstory ? `Backstory: ${String(d.backstory).replace(/\s+/g, " ").slice(0, 300)}` : "",
    journalDigest(characterId, "dm", 400) ? `Journal:\n${journalDigest(characterId, "dm", 400)}` : "",
    `Standing in: ${a.name}.${a.readAloud ? ` Scene: ${a.readAloud.slice(0, 250)}` : ""}${a.sensory ? ` Senses: ${a.sensory.slice(0, 150)}` : ""}${a.dmNotes ? ` DM notes: ${a.dmNotes.slice(0, 250)}` : ""}`,
    a.nearby.length ? `Nearby markers: ${a.nearby.map((p) => `${p.title}${p.note ? ` (${p.note.slice(0, 120)})` : ""}`).join("; ")}` : "",
    `Recent table talk:\n${recent || "(quiet)"}`,
    `${q.name}'s player has ${q.quietMinutes == null ? "said nothing" : `been quiet for ${q.quietMinutes} minutes`} this evening.`,
  ];
  return { facts: lines.filter(Boolean).join("\n"), name: q.name };
}
