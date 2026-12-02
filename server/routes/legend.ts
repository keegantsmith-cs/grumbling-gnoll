// Hero legend: one character's lifetime numbers (see server/legend.ts for exactly what goes in and why it is safe for the party to read).
import { Router } from "express";
import { one } from "../db.ts";
import { campaignRole, requireUser } from "../auth.ts";
import { HttpError, num } from "../helpers.ts";
import { legendFor } from "../legend.ts";

export const legendRoutes = Router();
legendRoutes.use(requireUser);

legendRoutes.get("/characters/:id/legend", (req, res) => {
  const c = one("SELECT id, name, owner_id, campaign_id, status FROM characters WHERE id = ?", num(req.params.id));
  const role = c?.campaign_id ? campaignRole(c.campaign_id, req.user!.id) : undefined;
  // Only approved heroes in a campaign, and only for people at that table
  if (!c || !c.campaign_id || c.status !== "approved" || !role) throw new HttpError(404, "Character not found");
  res.json(legendFor(c, c.owner_id === req.user!.id || role === "dm"));
});
