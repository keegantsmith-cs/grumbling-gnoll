// Loot and gold: the DM hands out treasure (coins split evenly, items to chosen characters) and it is written onto the character sheets
// and into a ledger that lasts across sessions. A player sees only their own character's treasure; the DM sees everyone's.
import { Router } from "express";
import { all, one, parseJSON, run, type Row } from "../db.ts";
import { campaignRole, requireUser } from "../auth.ts";
import { campaignAccess, HttpError, num } from "../helpers.ts";
import { notify, postChat } from "../realtime.ts";
import { normalizeCharacter, type CharacterData, type InventoryItem, type RulesVersion } from "../../shared/character.ts";
import { addCoins, cleanCoins, describeCoins, hasCoins, noCoins, spendCoins, splitCoins, totalGp, type Coins } from "../../shared/loot.ts";

export const lootRoutes = Router();
lootRoutes.use(requireUser);

interface LootItem { name: string; qty: number }

const rulesOf = (campaignId: number | null): RulesVersion => (one("SELECT rules_version FROM campaigns WHERE id = ?", campaignId)?.rules_version as RulesVersion) ?? "2014";

/** Add coins and items to a character's data (merging items that are already carried). */
function grant(d: CharacterData, coins: Coins, items: LootItem[]) {
  d.currency = addCoins(d.currency as Coins, coins);
  for (const it of items) {
    const have = d.inventory.find((x: InventoryItem) => x.name.trim().toLowerCase() === it.name.toLowerCase() && !x.equipped && !x.attuned);
    if (have) have.qty = Math.min(9999, (Number(have.qty) || 0) + it.qty);
    else d.inventory.push({ name: it.name, qty: it.qty, weight: 0, equipped: false, attuned: false, notes: "" });
  }
}

/** Change a character's sheet, and any version of it still waiting for the DM's approval, so approving it later can't wipe the treasure out. */
function updateSheet(characterId: number, campaignId: number | null, change: (d: CharacterData) => boolean | void) {
  const rules = rulesOf(campaignId);
  const c = one("SELECT data FROM characters WHERE id = ?", characterId)!;
  const d = normalizeCharacter(parseJSON(c.data, {}), rules);
  if (change(d) === false) return false;
  run("UPDATE characters SET data = ?, updated_at = datetime('now') WHERE id = ?", JSON.stringify(d), characterId);
  for (const p of all("SELECT id, proposed FROM character_changes WHERE character_id = ? AND status = 'pending'", characterId)) {
    const pd = normalizeCharacter(parseJSON(p.proposed, {}), rules);
    change(pd);
    run("UPDATE character_changes SET proposed = ? WHERE id = ?", JSON.stringify(pd), p.id);
  }
  return true;
}

const cleanItems = (raw: unknown): LootItem[] =>
  (Array.isArray(raw) ? raw : []).slice(0, 40).map((x: any) => ({ name: String(x?.name ?? "").trim().slice(0, 120), qty: Math.max(1, Math.min(999, Math.floor(Number(x?.qty)) || 1)), to: x?.to }))
    .filter((x) => x.name) as (LootItem & { to?: unknown })[];

const itemText = (items: LootItem[]) => items.map((i) => (i.qty > 1 ? `${i.qty}× ${i.name}` : i.name)).join(", ");

lootRoutes.post("/campaigns/:id/loot", (req, res) => {
  const { id } = campaignAccess(req, true);
  const b = req.body ?? {};
  const coins = cleanCoins(b.coins);
  const items = cleanItems(b.items) as (LootItem & { to?: unknown })[];
  const note = String(b.note ?? "").trim().slice(0, 200);
  const approved = (cid: unknown) => {
    const c = one("SELECT c.id, c.name, c.owner_id FROM characters c WHERE c.id = ? AND c.campaign_id = ? AND c.status = 'approved'", Number(cid), id);
    if (!c) throw new HttpError(400, "That character isn't an approved member of this party");
    return c;
  };
  const who = [...new Set((Array.isArray(b.recipients) ? b.recipients : []).map(Number))].map((cid) => approved(cid));
  if (hasCoins(coins) && !who.length) throw new HttpError(400, "Pick who shares the coins");
  if (!hasCoins(coins) && !items.length) throw new HttpError(400, "Add some coins or an item first");

  const per = new Map<number, { coins: Coins; items: LootItem[]; name: string; owner: number }>();
  const slot = (c: Row) => { if (!per.has(c.id)) per.set(c.id, { coins: noCoins(), items: [], name: c.name, owner: c.owner_id }); return per.get(c.id)!; };
  if (hasCoins(coins)) splitCoins(coins, who.length).forEach((share, i) => (slot(who[i]).coins = share));
  for (const it of items) {
    if (it.to == null || it.to === "") throw new HttpError(400, `Choose who gets the ${it.name}`);
    slot(approved(it.to)).items.push({ name: it.name, qty: it.qty });
  }

  const batch = ((one("SELECT MAX(batch) AS m FROM loot_log WHERE campaign_id = ?", id)?.m as number) ?? 0) + 1;
  for (const [charId, g] of per) {
    updateSheet(charId, id, (d) => grant(d, g.coins, g.items));
    run("INSERT INTO loot_log (campaign_id, character_id, batch, kind, cp, sp, ep, gp, pp, items, note, by_user_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
      id, charId, batch, "award", g.coins.cp, g.coins.sp, g.coins.ep, g.coins.gp, g.coins.pp, JSON.stringify(g.items), note, req.user!.id);
    // each player is told only about their own share
    const bits = [hasCoins(g.coins) ? describeCoins(g.coins) : "", itemText(g.items)].filter(Boolean).join(" and ");
    postChat(id, null, "text", { text: `💰 ${g.name} receives ${bits}${note ? ` (${note})` : ""}. It's on the character sheet.` }, g.owner);
  }
  notify(id, "characters");
  notify(id, "loot");
  res.json({ batch, shares: [...per].map(([characterId, g]) => ({ characterId, name: g.name, coins: g.coins, items: g.items })) });
});

const logOut = (r: Row) => ({
  id: r.id, batch: r.batch, kind: r.kind, characterId: r.character_id, characterName: r.character_name,
  coins: { cp: r.cp, sp: r.sp, ep: r.ep, gp: r.gp, pp: r.pp }, items: parseJSON<LootItem[]>(r.items, []), note: r.note, createdAt: r.created_at,
});

const earned = (rows: Row[]) => {
  let got = noCoins(), spent = noCoins();
  for (const r of rows) {
    const c = { cp: r.cp, sp: r.sp, ep: r.ep, gp: r.gp, pp: r.pp } as Coins;
    if (r.kind === "award") got = addCoins(got, c); else spent = addCoins(spent, c);
  }
  return { earnedGp: totalGp(got), spentGp: totalGp(spent) };
};

/** The DM's view: the whole ledger, and what each character is carrying. */
lootRoutes.get("/campaigns/:id/loot", (req, res) => {
  const { id } = campaignAccess(req, true);
  const rows = all("SELECT l.*, c.name AS character_name FROM loot_log l JOIN characters c ON c.id = l.character_id WHERE l.campaign_id = ? ORDER BY l.id DESC LIMIT 400", id);
  const party = all("SELECT c.id, c.name, c.data, u.display_name AS player FROM characters c JOIN users u ON u.id = c.owner_id WHERE c.campaign_id = ? AND c.status = 'approved' ORDER BY c.name", id).map((c) => {
    const d = normalizeCharacter(parseJSON(c.data, {}), rulesOf(id));
    return { id: c.id, name: c.name, player: c.player, purse: d.currency, purseGp: totalGp(d.currency as Coins), ...earned(rows.filter((r) => r.character_id === c.id)) };
  });
  res.json({ party, log: rows.map(logOut) });
});

/** The character's player and the DM only. Other players get nothing, not even a hint the character has treasure. */
function ownerOrDM(characterId: number, userId: number) {
  const c = one("SELECT id, name, owner_id, campaign_id, status FROM characters WHERE id = ?", characterId);
  if (!c) throw new HttpError(404, "Character not found");
  const isDM = c.campaign_id ? campaignRole(c.campaign_id, userId) === "dm" : false;
  if (c.owner_id !== userId && !isDM) throw new HttpError(404, "Character not found");
  return { c, isDM };
}

lootRoutes.get("/characters/:id/loot", (req, res) => {
  const { c } = ownerOrDM(num(req.params.id), req.user!.id);
  const rows = all("SELECT l.*, ? AS character_name FROM loot_log l WHERE l.character_id = ? ORDER BY l.id DESC LIMIT 200", c.name, c.id);
  res.json({ log: rows.map(logOut), ...earned(rows) });
});

/** Spending coins in play (buying a potion, paying for a room). The player or the DM can do it; it is written in the ledger so the DM can always see it. */
lootRoutes.post("/characters/:id/spend", (req, res) => {
  const { c } = ownerOrDM(num(req.params.id), req.user!.id);
  if (c.status !== "approved") throw new HttpError(400, "This character hasn't been approved yet");
  const cost = cleanCoins(req.body?.coins);
  if (!hasCoins(cost)) throw new HttpError(400, "Type how much was spent");
  const note = String(req.body?.note ?? "").trim().slice(0, 200);
  let short = false;
  updateSheet(c.id, c.campaign_id, (d) => {
    const left = spendCoins(d.currency as Coins, cost);
    if (!left) { short = true; return false; }
    d.currency = left;
  });
  if (short) throw new HttpError(400, `Not enough coins for that (${describeCoins(cost)}).`);
  run("INSERT INTO loot_log (campaign_id, character_id, batch, kind, cp, sp, ep, gp, pp, note, by_user_id) VALUES (?,?,0,'spend',?,?,?,?,?,?,?)", c.campaign_id, c.id, cost.cp, cost.sp, cost.ep, cost.gp, cost.pp, note, req.user!.id);
  if (c.campaign_id) { notify(c.campaign_id, "characters"); notify(c.campaign_id, "loot"); }
  res.json({ ok: true });
});
