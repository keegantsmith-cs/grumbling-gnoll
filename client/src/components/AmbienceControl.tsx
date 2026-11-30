import { useEffect, useRef, useState } from "react";
import { audio, useAudio } from "../audio";

export const SCENE_ICONS: Record<string, string> = { tavern: "🍺", town: "🏘️", wilderness: "🌲", dungeon: "🕯️", mystery: "🌫️", battle: "⚔️", boss: "👑", calm: "🌙" };
export const sceneIcon = (s?: string) => SCENE_ICONS[(s ?? "").toLowerCase()] ?? "🎵";

/** Every player's own sound controls: music volume, effects volume and a mute. Lives in the tab bar so it's on every screen. */
export function AmbienceControl() {
  const a = useAudio();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
  }, [open]);
  const { music, sfx, muted } = a.settings;
  return (
    <span className="audio-slot" ref={box}>
      <span className="audio-wrap">
        <button type="button" className={`audio-btn${a.playing && !muted ? " on" : ""}`} aria-expanded={open} aria-label={muted ? "Sound is muted. Open sound controls" : "Open sound controls"} title="Music and sound: volume and mute (just for you)" onClick={() => setOpen(!open)}>
          <span aria-hidden="true">{muted ? "🔇" : a.playing ? "🎶" : "🔈"}</span><span className="audio-label"> {a.playing && a.scene ? a.scene : "Sound"}</span>
        </button>
        {a.playing && !a.unlocked && !muted && <span className="audio-hint" role="status">Click anywhere to hear the table's music</span>}
        {open && (
          <div className="audio-pop card" role="dialog" aria-label="Sound controls">
            <p className="muted" style={{ margin: "0 0 8px", fontSize: 12 }}>These are just for you. The DM can't hear your settings, and nobody else's change.</p>
            <label className="audio-row">🎶 Music
              <input type="range" min={0} max={100} value={Math.round(music * 100)} onChange={(e) => audio.set({ music: Number(e.target.value) / 100 })} aria-label="Music volume" />
            </label>
            <label className="audio-row">🔔 Effects
              <input type="range" min={0} max={100} value={Math.round(sfx * 100)} onChange={(e) => audio.set({ sfx: Number(e.target.value) / 100 })} aria-label="Sound effects volume" />
            </label>
            <label className="row" style={{ gap: 6, marginTop: 6 }}><input type="checkbox" checked={a.settings.turn} onChange={(e) => audio.set({ turn: e.target.checked })} /> Nudge me on my turn</label>
            <label className="row" style={{ gap: 6, marginTop: 2 }}><input type="checkbox" checked={a.settings.moments} onChange={(e) => audio.set({ moments: e.target.checked })} /> Sounds for big moments</label>
            <label className="row" style={{ gap: 6, marginTop: 6 }}><input type="checkbox" checked={muted} onChange={(e) => audio.set({ muted: e.target.checked })} /> Mute everything</label>
            <p className="muted" style={{ margin: "8px 0 0", fontSize: 12 }}>{a.playing ? `Now playing: ${a.scene ? `${sceneIcon(a.scene)} ${a.scene}` : "music"}.` : "No music right now."}</p>
          </div>
        )}
      </span>
    </span>
  );
}
