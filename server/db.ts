import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";

export const DATA_DIR = path.resolve(process.env.DATA_DIR ?? "./data");
export const UPLOAD_DIR = path.join(DATA_DIR, "uploads");
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

export const db = new Database(path.join(DATA_DIR, "grumbling-gnoll.db"));
db.pragma("journal_mode = WAL");
// With WAL this is still safe if the site crashes; it just skips an extra disk flush on every write (faster on small droplets)
db.pragma("synchronous = NORMAL");
db.pragma("foreign_keys = ON");

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  display_name TEXT NOT NULL,
  pass_hash TEXT NOT NULL,
  is_admin INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS invites (
  code TEXT PRIMARY KEY,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  uses_left INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS campaigns (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  rules_version TEXT NOT NULL DEFAULT '2014',
  dm_user_id INTEGER NOT NULL REFERENCES users(id),
  dm_notes TEXT NOT NULL DEFAULT '',
  active_map_id INTEGER,
  initiative TEXT NOT NULL DEFAULT '{"round":1,"turn":0,"entries":[]}',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS campaign_members (
  campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'player',
  PRIMARY KEY (campaign_id, user_id)
);
CREATE TABLE IF NOT EXISTS characters (
  id INTEGER PRIMARY KEY,
  owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  campaign_id INTEGER REFERENCES campaigns(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  data TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending', -- pending | approved
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS character_changes (
  id INTEGER PRIMARY KEY,
  character_id INTEGER NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  submitted_by INTEGER NOT NULL REFERENCES users(id),
  kind TEXT NOT NULL DEFAULT 'update', -- create | update | import
  proposed TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending', -- pending | approved | rejected
  ai_review TEXT,
  dm_comment TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  reviewed_at TEXT
);
CREATE TABLE IF NOT EXISTS maps (
  id INTEGER PRIMARY KEY,
  campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  image_url TEXT,
  generated TEXT, -- JSON layout for generated maps
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  grid_type TEXT NOT NULL DEFAULT 'square', -- square | hex | none
  grid_size INTEGER NOT NULL DEFAULT 70,
  grid_offset_x REAL NOT NULL DEFAULT 0,
  grid_offset_y REAL NOT NULL DEFAULT 0,
  feet_per_cell INTEGER NOT NULL DEFAULT 5,
  fog_enabled INTEGER NOT NULL DEFAULT 1,
  fog TEXT NOT NULL DEFAULT '[]',
  dm_key TEXT NOT NULL DEFAULT '', -- DM-only room descriptions etc.
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS tokens (
  id INTEGER PRIMARY KEY,
  map_id INTEGER NOT NULL REFERENCES maps(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  x REAL NOT NULL,
  y REAL NOT NULL,
  size REAL NOT NULL DEFAULT 1,
  color TEXT NOT NULL DEFAULT '#c0392b',
  image_url TEXT,
  character_id INTEGER REFERENCES characters(id) ON DELETE SET NULL,
  controlled_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  hidden INTEGER NOT NULL DEFAULT 0,
  hp INTEGER,
  max_hp INTEGER,
  conditions TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS chat (
  id INTEGER PRIMARY KEY,
  campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  kind TEXT NOT NULL, -- text | roll | system | share
  body TEXT NOT NULL,
  whisper_to INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS compendium (
  id INTEGER PRIMARY KEY,
  campaign_id INTEGER REFERENCES campaigns(id) ON DELETE CASCADE, -- null = shared by all campaigns
  kind TEXT NOT NULL, -- monster | item | npc
  name TEXT NOT NULL,
  data TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT '',
  source_edition TEXT NOT NULL DEFAULT '5e',
  status TEXT NOT NULL DEFAULT 'draft', -- draft | approved
  player_visible INTEGER NOT NULL DEFAULT 0,
  upload_id INTEGER,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS uploads (
  id INTEGER PRIMARY KEY,
  campaign_id INTEGER REFERENCES campaigns(id) ON DELETE CASCADE,
  filename TEXT NOT NULL,
  path TEXT NOT NULL,
  edition TEXT NOT NULL,
  pages INTEGER,
  page_from INTEGER,
  page_to INTEGER,
  next_page INTEGER, -- where to resume if interrupted
  status TEXT NOT NULL DEFAULT 'queued', -- queued | processing | done | error
  progress TEXT NOT NULL DEFAULT '',
  error TEXT,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS ai_history (
  id INTEGER PRIMARY KEY,
  campaign_id INTEGER REFERENCES campaigns(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  kind TEXT NOT NULL,
  prompt TEXT NOT NULL,
  output TEXT NOT NULL,
  input_tokens INTEGER,
  output_tokens INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_chat_campaign ON chat(campaign_id, id);
CREATE INDEX IF NOT EXISTS idx_tokens_map ON tokens(map_id);
CREATE INDEX IF NOT EXISTS idx_changes_char ON character_changes(character_id, status);
`);

export type Row = Record<string, any>;

export function one<T = Row>(sql: string, ...params: unknown[]): T | undefined {
  return db.prepare(sql).get(...params) as T | undefined;
}
export function all<T = Row>(sql: string, ...params: unknown[]): T[] {
  return db.prepare(sql).all(...params) as T[];
}
export function run(sql: string, ...params: unknown[]) {
  return db.prepare(sql).run(...params);
}

export function parseJSON<T>(s: string | null | undefined, fallback: T): T {
  if (!s) return fallback;
  try {
    return JSON.parse(s) as T;
  } catch {
    return fallback;
  }
}

// ---- schema upgrades for databases created by earlier versions ----
function addColumn(table: string, column: string, definition: string) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  if (!cols.some((c) => c.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}
addColumn("uploads", "next_page", "INTEGER");
// Discord
addColumn("campaigns", "discord_webhook", "TEXT NOT NULL DEFAULT ''");
addColumn("campaigns", "discord_dm_webhook", "TEXT NOT NULL DEFAULT ''");
addColumn("campaigns", "discord_options", `TEXT NOT NULL DEFAULT '{"rolls":true,"initiative":true,"shares":true,"maps":true,"chat":false}'`);
// Sessions
addColumn("campaigns", "next_session_at", "TEXT"); // ISO time in UTC
addColumn("campaigns", "session_note", "TEXT NOT NULL DEFAULT ''");
addColumn("campaigns", "session_weekly", "INTEGER NOT NULL DEFAULT 0");
addColumn("campaigns", "reminders_sent", "TEXT NOT NULL DEFAULT '[]'");

// Adventures (published or homebrew modules the DM uploads)
db.exec(`
CREATE TABLE IF NOT EXISTS adventures (
  id INTEGER PRIMARY KEY,
  campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  filename TEXT NOT NULL,
  path TEXT NOT NULL,
  edition TEXT NOT NULL,
  pages INTEGER NOT NULL,
  page_from INTEGER NOT NULL,
  page_to INTEGER NOT NULL,
  next_page INTEGER,
  status TEXT NOT NULL DEFAULT 'queued', -- queued | processing | done | error
  progress TEXT NOT NULL DEFAULT '',
  error TEXT,
  synopsis TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 0,
  current_section_id INTEGER,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS adventure_sections (
  id INTEGER PRIMARY KEY,
  adventure_id INTEGER NOT NULL REFERENCES adventures(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  title TEXT NOT NULL,
  page_start INTEGER,
  page_end INTEGER,
  summary TEXT NOT NULL DEFAULT '',
  dm_notes TEXT NOT NULL DEFAULT '',
  read_aloud TEXT NOT NULL DEFAULT '',
  done INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_sections_adv ON adventure_sections(adventure_id, position);
`);
addColumn("compendium", "adventure_id", "INTEGER");

db.exec(`
CREATE TABLE IF NOT EXISTS adventure_maps (
  id INTEGER PRIMARY KEY,
  adventure_id INTEGER NOT NULL REFERENCES adventures(id) ON DELETE CASCADE,
  page INTEGER NOT NULL,
  title TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'battle', -- battle | dungeon | region | world | other
  grid_type TEXT NOT NULL DEFAULT 'none',
  cells_across INTEGER NOT NULL DEFAULT 0,
  description TEXT NOT NULL DEFAULT '',
  map_id INTEGER REFERENCES maps(id) ON DELETE SET NULL
);
`);

db.exec(`CREATE TABLE IF NOT EXISTS app_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)`);
addColumn("ai_history", "model", "TEXT");
addColumn("ai_history", "cost_usd", "REAL");
// Older rows: estimate cost at Opus prices so this month's total isn't zero
db.exec(`UPDATE ai_history SET cost_usd = (COALESCE(input_tokens,0) * 4 + COALESCE(output_tokens,0) * 20) / 1000000.0, model = COALESCE(model, 'claude-opus-5-5') WHERE cost_usd IS NULL`);

// Dice rolled by the character creator, so the DM can see they were rolled fairly
db.exec(`
CREATE TABLE IF NOT EXISTS character_rolls (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  campaign_id INTEGER REFERENCES campaigns(id) ON DELETE CASCADE,
  kind TEXT NOT NULL, -- abilities | hp | gold
  result TEXT NOT NULL,
  used INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`);
addColumn("users", "dice_style", "TEXT NOT NULL DEFAULT 'ruby'");

// DM-only notes about a character (secrets, plot hooks). Never sent to players.
db.exec(`
CREATE TABLE IF NOT EXISTS character_dm_notes (
  character_id INTEGER PRIMARY KEY REFERENCES characters(id) ON DELETE CASCADE,
  notes TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`);
addColumn("character_changes", "ai_fix", "TEXT");
addColumn("invites", "campaign_id", "INTEGER REFERENCES campaigns(id) ON DELETE SET NULL");
addColumn("invites", "note", "TEXT NOT NULL DEFAULT ''");
addColumn("character_changes", "ai_fix_applied", "INTEGER NOT NULL DEFAULT 0");

// Suggestions for a character, shared only between its player, the campaign DM and the AI
db.exec(`
CREATE TABLE IF NOT EXISTS character_suggestions (
  id INTEGER PRIMARY KEY,
  character_id INTEGER NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  author_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  author_kind TEXT NOT NULL, -- player | dm | ai
  text TEXT NOT NULL,
  resolved INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_suggestions_char ON character_suggestions(character_id, id);
`);

db.exec(`
CREATE TABLE IF NOT EXISTS session_recaps (
  id INTEGER PRIMARY KEY,
  campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  player_recap TEXT NOT NULL,
  dm_notes TEXT NOT NULL DEFAULT '',
  last_chat_id INTEGER NOT NULL DEFAULT 0,
  shared INTEGER NOT NULL DEFAULT 0,
  added_to_notes INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`);
addColumn("campaigns", "discord_invite", "TEXT NOT NULL DEFAULT ''");
addColumn("campaigns", "discord_server_id", "TEXT NOT NULL DEFAULT ''");
addColumn("tokens", "rings", "TEXT NOT NULL DEFAULT '[]'");
addColumn("tokens", "meta", "TEXT NOT NULL DEFAULT '{}'");
// Combat: monster AC and stat-block actions (DM-only, never sent to players), temporary HP, concentration, timed effects
addColumn("tokens", "ac", "INTEGER");
addColumn("tokens", "combat", "TEXT NOT NULL DEFAULT '{}'");
addColumn("tokens", "temp_hp", "INTEGER NOT NULL DEFAULT 0");
addColumn("tokens", "concentrating", "TEXT NOT NULL DEFAULT ''");
addColumn("tokens", "effects", "TEXT NOT NULL DEFAULT '[]'");

db.exec(`
CREATE TABLE IF NOT EXISTS encounters (
  id INTEGER PRIMARY KEY,
  campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  monsters TEXT NOT NULL DEFAULT '[]', -- [{name, cr, count, entryId?, srdName?}]
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`);
addColumn("campaigns", "dm_notes_backup", "TEXT NOT NULL DEFAULT ''");
addColumn("maps", "pois", "TEXT NOT NULL DEFAULT '[]'"); // points of interest from the AI (or the DM)
addColumn("maps", "enrichment", "TEXT NOT NULL DEFAULT '{}'"); // encounter ideas, grid estimate, atmosphere

// DM-only notes as separate entries (one secret, plot hook or reminder per note)
db.exec(`
CREATE TABLE IF NOT EXISTS character_dm_note_items (
  id INTEGER PRIMARY KEY,
  character_id INTEGER NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  pinned INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_dm_note_items ON character_dm_note_items(character_id);
`);
// Move notes from the old single box into the list (once)
for (const r of db.prepare("SELECT character_id, notes FROM character_dm_notes WHERE trim(notes) != ''").all() as { character_id: number; notes: string }[]) {
  const has = db.prepare("SELECT 1 FROM character_dm_note_items WHERE character_id = ?").get(r.character_id);
  if (!has) db.prepare("INSERT INTO character_dm_note_items (character_id, text) VALUES (?, ?)").run(r.character_id, r.notes);
  db.prepare("UPDATE character_dm_notes SET notes = '' WHERE character_id = ?").run(r.character_id);
}

/** All of a character's DM-only notes as one block of text (pinned first), for the DM's AI. */
export function dmNotesText(characterId: number): string {
  const notes = (db.prepare("SELECT text FROM character_dm_note_items WHERE character_id = ? ORDER BY pinned DESC, id").all(characterId) as { text: string }[])
    .map((n) => n.text.trim()).filter(Boolean);
  // the DM's secrets about this hero's items (the table is made further down, on first start; it may not exist yet here)
  try {
    for (const n of db.prepare("SELECT item_name, text FROM character_item_dm_notes WHERE character_id = ? ORDER BY item_name").all(characterId) as { item_name: string; text: string }[])
      if (n.text.trim()) notes.push(`About their item "${n.item_name}": ${n.text.trim()}`);
  } catch { /* no item notes yet */ }
  return notes.join("\n");
}

addColumn("character_suggestions", "edited_at", "TEXT");

// Encounter stats: one row per fight, one row per thing that happened in it
db.exec(`
CREATE TABLE IF NOT EXISTS fights (
  id INTEGER PRIMARY KEY,
  campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  name TEXT NOT NULL DEFAULT '',
  started_at TEXT NOT NULL DEFAULT (datetime('now')),
  ended_at TEXT,
  shared INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_fights_campaign ON fights(campaign_id);
CREATE TABLE IF NOT EXISTS fight_events (
  id INTEGER PRIMARY KEY,
  fight_id INTEGER NOT NULL REFERENCES fights(id) ON DELETE CASCADE,
  at TEXT NOT NULL DEFAULT (datetime('now')),
  round INTEGER NOT NULL DEFAULT 0,
  kind TEXT NOT NULL,
  actor_token_id INTEGER, actor_name TEXT, actor_character_id INTEGER, actor_side TEXT, actor_secret INTEGER NOT NULL DEFAULT 0,
  target_token_id INTEGER, target_name TEXT, target_character_id INTEGER, target_side TEXT, target_secret INTEGER NOT NULL DEFAULT 0,
  action TEXT, amount INTEGER NOT NULL DEFAULT 0, raw INTEGER NOT NULL DEFAULT 0, outcome TEXT, manual INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_fight_events ON fight_events(fight_id);
`);

// Players see what the DM's monsters did (hit/miss, damage) without the dice. On unless the DM turns it off.
addColumn("campaigns", "show_monster_results", "INTEGER NOT NULL DEFAULT 1");

// Character journal: conversations, notes, letters, handouts and artifacts a character keeps to look back on
db.exec(`
CREATE TABLE IF NOT EXISTS character_journal (
  id INTEGER PRIMARY KEY,
  character_id INTEGER NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  author_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  kind TEXT NOT NULL DEFAULT 'note',
  title TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  file_url TEXT,
  file_name TEXT,
  file_type TEXT,
  visibility TEXT NOT NULL DEFAULT 'owner',
  pinned INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_character_journal ON character_journal(character_id);
`);

// Ambience (music and sound effects the DM plays for the whole table), handouts, tonight's plan, and the treasure ledger
db.exec(`
CREATE TABLE IF NOT EXISTS audio_tracks (
  id INTEGER PRIMARY KEY,
  campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'music', -- music | sfx
  scene TEXT NOT NULL DEFAULT '',     -- tavern, dungeon, battle... (music only)
  file_url TEXT NOT NULL,
  volume INTEGER NOT NULL DEFAULT 80, -- the DM's mix level for this file, 0-100
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_audio_tracks ON audio_tracks(campaign_id);
CREATE TABLE IF NOT EXISTS handouts (
  id INTEGER PRIMARY KEY,
  campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'letter', -- letter | picture
  title TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  file_url TEXT,
  file_type TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_shown_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_handouts ON handouts(campaign_id);
CREATE TABLE IF NOT EXISTS loot_log (
  id INTEGER PRIMARY KEY,
  campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  character_id INTEGER NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  batch INTEGER NOT NULL DEFAULT 0, -- rows handed out together share a batch number
  kind TEXT NOT NULL DEFAULT 'award', -- award | spend
  cp INTEGER NOT NULL DEFAULT 0, sp INTEGER NOT NULL DEFAULT 0, ep INTEGER NOT NULL DEFAULT 0, gp INTEGER NOT NULL DEFAULT 0, pp INTEGER NOT NULL DEFAULT 0,
  items TEXT NOT NULL DEFAULT '[]', -- [{name, qty}]
  note TEXT NOT NULL DEFAULT '',
  by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_loot_log ON loot_log(character_id);
CREATE INDEX IF NOT EXISTS idx_loot_log_campaign ON loot_log(campaign_id);
`);
addColumn("campaigns", "ambience", "TEXT NOT NULL DEFAULT '{}'"); // what is playing now: {trackId, scene, startedAt}
addColumn("campaigns", "session_plan", "TEXT NOT NULL DEFAULT ''"); // the DM's plan for tonight (DM only)

// When a song ends: repeat it, play the scene's other songs, or stop
addColumn("campaigns", "ambience_mode", "TEXT NOT NULL DEFAULT 'repeat'");

// "Last orders": the end-of-night awards card the DM shows everyone
db.exec(`
CREATE TABLE IF NOT EXISTS nights (
  id INTEGER PRIMARY KEY,
  campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  started_at TEXT NOT NULL,
  ended_at TEXT NOT NULL DEFAULT (datetime('now')),
  card TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_nights ON nights(campaign_id);
`);

// Which shared recaps each person has already read (so "Previously on..." shows once per person)
db.exec(`
CREATE TABLE IF NOT EXISTS recap_seen (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  recap_id INTEGER NOT NULL REFERENCES session_recaps(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, recap_id)
);
`);

// The Bard's line: an optional one-sentence AI flourish after big moments. Off until the DM turns it on.
addColumn("campaigns", "bard_lines", "INTEGER NOT NULL DEFAULT 0");

// Arrivals: a soft chime and "Sam has arrived" when someone joins the table. On by default, the DM can switch it off in Settings.
addColumn("campaigns", "announce_arrivals", "INTEGER NOT NULL DEFAULT 1");

// Suspense rolls (a roll the DM calls for, everyone watches), break time, and the spotlight
addColumn("campaigns", "suspense", "TEXT NOT NULL DEFAULT '{}'");
addColumn("campaigns", "break_state", "TEXT NOT NULL DEFAULT '{}'");

// Toasts: players raising a mug to each other (counted for the end-of-night awards)
db.exec(`
CREATE TABLE IF NOT EXISTS toasts (
  id INTEGER PRIMARY KEY,
  campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  from_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  to_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_toasts ON toasts(campaign_id, created_at);
`);

// Tavern notice board: rumours, quests and notices the DM posts. A notice stays a hidden draft (DM only) until the DM posts it.
db.exec(`
CREATE TABLE IF NOT EXISTS notices (
  id INTEGER PRIMARY KEY,
  campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'notice',      -- rumour | quest | notice
  title TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  posted INTEGER NOT NULL DEFAULT 0,        -- 0 = hidden draft (DM only), 1 = on the board for the party
  done INTEGER NOT NULL DEFAULT 0,          -- a finished quest or an old rumour
  posted_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_notices ON notices(campaign_id, posted);
-- which heroes have pinned a notice to their journal (so it isn't pinned twice)
CREATE TABLE IF NOT EXISTS notice_pins (
  notice_id INTEGER NOT NULL REFERENCES notices(id) ON DELETE CASCADE,
  character_id INTEGER NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  journal_id INTEGER NOT NULL,
  PRIMARY KEY (notice_id, character_id)
);
`);

// Scene cards: a title card the DM shows when the story moves to a new place or time (optionally switching the music)
db.exec(`
CREATE TABLE IF NOT EXISTS scene_cards (
  id INTEGER PRIMARY KEY,
  campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  subtitle TEXT NOT NULL DEFAULT '',
  music TEXT NOT NULL DEFAULT 'keep', -- keep | stop | a scene name such as tavern or dungeon
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_shown_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_scene_cards ON scene_cards(campaign_id);
`);

// AI companions: a talking weapon, familiar or spirit the DM attaches to one hero; that hero's player chats with it
db.exec(`
CREATE TABLE IF NOT EXISTS companions (
  id INTEGER PRIMARY KEY,
  campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  character_id INTEGER NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  icon TEXT NOT NULL DEFAULT '🗡️',
  intro TEXT NOT NULL DEFAULT '',
  persona TEXT NOT NULL DEFAULT '',
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_companions_campaign ON companions(campaign_id);
CREATE TABLE IF NOT EXISTS companion_messages (
  id INTEGER PRIMARY KEY,
  companion_id INTEGER NOT NULL REFERENCES companions(id) ON DELETE CASCADE,
  role TEXT NOT NULL,            -- 'player' (the hero's player), 'companion' (the AI), 'dm' (the DM speaking as the companion)
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  text TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_companion_messages ON companion_messages(companion_id);
`);
// Extra context the DM adds to a companion over time ("after session 4 it learned..."); DM-only, read by the companion's AI
db.exec(`
CREATE TABLE IF NOT EXISTS companion_notes (
  id INTEGER PRIMARY KEY,
  companion_id INTEGER NOT NULL REFERENCES companions(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_companion_notes ON companion_notes(companion_id);
`);
// Prepared encounters: when the DM last started one (shown on the list); hidden AI answers (the cost record is kept)
addColumn("encounters", "last_started_at", "TEXT");
addColumn("ai_history", "hidden_at", "TEXT");

// DM-only notes on a character's items (kept off the sheet, which the player can read); matched by item name
db.exec(`
CREATE TABLE IF NOT EXISTS character_item_dm_notes (
  id INTEGER PRIMARY KEY,
  character_id INTEGER NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  item_key TEXT NOT NULL,       -- the item's name, lower case and trimmed
  item_name TEXT NOT NULL,      -- the name as written, for display
  text TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (character_id, item_key)
);
`);
export const itemKey = (name: string) => String(name ?? "").trim().toLowerCase().replace(/\s+/g, " ").slice(0, 120);

// In-person nights: the TV / table screen link, tonight's play mode, and who's here (attendance)
addColumn("campaigns", "tv_token", "TEXT");
addColumn("campaigns", "play_mode", "TEXT NOT NULL DEFAULT 'online'"); // 'online' | 'in_person' | 'mixed'
db.exec(`
CREATE TABLE IF NOT EXISTS attendance (
  id INTEGER PRIMARY KEY,
  campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  how TEXT NOT NULL,             -- 'in_person' | 'online' | 'away'
  at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_attendance ON attendance(campaign_id, at);
`);
/** The campaign a TV / table screen link belongs to (the link is its own pass: no login on the TV). */
export function tvCampaign(token: unknown): number | null {
  const t = String(token ?? "");
  if (!/^[A-Za-z0-9_-]{20,80}$/.test(t)) return null;
  return (db.prepare("SELECT id FROM campaigns WHERE tv_token = ?").get(t) as { id: number } | undefined)?.id ?? null;
}
export const TV_COOKIE = "gnoll_tv";
