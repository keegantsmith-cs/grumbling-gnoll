// Character journal routes. The character's player and the DM can add entries; the party sees only what's shared with it.
import { Router } from "express";
import multer from "multer";
import crypto from "node:crypto";
import fs from "node:fs";
import { all, one, parseJSON, run, UPLOAD_DIR, type Row } from "../db.ts";
import { campaignRole, requireUser } from "../auth.ts";
import { HttpError, num } from "../helpers.ts";
import { canSee, notify, postChat } from "../realtime.ts";
import { JOURNAL_KINDS, visibleTo, type Viewer, type Visibility } from "../journal.ts";

export const journalRoutes = Router();
journalRoutes.use(requireUser);

const EXT: Record<string, string> = { "image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp", "image/gif": ".gif", "application/pdf": ".pdf" };
// Pictures and PDFs only, named by the server (never by the uploader's file name)
const upload = multer({
  storage: multer.diskStorage({ destination: UPLOAD_DIR, filename: (_q, f, cb) => cb(null, crypto.randomBytes(12).toString("hex") + (EXT[f.mimetype] ?? ".bin")) }),
  limits: { fileSize: 25 * 1024 * 1024 },
  fileFilter: (_q, f, cb) => cb(null, !!EXT[f.mimetype]),
});

/** The character, and how this person relates to it: its DM, its player, a party member, or nobody (404). */
function access(characterId: number, userId: number) {
  const c = one("SELECT id, name, owner_id, campaign_id, status, json_extract(data, '$.name') AS char_name FROM characters WHERE id = ?", characterId);
  if (!c) throw new HttpError(404, "Character not found");
  const role = c.campaign_id ? campaignRole(c.campaign_id, userId) : undefined;
  const isOwner = c.owner_id === userId;
  if (!isOwner && !role) throw new HttpError(404, "Character not found");
  if (!isOwner && role !== "dm" && c.status !== "approved") throw new HttpError(404, "Character not found");
  const viewer: Viewer = role === "dm" ? "dm" : isOwner ? "owner" : "party";
  return { c, viewer, canWrite: viewer !== "party" };
}

const out = (r: Row, userId: number, viewer: Viewer) => ({
  id: r.id, kind: r.kind, title: r.title, body: r.body, fileUrl: r.file_url, fileName: r.file_name, fileType: r.file_type,
  visibility: r.visibility, pinned: !!r.pinned, createdAt: r.created_at, updatedAt: r.updated_at,
  authorName: r.author_name ?? "?", mine: r.author_id === userId, canEdit: viewer === "dm" || r.author_id === userId,
});

function cleanVisibility(v: unknown, viewer: Viewer): Visibility {
  const s = v === "party" || v === "dm" ? v : "owner";
  // Only the DM can keep a hidden draft
  if (s === "dm" && viewer !== "dm") return "owner";
  return s;
}
const cleanKind = (k: unknown) => ((JOURNAL_KINDS as readonly string[]).includes(String(k)) ? String(k) : "note");

/** When the DM reveals an entry, let the player know in a private message. */
function tellOwner(c: Row, title: string, byDM: boolean) {
  if (!byDM || !c.campaign_id) return;
  postChat(c.campaign_id, null, "text", { text: `📖 New in ${c.char_name || c.name}'s journal: "${title || "Untitled"}". Open the character sheet to read it.` }, c.owner_id);
}

journalRoutes.get("/characters/:id/journal", (req, res) => {
  const { c, viewer } = access(num(req.params.id), req.user!.id);
  const vis = visibleTo(viewer);
  const rows = all(
    `SELECT j.*, u.display_name AS author_name FROM character_journal j LEFT JOIN users u ON u.id = j.author_id
     WHERE j.character_id = ? AND j.visibility IN (${vis.map(() => "?").join(",")}) ORDER BY j.pinned DESC, j.id DESC LIMIT 300`,
    c.id, ...vis,
  );
  res.json({ entries: rows.map((r) => out(r, req.user!.id, viewer)), canWrite: viewer !== "party", isDM: viewer === "dm" });
});

journalRoutes.post("/characters/:id/journal", upload.single("file"), (req, res) => {
  const { c, viewer, canWrite } = access(num(req.params.id), req.user!.id);
  if (!canWrite) throw new HttpError(403, "Only this character's player and the DM can add to the journal");
  const b = req.body ?? {};
  const title = String(b.title ?? "").trim().slice(0, 200);
  const body = String(b.body ?? "").slice(0, 50000);
  if (!title && !body.trim() && !req.file) throw new HttpError(400, "Give it a title, some text or a file");
  if ((one("SELECT COUNT(*) AS n FROM character_journal WHERE character_id = ?", c.id)!.n as number) >= 500) throw new HttpError(400, "This journal is full. Delete some old entries first.");
  const vis = cleanVisibility(b.visibility, viewer);
  const f = req.file;
  const r = run(
    "INSERT INTO character_journal (character_id, author_id, kind, title, body, file_url, file_name, file_type, visibility, pinned) VALUES (?,?,?,?,?,?,?,?,?,?)",
    c.id, req.user!.id, cleanKind(b.kind ?? (f ? (f.mimetype === "application/pdf" ? "handout" : "picture") : "note")), title || (f ? f.originalname.slice(0, 120) : ""), body,
    f ? `/uploads/${f.filename}` : null, f ? f.originalname.slice(0, 200) : null, f ? f.mimetype : null, vis, b.pinned === true || b.pinned === "true" ? 1 : 0,
  );
  if (vis !== "dm" && viewer === "dm" && c.owner_id !== req.user!.id) tellOwner(c, title, true);
  if (c.campaign_id) notify(c.campaign_id, "journal");
  res.json({ id: Number(r.lastInsertRowid) });
});

function loadEntry(jid: number, userId: number) {
  const j = one("SELECT * FROM character_journal WHERE id = ?", jid);
  if (!j) throw new HttpError(404, "Entry not found");
  const a = access(j.character_id, userId);
  // Entries this person can't see don't exist as far as they're concerned
  if (!visibleTo(a.viewer).includes(j.visibility)) throw new HttpError(404, "Entry not found");
  if (a.viewer !== "dm" && j.author_id !== userId) throw new HttpError(403, "Only the person who added this (or the DM) can change it");
  return { j, ...a };
}

journalRoutes.patch("/journal/:jid", (req, res) => {
  const { j, c, viewer } = loadEntry(num(req.params.jid), req.user!.id);
  const b = req.body ?? {};
  const before = j.visibility as Visibility;
  if (typeof b.title === "string") run("UPDATE character_journal SET title = ? WHERE id = ?", b.title.trim().slice(0, 200), j.id);
  if (typeof b.body === "string") run("UPDATE character_journal SET body = ? WHERE id = ?", b.body.slice(0, 50000), j.id);
  if (b.kind !== undefined) run("UPDATE character_journal SET kind = ? WHERE id = ?", cleanKind(b.kind), j.id);
  if (b.pinned !== undefined) run("UPDATE character_journal SET pinned = ? WHERE id = ?", b.pinned ? 1 : 0, j.id);
  if (b.visibility !== undefined) {
    const vis = cleanVisibility(b.visibility, viewer);
    run("UPDATE character_journal SET visibility = ? WHERE id = ?", vis, j.id);
    if (before === "dm" && vis !== "dm" && c.owner_id !== req.user!.id) tellOwner(c, typeof b.title === "string" ? b.title : j.title, viewer === "dm");
  }
  run("UPDATE character_journal SET updated_at = datetime('now') WHERE id = ?", j.id);
  if (c.campaign_id) notify(c.campaign_id, "journal");
  res.json({ ok: true });
});

journalRoutes.delete("/journal/:jid", (req, res) => {
  const { j, c } = loadEntry(num(req.params.jid), req.user!.id);
  run("DELETE FROM character_journal WHERE id = ?", j.id);
  // remove the attached file too, unless something else uses it
  if (j.file_url && !one("SELECT 1 FROM character_journal WHERE file_url = ?", j.file_url)) fs.unlink(`${UPLOAD_DIR}/${String(j.file_url).replace(/^\/uploads\//, "")}`, () => {});
  if (c.campaign_id) notify(c.campaign_id, "journal");
  res.json({ ok: true });
});

// Keep a chat message (a conversation with an NPC, a handout the DM shared...) in your character's journal
journalRoutes.post("/campaigns/:id/journal-from-chat", (req, res) => {
  const cid = num(req.params.id);
  const role = campaignRole(cid, req.user!.id);
  if (!role) throw new HttpError(404, "Campaign not found");
  const m = one("SELECT c.*, u.display_name AS name FROM chat c LEFT JOIN users u ON u.id = c.user_id WHERE c.id = ? AND c.campaign_id = ?", num(req.body?.messageId), cid);
  if (!m || !canSee({ userId: m.user_id, whisperTo: m.whisper_to }, req.user!.id, role === "dm")) throw new HttpError(404, "Message not found");
  // Which character: the one asked for (yours, or any if you're the DM), else your own character in this campaign
  const charId = req.body?.characterId != null ? num(req.body.characterId)
    : one("SELECT id FROM characters WHERE campaign_id = ? AND owner_id = ? ORDER BY status = 'approved' DESC, id LIMIT 1", cid, req.user!.id)?.id;
  if (!charId) throw new HttpError(400, "You don't have a character in this campaign yet");
  const { c, viewer, canWrite } = access(charId, req.user!.id);
  if (!canWrite || c.campaign_id !== cid) throw new HttpError(403, "You can only save to your own character's journal");
  const body = parseJSON<Row>(m.body, {});
  const who = m.name ?? "System";
  const text = body.title ? `**${body.title}**\n\n${body.text ?? ""}` : String(body.text ?? body.label ?? "");
  const r = run(
    "INSERT INTO character_journal (character_id, author_id, kind, title, body, visibility) VALUES (?,?,?,?,?,?)",
    c.id, req.user!.id, m.kind === "share" ? "handout" : "conversation",
    String(req.body?.title ?? "").trim().slice(0, 200) || (body.title ? String(body.title).slice(0, 200) : `From ${who}, ${String(m.created_at).slice(0, 16)}`),
    `${who} (${String(m.created_at).slice(0, 16)}):\n${text}`.slice(0, 50000), cleanVisibility(req.body?.visibility, viewer),
  );
  notify(cid, "journal");
  res.json({ id: Number(r.lastInsertRowid), characterId: c.id, characterName: c.char_name || c.name });
});
