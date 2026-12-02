// Suspense rolls and break time: moments the DM calls and everyone at the table sees at the same time.
import { Router } from "express";
import { all, one, parseJSON, run } from "../db.ts";
import { requireUser } from "../auth.ts";
import { campaignAccess, HttpError, num } from "../helpers.ts";
import { emitCampaign, postChat } from "../realtime.ts";
import { rollDice, describeRoll, diceList } from "../../shared/dice.ts";
import { ABILITIES, ABILITY_NAMES, SKILLS, derive, normalizeCharacter, type Ability, type RulesVersion } from "../../shared/character.ts";
import { breakState, suspenseState, type SuspensePublic } from "../scene.ts";
import { ambienceState } from "../ambience.ts";
import { playSceneNow } from "./ambience.ts";

export const sceneRoutes = Router();
sceneRoutes.use(requireUser);

const signed = (n: number) => (n >= 0 ? `+${n}` : `${n}`);

/** What a check is called, and the hero's modifier for it, worked out on the server from their sheet. */
export function checkFor(data: unknown, rules: RulesVersion, kind: string, key: string): { name: string; bonus: number } {
  const dv = derive(normalizeCharacter(data as any, rules));
  if (kind === "skill") {
    const sk = SKILLS.find((s) => s.key === key);
    if (!sk) throw new HttpError(400, "Pick a skill from the list");
    return { name: `${sk.name} check`, bonus: dv.skills[sk.key] ?? dv.mods[sk.ability] };
  }
  if (!ABILITIES.includes(key as Ability)) throw new HttpError(400, "Pick an ability from the list");
  const ab = key as Ability;
  if (kind === "save") return { name: `${ABILITY_NAMES[ab]} save`, bonus: dv.saves[ab] };
  if (kind === "ability") return { name: `${ABILITY_NAMES[ab]} check`, bonus: dv.mods[ab] };
  throw new HttpError(400, "Pick a skill, an ability check or a save");
}

const publicOf = (s: any): SuspensePublic => ({ id: s.id, hero: s.hero, label: s.label, ownerUserId: s.ownerUserId, mode: s.mode, status: s.status, total: s.total, natural: s.natural, crit: s.crit, at: s.at, rolledAt: s.rolledAt });

// ---------------- suspense rolls ----------------

/** The DM calls for a roll from one hero. Everyone sees the waiting d20; only that hero's player (or the DM) can roll it. */
sceneRoutes.post("/campaigns/:id/suspense", (req, res) => {
  const { id, campaign } = campaignAccess(req, true);
  const ch = one("SELECT c.id, c.name, c.owner_id, c.data FROM characters c WHERE c.id = ? AND c.campaign_id = ? AND c.status = 'approved'", num(req.body?.characterId), id);
  if (!ch) throw new HttpError(404, "That hero isn't in this party");
  const { name } = checkFor(parseJSON(ch.data, {}), campaign.rules_version, String(req.body?.kind ?? "skill"), String(req.body?.key ?? ""));
  const mode = req.body?.mode === "adv" ? "adv" : req.body?.mode === "dis" ? "dis" : "normal";
  const state = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, characterId: ch.id, hero: String(ch.name), label: name, ownerUserId: ch.owner_id,
    kind: String(req.body?.kind ?? "skill"), key: String(req.body?.key ?? ""), mode, status: "waiting", at: Date.now(),
  };
  run("UPDATE campaigns SET suspense = ? WHERE id = ?", JSON.stringify(state), id);
  emitCampaign(id, "suspense", suspenseState(id));
  res.json({ ok: true });
});

sceneRoutes.delete("/campaigns/:id/suspense", (req, res) => {
  const { id } = campaignAccess(req, true);
  run("UPDATE campaigns SET suspense = '{}' WHERE id = ?", id);
  emitCampaign(id, "suspense", null);
  res.json({ ok: true });
});

/** The called-for hero's player rolls (or types in a real d20); the DM can roll it for them. The server does the maths from the sheet. */
sceneRoutes.post("/campaigns/:id/suspense/roll", (req, res) => {
  const { id, campaign, isDM } = campaignAccess(req);
  const s = parseJSON<any>(one("SELECT suspense FROM campaigns WHERE id = ?", id)?.suspense, {});
  if (!s.id || s.status !== "waiting" || !suspenseState(id)) throw new HttpError(409, "No roll is waiting right now");
  if (!isDM && s.ownerUserId !== req.user!.id) throw new HttpError(403, "This roll is for someone else");
  const ch = one("SELECT data FROM characters WHERE id = ? AND campaign_id = ?", s.characterId, id);
  if (!ch) throw new HttpError(404, "That hero is gone");
  const { name, bonus } = checkFor(parseJSON(ch.data, {}), campaign.rules_version, s.kind, s.key);
  const label = `${s.hero}: ${name}`;
  let body: Record<string, unknown>, total: number, natural: number, crit: "success" | "fail" | undefined;
  if (req.body?.typed != null && req.body.typed !== "") {
    // a real die rolled at the table: only a whole number from 1 to 20 counts
    const n = Number(req.body.typed);
    if (!Number.isInteger(n) || n < 1 || n > 20) throw new HttpError(400, "A d20 shows a whole number from 1 to 20");
    natural = n; total = n + bonus; crit = n === 20 ? "success" : n === 1 ? "fail" : undefined;
    body = { expression: `d20=${n}${bonus ? signed(bonus) : ""}`, label, total, detail: `d20 (${n}) ${signed(bonus)} · real dice`, crit, dice: [] };
  } else {
    const r = rollDice(`${s.mode === "adv" ? "2d20kh1" : s.mode === "dis" ? "2d20kl1" : "1d20"}${bonus >= 0 ? "+" : ""}${bonus}`);
    total = r.total; crit = r.crit;
    natural = diceList(r).find((d) => d.sides === 20 && d.kept !== false)?.value ?? total - bonus;
    body = { expression: r.expression, label: `${label}${s.mode === "adv" ? " (advantage)" : s.mode === "dis" ? " (disadvantage)" : ""}`, total, detail: describeRoll(r), crit, dice: diceList(r) };
  }
  // posted for everyone, like any public roll (this also gives the 3D dice and the natural 20 / 1 flair)
  postChat(id, req.user!.id, "roll", body, null);
  const done = { ...s, status: "rolled", total, natural, crit, rolledAt: Date.now() };
  run("UPDATE campaigns SET suspense = ? WHERE id = ?", JSON.stringify(done), id);
  emitCampaign(id, "suspense", publicOf(done));
  res.json({ ok: true });
});

// ---------------- break time ----------------

/** Start a break: everyone sees a countdown. Optionally switches the music to a calm scene. */
sceneRoutes.post("/campaigns/:id/break", (req, res) => {
  const { id } = campaignAccess(req, true);
  const minutes = Math.max(1, Math.min(60, Math.round(Number(req.body?.minutes) || 10)));
  const message = String(req.body?.message ?? "").trim().slice(0, 120);
  const now = Date.now();
  run("UPDATE campaigns SET break_state = ? WHERE id = ?", JSON.stringify({ until: now + minutes * 60_000, startedAt: now, message }), id);
  emitCampaign(id, "break", breakState(id));
  postChat(id, null, "text", { text: `☕ Break time! Back in ${minutes} minute${minutes === 1 ? "" : "s"}.${message ? ` ${message}` : ""}` });
  let music = false;
  if (req.body?.music) music = playSceneNow(id, "tavern") || playSceneNow(id, "calm");
  res.json({ ok: true, minutes, music });
});

sceneRoutes.post("/campaigns/:id/break/extend", (req, res) => {
  const { id } = campaignAccess(req, true);
  const b = parseJSON<any>(one("SELECT break_state FROM campaigns WHERE id = ?", id)?.break_state, {});
  if (!b.until) throw new HttpError(409, "There's no break to extend");
  const minutes = Math.max(1, Math.min(30, Math.round(Number(req.body?.minutes) || 5)));
  b.until = Math.max(b.until, Date.now()) + minutes * 60_000;
  run("UPDATE campaigns SET break_state = ? WHERE id = ?", JSON.stringify(b), id);
  emitCampaign(id, "break", breakState(id));
  res.json({ ok: true });
});

sceneRoutes.delete("/campaigns/:id/break", (req, res) => {
  const { id } = campaignAccess(req, true);
  const was = breakState(id);
  run("UPDATE campaigns SET break_state = '{}' WHERE id = ?", id);
  emitCampaign(id, "break", null);
  if (was) postChat(id, null, "text", { text: "🎲 Break's over. Back to the table!" });
  res.json({ ok: true });
});


// ---------------- scene cards ----------------

const cleanMusic = (m: unknown) => { const s = String(m ?? "keep").trim().toLowerCase().replace(/[^a-z0-9 '-]/g, "").slice(0, 30); return s || "keep"; };

/** Put the card on everyone's screen, switch the music if asked, and note it in chat. Returns whether new music started. */
function showCard(campaignId: number, title: string, subtitle: string, music: string): { music: boolean | null } {
  let started: boolean | null = null;
  if (music === "stop") { run("UPDATE campaigns SET ambience = '{}' WHERE id = ?", campaignId); emitCampaign(campaignId, "ambience", ambienceState(campaignId)); started = false; }
  else if (music !== "keep") started = playSceneNow(campaignId, music);
  emitCampaign(campaignId, "scene", { id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, title, subtitle });
  postChat(campaignId, null, "text", { text: `🎬 ${title}${subtitle ? `\n${subtitle}` : ""}` });
  return { music: started };
}

const cardOut = (c: any) => ({ id: c.id, title: c.title, subtitle: c.subtitle, music: c.music, lastShownAt: c.last_shown_at });

/** The DM's prepared scene cards. Players never get this list, only a card at the moment it is shown. */
sceneRoutes.get("/campaigns/:id/scene-cards", (req, res) => {
  const { id } = campaignAccess(req, true);
  res.json(all("SELECT * FROM scene_cards WHERE campaign_id = ? ORDER BY id DESC LIMIT 100", id).map(cardOut));
});

sceneRoutes.post("/campaigns/:id/scene-cards", (req, res) => {
  const { id } = campaignAccess(req, true);
  const title = String(req.body?.title ?? "").trim().slice(0, 80);
  if (!title) throw new HttpError(400, "Give the scene a title");
  if ((one("SELECT COUNT(*) AS n FROM scene_cards WHERE campaign_id = ?", id)!.n as number) >= 100) throw new HttpError(400, "That's a lot of scene cards. Delete some old ones first.");
  const r = run("INSERT INTO scene_cards (campaign_id, title, subtitle, music) VALUES (?,?,?,?)", id, title, String(req.body?.subtitle ?? "").trim().slice(0, 160), cleanMusic(req.body?.music));
  res.json({ id: Number(r.lastInsertRowid) });
});

sceneRoutes.delete("/campaigns/:id/scene-cards/:sid", (req, res) => {
  const { id } = campaignAccess(req, true);
  run("DELETE FROM scene_cards WHERE id = ? AND campaign_id = ?", num(req.params.sid), id);
  res.json({ ok: true });
});

sceneRoutes.post("/campaigns/:id/scene-cards/:sid/show", (req, res) => {
  const { id } = campaignAccess(req, true);
  const c = one("SELECT * FROM scene_cards WHERE id = ? AND campaign_id = ?", num(req.params.sid), id);
  if (!c) throw new HttpError(404, "Scene card not found");
  const out = showCard(id, c.title, c.subtitle, c.music);
  run("UPDATE scene_cards SET last_shown_at = datetime('now') WHERE id = ?", c.id);
  res.json(out);
});

/** Show a card right now without saving it. */
sceneRoutes.post("/campaigns/:id/scene-cards/show", (req, res) => {
  const { id } = campaignAccess(req, true);
  const title = String(req.body?.title ?? "").trim().slice(0, 80);
  if (!title) throw new HttpError(400, "Give the scene a title");
  res.json(showCard(id, title, String(req.body?.subtitle ?? "").trim().slice(0, 160), cleanMusic(req.body?.music)));
});
