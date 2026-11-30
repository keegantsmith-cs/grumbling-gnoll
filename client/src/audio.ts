// Table audio: the DM's music and sound effects, played in each person's own browser.
// Nothing plays until the person has clicked or tapped the page (browsers insist on that), and every person has their own volume and mute.
import { useSyncExternalStore } from "react";

export type AmbienceMode = "repeat" | "scene" | "once";
export interface AmbienceState { playing: boolean; mode?: AmbienceMode; campaignId?: number; scene?: string; url?: string; volume?: number; elapsedMs?: number; startedAt?: number; trackId?: number; retune?: boolean }
interface Settings { music: number; sfx: number; muted: boolean; moments: boolean; turn: boolean }
export interface AudioView { settings: Settings; unlocked: boolean; playing: boolean; scene: string }

const KEY = "gnoll.audio";
const load = (): Settings => {
  try { const s = JSON.parse(localStorage.getItem(KEY) ?? "{}"); return { music: clamp(s.music ?? 0.6), sfx: clamp(s.sfx ?? 0.8), muted: !!s.muted, moments: s.moments !== false, turn: s.turn !== false }; } catch { return { music: 0.6, sfx: 0.8, muted: false, moments: true, turn: true }; }
};
const clamp = (n: number) => Math.max(0, Math.min(1, Number(n) || 0));

let settings = load();
let unlocked = false;
let want: AmbienceState = { playing: false };
let cur: { el: HTMLAudioElement; url: string; startedAt?: number; base: number; done?: boolean } | null = null;
let view: AudioView = { settings, unlocked, playing: false, scene: "" };
const listeners = new Set<() => void>();
const emit = () => { view = { settings, unlocked, playing: !!want.playing, scene: want.playing ? want.scene ?? "" : "" }; listeners.forEach((l) => l()); };

const target = (base: number) => (settings.muted ? 0 : clamp(settings.music * (base / 100)));

function fade(el: HTMLAudioElement, to: number, ms: number, done?: () => void) {
  const from = el.volume, steps = Math.max(1, Math.round(ms / 50));
  let i = 0;
  const t = setInterval(() => {
    i++;
    el.volume = clamp(from + ((to - from) * i) / steps);
    if (i >= steps) { clearInterval(t); done?.(); }
  }, 50);
}

function stopCurrent() {
  const old = cur;
  cur = null;
  if (old) fade(old.el, 0, 700, () => { old.el.pause(); old.el.src = ""; });
}

function sync() {
  if (!want.playing || !want.url) { stopCurrent(); return; }
  if (!unlocked) return; // wait for the first click on the page
  if (cur && cur.url === want.url && cur.startedAt === want.startedAt) {
    cur.base = want.volume ?? 80;
    cur.el.loop = (want.mode ?? "repeat") === "repeat"; // the DM may have changed what happens at the end
    if (!cur.done) cur.el.volume = target(cur.base); // just a new volume
    return;
  }
  stopCurrent();
  const el = new Audio(want.url);
  el.loop = (want.mode ?? "repeat") === "repeat";
  el.preload = "auto";
  el.volume = 0;
  const base = want.volume ?? 80;
  const me = { el, url: want.url, startedAt: want.startedAt, base };
  cur = me;
  const offset = (want.elapsedMs ?? 0) / 1000;
  el.addEventListener("loadedmetadata", () => {
    if (offset > 1 && isFinite(el.duration) && el.duration > 0) {
      // joining late: a repeating song carries on from the right spot; a song that plays once may already be over
      if (!el.loop && offset >= el.duration) { finished(me); return; }
      try { el.currentTime = el.loop ? offset % el.duration : offset; } catch { /* starts from the top, which is fine */ }
    }
  }, { once: true });
  el.addEventListener("ended", () => finished(me));
  el.play().then(() => { if (cur === me) fade(el, target(me.base), 900); }).catch(() => { if (cur === me) { cur = null; unlocked = false; emit(); } });
}

/** The song reached its end (and isn't repeating): go quiet, and in playlist mode ask the server for the next song. */
function finished(me: NonNullable<typeof cur>) {
  if (cur !== me || me.done) return;
  me.done = true;
  me.el.pause();
  const st = want;
  if (st.mode === "scene" && st.campaignId && st.startedAt) {
    void fetch(`/api/campaigns/${st.campaignId}/ambience/ended`, {
      method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" },
      body: JSON.stringify({ startedAt: st.startedAt, duration: isFinite(me.el.duration) ? me.el.duration : 0 }),
    }).catch(() => {});
  }
}

function unlock() {
  if (unlocked) return;
  unlocked = true;
  emit();
  sync();
}
if (typeof window !== "undefined") {
  for (const ev of ["pointerdown", "keydown", "touchend"]) window.addEventListener(ev, unlock, { passive: true });
}

/** Play a few notes [frequency, start delay in seconds]. Quiet by default, scaled by the person's effects volume. */
function tones(notes: number[][], type: OscillatorType, gain: number, length: number) {
  if (settings.sfx <= 0) return;
  try {
    const ctx = new AudioContext();
    const now = ctx.currentTime;
    for (const [f, t] of notes) {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = type; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, now + t);
      g.gain.exponentialRampToValueAtTime(gain * settings.sfx, now + t + 0.03);
      g.gain.exponentialRampToValueAtTime(0.0001, now + t + length);
      o.connect(g).connect(ctx.destination);
      o.start(now + t); o.stop(now + t + length + 0.05);
    }
    setTimeout(() => ctx.close().catch(() => {}), (length + 1.2) * 1000);
  } catch { /* no audio available: the banner still shows */ }
}

export const audio = {
  /** The table's music changed (or we just joined). */
  setAmbience(state: AmbienceState) { want = state ?? { playing: false }; emit(); sync(); },
  /** Leaving the table: go quiet. */
  stop() { want = { playing: false }; emit(); stopCurrent(); },
  set(patch: Partial<Settings>) {
    settings = { ...settings, ...patch, music: clamp(patch.music ?? settings.music), sfx: clamp(patch.sfx ?? settings.sfx) };
    try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* private window: it just won't be remembered */ }
    if (cur) cur.el.volume = target(cur.base);
    emit();
  },
  /** A one-off sound effect from the DM. */
  playSfx(url: string, volume = 80) {
    if (!unlocked || settings.muted || !url) return;
    const el = new Audio(url);
    el.volume = clamp(settings.sfx * (volume / 100));
    el.play().catch(() => {});
  },
  /** A short, soft chime (a handout appearing). Made in the browser, so there is no sound file to ship. */
  chime() { if (unlocked && !settings.muted) tones([[523.25, 0], [659.25, 0.12], [783.99, 0.24]], "triangle", 0.18, 0.9); },
  /** Little "stingers" for big moments, made in the browser (no sound files). Each person can switch them off. */
  moment(kind: "fall" | "rise" | "victory" | "turn") {
    if (!unlocked || settings.muted) return;
    if (kind === "turn" ? !settings.turn : !settings.moments) return;
    if (kind === "fall") tones([[392, 0], [329.63, 0.22], [261.63, 0.44], [196, 0.7]], "sawtooth", 0.1, 0.8);
    else if (kind === "rise") tones([[261.63, 0], [329.63, 0.12], [392, 0.24], [523.25, 0.36]], "triangle", 0.16, 0.7);
    else if (kind === "victory") tones([[392, 0], [392, 0.14], [392, 0.28], [523.25, 0.45], [659.25, 0.45], [783.99, 0.45]], "triangle", 0.15, 1.1);
    else tones([[880, 0], [1174.66, 0.14]], "sine", 0.2, 0.6);
  },
};

export function useAudio(): AudioView {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => view);
}
