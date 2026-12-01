// The Bard's line: after a natural 20, a hero going down, or a fight won, the house bard sings one short line.
// Strictly opt-in (the DM's switch in Settings), cheap (the smallest model, about 40 words), and limited
// (at most one a minute and eight a night). The AI is only given PUBLIC facts: hero names and what just happened.
// No monster names, no DM notes, no hidden creatures, no numbers.
import { all, one } from "./db.ts";
import { aiEnabled, bardLine } from "./ai.ts";
import { postChat } from "./realtime.ts";

export type BardMoment =
  | { type: "nat20"; hero: string; what?: string }
  | { type: "down"; hero: string }
  | { type: "victory"; heroes: string[] };

const singing = new Set<number>();

const clean = (s: unknown) => String(s ?? "").replace(/[\r\n]+/g, " ").replace(/[<>]/g, "").slice(0, 60);
/** An attack roll's label ends with the target ("Longsword attack → Goblin"): the bard never hears who or what was targeted. */
const cleanWhat = (s: unknown) => clean(String(s ?? "").replace(/\s*(?:→|->|=>|\bvs\.?\b|\bagainst\b).*$/i, ""));

export function bardFacts(m: BardMoment): string {
  if (m.type === "nat20") return `${clean(m.hero)} rolled a natural 20${cleanWhat(m.what) ? ` (${cleanWhat(m.what)})` : ""}.`;
  if (m.type === "down") return `${clean(m.hero)} was knocked unconscious in battle and fell.`;
  return `The party won the fight. Still standing: ${m.heroes.slice(0, 6).map(clean).join(", ")}.`;
}

/** Is the Bard allowed to sing right now? Switched on, AI set up, under the nightly limit, and not too soon after the last one. */
export function bardMaySing(campaignId: number, moment: BardMoment["type"]): boolean {
  const c = one("SELECT bard_lines FROM campaigns WHERE id = ?", campaignId);
  if (!c?.bard_lines || !aiEnabled()) return false;
  if (singing.has(campaignId)) return false;
  const lastNight = one("SELECT COUNT(*) AS n FROM chat WHERE campaign_id = ? AND kind = 'bard' AND created_at > datetime('now', '-4 hours')", campaignId)!.n as number;
  if (lastNight >= 8) return false;
  if (moment !== "victory") {
    const recent = one("SELECT COUNT(*) AS n FROM chat WHERE campaign_id = ? AND kind = 'bard' AND created_at > datetime('now', '-60 seconds')", campaignId)!.n as number;
    if (recent > 0) return false;
  }
  return true;
}

/** Fire and forget: the table never waits for the Bard, and a failed AI call is simply skipped. */
export function bardMoment(campaignId: number, moment: BardMoment): void {
  try {
    if (!bardMaySing(campaignId, moment.type)) return;
    singing.add(campaignId);
    const dm = one("SELECT dm_user_id FROM campaigns WHERE id = ?", campaignId)?.dm_user_id as number;
    void bardLine(campaignId, dm, bardFacts(moment))
      .then((text) => { postChat(campaignId, null, "bard", { text }); })
      .catch((e) => console.error("bard:", (e as Error).message))
      .finally(() => singing.delete(campaignId));
  } catch (e) {
    singing.delete(campaignId);
    console.error("bard:", e);
  }
}

/** Heroes still on their feet on the table that is showing (player characters only). */
export function heroesStanding(campaignId: number): string[] {
  return all(
    `SELECT t.name FROM tokens t JOIN campaigns c ON c.active_map_id = t.map_id
     WHERE c.id = ? AND t.character_id IS NOT NULL AND COALESCE(t.hp, 1) > 0 ORDER BY t.id`, campaignId,
  ).map((r) => String(r.name));
}
