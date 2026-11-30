// Toasts: anyone at the table can raise a mug to someone else. Everyone sees a little mug float up; the night's awards count them.
import { Router } from "express";
import { one, run } from "../db.ts";
import { campaignRole, requireUser } from "../auth.ts";
import { campaignAccess, HttpError, num } from "../helpers.ts";
import { emitCampaign } from "../realtime.ts";

export const toastRoutes = Router();
toastRoutes.use(requireUser);

/** How a person is named at the table: their hero if they have an approved one, otherwise their name ("the DM" for the DM). */
function titleOf(campaignId: number, userId: number): string {
  const c = one("SELECT dm_user_id FROM campaigns WHERE id = ?", campaignId)!;
  if (c.dm_user_id === userId) return "the DM";
  return (one("SELECT name FROM characters WHERE campaign_id = ? AND owner_id = ? AND status = 'approved' ORDER BY id LIMIT 1", campaignId, userId)?.name
    ?? one("SELECT display_name FROM users WHERE id = ?", userId)?.display_name ?? "someone") as string;
}

toastRoutes.post("/campaigns/:id/toast", (req, res) => {
  const { id } = campaignAccess(req);
  const me = req.user!.id;
  // Aim at a person, or at a hero (whose player gets the toast)
  let to = req.body?.toUserId != null ? num(req.body.toUserId) : null;
  if (to == null && req.body?.toCharacterId != null) to = (one("SELECT owner_id FROM characters WHERE id = ? AND campaign_id = ? AND status = 'approved'", num(req.body.toCharacterId), id)?.owner_id as number | undefined) ?? null;
  if (to == null || !campaignRole(id, to)) throw new HttpError(404, "There's nobody like that at this table");
  if (to === me) throw new HttpError(400, "Raise your mug to someone else!");
  // Gentle limits so it stays a treat: the same person at most every 15 seconds, and a handful a minute
  if (one("SELECT 1 FROM toasts WHERE campaign_id = ? AND from_user_id = ? AND to_user_id = ? AND created_at > datetime('now', '-15 seconds')", id, me, to)) throw new HttpError(429, "Easy there, you only just toasted them!");
  if ((one("SELECT COUNT(*) AS n FROM toasts WHERE campaign_id = ? AND from_user_id = ? AND created_at > datetime('now', '-60 seconds')", id, me)!.n as number) >= 6) throw new HttpError(429, "Steady on! Let the mugs settle for a moment.");
  const r = run("INSERT INTO toasts (campaign_id, from_user_id, to_user_id) VALUES (?,?,?)", id, me, to);
  emitCampaign(id, "mug", { id: Number(r.lastInsertRowid), fromId: me, fromName: titleOf(id, me), toId: to, toName: titleOf(id, to) });
  res.json({ ok: true });
});
