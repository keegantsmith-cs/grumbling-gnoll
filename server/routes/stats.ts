// Encounter stats: the DM sees every fight in full; players see the safe summary of fights the DM has shared.
import { Router } from "express";
import { requireUser } from "../auth.ts";
import { all, one, run } from "../db.ts";
import { campaignAccess, campaignAccessById, HttpError, num } from "../helpers.ts";
import { notify, postChat } from "../realtime.ts";
import { campaignTotals, endEncounter, openEncounter, summarize, summaryText } from "../stats.ts";

export const statsRoutes = Router();
statsRoutes.use(requireUser);

/** The fight named by :eid, if this person may see it (players: shared fights only, and never one in progress). */
function loadEncounter(eid: number, userId: number, needDM = false) {
  const enc = one("SELECT * FROM fights WHERE id = ?", eid);
  if (!enc) throw new HttpError(404, "Encounter not found");
  const { isDM } = campaignAccessById(enc.campaign_id, userId, false);
  if (needDM && !isDM) throw new HttpError(403, "Only the DM can do that");
  if (!isDM && !enc.shared) throw new HttpError(404, "Encounter not found");
  return { enc, isDM };
}

statsRoutes.get("/campaigns/:id/fights", (req, res) => {
  const { id, isDM } = campaignAccess(req);
  const encs = isDM
    ? all("SELECT * FROM fights WHERE campaign_id = ? ORDER BY id DESC LIMIT 100", id)
    : all("SELECT * FROM fights WHERE campaign_id = ? AND shared = 1 AND ended_at IS NOT NULL ORDER BY id DESC LIMIT 100", id);
  // Fights with nothing recorded yet (just rolled into initiative) aren't worth listing, except the one in progress
  const list = encs.map((e) => summarize(e, !isDM)).filter((s) => s.combatants.length || !s.endedAt);
  const current = isDM ? openEncounter(id) : undefined;
  res.json({
    current: current ? summarize(current, false) : null,
    encounters: list.filter((s) => s.id !== current?.id),
    totals: campaignTotals(encs.filter((e) => e.ended_at || isDM), !isDM),
  });
});

statsRoutes.get("/fights/:eid", (req, res) => {
  const { enc, isDM } = loadEncounter(num(req.params.eid), req.user!.id);
  res.json(summarize(enc, !isDM));
});

statsRoutes.post("/campaigns/:id/fights/end", (req, res) => {
  const { id } = campaignAccess(req, true);
  const eid = endEncounter(id);
  notify(id, "fights");
  res.json({ id: eid });
});

statsRoutes.patch("/fights/:eid", (req, res) => {
  const { enc } = loadEncounter(num(req.params.eid), req.user!.id, true);
  if (typeof req.body?.name === "string") run("UPDATE fights SET name = ? WHERE id = ?", req.body.name.trim().slice(0, 120), enc.id);
  notify(enc.campaign_id, "fights");
  res.json({ ok: true });
});

// Share the player-safe summary: it shows up in players' Stats tab and is posted to chat (and Discord, if connected)
statsRoutes.post("/fights/:eid/share", (req, res) => {
  const { enc } = loadEncounter(num(req.params.eid), req.user!.id, true);
  if (!enc.ended_at) throw new HttpError(400, "End the encounter first");
  run("UPDATE fights SET shared = 1 WHERE id = ?", enc.id);
  if (req.body?.post !== false) {
    const s = summarize({ ...enc, shared: 1 }, true);
    // the title already names the fight, so the text starts at "3 rounds"
    postChat(enc.campaign_id, req.user!.id, "share", { title: `📊 ${s.name}`, text: summaryText(s, true).replace(/^\*\*.*?\*\*: /, "") });
  }
  notify(enc.campaign_id, "fights");
  res.json({ ok: true });
});

statsRoutes.post("/fights/:eid/unshare", (req, res) => {
  const { enc } = loadEncounter(num(req.params.eid), req.user!.id, true);
  run("UPDATE fights SET shared = 0 WHERE id = ?", enc.id);
  notify(enc.campaign_id, "fights");
  res.json({ ok: true });
});

statsRoutes.delete("/fights/:eid", (req, res) => {
  const { enc } = loadEncounter(num(req.params.eid), req.user!.id, true);
  run("DELETE FROM fights WHERE id = ?", enc.id);
  notify(enc.campaign_id, "fights");
  res.json({ ok: true });
});

/** Stats text for the AI session recap: the player-safe version for the players' recap, the full one for the DM's notes. */
export function statsForRecap(campaignId: number, sinceIso: string | null) {
  const encs = all(
    `SELECT * FROM fights WHERE campaign_id = ? AND ended_at IS NOT NULL ${sinceIso ? "AND started_at >= ?" : ""} ORDER BY id`,
    ...(sinceIso ? [campaignId, sinceIso] : [campaignId]),
  ).slice(-10);
  const pub = encs.map((e) => summaryText(summarize(e, true), true)).filter(Boolean);
  const full = encs.map((e) => summaryText(summarize(e, false), false)).filter(Boolean);
  return { publicText: pub.join("\n\n"), fullText: full.join("\n\n"), count: encs.length };
}
