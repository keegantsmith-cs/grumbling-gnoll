import { useEffect, useState } from "react";
import { api } from "../api";
import { audio } from "../audio";
import { useStatus } from "../hooks";
import type { CampaignSocket } from "../socket";

const clock = (ms: number) => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };

/** A bar under the tabs while the DM has called a break: a countdown and the time to be back. */
export function BreakBanner({ live }: { live: CampaignSocket }) {
  const b = live.breakState;
  const [now, setNow] = useState(Date.now());
  const [dismissed, setDismissed] = useState<number | null>(null);
  const [over, setOver] = useState(false);
  useEffect(() => {
    if (!b) { setOver(false); return; }
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, [b?.until]);
  const left = b ? b.until - (now + b.offset) : 0;
  useEffect(() => {
    if (b && left <= 0 && !over) { setOver(true); audio.chime(); setTimeout(() => live.clearBreak(), 9000); }
    if (b && left > 0 && over) setOver(false); // the DM added time
  }, [left <= 0, b?.until]);
  if (!b || dismissed === b.startedAt) return null;
  return (
    <div className={`break-bar${over ? " over" : ""}`} role="status">
      <span className="break-cup" aria-hidden="true">{over ? "🎲" : "☕"}</span>
      <span className="grow">
        {over ? <b>Time's up! Back to the table.</b> : <><b>Break time</b> · back in <b className="break-time">{clock(left)}</b> <span className="muted">(at {new Date(b.until).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })})</span></>}
        {b.message && !over && <span className="muted"> · {b.message}</span>}
      </span>
      <button className="small" onClick={() => setDismissed(b.startedAt)} aria-label="Hide this">Hide</button>
    </div>
  );
}

/** DM: start, extend or end a break. */
export function BreakControl({ campaignId, live }: { campaignId: number; live: CampaignSocket }) {
  const { toast } = useStatus();
  const [minutes, setMinutes] = useState("10");
  const [message, setMessage] = useState("");
  const [music, setMusic] = useState(true);
  const act = (fn: () => Promise<any>, done?: string) => fn().then(() => done && toast(done)).catch((e) => toast(e.message));
  const active = !!live.breakState && live.breakState.until > Date.now() + live.breakState.offset;
  if (active) {
    return (
      <div className="card row" style={{ flexWrap: "wrap", gap: 8, marginBottom: 0 }}>
        <b>☕ Break in progress</b>
        <button className="small" onClick={() => act(() => api.post(`/campaigns/${campaignId}/break/extend`, { minutes: 5 }))}>+5 minutes</button>
        <button className="small primary" onClick={() => act(() => api.del(`/campaigns/${campaignId}/break`))}>Back to the table now</button>
      </div>
    );
  }
  return (
    <div className="card row" style={{ flexWrap: "wrap", gap: 8, marginBottom: 0 }}>
      <b>☕ Break time</b>
      {[5, 10, 15].map((m) => <button key={m} className={`small${minutes === String(m) ? " active" : ""}`} onClick={() => setMinutes(String(m))}>{m} min</button>)}
      <input type="number" min={1} max={60} value={minutes} onChange={(e) => setMinutes(e.target.value)} style={{ width: 64 }} aria-label="Minutes" />
      <input className="grow" value={message} maxLength={120} placeholder="Optional note, e.g. Pizza's here!" onChange={(e) => setMessage(e.target.value)} style={{ minWidth: 140 }} />
      <label className="row" style={{ gap: 4 }}><input type="checkbox" checked={music} onChange={(e) => setMusic(e.target.checked)} /> tavern music</label>
      <button className="primary" onClick={() => act(() => api.post(`/campaigns/${campaignId}/break`, { minutes: Number(minutes) || 10, message, music }), "Break called. Everyone sees the countdown.")}>Call a break</button>
    </div>
  );
}
