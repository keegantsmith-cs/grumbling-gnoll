// Ambience: the DM uploads their own music and sound effects, and plays scenes for everyone at the table.
import { Router } from "express";
import multer from "multer";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { all, one, run, UPLOAD_DIR } from "../db.ts";
import { requireUser } from "../auth.ts";
import { campaignAccess, campaignAccessById, HttpError, num } from "../helpers.ts";
import { AMBIENCE_MODES, ambienceState, type AmbienceMode } from "../ambience.ts";
import { emitCampaign } from "../realtime.ts";

export const ambienceRoutes = Router();
ambienceRoutes.use(requireUser);

const TYPES: Record<string, string> = {
  "audio/mpeg": ".mp3", "audio/mp3": ".mp3", "audio/ogg": ".ogg", "application/ogg": ".ogg", "audio/wav": ".wav", "audio/x-wav": ".wav", "audio/wave": ".wav",
  "audio/mp4": ".m4a", "audio/x-m4a": ".m4a", "audio/aac": ".aac", "audio/webm": ".webm", "audio/flac": ".flac", "audio/x-flac": ".flac",
};
const EXTS = new Set([".mp3", ".ogg", ".oga", ".wav", ".m4a", ".aac", ".webm", ".flac"]);
const upload = multer({
  storage: multer.diskStorage({
    destination: UPLOAD_DIR,
    filename: (_q, f, cb) => {
      const ext = TYPES[f.mimetype] ?? path.extname(f.originalname).toLowerCase();
      cb(null, crypto.randomBytes(12).toString("hex") + (EXTS.has(ext) ? ext : ".mp3"));
    },
  }),
  limits: { fileSize: 30 * 1024 * 1024 },
  // Audio files only (some browsers don't say what a file is, so the ending of its name counts too)
  fileFilter: (_q, f, cb) => cb(null, !!TYPES[f.mimetype] || EXTS.has(path.extname(f.originalname).toLowerCase())),
});

export const SCENES = ["tavern", "town", "wilderness", "dungeon", "mystery", "battle", "boss", "calm"] as const;
const cleanScene = (s: unknown) => String(s ?? "").trim().toLowerCase().replace(/[^a-z0-9 '-]/g, "").slice(0, 30);
const clampVol = (v: unknown, fallback = 80) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.max(0, Math.min(100, n)) : fallback; };

const trackOut = (t: any) => ({ id: t.id, name: t.name, kind: t.kind, scene: t.scene, url: t.file_url, volume: t.volume });

/** The DM gets the whole library; players get only what is playing right now. */
ambienceRoutes.get("/campaigns/:id/ambience", (req, res) => {
  const { id, isDM } = campaignAccess(req);
  const now = ambienceState(id);
  if (!isDM) return res.json({ now });
  res.json({ now, scenes: SCENES, tracks: all("SELECT * FROM audio_tracks WHERE campaign_id = ? ORDER BY kind, scene, name", id).map(trackOut) });
});

ambienceRoutes.post("/campaigns/:id/ambience/tracks", upload.single("file"), (req, res) => {
  const { id } = campaignAccess(req, true);
  const f = req.file;
  if (!f) throw new HttpError(400, "Pick an audio file (mp3, ogg, wav, m4a or flac, up to 30 MB)");
  const drop = () => fs.unlink(f.path, () => {});
  if ((one("SELECT COUNT(*) AS n FROM audio_tracks WHERE campaign_id = ?", id)!.n as number) >= 60) { drop(); throw new HttpError(400, "That's a lot of audio. Delete some you don't use first."); }
  const kind = req.body?.kind === "sfx" ? "sfx" : "music";
  const name = String(req.body?.name ?? "").trim().slice(0, 80) || f.originalname.replace(/\.[^.]+$/, "").slice(0, 80) || "Untitled";
  const r = run("INSERT INTO audio_tracks (campaign_id, name, kind, scene, file_url, volume) VALUES (?,?,?,?,?,?)", id, name, kind, kind === "music" ? cleanScene(req.body?.scene) : "", `/uploads/${f.filename}`, clampVol(req.body?.volume));
  res.json({ id: Number(r.lastInsertRowid) });
});

function loadTrack(req: any, id: number) {
  const t = one("SELECT * FROM audio_tracks WHERE id = ? AND campaign_id = ?", num(req.params.tid ?? req.body?.trackId), id);
  if (!t) throw new HttpError(404, "Track not found");
  return t;
}

ambienceRoutes.patch("/campaigns/:id/ambience/tracks/:tid", (req, res) => {
  const { id } = campaignAccess(req, true);
  const t = loadTrack(req, id);
  const b = req.body ?? {};
  if (typeof b.name === "string" && b.name.trim()) run("UPDATE audio_tracks SET name = ? WHERE id = ?", b.name.trim().slice(0, 80), t.id);
  if (b.scene !== undefined && t.kind === "music") run("UPDATE audio_tracks SET scene = ? WHERE id = ?", cleanScene(b.scene), t.id);
  if (b.volume !== undefined) run("UPDATE audio_tracks SET volume = ? WHERE id = ?", clampVol(b.volume, t.volume), t.id);
  // If this is what's playing, everyone hears the new level straight away
  if (ambienceState(id).trackId === t.id) emitCampaign(id, "ambience", { ...ambienceState(id), retune: true });
  res.json({ ok: true });
});

ambienceRoutes.delete("/campaigns/:id/ambience/tracks/:tid", (req, res) => {
  const { id } = campaignAccess(req, true);
  const t = loadTrack(req, id);
  const wasPlaying = ambienceState(id).trackId === t.id;
  run("DELETE FROM audio_tracks WHERE id = ?", t.id);
  if (!one("SELECT 1 FROM audio_tracks WHERE file_url = ?", t.file_url)) fs.unlink(path.join(UPLOAD_DIR, String(t.file_url).replace(/^\/uploads\//, "")), () => {});
  if (wasPlaying) { run("UPDATE campaigns SET ambience = '{}' WHERE id = ?", id); emitCampaign(id, "ambience", ambienceState(id)); }
  res.json({ ok: true });
});

/** Start a song (by track, or by scene: picks one of that scene's songs, not the one already playing) for everyone. */
ambienceRoutes.post("/campaigns/:id/ambience/play", (req, res) => {
  const { id } = campaignAccess(req, true);
  let t: any;
  if (req.body?.trackId != null) {
    t = loadTrack(req, id);
    if (t.kind !== "music") throw new HttpError(400, "That's a sound effect. Use the effects buttons for it.");
  } else {
    t = pickFromScene(id, cleanScene(req.body?.scene));
  }
  startTrack(id, t);
  res.json({ ok: true, now: ambienceState(id) });
});

/** One of a scene's songs, not the one already playing (unless it's the only one). */
function pickFromScene(id: number, scene: string) {
  const options = all("SELECT * FROM audio_tracks WHERE campaign_id = ? AND kind = 'music' AND scene = ?", id, scene);
  if (!options.length) throw new HttpError(404, `No ${scene || "scene"} music yet. Upload a song and give it that scene.`);
  const playing = ambienceState(id).trackId;
  const others = options.filter((o) => o.id !== playing);
  return (others.length ? others : options)[Math.floor(Math.random() * (others.length || options.length))];
}

function startTrack(id: number, t: any) {
  run("UPDATE campaigns SET ambience = ? WHERE id = ?", JSON.stringify({ trackId: t.id, scene: t.scene, startedAt: Date.now() }), id);
  emitCampaign(id, "ambience", ambienceState(id));
}

/** What happens when a song ends: repeat it, play the scene's other songs, or play once and go quiet. */
ambienceRoutes.patch("/campaigns/:id/ambience/mode", (req, res) => {
  const { id } = campaignAccess(req, true);
  const mode = req.body?.mode as AmbienceMode;
  if (!AMBIENCE_MODES.includes(mode)) throw new HttpError(400, "Pick repeat, scene or once");
  run("UPDATE campaigns SET ambience_mode = ? WHERE id = ?", mode, id);
  // the song keeps playing; everyone's browser just learns what to do when it ends
  emitCampaign(id, "ambience", { ...ambienceState(id), retune: true });
  res.json({ ok: true });
});

/**
 * A browser at the table says the song has finished. In "play the scene's songs" mode the next one starts for everyone.
 * Several browsers will report the same ending, so only the first report for the song that is actually playing counts,
 * and only once enough time has really passed (nobody can skip songs by sending this early).
 */
ambienceRoutes.post("/campaigns/:id/ambience/ended", (req, res) => {
  const id = num(req.params.id);
  campaignAccessById(id, req.user!.id);
  const now = ambienceState(id);
  const startedAt = Number(req.body?.startedAt);
  const duration = Math.max(0, Math.min(3 * 3600, Number(req.body?.duration) || 0));
  if (!now.playing || now.mode !== "scene" || now.startedAt !== startedAt || Date.now() - startedAt < Math.max(5, duration - 3) * 1000) return res.json({ ok: true, advanced: false });
  const scene = String(now.scene ?? "");
  if (!scene) return res.json({ ok: true, advanced: false });
  startTrack(id, pickFromScene(id, scene));
  res.json({ ok: true, advanced: true });
});

ambienceRoutes.post("/campaigns/:id/ambience/stop", (req, res) => {
  const { id } = campaignAccess(req, true);
  run("UPDATE campaigns SET ambience = '{}' WHERE id = ?", id);
  emitCampaign(id, "ambience", ambienceState(id));
  res.json({ ok: true });
});

/** A one-off sound effect (a door slam, thunder...) that everyone hears now. */
ambienceRoutes.post("/campaigns/:id/ambience/sfx", (req, res) => {
  const { id } = campaignAccess(req, true);
  const t = loadTrack(req, id);
  emitCampaign(id, "sfx", { url: t.file_url, volume: t.volume });
  res.json({ ok: true });
});

/** Start a scene's music for everyone (used by break time). Returns false when that scene has no songs. */
export function playSceneNow(campaignId: number, scene: string): boolean {
  const options = all("SELECT * FROM audio_tracks WHERE campaign_id = ? AND kind = 'music' AND scene = ?", campaignId, scene);
  if (!options.length) return false;
  const t = options[Math.floor(Math.random() * options.length)];
  run("UPDATE campaigns SET ambience = ? WHERE id = ?", JSON.stringify({ trackId: t.id, scene: t.scene, startedAt: Date.now() }), campaignId);
  emitCampaign(campaignId, "ambience", ambienceState(campaignId));
  return true;
}
