// Keeps a character's sheet and its map tokens telling the same story about conditions and exhaustion.
// The sheet stores conditions in the character; the table stores them as a comma list on each token.
import { one, parseJSON, run } from "./db.ts";
import { normalizeCharacter } from "../shared/character.ts";

const EXHAUSTION = "Exhaustion";
const split = (s: unknown) => String(s ?? "").split(",").map((x) => x.trim()).filter(Boolean);

/** What the table should show for a sheet: its conditions, plus "Exhaustion" when it has any levels. */
export function tokenConditionText(conditions: string[], exhaustion: number): string {
  const list = conditions.filter((c) => c.toLowerCase() !== EXHAUSTION.toLowerCase());
  if (exhaustion > 0) list.push(EXHAUSTION);
  return list.join(", ").slice(0, 200);
}

/** Sheet to table: every token of this character gets the sheet's conditions. Returns true if any token changed. */
export function pushSheetToTokens(characterId: number, conditions: string[], exhaustion: number, hp?: number): boolean {
  const text = tokenConditionText(conditions, exhaustion);
  let changed: boolean;
  const tokens = (one("SELECT COUNT(*) AS n FROM tokens WHERE character_id = ?", characterId)?.n ?? 0) > 0;
  if (!tokens) return false;
  const r = run("UPDATE tokens SET conditions = ? WHERE character_id = ? AND conditions != ?", text, characterId, text);
  changed = r.changes > 0;
  if (hp !== undefined) changed = run("UPDATE tokens SET hp = ? WHERE character_id = ? AND (hp IS NULL OR hp != ?)", hp, characterId, hp).changes > 0 || changed;
  return changed;
}

/** Table to sheet: a token's conditions were changed at the table, so the character's sheet follows. */
/** Returns the campaign to tell (so open sheets refresh), or null when nothing changed. */
export function pullTokenToSheet(tokenId: number): number | null {
  const t = one("SELECT id, character_id, conditions FROM tokens WHERE id = ?", tokenId);
  if (!t?.character_id) return null;
  const row = one("SELECT c.campaign_id, c.data, ca.rules_version FROM characters c LEFT JOIN campaigns ca ON ca.id = c.campaign_id WHERE c.id = ?", t.character_id);
  if (!row) return null;
  const data = normalizeCharacter(parseJSON(row.data, {}), row.rules_version ?? "2014");
  const list = split(t.conditions);
  const hasExhaustion = list.some((c) => c.toLowerCase() === EXHAUSTION.toLowerCase());
  const conditions = list.filter((c) => c.toLowerCase() !== EXHAUSTION.toLowerCase()).map((c) => c.slice(0, 30)).slice(0, 20);
  // The table only knows "has Exhaustion or not": keep the sheet's level when it already agrees
  const exhaustion = hasExhaustion ? Math.max(1, data.exhaustion) : 0;
  if (JSON.stringify(conditions) === JSON.stringify(data.conditions) && exhaustion === data.exhaustion) return null;
  data.conditions = conditions;
  data.exhaustion = exhaustion;
  run("UPDATE characters SET data = ? WHERE id = ?", JSON.stringify(data), t.character_id);
  // Other tokens of the same character follow
  pushSheetToTokens(t.character_id, conditions, exhaustion);
  return row.campaign_id ?? null;
}

/** A hero's token was just put on the map: it starts out showing whatever the sheet already says. */
export function syncTokenFromSheet(characterId: number): void {
  const row = one("SELECT c.data, ca.rules_version FROM characters c LEFT JOIN campaigns ca ON ca.id = c.campaign_id WHERE c.id = ?", characterId);
  if (!row) return;
  const data = normalizeCharacter(parseJSON(row.data, {}), row.rules_version ?? "2014");
  pushSheetToTokens(characterId, data.conditions, data.exhaustion);
}
