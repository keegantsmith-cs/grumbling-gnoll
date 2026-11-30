// Ambience: what music is playing for the whole table right now.
// Players only ever get the scene name, the file address and the volume. Track names and the DM's library stay with the DM.
import { one, parseJSON } from "./db.ts";

export interface AmbienceState {
  playing: boolean;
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
  const c = one("SELECT ambience FROM campaigns WHERE id = ?", campaignId);
  const a = parseJSON<{ trackId?: number; scene?: string; startedAt?: number }>(c?.ambience, {});
  if (!a.trackId) return { playing: false };
  const t = one("SELECT id, file_url, volume, scene FROM audio_tracks WHERE id = ? AND campaign_id = ? AND kind = 'music'", a.trackId, campaignId);
  if (!t) return { playing: false };
  return { playing: true, trackId: t.id, scene: a.scene || t.scene || "", url: t.file_url, volume: t.volume, elapsedMs: Math.max(0, Date.now() - (a.startedAt ?? Date.now())), startedAt: a.startedAt };
}
