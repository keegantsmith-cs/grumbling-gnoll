// Table-wide moments everyone sees at once: a suspense roll the DM has called for, and break time.
import { one, parseJSON } from "./db.ts";

export interface SuspensePublic {
  id: string; hero: string; label: string; ownerUserId: number; mode: "normal" | "adv" | "dis";
  status: "waiting" | "rolled"; total?: number; natural?: number; crit?: "success" | "fail"; at: number; rolledAt?: number;
}

/** The roll the DM called for, if it is still waiting (up to 15 minutes) or was rolled in the last few seconds. Nothing about the DM or the DC. */
export function suspenseState(campaignId: number): SuspensePublic | null {
  const s = parseJSON<Partial<SuspensePublic>>(one("SELECT suspense FROM campaigns WHERE id = ?", campaignId)?.suspense, {});
  if (!s.id || !s.hero) return null;
  const now = Date.now();
  if (s.status === "waiting" && now - (s.at ?? 0) > 15 * 60_000) return null;
  if (s.status === "rolled" && now - (s.rolledAt ?? 0) > 15_000) return null;
  return s as SuspensePublic;
}

export interface BreakPublic { until: number; startedAt: number; message: string; serverNow: number }

/** The break in progress (a few seconds of "time's up" grace are kept so late joiners see the end too). */
export function breakState(campaignId: number): BreakPublic | null {
  const b = parseJSON<Partial<BreakPublic>>(one("SELECT break_state FROM campaigns WHERE id = ?", campaignId)?.break_state, {});
  if (!b.until || b.until + 10_000 < Date.now()) return null;
  return { until: b.until, startedAt: b.startedAt ?? b.until, message: String(b.message ?? ""), serverNow: Date.now() };
}
