// The DM's session dashboard: tonight's plan, the party's health, upcoming encounters, recent journal entries and NPC names on one screen.
// Everything here is for the DM only.
import { stripMarkdown } from "../../shared/plaintext.ts";
import { Router } from "express";
import { all, one, parseJSON, run } from "../db.ts";
import { requireUser } from "../auth.ts";
import { campaignAccess, HttpError } from "../helpers.ts";
import { derive, normalizeCharacter, classSummary, type RulesVersion } from "../../shared/character.ts";
import { totalGp, type Coins } from "../../shared/loot.ts";

export const dashboardRoutes = Router();
dashboardRoutes.use(requireUser);

const clip = (s: unknown, n: number) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);
/** For longer written text (notes, journal): drops the ** and # marks before shortening. */
const clipText = (s: unknown, n: number) => stripMarkdown(s).slice(0, n);

dashboardRoutes.get("/campaigns/:id/dashboard", (req, res) => {
  const { id, campaign } = campaignAccess(req, true);
  const rules = campaign.rules_version as RulesVersion;
  const activeMap = campaign.active_map_id as number | null;

  const party = all("SELECT c.id, c.name, c.data, u.display_name AS player, c.owner_id AS ownerId FROM characters c JOIN users u ON u.id = c.owner_id WHERE c.campaign_id = ? AND c.status = 'approved' ORDER BY c.name", id).map((c) => {
    const d = normalizeCharacter(parseJSON(c.data, {}), rules);
    const dv = derive(d);
    const token = activeMap ? one("SELECT conditions, concentrating FROM tokens WHERE character_id = ? AND map_id = ? LIMIT 1", c.id, activeMap) : undefined;
    return {
      id: c.id, name: c.name, player: c.player, ownerId: c.ownerId, summary: `Level ${dv.level} ${d.species} ${classSummary(d)}`.trim(),
      hp: d.hp.current, maxHp: dv.maxHp, tempHp: d.hp.temp, ac: dv.ac, passivePerception: dv.passivePerception,
      conditions: String(token?.conditions ?? "").split(",").map((s) => s.trim()).filter(Boolean),
      concentrating: String(token?.concentrating ?? ""), inspiration: !!d.inspiration, deathSaves: d.hp.current <= 0 ? d.deathSaves : null,
      gold: totalGp(d.currency as Coins),
    };
  });

  const saved = all("SELECT id, name, monsters, notes FROM encounters WHERE campaign_id = ? ORDER BY id DESC LIMIT 12", id).map((e) => ({
    id: e.id, name: e.name, notes: clipText(e.notes, 200),
    monsters: parseJSON<{ name: string; count?: number }[]>(e.monsters, []).map((m) => `${m.count ?? 1}× ${m.name}`).join(", "),
  }));
  const mapRow = activeMap ? one("SELECT name, enrichment FROM maps WHERE id = ?", activeMap) : undefined;
  const mapIdeas = (parseJSON<any>(mapRow?.enrichment, {}).encounters ?? []).slice(0, 8).map((e: any) => ({
    name: clip(e.name, 80), area: clip(e.area_label, 30), tactics: clipText(e.tactics, 200),
    monsters: (e.monsters ?? []).map((m: any) => `${m.count ?? 1}× ${m.name}`).join(", "),
  }));

  const journal = all(
    `SELECT j.id, j.title, j.kind, j.visibility, j.body, j.created_at, c.id AS character_id, c.name AS character_name
     FROM character_journal j JOIN characters c ON c.id = j.character_id WHERE c.campaign_id = ? ORDER BY j.id DESC LIMIT 8`, id,
  ).map((j) => ({ id: j.id, title: j.title || "Untitled", kind: j.kind, visibility: j.visibility, preview: clipText(j.body, 140), createdAt: j.created_at, characterId: j.character_id, characterName: j.character_name }));

  const npcs = all("SELECT id, name, data, player_visible FROM compendium WHERE campaign_id = ? AND kind = 'npc' ORDER BY name LIMIT 60", id).map((n) => {
    const data = parseJSON<Record<string, any>>(n.data, {});
    // a short line to jog the memory: the first line of the description, never the stat block
    const first = String(data.markdown ?? data.description ?? "").split("\n").map((l) => l.replace(/^[#*\s>-]+/, "").trim()).find((l) => l.length > 3) ?? "";
    return { id: n.id, name: n.name, blurb: clipText(first, 90), playersCanSee: !!n.player_visible };
  });

  const loot = all("SELECT l.batch, l.created_at, l.note, c.name AS character_name, l.kind, l.gp, l.pp, l.sp, l.cp, l.ep, l.items FROM loot_log l JOIN characters c ON c.id = l.character_id WHERE l.campaign_id = ? AND l.kind = 'award' ORDER BY l.id DESC LIMIT 6", id)
    .map((l) => ({ batch: l.batch, createdAt: l.created_at, characterName: l.character_name, note: l.note, gp: totalGp({ pp: l.pp, gp: l.gp, ep: l.ep, sp: l.sp, cp: l.cp }), items: parseJSON<{ name: string; qty: number }[]>(l.items, []).map((i) => i.name) }));

  const fight = one("SELECT id FROM fights WHERE campaign_id = ? AND ended_at IS NULL ORDER BY id DESC LIMIT 1", id);
  res.json({
    plan: campaign.session_plan ?? "", notes: campaign.dm_notes ?? "", nextSessionAt: campaign.next_session_at, sessionNote: campaign.session_note ?? "",
    mapName: mapRow?.name ?? null, inFight: !!fight, party, encounters: { saved, mapIdeas }, journal, npcs, loot,
  });
});

dashboardRoutes.put("/campaigns/:id/plan", (req, res) => {
  const { id } = campaignAccess(req, true);
  if (typeof req.body?.plan !== "string") throw new HttpError(400, "Expected the plan text");
  run("UPDATE campaigns SET session_plan = ? WHERE id = ?", req.body.plan.slice(0, 50000), id);
  res.json({ ok: true });
});
