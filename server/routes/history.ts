// Session history: go back to any evening and see what happened (chat and rolls, fights, handouts, loot, journal entries, recap).
// Nothing new is stored: an evening is worked out from the chat's timestamps (a gap of 4 hours or more starts a new session),
// and every piece is filtered for whoever is looking, exactly as it was at the table.
import { Router } from "express";
import { all, one, parseJSON, run, type Row } from "../db.ts";
import { requireUser } from "../auth.ts";
import { campaignAccess, HttpError, num } from "../helpers.ts";
import { canSee, chatHistoryFor, chatOut, eachSocket, notify } from "../realtime.ts";
import { summarize, summaryText } from "../stats.ts";
import { visibleTo, type Viewer } from "../journal.ts";

export const historyRoutes = Router();
historyRoutes.use(requireUser);

const GAP_MS = 4 * 3600 * 1000;
const ms = (sqlTime: string) => Date.parse(String(sqlTime).replace(" ", "T") + "Z");

interface Session { firstId: number; lastId: number; start: string; end: string }

/** The campaign's evenings, oldest first, from the chat's timestamps. */
function sessionsOf(campaignId: number): Session[] {
  const rows = all("SELECT id, created_at FROM chat WHERE campaign_id = ? ORDER BY id", campaignId);
  const out: Session[] = [];
  let cur: Session | null = null, last = 0;
  for (const r of rows) {
    const t = ms(r.created_at);
    if (!cur || t - last >= GAP_MS) { cur = { firstId: r.id, lastId: r.id, start: r.created_at, end: r.created_at }; out.push(cur); }
    cur.lastId = r.id; cur.end = r.created_at; last = t;
  }
  return out;
}

/** The chat lines from one evening that this person could see at the time. */
function visibleChat(campaignId: number, s: Session, userId: number, isDM: boolean) {
  return all(
    "SELECT c.*, u.display_name AS name FROM chat c LEFT JOIN users u ON u.id = c.user_id WHERE c.campaign_id = ? AND c.id BETWEEN ? AND ? ORDER BY c.id",
    campaignId, s.firstId, s.lastId,
  ).map(chatOut).filter((m) => canSee(m, userId, isDM));
}

/** The recap written for this evening (the one whose chat ended inside it). Players only get a shared one, never the DM's notes. */
function recapFor(campaignId: number, s: Session, isDM: boolean) {
  const r = one(
    `SELECT * FROM session_recaps WHERE campaign_id = ? AND last_chat_id BETWEEN ? AND ? ${isDM ? "" : "AND shared = 1"} ORDER BY id DESC LIMIT 1`,
    campaignId, s.firstId, s.lastId,
  );
  return r ? { id: r.id, title: r.title, playerRecap: r.player_recap, dmNotes: isDM ? r.dm_notes : undefined, shared: !!r.shared } : null;
}

const inRange = (s: Session) => [s.start, s.end] as const;

/** Who was checked in for an evening (check-ins usually happen a little before the first roll), and how. */
function attendanceFor(campaignId: number, s: Session) {
  return all(
    `SELECT a.user_id, a.how, u.display_name AS name FROM attendance a JOIN users u ON u.id = a.user_id
     WHERE a.campaign_id = ? AND a.how != 'away' AND a.at BETWEEN datetime(?, '-3 hours') AND datetime(?, '+1 hour') ORDER BY a.id`,
    campaignId, s.start, s.end,
  );
}

function findSession(campaignId: number, sid: number, userId: number, isDM: boolean) {
  const s = sessionsOf(campaignId).find((x) => x.firstId === sid);
  // An evening a player saw nothing of (the DM testing things on their own) doesn't exist for them
  // (someone checked in at the table that evening was there too, even if they never typed anything)
  if (!s || (!isDM && visibleChat(campaignId, s, userId, false).length === 0 && !attendanceFor(campaignId, s).some((a) => a.user_id === userId))) throw new HttpError(404, "Session not found");
  return s;
}

function details(campaignId: number, s: Session, userId: number, isDM: boolean) {
  const [from, to] = inRange(s);
  const chat = visibleChat(campaignId, s, userId, isDM);
  const rolls = chat.filter((m) => m.kind === "roll");
  const highlights = {
    messages: chat.length,
    rolls: rolls.length,
    nat20s: rolls.filter((m) => (m.body as Row).crit === "success").length,
    nat1s: rolls.filter((m) => (m.body as Row).crit === "fail").length,
    players: (() => {
      const names = new Set(chat.filter((m) => m.userId).map((m) => m.name as string));
      for (const a of attendanceFor(campaignId, s)) {
        const label = a.how === "in_person" ? `${a.name} (in person)` : a.name;
        names.delete(a.name);
        names.add(label);
      }
      return [...names];
    })(),
  };
  // Fights that started that evening: all of them for the DM; for players only the ones the DM shared, in the player-safe version
  const fights = all(
    `SELECT * FROM fights WHERE campaign_id = ? AND started_at BETWEEN datetime(?, '-5 minutes') AND datetime(?, '+5 minutes') ${isDM ? "" : "AND shared = 1 AND ended_at IS NOT NULL"} ORDER BY id`,
    campaignId, from, to,
  ).map((f) => summarize(f, !isDM)).filter((f) => f.combatants.length);
  // Journal entries added that evening, as each person is allowed to see them
  const journal = all(
    `SELECT j.id, j.kind, j.title, j.body, j.visibility, j.file_url, j.file_name, j.file_type, j.created_at, c.id AS character_id, c.name AS character_name, c.owner_id, c.status
     FROM character_journal j JOIN characters c ON c.id = j.character_id
     WHERE c.campaign_id = ? AND j.created_at BETWEEN ? AND datetime(?, '+5 minutes') ORDER BY j.id`,
    campaignId, from, to,
  ).filter((j) => {
    const viewer: Viewer = isDM ? "dm" : j.owner_id === userId ? "owner" : "party";
    if (viewer === "party" && j.status !== "approved") return false;
    return visibleTo(viewer).includes(j.visibility);
  }).map((j) => ({ id: j.id, kind: j.kind, title: j.title, body: j.body, visibility: j.visibility, fileUrl: j.file_url, fileName: j.file_name, fileType: j.file_type, createdAt: j.created_at, characterId: j.character_id, characterName: j.character_name }));
  // Treasure handed out or spent: everything for the DM; a player sees only their own characters'
  const loot = all(
    `SELECT l.*, c.name AS character_name, c.owner_id FROM loot_log l JOIN characters c ON c.id = l.character_id
     WHERE l.campaign_id = ? AND l.created_at BETWEEN ? AND datetime(?, '+5 minutes') ORDER BY l.id`,
    campaignId, from, to,
  ).filter((l) => isDM || l.owner_id === userId).map((l) => ({
    id: l.id, kind: l.kind, characterName: l.character_name, coins: { cp: l.cp, sp: l.sp, ep: l.ep, gp: l.gp, pp: l.pp },
    items: parseJSON<{ name: string; qty: number }[]>(l.items, []), note: l.note, createdAt: l.created_at,
  }));
  // The DM's own list of handouts shown that evening (players find theirs in the chat lines and their journals)
  const handouts = isDM
    ? all("SELECT id, title, kind, last_shown_at FROM handouts WHERE campaign_id = ? AND last_shown_at BETWEEN ? AND datetime(?, '+5 minutes') ORDER BY last_shown_at", campaignId, from, to)
        .map((h) => ({ id: h.id, title: h.title, kind: h.kind, shownAt: h.last_shown_at }))
    : undefined;
  return { id: s.firstId, start: s.start, end: s.end, highlights, recap: recapFor(campaignId, s, isDM), fights, chat, journal, loot, handouts };
}

historyRoutes.get("/campaigns/:id/history", (req, res) => {
  const { id, isDM } = campaignAccess(req);
  const list = sessionsOf(id).map((s) => {
    const chat = visibleChat(id, s, req.user!.id, isDM);
    return { s, chat };
  }).filter((x) => isDM || x.chat.length > 0);
  res.json(list.map(({ s, chat }, i) => {
    const recap = recapFor(id, s, isDM);
    const [from, to] = inRange(s);
    const fights = (one(
      `SELECT COUNT(*) AS n FROM fights WHERE campaign_id = ? AND started_at BETWEEN datetime(?, '-5 minutes') AND datetime(?, '+5 minutes') ${isDM ? "" : "AND shared = 1 AND ended_at IS NOT NULL"}`,
      id, from, to,
    )?.n as number) ?? 0;
    return {
      id: s.firstId, number: i + 1, start: s.start, end: s.end, title: recap?.title ?? null,
      messages: chat.length, rolls: chat.filter((m) => m.kind === "roll").length, fights,
      nat20s: chat.filter((m) => m.kind === "roll" && (m.body as Row).crit === "success").length,
    };
  }).reverse());
});

historyRoutes.get("/campaigns/:id/history/:sid", (req, res) => {
  const { id, isDM } = campaignAccess(req);
  const s = findSession(id, num(req.params.sid), req.user!.id, isDM);
  res.json(details(id, s, req.user!.id, isDM));
});

/** The whole evening as a text file to keep, with the same privacy as the page. */
historyRoutes.get("/campaigns/:id/history/:sid/export", (req, res) => {
  const { id, isDM, campaign } = campaignAccess(req);
  const s = findSession(id, num(req.params.sid), req.user!.id, isDM);
  const d = details(id, s, req.user!.id, isDM);
  const out: string[] = [`${campaign.name}: session of ${s.start.slice(0, 10)} (${s.start.slice(11, 16)} to ${s.end.slice(11, 16)} UTC)`];
  if (d.recap) out.push("", `== Recap: ${d.recap.title} ==`, d.recap.playerRecap, ...(d.recap.dmNotes ? ["", "DM notes:", d.recap.dmNotes] : []));
  out.push("", `== Highlights ==`, `${d.highlights.messages} messages, ${d.highlights.rolls} rolls, ${d.highlights.nat20s} natural 20s, ${d.highlights.nat1s} natural 1s. At the table: ${d.highlights.players.join(", ") || "-"}`);
  if (d.fights.length) out.push("", "== Fights ==", ...d.fights.map((f) => summaryText(f, !isDM).replace(/\*\*/g, "")));
  if (d.loot.length) out.push("", "== Treasure ==", ...d.loot.map((l) => `${l.characterName} ${l.kind === "spend" ? "spent" : "got"} ${Object.entries(l.coins).filter(([, n]) => n).map(([k, n]) => `${n} ${k}`).join(", ")}${l.items.length ? ` ${l.items.map((x) => `${x.qty > 1 ? `${x.qty}× ` : ""}${x.name}`).join(", ")}` : ""}${l.note ? ` (${l.note})` : ""}`));
  if (d.journal.length) out.push("", "== Journal entries ==", ...d.journal.map((j) => `[${j.characterName}] ${j.title || "Untitled"}${j.body ? `: ${j.body.replace(/\s+/g, " ").slice(0, 400)}` : ""}`));
  out.push("", "== Chat ==", ...d.chat.map((m) => {
    const b = m.body as Row;
    const what = m.kind === "roll" ? `rolled ${b.label ? `${b.label} ` : ""}${b.expression}: ${b.total}` : m.kind === "share" ? `${b.title ? `${b.title}: ` : ""}${b.text ?? ""}` : String(b.text ?? "");
    return `[${String(m.createdAt).slice(11, 16)}] ${m.name}${m.whisperTo != null ? " (private)" : ""}: ${what}`;
  }));
  res.setHeader("Content-Disposition", `attachment; filename="session-${s.start.slice(0, 10)}.txt"`);
  res.type("text/plain").send(out.join("\n"));
});

/**
 * The DM deletes an evening: its chat and rolls always, and (if ticked) its fights and recap.
 * Treasure and journal entries are kept: they live on the character sheets, and removing them would change players' gold and keepsakes.
 */
historyRoutes.delete("/campaigns/:id/history/:sid", (req, res) => {
  const { id } = campaignAccess(req, true);
  const s = findSession(id, num(req.params.sid), req.user!.id, true);
  const withFights = req.query.fights !== "0", withRecap = req.query.recap !== "0";
  const [from, to] = inRange(s);
  let fights = 0, recaps = 0;
  if (withFights) fights = run(`DELETE FROM fights WHERE campaign_id = ? AND started_at BETWEEN datetime(?, '-5 minutes') AND datetime(?, '+5 minutes')`, id, from, to).changes;
  if (withRecap) recaps = run("DELETE FROM session_recaps WHERE campaign_id = ? AND last_chat_id BETWEEN ? AND ?", id, s.firstId, s.lastId).changes;
  const messages = run("DELETE FROM chat WHERE campaign_id = ? AND id BETWEEN ? AND ?", id, s.firstId, s.lastId).changes;
  // everyone at the table gets a fresh chat panel, so the deleted lines disappear from their screens too
  eachSocket(id, (sock, d) => sock.emit("chatHistory", chatHistoryFor(id, d.user.id, !!d.isDM)));
  notify(id, "history");
  if (fights) notify(id, "fights");
  if (recaps) notify(id, "recaps");
  res.json({ ok: true, messages, fights, recaps });
});
