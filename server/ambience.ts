// Ambience: what music is playing for the whole table right now.
// Players only ever get the scene name, the file address and the volume. Track names and the DM's library stay with the DM.
import { one, parseJSON } from "./db.ts";

export type AmbienceMode = "repeat" | "scene" | "once";
export const AMBIENCE_MODES: AmbienceMode[] = ["repeat", "scene", "once"];

export interface AmbienceState {
  playing: boolean;
  /** What happens when the song ends: play it again, play another song from the same scene, or go quiet */
  mode: AmbienceMode;
  campaignId: number;
  trackId?: number;
  scene?: string;
  url?: string;
  volume?: number;
  /** How far into the song everyone already is, so someone who joins late starts in the right place. */
  elapsedMs?: number;
  /** Changes each time a song is (re)started, so a browser can tell "same song, new volume" from "play it again". */
  startedAt?: number;
}

export function ambienceState(campaignId: number): AmbienceState {
  const c = one("SELECT ambience, ambience_mode FROM campaigns WHERE id = ?", campaignId);
  const mode: AmbienceMode = AMBIENCE_MODES.includes(c?.ambience_mode) ? c!.ambience_mode : "repeat";
  const a = parseJSON<{ trackId?: number; scene?: string; startedAt?: number }>(c?.ambience, {});
  if (!a.trackId) return { playing: false, mode, campaignId };
  const t = one("SELECT id, file_url, volume, scene FROM audio_tracks WHERE id = ? AND campaign_id = ? AND kind = 'music'", a.trackId, campaignId);
  if (!t) return { playing: false, mode, campaignId };
  return { playing: true, mode, campaignId, trackId: t.id, scene: a.scene || t.scene || "", url: t.file_url, volume: t.volume, elapsedMs: Math.max(0, Date.now() - (a.startedAt ?? Date.now())), startedAt: a.startedAt };
}
