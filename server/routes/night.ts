// End of the night: the DM previews the awards, picks which to show, and rings the bell. Everyone at the table gets the card.
import { Router } from "express";
import { one, run } from "../db.ts";
import { requireUser } from "../auth.ts";
import { campaignAccess } from "../helpers.ts";
import { buildNight, nightStart, personalLines, type NightCard } from "../night.ts";
import { eachSocket, postChat } from "../realtime.ts";

export const nightRoutes = Router();
nightRoutes.use(requireUser);

nightRoutes.get("/campaigns/:id/night/preview", (req, res) => {
  const { id } = campaignAccess(req, true);
  res.json(buildNight(id));
});

nightRoutes.post("/campaigns/:id/night/end", (req, res) => {
  const { id, campaign } = campaignAccess(req, true);
  const full = buildNight(id);
  // The DM may leave awards out; the server only ever shows awards it worked out itself
  const keep = Array.isArray(req.body?.awards) ? new Set(req.body.awards.map(String)) : null;
  const card: NightCard = { ...full, awards: keep ? full.awards.filter((a) => keep.has(a.key)) : full.awards, endedAt: new Date().toISOString() };
  const since = nightStart(id);
  run("INSERT INTO nights (campaign_id, started_at, card) VALUES (?,?,?)", id, since, JSON.stringify(card));
  eachSocket(id, (s, d) => s.emit("night", { ...card, campaignName: campaign.name, you: d.isDM || d.tv ? [] : personalLines(id, d.user.id, since) }));
  const lines = card.awards.map((a) => `${a.icon} ${a.title}: ${a.names.join(" & ")} (${a.detail})`);
  postChat(id, null, "text", { text: `🍻 Last orders! ${card.fights ? `${card.fights} fight${card.fights === 1 ? "" : "s"}, ${card.rounds} round${card.rounds === 1 ? "" : "s"}. ` : ""}Thanks for a good night.${lines.length ? `\n${lines.join("\n")}` : ""}` });
  res.json({ ok: true, shown: card.awards.length, night: one("SELECT MAX(id) AS n FROM nights")?.n });
});
