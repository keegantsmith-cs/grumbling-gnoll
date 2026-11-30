import { useEffect, useState } from "react";
import { api } from "../api";
import { useLoad, useStatus } from "../hooks";
import type { Campaign } from "../pages/Campaign";
import type { CampaignSocket } from "../socket";
import { sceneIcon } from "./AmbienceControl";

/** A cinematic title card across the whole screen when the DM moves the story to a new place or time. Click or wait to dismiss. */
export function SceneCardOverlay({ live }: { live: CampaignSocket }) {
  const c = live.sceneCard;
  useEffect(() => {
    if (!c) return;
    const t = setTimeout(() => live.closeSceneCard(), 6500);
    return () => clearTimeout(t);
  }, [c?.id]);
  if (!c) return null;
  return (
    <div key={c.id} className="scene-card" role="status" aria-label={`Scene: ${c.title}`} onClick={live.closeSceneCard}>
      <div className="scene-rule" aria-hidden="true" />
      <div className="scene-title">{c.title}</div>
      {c.subtitle && <div className="scene-sub">{c.subtitle}</div>}
      <div className="scene-rule" aria-hidden="true" />
    </div>
  );
}

interface Card { id: number; title: string; subtitle: string; music: string; lastShownAt: string | null }

/** DM: show a title card now, or prepare cards ahead and show them when the moment comes. */
export function SceneCards({ campaign }: { campaign: Campaign }) {
  const { toast } = useStatus();
  const base = `/campaigns/${campaign.id}/scene-cards`;
  const list = useLoad<Card[]>(base);
  const amb = useLoad<{ scenes: string[]; tracks: { kind: string; scene: string }[] }>(`/campaigns/${campaign.id}/ambience`);
  const [title, setTitle] = useState("");
  const [subtitle, setSubtitle] = useState("");
  const [music, setMusic] = useState("keep");
  const withMusic = new Set((amb.data?.tracks ?? []).filter((t) => t.kind === "music").map((t) => t.scene));
  const act = async (fn: () => Promise<any>, done?: string) => { try { const r = await fn(); if (r?.music === false && music !== "keep" && music !== "stop") toast("Card shown. There's no song for that scene yet, so the music stayed as it was."); else if (done) toast(done); list.reload(); } catch (e) { toast((e as Error).message); } };
  const body = { title, subtitle, music };
  const clear = () => { setTitle(""); setSubtitle(""); };
  return (
    <div className="card">
      <b>🎬 Scene cards</b>
      <p className="muted" style={{ margin: "2px 0 8px", fontSize: 13 }}>A big title card for everyone when the story moves on ("The Sunken Crypt", "Three days later…"). It can switch the music at the same moment, and it's noted in chat.</p>
      <div className="row top" style={{ flexWrap: "wrap" }}>
        <label className="grow">Title<input value={title} maxLength={80} placeholder="The Sunken Crypt" onChange={(e) => setTitle(e.target.value)} /></label>
        <label className="grow">Line underneath (optional)<input value={subtitle} maxLength={160} placeholder="Three days later…" onChange={(e) => setSubtitle(e.target.value)} /></label>
        <label>Music
          <select value={music} onChange={(e) => setMusic(e.target.value)}>
            <option value="keep">Keep what's playing</option>
            <option value="stop">Stop the music</option>
            {(amb.data?.scenes ?? []).map((s) => <option key={s} value={s}>{sceneIcon(s)} {s}{withMusic.has(s) ? "" : " (no songs yet)"}</option>)}
          </select>
        </label>
      </div>
      <div className="row" style={{ flexWrap: "wrap" }}>
        <button className="primary" disabled={!title.trim()} onClick={() => act(() => api.post(`${base}/show`, body), "Scene card shown to everyone.").then(clear)}>🎬 Show now</button>
        <button disabled={!title.trim()} onClick={() => act(() => api.post(base, body), "Saved for later.").then(clear)}>Save for later</button>
      </div>
      {(list.data?.length ?? 0) > 0 && (
        <div style={{ marginTop: 10 }}>
          <div className="muted" style={{ fontSize: 12 }}>Ready to show</div>
          {list.data!.map((c) => (
            <div key={c.id} className="row" style={{ padding: "4px 0", borderTop: "1px solid var(--line)", flexWrap: "wrap" }}>
              <span className="grow"><b>{c.title}</b>{c.subtitle && <span className="muted"> · {c.subtitle}</span>} {c.music !== "keep" && <span className="pill">{c.music === "stop" ? "🔇 silence" : `${sceneIcon(c.music)} ${c.music}`}</span>}</span>
              <button className="small primary" onClick={() => act(() => api.post(`${base}/${c.id}/show`), "Scene card shown to everyone.")}>🎬 Show</button>
              <button className="small danger" aria-label={`Delete ${c.title}`} onClick={() => act(() => api.del(`${base}/${c.id}`))}>✕</button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
