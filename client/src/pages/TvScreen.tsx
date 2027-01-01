// The TV / table screen: for a TV or laptop facing the players at an in-person game (or a shared screen online).
// It shows exactly what a player with no character sees: the map with fog, the turn order, public dice rolls, and the
// break, scene, handout and last-orders cards. The server decides all of that; this page only draws it. No login:
// the link itself is the pass, and the DM can replace or switch it off from the Tonight page.
import { useEffect, useMemo, useRef, useState } from "react";
import { Stage, Layer, Image as KImage, Rect, Shape, Group, Circle, Text } from "react-konva";
import { api } from "../api";
import { useCampaignSocket, type MapState } from "../socket";
import { drawGrid, renderGenerated } from "../components/grid";
import { FogShapes, TokenNode, useHtmlImage } from "./Table";
import { PoiLayer } from "../components/Pois";
import { DiceTray } from "../components/DiceTray";
import { HandoutOverlay } from "../components/Handouts";
import { NightOverlay } from "../components/LastOrders";
import { SceneCardOverlay } from "../components/SceneCard";
import { BreakBanner } from "../components/Break";
import { audio } from "../audio";

export function TvScreen({ token }: { token: string }) {
  const [info, setInfo] = useState<{ campaignId: number; name: string } | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    api.get<{ campaignId: number; name: string }>(`/tv/${encodeURIComponent(token)}`).then(setInfo).catch((e) => setError((e as Error).message));
  }, [token]);
  if (error) return <div className="center-page tv-gone"><h1>📺 Table screen</h1><p>{error}</p></div>;
  if (!info) return <div className="center-page muted">Setting up the table screen...</div>;
  return <TvLive campaignId={info.campaignId} name={info.name} />;
}

function TvLive({ campaignId, name }: { campaignId: number; name: string }) {
  const [gone, setGone] = useState(false);
  const [toastMsg, setToastMsg] = useState("");
  const live = useCampaignSocket(campaignId, (m) => { setToastMsg(m); setTimeout(() => setToastMsg(""), 3000); }, { onTvGone: () => setGone(true) });
  const [soundOn, setSoundOn] = useState(false);
  const [full, setFull] = useState(false);
  useEffect(() => {
    const on = () => setFull(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", on);
    return () => document.removeEventListener("fullscreenchange", on);
  }, []);

  // browsers only play sound after a tap: one big button does it (and goes full screen)
  const start = async () => {
    setSoundOn(true);
    try { await document.documentElement.requestFullscreen?.(); } catch { /* fine without */ }
    audio.set({});
  };

  const { entries, turn, round } = live.initiative;
  const current = entries[turn];
  // the last few rolls everyone could see (the server never sends secret or DM-only rolls here)
  const rolls = live.chat.filter((m) => m.kind === "roll" && m.whisperTo == null).slice(-3).reverse();

  if (gone) return <div className="center-page tv-gone"><h1>📺 Table screen</h1><p>This link was switched off or replaced. Ask the DM for the new one on their <b>Tonight</b> page.</p></div>;

  return (
    <div className={`tv${soundOn ? "" : " tv-waiting"}`}>
      <DiceTray />
      <HandoutOverlay live={live} isDM={false} />
      <NightOverlay live={live} />
      <SceneCardOverlay live={live} />
      <BreakBanner live={live} />

      <div className="tv-map">
        {live.map ? <TvMap map={live.map} pings={live.pings} /> : <div className="tv-empty"><h1>🍺 {name}</h1><p>The map appears here when the DM shows one.</p></div>}
      </div>

      <div className="tv-top">
        <span className="tv-name">🍺 {name}</span>
        {!live.connected && <span className="pill warn">reconnecting…</span>}
        <span className="grow" />
        {!full && soundOn && <button className="small" onClick={() => document.documentElement.requestFullscreen?.().catch(() => {})}>⛶ Full screen</button>}
      </div>

      {entries.length > 0 && (
        <div className="tv-init" aria-label="Turn order">
          <div className="tv-round">Round {round}</div>
          {current && <div className="tv-turn">{current.name === "???" ? "❓ Something stirs…" : `⚔️ ${current.name}'s turn`}</div>}
          <ol>
            {entries.map((e, i) => (
              <li key={e.id} className={i === turn ? "current" : ""}>
                <span className="tv-init-score">{e.init ?? "?"}</span> {e.name}
              </li>
            ))}
          </ol>
        </div>
      )}

      {rolls.length > 0 && (
        <div className="tv-rolls" aria-live="polite">
          {rolls.map((m, i) => (
            <div key={m.id} className={`tv-roll${i === 0 ? " latest" : ""}${m.body?.crit === "success" ? " crit" : m.body?.crit === "fail" ? " fumble" : ""}`}>
              <span className="tv-roll-total">{m.body?.total}</span>
              <span className="tv-roll-label">{m.body?.label || m.body?.expression}{m.name ? <span className="muted"> · {m.name}</span> : null}</span>
            </div>
          ))}
        </div>
      )}

      {!soundOn && (
        <button className="tv-start primary" onClick={start}>
          📺 Start the table screen<br /><span style={{ fontSize: 16, fontWeight: 400 }}>Tap once to turn on sound and go full screen</span>
        </button>
      )}
      {toastMsg && <div className="toast">{toastMsg}</div>}
    </div>
  );
}

/** The map, fitted to the whole screen, drawn the way players see it. Nothing here can be clicked. */
function TvMap({ map, pings }: { map: MapState; pings: { x: number; y: number; name: string; at: number }[] }) {
  const wrap = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: window.innerWidth, h: window.innerHeight });
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const image = useHtmlImage(map.imageUrl);
  const generated = useMemo(() => (map.generated ? renderGenerated(map.generated, map.gridSize, false) : null), [map.generated, map.gridSize]);
  // fit the whole map on the screen, centred
  const scale = Math.min(size.w / map.width, size.h / map.height) || 1;
  const x = (size.w - map.width * scale) / 2, y = (size.h - map.height * scale) / 2;
  const noop = () => {};
  return (
    <div ref={wrap} className="tv-stage">
      <Stage width={size.w} height={size.h} x={x} y={y} scaleX={scale} scaleY={scale} listening={false}>
        <Layer listening={false}>
          <Rect x={0} y={0} width={map.width} height={map.height} fill="#1a1612" />
          {image && <KImage image={image} width={map.width} height={map.height} />}
          {generated && <KImage image={generated} width={map.width} height={map.height} />}
          <Shape sceneFunc={(ctx) => drawGrid(ctx._context, map, scale)} />
          <PoiLayer map={map} scale={scale} isDM={false} onPick={noop} />
          {map.tokens.map((t) => (
            <TokenNode key={t.id} t={t} map={map} scale={scale} draggable={false} selected={false} onSelect={noop} onTapSelect={noop} onMove={noop} />
          ))}
        </Layer>
        {map.fogEnabled && (
          <Layer listening={false}>
            <FogShapes map={map} draft={null} />
          </Layer>
        )}
        <Layer listening={false}>
          {pings.map((p) => (
            <Group key={p.at} x={p.x} y={p.y}>
              <Circle radius={map.gridSize * 0.8} stroke="#ffdf6b" strokeWidth={4 / scale} />
              <Circle radius={map.gridSize * 0.2} fill="#ffdf6b" />
              <Text y={map.gridSize * 0.9} x={-80} width={160} align="center" text={p.name} fill="#fff" fontSize={18 / scale} />
            </Group>
          ))}
        </Layer>
      </Stage>
    </div>
  );
}
