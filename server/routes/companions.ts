// AI companions: the DM attaches a talking weapon, familiar or spirit to one hero, and that hero's player chats with it.
// Who sees what:
//   - the DM: every companion, its personality (persona) and every conversation, and can speak as the companion;
//   - the hero's player: their own companions (name, icon, intro) and their own conversation, never the persona;
//   - everyone else: nothing (not even that the companion exists).
import { Router } from "express";
import { all, one, parseJSON, run, type Row } from "../db.ts";
import { requireUser } from "../auth.ts";
import { campaignAccess, HttpError, num } from "../helpers.ts";
import { eachSocket } from "../realtime.ts";
import { aiEnabled, companionReply } from "../ai.ts";
import { classSummary, derive, normalizeCharacter, type RulesVersion } from "../../shared/character.ts";

export const companionRoutes = Router();
companionRoutes.use(requireUser);

const MAX_PER_10_MIN = 20;

const out = (c: Row, isDM: boolean) => ({
  id: c.id, characterId: c.character_id, characterName: c.character_name, playerName: c.player_name, name: c.name, icon: c.icon, intro: c.intro,
  enabled: !!c.enabled, persona: isDM ? c.persona : undefined,
});
const SELECT = `SELECT co.*, ch.name AS character_name, ch.owner_id, u.display_name AS player_name FROM companions co
  JOIN characters ch ON ch.id = co.character_id JOIN users u ON u.id = ch.owner_id`;

/** The companion, and whether this person is the campaign's DM or the hero's player. Anyone else gets "not found". */
function access(companionId: number, userId: number) {
  const c = one(`${SELECT} WHERE co.id = ?`, companionId);
  if (!c) throw new HttpError(404, "Not found");
  const dm = one("SELECT dm_user_id FROM campaigns WHERE id = ?", c.campaign_id)?.dm_user_id === userId;
  const owner = c.owner_id === userId;
  if (!dm && !owner) throw new HttpError(404, "Not found");
  return { c, isDM: dm };
}

/** Tell the DM and the hero's player (only them) that the conversation changed. */
function ping(c: Row) {
  eachSocket(c.campaign_id, (s, d) => { if (d.isDM || d.user.id === c.owner_id) s.emit("changed", "companions"); });
}

const cleanIcon = (s: unknown) => String(s ?? "").trim().slice(0, 4) || "🗡️";

// The DM sees every companion; a player sees only the ones bonded to their own heroes.
companionRoutes.get("/campaigns/:id/companions", (req, res) => {
  const { id, isDM } = campaignAccess(req);
  const rows = isDM
    ? all(`${SELECT} WHERE co.campaign_id = ? ORDER BY co.name`, id)
    : all(`${SELECT} WHERE co.campaign_id = ? AND ch.owner_id = ? AND co.enabled = 1 ORDER BY co.name`, id, req.user!.id);
  res.json(rows.map((c) => out(c, isDM)));
});

companionRoutes.post("/campaigns/:id/companions", (req, res) => {
  const { id } = campaignAccess(req, true);
  const b = req.body ?? {};
  const ch = one("SELECT id FROM characters WHERE id = ? AND campaign_id = ?", num(b.characterId), id);
  if (!ch) throw new HttpError(400, "Pick a hero in this campaign");
  const name = String(b.name ?? "").trim().slice(0, 60);
  if (!name) throw new HttpError(400, "Give the companion a name");
  const r = run("INSERT INTO companions (campaign_id, character_id, name, icon, intro, persona) VALUES (?,?,?,?,?,?)",
    id, ch.id, name, cleanIcon(b.icon), String(b.intro ?? "").slice(0, 2000), String(b.persona ?? "").slice(0, 8000));
  const c = one(`${SELECT} WHERE co.id = ?`, r.lastInsertRowid)!;
  ping(c);
  res.json(out(c, true));
});

companionRoutes.patch("/companions/:cid", (req, res) => {
  const { c, isDM } = access(num(req.params.cid), req.user!.id);
  if (!isDM) throw new HttpError(403, "Only the DM can change a companion");
  const b = req.body ?? {};
  if (typeof b.name === "string" && b.name.trim()) run("UPDATE companions SET name = ? WHERE id = ?", b.name.trim().slice(0, 60), c.id);
  if (b.icon !== undefined) run("UPDATE companions SET icon = ? WHERE id = ?", cleanIcon(b.icon), c.id);
  if (typeof b.intro === "string") run("UPDATE companions SET intro = ? WHERE id = ?", b.intro.slice(0, 2000), c.id);
  if (typeof b.persona === "string") run("UPDATE companions SET persona = ? WHERE id = ?", b.persona.slice(0, 8000), c.id);
  if (b.enabled !== undefined) run("UPDATE companions SET enabled = ? WHERE id = ?", b.enabled ? 1 : 0, c.id);
  ping(c);
  res.json({ ok: true });
});

companionRoutes.delete("/companions/:cid", (req, res) => {
  const { c, isDM } = access(num(req.params.cid), req.user!.id);
  if (!isDM) throw new HttpError(403, "Only the DM can remove a companion");
  run("DELETE FROM companions WHERE id = ?", c.id);
  ping(c);
  res.json({ ok: true });
});

companionRoutes.get("/companions/:cid/messages", (req, res) => {
  const { c, isDM } = access(num(req.params.cid), req.user!.id);
  if (!isDM && !c.enabled) throw new HttpError(404, "Not found");
  const rows = all("SELECT id, role, text, created_at FROM companion_messages WHERE companion_id = ? ORDER BY id DESC LIMIT 200", c.id).reverse();
  // the player sees the DM's lines as the companion's own; the DM sees which ones they wrote
  res.json(rows.map((m) => ({ id: m.id, role: isDM ? m.role : m.role === "dm" ? "companion" : m.role, text: m.text, createdAt: m.created_at })));
});

/** The hero's player says something; the companion (the AI) answers in character. */
companionRoutes.post("/companions/:cid/messages", async (req, res) => {
  const { c, isDM } = access(num(req.params.cid), req.user!.id);
  const text = String(req.body?.text ?? "").trim().slice(0, 1000);
  if (!text) throw new HttpError(400, "Say something first");
  // The DM can step in and answer as the companion themself (no AI)
  if (isDM && req.body?.asCompanion) {
    run("INSERT INTO companion_messages (companion_id, role, user_id, text) VALUES (?, 'dm', ?, ?)", c.id, req.user!.id, text);
    ping(c);
    return res.json({ ok: true });
  }
  if (isDM) throw new HttpError(400, "Only the hero's player talks to the companion. Tick \"Answer as the companion\" to speak for it.");
  if (!c.enabled) throw new HttpError(404, "Not found");
  const recent = one("SELECT COUNT(*) AS n FROM companion_messages WHERE companion_id = ? AND role = 'player' AND created_at >= datetime('now', '-10 minutes')", c.id)!.n as number;
  if (recent >= MAX_PER_10_MIN) throw new HttpError(429, `${c.name} needs a moment. Try again in a few minutes.`);
  run("INSERT INTO companion_messages (companion_id, role, user_id, text) VALUES (?, 'player', ?, ?)", c.id, req.user!.id, text);
  ping(c);
  if (!aiEnabled()) {
    run("INSERT INTO companion_messages (companion_id, role, text) VALUES (?, 'companion', ?)", c.id, `(${c.name} is silent. The AI isn't set up on this server yet, but the DM can answer for it.)`);
    ping(c);
    return res.json({ ok: true });
  }
  // What the companion knows about its hero: the basics on the sheet, nothing the DM keeps private
  const ch = one("SELECT c.data, ca.rules_version FROM characters c JOIN campaigns ca ON ca.id = c.campaign_id WHERE c.id = ?", c.character_id)!;
  const d = normalizeCharacter(parseJSON(ch.data, {}), ch.rules_version as RulesVersion);
  const dv = derive(d);
  const hero = [
    `${d.name}: level ${dv.level} ${d.species} ${classSummary(d)}${d.background ? `, ${d.background} background` : ""}${d.alignment ? `, ${d.alignment}` : ""}.`,
    d.personality?.trim() && `Personality: ${d.personality.trim().slice(0, 600)}`,
    d.backstory?.trim() && `Backstory: ${d.backstory.trim().slice(0, 800)}`,
    `Right now: ${d.hp.current}/${dv.maxHp} hit points.`,
  ].filter(Boolean).join("\n");
  const history = all("SELECT role, text FROM companion_messages WHERE companion_id = ? ORDER BY id DESC LIMIT 20", c.id).reverse()
    .map((m) => ({ role: (m.role === "player" ? "player" : "companion") as "player" | "companion", text: String(m.text) }));
  try {
    const notes = all("SELECT text FROM companion_notes WHERE companion_id = ? ORDER BY id", c.id).map((n) => String(n.text));
    const reply = await companionReply({ campaignId: c.campaign_id, userId: req.user!.id, rulesVersion: ch.rules_version, name: c.name, persona: c.persona, hero, history, notes });
    run("INSERT INTO companion_messages (companion_id, role, text) VALUES (?, 'companion', ?)", c.id, reply.slice(0, 4000));
    ping(c);
    res.json({ ok: true });
  } catch (e) {
    ping(c);
    throw e;
  }
});

companionRoutes.delete("/companions/:cid/messages", (req, res) => {
  const { c, isDM } = access(num(req.params.cid), req.user!.id);
  if (!isDM) throw new HttpError(403, "Only the DM can clear the conversation");
  run("DELETE FROM companion_messages WHERE companion_id = ?", c.id);
  ping(c);
  res.json({ ok: true });
});

// ---------- Context notes: more about the companion, added by the DM over time (DM-only; the AI reads them) ----------

const MAX_NOTES = 60;
const noteOut = (n: Row) => ({ id: n.id, text: n.text, createdAt: n.created_at, updatedAt: n.updated_at });
/** a note and its companion, for the DM only (anyone else: not found) */
function noteAccess(noteId: number, userId: number) {
  const n = one("SELECT * FROM companion_notes WHERE id = ?", noteId);
  if (!n) throw new HttpError(404, "Not found");
  const { c, isDM } = access(n.companion_id, userId);
  if (!isDM) throw new HttpError(404, "Not found");
  return { n, c };
}

companionRoutes.get("/companions/:cid/notes", (req, res) => {
  const { c, isDM } = access(num(req.params.cid), req.user!.id);
  if (!isDM) throw new HttpError(404, "Not found");
  res.json(all("SELECT * FROM companion_notes WHERE companion_id = ? ORDER BY id", c.id).map(noteOut));
});

companionRoutes.post("/companions/:cid/notes", (req, res) => {
  const { c, isDM } = access(num(req.params.cid), req.user!.id);
  if (!isDM) throw new HttpError(404, "Not found");
  const text = String(req.body?.text ?? "").trim().slice(0, 2000);
  if (!text) throw new HttpError(400, "Write something first");
  if ((one("SELECT COUNT(*) AS n FROM companion_notes WHERE companion_id = ?", c.id)!.n as number) >= MAX_NOTES) throw new HttpError(400, `That's the most notes one companion can have (${MAX_NOTES}). Combine a few, or move the lasting ones into its personality.`);
  const r = run("INSERT INTO companion_notes (companion_id, text) VALUES (?, ?)", c.id, text);
  res.json(noteOut(one("SELECT * FROM companion_notes WHERE id = ?", r.lastInsertRowid)!));
});

companionRoutes.patch("/companion-notes/:nid", (req, res) => {
  const { n } = noteAccess(num(req.params.nid), req.user!.id);
  const text = String(req.body?.text ?? "").trim().slice(0, 2000);
  if (!text) throw new HttpError(400, "Write something first");
  run("UPDATE companion_notes SET text = ?, updated_at = datetime('now') WHERE id = ?", text, n.id);
  res.json({ ok: true });
});

companionRoutes.delete("/companion-notes/:nid", (req, res) => {
  const { n } = noteAccess(num(req.params.nid), req.user!.id);
  run("DELETE FROM companion_notes WHERE id = ?", n.id);
  res.json({ ok: true });
});
