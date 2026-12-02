// Tavern notice board: rumours, quests and notices the DM posts for the party. A notice is a hidden draft (DM only) until it is posted.
// Players only ever receive posted notices; pinning copies one into the pinning hero's own journal (private to them and the DM).
import { Router } from "express";
import { all, one, run, type Row } from "../db.ts";
import { requireUser } from "../auth.ts";
import { campaignAccess, HttpError, num } from "../helpers.ts";
import { emitCampaign, notify } from "../realtime.ts";

export const noticeRoutes = Router();
noticeRoutes.use(requireUser);

const KINDS = ["rumour", "quest", "notice"] as const;
const LABEL: Record<string, string> = { rumour: "Rumour", quest: "Quest", notice: "Notice" };
const kindOf = (k: unknown) => ((KINDS as readonly string[]).includes(String(k)) ? String(k) : "notice");

/** What a person is allowed to read. The `posted` flag is only ever sent to the DM; players never receive drafts at all. */
const out = (n: Row, isDM: boolean, pinned: boolean) => ({
  id: n.id, kind: n.kind, title: n.title, body: n.body, done: !!n.done, postedAt: n.posted_at, pinned,
  ...(isDM ? { posted: !!n.posted, createdAt: n.created_at } : {}),
});

const find = (campaignId: number, nid: unknown, mustBePosted = false) => {
  const n = one("SELECT * FROM notices WHERE id = ? AND campaign_id = ?", num(nid), campaignId);
  if (!n || (mustBePosted && !n.posted)) throw new HttpError(404, "That notice isn't on the board");
  return n;
};

noticeRoutes.get("/campaigns/:id/notices", (req, res) => {
  const { id, isDM } = campaignAccess(req);
  const rows = isDM
    ? all("SELECT * FROM notices WHERE campaign_id = ? ORDER BY posted ASC, COALESCE(posted_at, created_at) DESC, id DESC LIMIT 200", id)
    : all("SELECT * FROM notices WHERE campaign_id = ? AND posted = 1 ORDER BY done ASC, posted_at DESC, id DESC LIMIT 200", id);
  const mine = new Set((all("SELECT p.notice_id FROM notice_pins p JOIN characters c ON c.id = p.character_id WHERE c.campaign_id = ? AND c.owner_id = ? AND EXISTS (SELECT 1 FROM character_journal j WHERE j.id = p.journal_id)", id, req.user!.id)).map((r) => r.notice_id as number));
  res.json(rows.map((n) => out(n, isDM, mine.has(n.id))));
});

const clean = (b: Record<string, unknown>) => ({
  title: String(b.title ?? "").trim().slice(0, 120),
  body: String(b.body ?? "").slice(0, 5000),
});

noticeRoutes.post("/campaigns/:id/notices", (req, res) => {
  const { id } = campaignAccess(req, true);
  const { title, body } = clean(req.body ?? {});
  if (!title) throw new HttpError(400, "Give the notice a title");
  if ((one("SELECT COUNT(*) AS n FROM notices WHERE campaign_id = ?", id)!.n as number) >= 100) throw new HttpError(400, "That's a full board! Take some old notices down first.");
  const r = run("INSERT INTO notices (campaign_id, kind, title, body) VALUES (?,?,?,?)", id, kindOf(req.body?.kind), title, body);
  const nid = Number(r.lastInsertRowid);
  if (req.body?.post === true) postNotice(id, find(id, nid));
  res.json({ id: nid });
});

noticeRoutes.patch("/campaigns/:id/notices/:nid", (req, res) => {
  const { id } = campaignAccess(req, true);
  const n = find(id, req.params.nid);
  const b = req.body ?? {};
  if (typeof b.title === "string") { if (!b.title.trim()) throw new HttpError(400, "Give the notice a title"); run("UPDATE notices SET title = ? WHERE id = ?", b.title.trim().slice(0, 120), n.id); }
  if (typeof b.body === "string") run("UPDATE notices SET body = ? WHERE id = ?", b.body.slice(0, 5000), n.id);
  if (b.kind !== undefined) run("UPDATE notices SET kind = ? WHERE id = ?", kindOf(b.kind), n.id);
  if (typeof b.done === "boolean") run("UPDATE notices SET done = ? WHERE id = ?", b.done ? 1 : 0, n.id);
  if (n.posted) notify(id, "notices");
  res.json({ ok: true });
});

/** Put a notice on the board and tell everyone at the table (once: re-posting a notice that is already up is quiet). */
function postNotice(campaignId: number, n: Row) {
  if (n.posted) return;
  run("UPDATE notices SET posted = 1, posted_at = datetime('now') WHERE id = ?", n.id);
  emitCampaign(campaignId, "notice", { id: n.id, kind: n.kind, title: n.title });
  notify(campaignId, "notices");
}

noticeRoutes.post("/campaigns/:id/notices/:nid/post", (req, res) => {
  const { id } = campaignAccess(req, true);
  postNotice(id, find(id, req.params.nid));
  res.json({ ok: true });
});

/** Take it back off the board: it becomes a hidden draft again. (A copy a hero already pinned to their journal stays theirs.) */
noticeRoutes.post("/campaigns/:id/notices/:nid/hide", (req, res) => {
  const { id } = campaignAccess(req, true);
  const n = find(id, req.params.nid);
  run("UPDATE notices SET posted = 0, posted_at = NULL WHERE id = ?", n.id);
  notify(id, "notices");
  res.json({ ok: true });
});

noticeRoutes.delete("/campaigns/:id/notices/:nid", (req, res) => {
  const { id } = campaignAccess(req, true);
  const n = find(id, req.params.nid);
  run("DELETE FROM notices WHERE id = ?", n.id);
  if (n.posted) notify(id, "notices");
  res.json({ ok: true });
});

/** A hero pins a posted notice to their own journal (private to that player and the DM). Pinning twice does nothing new. */
noticeRoutes.post("/campaigns/:id/notices/:nid/pin", (req, res) => {
  const { id, isDM } = campaignAccess(req);
  if (isDM) throw new HttpError(400, "Heroes pin notices to their journals. As the DM you can post them instead.");
  const n = find(id, req.params.nid, true);
  const ch = req.body?.characterId != null
    ? one("SELECT id, name FROM characters WHERE id = ? AND campaign_id = ? AND owner_id = ? AND status = 'approved'", num(req.body.characterId), id, req.user!.id)
    : one("SELECT id, name FROM characters WHERE campaign_id = ? AND owner_id = ? AND status = 'approved' ORDER BY id LIMIT 1", id, req.user!.id);
  if (!ch) throw new HttpError(400, "You need an approved character to pin things to a journal");
  const had = one("SELECT p.journal_id FROM notice_pins p WHERE p.notice_id = ? AND p.character_id = ? AND EXISTS (SELECT 1 FROM character_journal j WHERE j.id = p.journal_id)", n.id, ch.id);
  if (had) return res.json({ ok: true, already: true, characterName: ch.name });
  const j = run("INSERT INTO character_journal (character_id, author_id, kind, title, body, visibility, pinned) VALUES (?,?,?,?,?,'owner',1)",
    ch.id, req.user!.id, "note", `📌 ${LABEL[n.kind] ?? "Notice"}: ${n.title}`.slice(0, 120), n.body);
  run("INSERT OR REPLACE INTO notice_pins (notice_id, character_id, journal_id) VALUES (?,?,?)", n.id, ch.id, Number(j.lastInsertRowid));
  res.json({ ok: true, already: false, characterName: ch.name });
});
