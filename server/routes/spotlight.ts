// The spotlight (DM only): who's gone quiet, where their hero is standing, and ideas to bring them in.
import { Router } from "express";
import { one } from "../db.ts";
import { requireUser } from "../auth.ts";
import { campaignAccess, HttpError, num } from "../helpers.ts";
import { postChat } from "../realtime.ts";
import { aiEnabled, spotlightIdea } from "../ai.ts";
import { ideaFacts, quietPlayers } from "../spotlight.ts";
import { SKILLS } from "../../shared/character.ts";

export const spotlightRoutes = Router();
spotlightRoutes.use(requireUser);

spotlightRoutes.get("/campaigns/:id/spotlight", (req, res) => {
  const { id } = campaignAccess(req, true);
  res.json({ players: quietPlayers(id), aiEnabled: aiEnabled() });
});

/** Ask the AI for one idea for this hero in this spot. The answer goes only to the DM who asked. */
spotlightRoutes.post("/campaigns/:id/spotlight/idea", async (req, res) => {
  const { id } = campaignAccess(req, true);
  if (!aiEnabled()) throw new HttpError(400, "AI isn't set up on this server yet");
  const { facts } = (() => { try { return ideaFacts(id, num(req.body?.characterId)); } catch (e) { throw new HttpError(404, (e as Error).message); } })();
  const idea = await spotlightIdea(id, req.user!.id, facts);
  const want = idea.roll.skill.trim().toLowerCase().replace(/[^a-z ]/g, "");
  const skill = SKILLS.find((s) => s.name.toLowerCase() === want || s.key === want.replace(/ /g, "_"));
  res.json({ ...idea, skillKey: skill?.key ?? null, skillName: skill?.name ?? idea.roll.skill });
});

/** Send a prompt the DM has read and edited: whispered to that hero's player, or said to the whole table as the DM. */
spotlightRoutes.post("/campaigns/:id/spotlight/send", (req, res) => {
  const { id, campaign } = campaignAccess(req, true);
  const text = String(req.body?.text ?? "").trim().slice(0, 1000);
  if (!text) throw new HttpError(400, "Write something to send");
  const ch = one("SELECT c.owner_id, u.display_name FROM characters c JOIN users u ON u.id = c.owner_id WHERE c.id = ? AND c.campaign_id = ? AND c.status = 'approved'", num(req.body?.characterId), id);
  if (!ch) throw new HttpError(404, "That hero isn't in this party");
  if (req.body?.to === "table") postChat(id, campaign.dm_user_id, "text", { text });
  else postChat(id, campaign.dm_user_id, "text", { text, toName: ch.display_name }, ch.owner_id);
  res.json({ ok: true });
});
