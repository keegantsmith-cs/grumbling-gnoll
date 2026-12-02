// The hero's legend: lifetime numbers for one character, worked out ONLY from things the table has already seen:
//  - natural 20s from public dice rolls (never the DM's rolls, never secret or whispered rolls),
//  - biggest hit and times knocked down from the player-safe fight summaries (no monsters, nothing hidden, damage to monsters as rolled),
//  - toasts (mugs raised to the player, announced to everyone when raised),
//  - gold earned from the treasure ledger, which is private to the hero's player and the DM: other viewers get null, not even zero.
import { all, one, parseJSON, type Row } from "./db.ts";
import { summarize } from "./stats.ts";
import { totalGp, type Coins } from "../shared/loot.ts";

export interface Legend {
  characterId: number; name: string;
  nat20: number;
  biggestHit: { amount: number; with: string } | null;
  knockedDown: number;
  toasts: number;
  fights: number;
  /** Only filled in for the hero's own player and the DM */
  goldEarned: number | null;
}

/** Which of an owner's approved heroes a public roll belongs to: the one named in the roll's label, otherwise their first hero. */
function heroForRoll(heroes: Row[], label: string): number | null {
  const l = label.toLowerCase();
  const named = heroes.filter((h) => l.startsWith(String(h.name).toLowerCase())).sort((a, b) => String(b.name).length - String(a.name).length)[0];
  return (named ?? heroes[0])?.id ?? null;
}

export function legendFor(character: Row, showGold: boolean): Legend {
  const campaignId = character.campaign_id as number;
  const heroes = all("SELECT id, name FROM characters WHERE campaign_id = ? AND owner_id = ? AND status = 'approved' ORDER BY id", campaignId, character.owner_id);
  const firstHero = heroes[0]?.id;

  // natural 20s: public rolls by this hero's player, ever
  let nat20 = 0;
  const dmId = one("SELECT dm_user_id FROM campaigns WHERE id = ?", campaignId)?.dm_user_id;
  if (character.owner_id !== dmId) {
    for (const r of all("SELECT body FROM chat WHERE campaign_id = ? AND kind = 'roll' AND whisper_to IS NULL AND user_id = ?", campaignId, character.owner_id)) {
      const b = parseJSON<Row>(r.body, {});
      if (b.crit === "success" && heroForRoll(heroes, String(b.label ?? "")) === character.id) nat20++;
    }
  }

  // biggest hit, times knocked down, fights fought: from the same player-safe summaries the players get
  let big = 0, bigWith = "", down = 0, fights = 0;
  for (const f of all("SELECT * FROM fights WHERE campaign_id = ? ORDER BY id DESC LIMIT 400", campaignId)) {
    const me = summarize(f, true).combatants.find((c) => c.side === "pc" && c.characterId === character.id);
    if (!me) continue;
    fights++;
    down += me.downed;
    if (me.biggestHit > big) { big = me.biggestHit; bigWith = me.biggestHitWith; }
  }

  // toasts go to a player; with several heroes they count for the first one
  const toasts = firstHero === character.id ? (one("SELECT COUNT(*) AS n FROM toasts WHERE campaign_id = ? AND to_user_id = ?", campaignId, character.owner_id)!.n as number) : 0;

  let goldEarned: number | null = null;
  if (showGold) {
    const sum = { cp: 0, sp: 0, ep: 0, gp: 0, pp: 0 } as Coins;
    for (const r of all("SELECT cp, sp, ep, gp, pp FROM loot_log WHERE character_id = ? AND kind = 'award'", character.id)) for (const k of ["cp", "sp", "ep", "gp", "pp"] as const) sum[k] += r[k] as number;
    goldEarned = totalGp(sum);
  }
  return { characterId: character.id, name: character.name, nat20, biggestHit: big > 0 ? { amount: big, with: bigWith } : null, knockedDown: down, toasts, fights, goldEarned };
}
