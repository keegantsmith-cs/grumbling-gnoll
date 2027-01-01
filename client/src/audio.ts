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
let cur: { el: HTMLAudioElement; v: Voice; url: string; startedAt?: number; base: number; done?: boolean } | null = null;
let view: AudioView = { settings, unlocked, playing: false, scene: "" };
const listeners = new Set<() => void>();
const emit = () => { view = { settings, unlocked, playing: !!want.playing, scene: want.playing ? want.scene ?? "" : "" }; listeners.forEach((l) => l()); };

/** In-person nights: players' phones stay silent (the TV / table screen plays the sound for the room). */
let roomQuiet = false;
export const isRoomQuiet = () => roomQuiet;
const silent = () => settings.muted || roomQuiet;
const target = (base: number) => (silent() ? 0 : clamp(settings.music * (base / 100)));

// ---- volume that works everywhere ----
// An audio element's own volume setting is ignored on iPhone and iPad (Safari always plays at full level), so sound is
// routed through the browser's audio mixer and the level is set there. Browsers without a mixer fall back to the old way.
let mixer: AudioContext | null = null;
function getMixer(): AudioContext | null {
  if (mixer) return mixer;
  try {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    mixer = AC ? new AC() : null;
  } catch { mixer = null; }
  return mixer;
}
/** Wake the mixer up: browsers only allow this right after a click or tap (and iPhones can pause it after a phone call). */
function wakeMixer() { const m = getMixer(); if (m && m.state !== "running") void m.resume().catch(() => {}); }

interface Voice { el: HTMLAudioElement; set(level: number): void; fade(to: number, ms: number, done?: () => void): void; release(): void }
function voice(url: string, level: number): Voice {
  const el = new Audio(url);
  el.preload = "auto";
  const m = getMixer();
  let gain: GainNode | null = null;
  if (m) {
    try {
      const src = m.createMediaElementSource(el);
      gain = m.createGain();
      gain.gain.value = clamp(level);
      src.connect(gain).connect(m.destination);
      el.volume = 1;
    } catch { gain = null; }
  }
  if (!gain) el.volume = clamp(level);
  let timer: ReturnType<typeof setInterval> | undefined;
  return {
    el,
    set(v) {
      if (timer) { clearInterval(timer); timer = undefined; }
      if (gain && m) { gain.gain.cancelScheduledValues(m.currentTime); gain.gain.setValueAtTime(clamp(v), m.currentTime); } else el.volume = clamp(v);
    },
    fade(to, ms, done) {
      if (timer) { clearInterval(timer); timer = undefined; }
      if (gain && m) {
        const now = m.currentTime;
        gain.gain.cancelScheduledValues(now);
        gain.gain.setValueAtTime(gain.gain.value, now);
        gain.gain.linearRampToValueAtTime(clamp(to), now + ms / 1000);
        if (done) setTimeout(done, ms + 30);
        return;
      }
      const from = el.volume, steps = Math.max(1, Math.round(ms / 50));
      let i = 0;
      timer = setInterval(() => {
        i++;
        el.volume = clamp(from + ((to - from) * i) / steps);
        if (i >= steps) { clearInterval(timer); timer = undefined; done?.(); }
      }, 50);
    },
    release() { el.pause(); el.removeAttribute("src"); el.load(); try { gain?.disconnect(); } catch { /* already gone */ } },
  };
}

function stopCurrent() {
  const old = cur;
  cur = null;
  if (old) old.v.fade(0, 700, () => old.v.release());
}

function sync() {
  if (!want.playing || !want.url) { stopCurrent(); return; }
  if (!unlocked) return; // wait for the first click on the page
  if (cur && cur.url === want.url && cur.startedAt === want.startedAt) {
    cur.base = want.volume ?? 80;
    cur.el.loop = (want.mode ?? "repeat") === "repeat"; // the DM may have changed what happens at the end
    if (!cur.done) cur.v.set(target(cur.base)); // just a new volume
    return;
  }
  stopCurrent();
  const v = voice(want.url, 0);
  const el = v.el;
  el.loop = (want.mode ?? "repeat") === "repeat";
  const base = want.volume ?? 80;
  const me = { el, v, url: want.url, startedAt: want.startedAt, base };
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
  wakeMixer();
  el.play().then(() => { if (cur === me) v.fade(target(me.base), 900); }).catch(() => { if (cur === me) { cur = null; unlocked = false; emit(); } });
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
  wakeMixer();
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
    const ctx = getMixer(); // the one shared mixer, so it also works on iPhone and iPad
    if (!ctx) return;
    wakeMixer();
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
  } catch { /* no audio available: the banner still shows */ }
}

export const audio = {
  /** The table's music changed (or we just joined). */
  setAmbience(state: AmbienceState) { want = state ?? { playing: false }; emit(); sync(); },
  /** In-person nights: keep this device quiet (the room hears the TV). */
  setRoomQuiet(q: boolean) { if (roomQuiet === q) return; roomQuiet = q; if (cur && !cur.done) cur.v.set(target(cur.base)); emit(); },
  /** Leaving the table: go quiet. */
  stop() { want = { playing: false }; emit(); stopCurrent(); },
  set(patch: Partial<Settings>) {
    settings = { ...settings, ...patch, music: clamp(patch.music ?? settings.music), sfx: clamp(patch.sfx ?? settings.sfx) };
    try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* private window: it just won't be remembered */ }
    if (cur && !cur.done) cur.v.set(target(cur.base));
    emit();
  },
  /** A one-off sound effect from the DM. */
  playSfx(url: string, volume = 80) {
    if (!unlocked || silent() || !url) return;
    wakeMixer();
    const v = voice(url, settings.sfx * (volume / 100));
    v.el.addEventListener("ended", () => v.release(), { once: true });
    v.el.play().catch(() => v.release());
  },
  /** The DM listening to one of their own sounds ("only you hear this"), with a level that can change while it plays. */
  preview(url: string, level: number) {
    wakeMixer();
    const v = voice(url, level);
    v.el.addEventListener("ended", () => v.release(), { once: true });
    const playing = v.el.play();
    return { setLevel: (l: number) => v.set(l), stop: () => v.release(), playing };
  },
  /** A short, soft chime (a handout appearing). Made in the browser, so there is no sound file to ship. */
  chime() { if (unlocked && !silent()) tones([[523.25, 0], [659.25, 0.12], [783.99, 0.24]], "triangle", 0.18, 0.9); },
  /** Little "stingers" for big moments, made in the browser (no sound files). Each person can switch them off. */
  moment(kind: "fall" | "rise" | "victory" | "turn" | "thump" | "reveal" | "clink" | "gong" | "door") {
    if (!unlocked || silent()) return;
    if (kind === "turn" ? !settings.turn : !settings.moments) return;
    if (kind === "door") { tones([[523.25, 0], [392, 0.16]], "sine", 0.1, 0.7); return; }
    if (kind === "gong") { tones([[110, 0], [164.81, 0.03], [220, 0.06]], "sine", 0.3, 2.2); return; }
    if (kind === "clink") { tones([[1760, 0], [2349, 0.05]], "sine", 0.12, 0.35); return; }
    if (kind === "thump") { tones([[62, 0], [52, 0.2]], "sine", 0.45, 0.25); return; }
    if (kind === "reveal") { tones([[392, 0], [587.33, 0.1]], "triangle", 0.18, 0.5); return; }
    if (kind === "fall") tones([[392, 0], [329.63, 0.22], [261.63, 0.44], [196, 0.7]], "sawtooth", 0.1, 0.8);
    else if (kind === "rise") tones([[261.63, 0], [329.63, 0.12], [392, 0.24], [523.25, 0.36]], "triangle", 0.16, 0.7);
    else if (kind === "victory") tones([[392, 0], [392, 0.14], [392, 0.28], [523.25, 0.45], [659.25, 0.45], [783.99, 0.45]], "triangle", 0.15, 1.1);
    else tones([[880, 0], [1174.66, 0.14]], "sine", 0.2, 0.6);
  },
};

export function useAudio(): AudioView {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => view);
}
