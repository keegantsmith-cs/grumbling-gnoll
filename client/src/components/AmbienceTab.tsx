import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { audio } from "../audio";
import { useLoad, useStatus } from "../hooks";
import type { Campaign } from "../pages/Campaign";
import { sceneIcon } from "./AmbienceControl";

interface Track { id: number; name: string; kind: "music" | "sfx"; scene: string; url: string; volume: number }
interface Data { now: { playing: boolean; trackId?: number; scene?: string; mode?: "repeat" | "scene" | "once" }; scenes: string[]; tracks: Track[] }

const MODES = [
  { key: "repeat", label: "🔁 Repeat the song", hint: "The same song plays over and over" },
  { key: "scene", label: "🔀 Play the scene's songs", hint: "When a song ends, another song from the same scene starts (like a playlist)" },
  { key: "once", label: "⏹ Play once", hint: "The song plays to the end, then it goes quiet" },
] as const;

/** DM: upload your own music and sound effects, then play a scene for everyone at the table. */
export function AmbienceTab({ campaign }: { campaign: Campaign }) {
  const { toast } = useStatus();
  const { data, reload } = useLoad<Data>(`/campaigns/${campaign.id}/ambience`);
  const [file, setFile] = useState<File | null>(null);
  const [kind, setKind] = useState<"music" | "sfx">("music");
  const [scene, setScene] = useState("tavern");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  // the song you're listening to on your own, so its Level slider changes it as you drag
  const preview = useRef<{ id: number; setLevel: (l: number) => void; stop: () => void } | null>(null);
  useEffect(() => () => { preview.current?.stop(); }, []);
  if (!data) return <div className="page muted">Loading...</div>;

  const act = async (fn: () => Promise<unknown>, done?: string) => { try { await fn(); await reload(); if (done) toast(done); } catch (e) { toast((e as Error).message); } };
  const base = `/campaigns/${campaign.id}/ambience`;
  const music = data.tracks.filter((t) => t.kind === "music"), sfx = data.tracks.filter((t) => t.kind === "sfx");
  const playing = data.now.trackId;

  const upload = async () => {
    if (!file) return;
    setBusy(true);
    const fd = new FormData();
    fd.append("kind", kind); fd.append("scene", scene); fd.append("name", name); fd.append("file", file);
    await act(() => api.post(`${base}/tracks`, fd), "Uploaded. It's in your library below.");
    setBusy(false); setFile(null); setName(""); if (fileInput.current) fileInput.current.value = "";
  };
  const listen = (t: Track) => {
    preview.current?.stop();
    if (preview.current?.id === t.id) { preview.current = null; return; } // pressing Listen again stops it
    const p = audio.preview(t.url, t.volume / 100);
    preview.current = { id: t.id, setLevel: p.setLevel, stop: p.stop };
    p.playing.catch(() => toast("Your browser wouldn't play that file. Try an mp3."));
  };

  return (
    <div className="page">
      <h2>🎵 Ambience</h2>
      <p className="muted" style={{ marginTop: 0 }}>Play music and sound effects for the whole table, from your own audio files. Nothing starts for a player until they've clicked on the page, and each player has their own volume and mute (the 🎶 button at the top right). Only upload audio you own or are allowed to use.</p>

      <div className="card">
        <b>Scenes</b> <span className="muted" style={{ fontSize: 13 }}>press one to start its music for everyone</span>
        <div className="row" style={{ margin: "8px 0", flexWrap: "wrap" }}>
          {data.scenes.map((s) => {
            const n = music.filter((t) => t.scene === s).length;
            return <button key={s} className={data.now.playing && data.now.scene === s ? "active" : ""} disabled={!n} title={n ? `${n} song${n > 1 ? "s" : ""}` : "Upload a song for this scene first"} onClick={() => act(() => api.post(`${base}/play`, { scene: s }))}>{sceneIcon(s)} {s[0].toUpperCase() + s.slice(1)}{n > 1 ? ` (${n})` : ""}</button>;
          })}
          <button className="danger" disabled={!data.now.playing} onClick={() => act(() => api.post(`${base}/stop`), "Music stopped for everyone.")}>⏹ Stop the music</button>
        </div>
        <div className="row" role="radiogroup" aria-label="When a song ends" style={{ gap: 6, flexWrap: "wrap", margin: "4px 0 8px" }}>
          <span className="muted" style={{ fontSize: 13 }}>When a song ends:</span>
          {MODES.map((m) => (
            <button key={m.key} type="button" role="radio" aria-checked={(data.now.mode ?? "repeat") === m.key} className={`small${(data.now.mode ?? "repeat") === m.key ? " active" : ""}`} title={m.hint}
              onClick={() => act(() => api.patch(`${base}/mode`, { mode: m.key }), m.hint)}>{m.label}</button>
          ))}
        </div>
        {!music.length && <p className="muted" style={{ margin: 0 }}>No music yet. Upload a song below and give it a scene, like Tavern or Battle.</p>}
      </div>

      {sfx.length > 0 && (
        <div className="card">
          <b>Sound effects</b> <span className="muted" style={{ fontSize: 13 }}>everyone hears it once, right away</span>
          <div className="row" style={{ margin: "8px 0", flexWrap: "wrap" }}>
            {sfx.map((t) => <button key={t.id} onClick={() => act(() => api.post(`${base}/sfx`, { trackId: t.id }))}>🔔 {t.name}</button>)}
          </div>
        </div>
      )}

      <div className="card">
        <b>Add a sound</b>
        <div className="row top" style={{ marginTop: 6, flexWrap: "wrap" }}>
          <label className="grow">Audio file (mp3, ogg, wav, m4a, flac; up to 30 MB)<input ref={fileInput} type="file" accept="audio/*,.mp3,.ogg,.wav,.m4a,.flac" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></label>
          <label>This is a<select value={kind} onChange={(e) => setKind(e.target.value as "music" | "sfx")}><option value="music">Song</option><option value="sfx">Sound effect (plays once)</option></select></label>
          {kind === "music" && <label>Scene<select value={scene} onChange={(e) => setScene(e.target.value)}>{data.scenes.map((s) => <option key={s} value={s}>{sceneIcon(s)} {s}</option>)}</select></label>}
          <label className="grow">Name (optional)<input value={name} onChange={(e) => setName(e.target.value)} placeholder="Shown only to you" maxLength={80} /></label>
        </div>
        <button className="primary" disabled={!file || busy} onClick={upload}>{busy ? "Uploading..." : "⬆ Upload"}</button>
      </div>

      <h3>Your library</h3>
      {!data.tracks.length && <p className="muted">Nothing uploaded yet.</p>}
      {data.tracks.map((t) => (
        <div key={t.id} className="card" style={{ padding: 10 }}>
          <div className="row" style={{ flexWrap: "wrap" }}>
            <b className="grow">{t.kind === "music" ? "🎶" : "🔔"} {t.name} {playing === t.id && <span className="pill ok">playing now</span>}</b>
            {t.kind === "music" && (
              <select value={t.scene} aria-label={`Scene for ${t.name}`} onChange={(e) => act(() => api.patch(`${base}/tracks/${t.id}`, { scene: e.target.value }))} style={{ width: "auto" }}>
                <option value="">No scene</option>
                {data.scenes.map((s) => <option key={s} value={s}>{sceneIcon(s)} {s}</option>)}
              </select>
            )}
            <label className="row" style={{ gap: 6 }}>Level
              <input type="range" min={0} max={100} defaultValue={t.volume} style={{ width: 100 }} aria-label={`Volume of ${t.name}`} onInput={(e) => { if (preview.current?.id === t.id) preview.current.setLevel(Number((e.target as HTMLInputElement).value) / 100); }} onPointerUp={(e) => act(() => api.patch(`${base}/tracks/${t.id}`, { volume: Number((e.target as HTMLInputElement).value) }))} onKeyUp={(e) => act(() => api.patch(`${base}/tracks/${t.id}`, { volume: Number((e.target as HTMLInputElement).value) }))} />
            </label>
            <button className="small" onClick={() => listen(t)} title="Only you hear this. Drag Level while it plays to try a volume.">🎧 Listen</button>
            {t.kind === "music"
              ? <button className="small primary" onClick={() => act(() => api.post(`${base}/play`, { trackId: t.id }))}>▶ Play for everyone</button>
              : <button className="small primary" onClick={() => act(() => api.post(`${base}/sfx`, { trackId: t.id }))}>🔔 Play now</button>}
            <button className="small danger" onClick={() => { if (confirm(`Delete "${t.name}"?`)) void act(() => api.del(`${base}/tracks/${t.id}`)); }} aria-label={`Delete ${t.name}`}>✕</button>
          </div>
        </div>
      ))}
    </div>
  );
}
