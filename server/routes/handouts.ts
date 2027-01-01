// Handouts and reveals: the DM prepares a picture or a letter, then shows it full-screen to everyone (or chosen players) at once.
// Whoever sees it also gets a copy in their character's journal. Prepared handouts that haven't been shown stay DM-only.
import { Router } from "express";
import multer from "multer";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { all, one, run, UPLOAD_DIR, type Row } from "../db.ts";
import { requireUser } from "../auth.ts";
import { campaignAccess, HttpError, num } from "../helpers.ts";
import { eachSocket, notify, postChat } from "../realtime.ts";

export const handoutRoutes = Router();
handoutRoutes.use(requireUser);

const IMG: Record<string, string> = { "image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp", "image/gif": ".gif" };
const upload = multer({
  storage: multer.diskStorage({ destination: UPLOAD_DIR, filename: (_q, f, cb) => cb(null, crypto.randomBytes(12).toString("hex") + (IMG[f.mimetype] ?? ".bin")) }),
  limits: { fileSize: 15 * 1024 * 1024 },
  fileFilter: (_q, f, cb) => cb(null, !!IMG[f.mimetype]),
});

const out = (h: Row) => ({ id: h.id, kind: h.kind, title: h.title, body: h.body, fileUrl: h.file_url, fileType: h.file_type, createdAt: h.created_at, lastShownAt: h.last_shown_at });

/** Remove a picture from disk only when nothing (a handout, a journal entry, a token...) still points at it. */
export function dropFileIfUnused(url: string | null | undefined) {
  if (!url || !/^\/uploads\/[\w.-]+$/.test(url)) return;
  const used = one("SELECT 1 FROM character_journal WHERE file_url = ? UNION ALL SELECT 1 FROM handouts WHERE file_url = ? LIMIT 1", url, url);
  if (!used) fs.unlink(path.join(UPLOAD_DIR, url.replace(/^\/uploads\//, "")), () => {});
}

handoutRoutes.get("/campaigns/:id/handouts", (req, res) => {
  const { id } = campaignAccess(req, true);
  res.json(all("SELECT * FROM handouts WHERE campaign_id = ? ORDER BY id DESC LIMIT 200", id).map(out));
});

handoutRoutes.post("/campaigns/:id/handouts", upload.single("file"), (req, res) => {
  const { id } = campaignAccess(req, true);
  const f = req.file;
  const title = String(req.body?.title ?? "").trim().slice(0, 120);
  const body = String(req.body?.body ?? "").slice(0, 20000);
  if (!f && !body.trim()) throw new HttpError(400, "Add a picture or write the letter's text");
  if ((one("SELECT COUNT(*) AS n FROM handouts WHERE campaign_id = ?", id)!.n as number) >= 200) throw new HttpError(400, "That's a lot of handouts. Delete some old ones first.");
  const r = run("INSERT INTO handouts (campaign_id, kind, title, body, file_url, file_type) VALUES (?,?,?,?,?,?)", id, f ? "picture" : "letter", title || (f ? "A picture" : "A letter"), body, f ? `/uploads/${f.filename}` : null, f ? f.mimetype : null);
  res.json({ id: Number(r.lastInsertRowid) });
});

handoutRoutes.patch("/campaigns/:id/handouts/:hid", (req, res) => {
  const { id } = campaignAccess(req, true);
  const h = one("SELECT * FROM handouts WHERE id = ? AND campaign_id = ?", num(req.params.hid), id);
  if (!h) throw new HttpError(404, "Handout not found");
  if (typeof req.body?.title === "string") run("UPDATE handouts SET title = ? WHERE id = ?", req.body.title.trim().slice(0, 120), h.id);
  if (typeof req.body?.body === "string") run("UPDATE handouts SET body = ? WHERE id = ?", req.body.body.slice(0, 20000), h.id);
  res.json({ ok: true });
});

handoutRoutes.delete("/campaigns/:id/handouts/:hid", (req, res) => {
  const { id } = campaignAccess(req, true);
  const h = one("SELECT * FROM handouts WHERE id = ? AND campaign_id = ?", num(req.params.hid), id);
  if (!h) throw new HttpError(404, "Handout not found");
  run("DELETE FROM handouts WHERE id = ?", h.id);
  dropFileIfUnused(h.file_url);
  res.json({ ok: true });
});

interface Reveal { kind: "letter" | "picture" | "handout"; title: string; body: string; fileUrl: string | null; fileType: string | null; fileName?: string | null; sourceCharacterId?: number; sourceJournalId?: number }

/** Who should see it: "all" players, or the chosen ones. Only people who are players in this campaign count. */
function recipients(campaignId: number, to: unknown): { id: number; name: string }[] {
  const players = all(
    `SELECT u.id, u.display_name AS name FROM campaign_members m JOIN users u ON u.id = m.user_id
     WHERE m.campaign_id = ? AND m.role != 'dm' AND u.id != (SELECT dm_user_id FROM campaigns WHERE id = ?) ORDER BY u.display_name`, campaignId, campaignId,
  ) as { id: number; name: string }[];
  if (to === "all" || to === undefined) return players;
  const ids = new Set((Array.isArray(to) ? to : []).map(Number));
  return players.filter((p) => ids.has(p.id));
}

function reveal(campaignId: number, dmId: number, r: Reveal, to: unknown) {
  const who = recipients(campaignId, to);
  if (!who.length) throw new HttpError(400, "Pick at least one player to show it to");
  const everyone = to === "all" || to === undefined;
  const shownAt = Date.now();
  // Save a copy in each player's journal (their first approved character here). Private to that player and the DM.
  const saved: string[] = [], notSaved: string[] = [];
  for (const p of who) {
    const ch = one("SELECT id FROM characters WHERE campaign_id = ? AND owner_id = ? AND status = 'approved' ORDER BY id LIMIT 1", campaignId, p.id);
    if (!ch) { notSaved.push(p.name); continue; }
    if (r.sourceCharacterId === ch.id && r.sourceJournalId) {
      // the entry was a hidden DM draft on this very character: reveal it instead of making a duplicate
      run("UPDATE character_journal SET visibility = 'owner', updated_at = datetime('now') WHERE id = ? AND visibility = 'dm'", r.sourceJournalId);
    } else {
      run("INSERT INTO character_journal (character_id, author_id, kind, title, body, file_url, file_name, file_type, visibility) VALUES (?,?,?,?,?,?,?,?,'owner')",
        ch.id, dmId, r.kind === "letter" ? "letter" : r.kind === "picture" ? "picture" : "handout", r.title, r.body, r.fileUrl, r.fileName ?? (r.fileUrl ? r.title.slice(0, 120) : null), r.fileType);
    }
    saved.push(p.name);
  }
  const ids = new Set(who.map((p) => p.id));
  const payload = { id: `${shownAt}-${Math.random().toString(36).slice(2, 7)}`, kind: r.kind, title: r.title, body: r.body, fileUrl: r.fileUrl, fileType: r.fileType };
  eachSocket(campaignId, (s, d) => {
    if (d.isDM) s.emit("handout", { ...payload, shownTo: who.map((p) => p.name), everyone });
    else if (ids.has(d.user.id) || (d.tv && everyone)) s.emit("handout", payload); // the player never learns who else got it; the TV shows it only when everyone got it
  });
  // A line in the chat, so anyone who looked away can find it again: public if everyone got it, a private note to each chosen player otherwise
  const text = `📜 Handout: "${r.title}". It's saved in your journal.`;
  if (everyone) postChat(campaignId, null, "text", { text: `📜 The DM showed a handout: "${r.title}". It's saved in your journal.` });
  else for (const p of who) postChat(campaignId, null, "text", { text }, p.id);
  notify(campaignId, "journal");
  return { shownTo: who.map((p) => p.name), saved, notSaved };
}

handoutRoutes.post("/campaigns/:id/handouts/:hid/show", (req, res) => {
  const { id } = campaignAccess(req, true);
  const h = one("SELECT * FROM handouts WHERE id = ? AND campaign_id = ?", num(req.params.hid), id);
  if (!h) throw new HttpError(404, "Handout not found");
  const result = reveal(id, req.user!.id, { kind: h.kind, title: h.title, body: h.body, fileUrl: h.file_url, fileType: h.file_type }, req.body?.to);
  run("UPDATE handouts SET last_shown_at = datetime('now') WHERE id = ?", h.id);
  res.json(result);
});

/** Show a journal entry or letter the DM wrote (for example a hidden DM draft on a character) full-screen. */
handoutRoutes.post("/campaigns/:id/handouts/show-journal", (req, res) => {
  const { id } = campaignAccess(req, true);
  const j = one("SELECT j.*, c.campaign_id FROM character_journal j JOIN characters c ON c.id = j.character_id WHERE j.id = ?", num(req.body?.journalId));
  if (!j || j.campaign_id !== id) throw new HttpError(404, "Journal entry not found");
  res.json(reveal(id, req.user!.id, { kind: j.kind === "letter" ? "letter" : j.file_url ? "picture" : "handout", title: j.title || "A note", body: j.body, fileUrl: j.file_url, fileType: j.file_type, fileName: j.file_name, sourceCharacterId: j.character_id, sourceJournalId: j.id }, req.body?.to));
});

/** The DM's list of drafts that could be revealed (hidden DM-only journal entries), for the "show a journal entry" picker. */
handoutRoutes.get("/campaigns/:id/handouts/drafts", (req, res) => {
  const { id } = campaignAccess(req, true);
  res.json(all(
    `SELECT j.id, j.title, j.kind, c.name AS character_name FROM character_journal j JOIN characters c ON c.id = j.character_id
     WHERE c.campaign_id = ? AND j.visibility = 'dm' ORDER BY j.id DESC LIMIT 50`, id,
  ).map((r) => ({ id: r.id, title: r.title || "Untitled", kind: r.kind, characterName: r.character_name })));
});
