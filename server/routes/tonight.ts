// In-person nights: the TV / table screen link, tonight's play mode (in person / online / mixed) and who's here (attendance).
//   - The TV link is its own pass: opening it on a TV sets a cookie that lets that screen watch ONE campaign exactly like a
//     player with no character (map with fog, turn order, public rolls, break and last-orders cards). It can't send anything.
//     Only the DM can make, replace or switch off the link.
//   - Attendance: the DM ticks who's here tonight and how (at the table or online); a player can check themself in.
import { Router } from "express";
import crypto from "node:crypto";
import { all, one, run, tvCampaign, TV_COOKIE } from "../db.ts";
import { requireUser } from "../auth.ts";
import { campaignAccess, HttpError, num } from "../helpers.ts";
import { dropTvScreens, notify } from "../realtime.ts";

export const tvRoutes = Router();

/** Opening the TV link: hand the screen its pass and say which campaign it's watching. No login. */
tvRoutes.get("/tv/:token", (req, res) => {
  const id = tvCampaign(req.params.token);
  if (!id) throw new HttpError(404, "This table screen link isn't valid any more. Ask the DM for the new one.");
  const c = one("SELECT id, name, play_mode FROM campaigns WHERE id = ?", id)!;
  res.cookie(TV_COOKIE, req.params.token, {
    httpOnly: true, sameSite: "lax", maxAge: 365 * 864e5,
    secure: process.env.NODE_ENV === "production" && process.env.INSECURE_COOKIES !== "1",
  });
  res.json({ campaignId: c.id, name: c.name, playMode: c.play_mode });
});

export const tonightRoutes = Router();
tonightRoutes.use(requireUser);

// ---------- the TV link (DM only) ----------
tonightRoutes.post("/campaigns/:id/tv", (req, res) => {
  const { id } = campaignAccess(req, true);
  const token = crypto.randomBytes(24).toString("base64url");
  run("UPDATE campaigns SET tv_token = ? WHERE id = ?", token, id);
  dropTvScreens(id); // an old link stops working straight away
  notify(id, "campaign");
  res.json({ token });
});
tonightRoutes.delete("/campaigns/:id/tv", (req, res) => {
  const { id } = campaignAccess(req, true);
  run("UPDATE campaigns SET tv_token = NULL WHERE id = ?", id);
  dropTvScreens(id);
  notify(id, "campaign");
  res.json({ ok: true });
});

// ---------- tonight's mode ----------
const MODES = ["online", "in_person", "mixed"] as const;
tonightRoutes.patch("/campaigns/:id/play-mode", (req, res) => {
  const { id } = campaignAccess(req, true);
  const mode = String(req.body?.mode ?? "");
  if (!(MODES as readonly string[]).includes(mode)) throw new HttpError(400, "Choose in person, online or mixed");
  run("UPDATE campaigns SET play_mode = ? WHERE id = ?", mode, id);
  notify(id, "campaign");
  res.json({ ok: true });
});

// ---------- attendance ----------
/** "Tonight" is the last 12 hours: each person's latest check-in in that time counts. */
const TONIGHT = "datetime('now', '-12 hours')";
export function tonightAttendance(campaignId: number): Map<number, "in_person" | "online" | "away"> {
  const out = new Map<number, "in_person" | "online" | "away">();
  for (const r of all(`SELECT user_id, how FROM attendance WHERE campaign_id = ? AND at >= ${TONIGHT} ORDER BY id`, campaignId)) out.set(r.user_id, r.how);
  return out;
}
const HOW = ["in_person", "online", "away"] as const;

tonightRoutes.get("/campaigns/:id/attendance", (req, res) => {
  const { id, isDM } = campaignAccess(req);
  const marks = tonightAttendance(id);
  if (!isDM) return res.json({ me: marks.get(req.user!.id) ?? null });
  const players = all(
    `SELECT u.id, u.display_name AS name,
       (SELECT c.name FROM characters c WHERE c.campaign_id = m.campaign_id AND c.owner_id = u.id AND c.status = 'approved' ORDER BY c.id LIMIT 1) AS hero
     FROM campaign_members m JOIN users u ON u.id = m.user_id
     WHERE m.campaign_id = ? AND m.role != 'dm' ORDER BY u.display_name COLLATE NOCASE`, id);
  res.json({ players: players.map((p) => ({ id: p.id, name: p.name, hero: p.hero ?? null, how: marks.get(p.id) ?? null })) });
});

/** Check someone in (or out). The DM can mark anyone; a player only themself. */
tonightRoutes.put("/campaigns/:id/attendance", (req, res) => {
  const { id, isDM } = campaignAccess(req);
  const userId = req.body?.userId != null ? num(req.body.userId) : req.user!.id;
  if (!isDM && userId !== req.user!.id) throw new HttpError(403, "You can only check yourself in");
  if (!one("SELECT 1 FROM campaign_members WHERE campaign_id = ? AND user_id = ? AND role != 'dm'", id, userId)) throw new HttpError(404, "Not found");
  const how = req.body?.how == null ? null : String(req.body.how);
  if (how !== null && !(HOW as readonly string[]).includes(how)) throw new HttpError(400, "Choose at the table, online or away");
  // a change tonight replaces tonight's mark; clearing removes it
  run(`DELETE FROM attendance WHERE campaign_id = ? AND user_id = ? AND at >= ${TONIGHT}`, id, userId);
  if (how) run("INSERT INTO attendance (campaign_id, user_id, how) VALUES (?,?,?)", id, userId, how);
  notify(id, "attendance");
  res.json({ ok: true });
});
