import { useState } from "react";
import { api } from "../api";
import { useStatus } from "../hooks";
import type { Campaign } from "../pages/Campaign";
import type { CampaignSocket } from "../socket";

/** Little mugs that float up when anyone at the table raises a toast. A toast aimed at you is a bigger moment. */
export function MugLayer({ live, me }: { live: CampaignSocket; me: number }) {
  return (
    <div className="mug-layer" aria-live="polite">
      {live.mugs.map((m) => (
        <div key={m.id} className={`mug-pop${m.toId === me ? " to-me" : ""}`}>
          <span className="mug-icon" aria-hidden="true">🍺</span>
          <span>{m.toId === me ? <><b>{m.fromName}</b> raises a mug to <b>you</b>!</> : <><b>{m.fromName}</b> raises a mug to <b>{m.toName}</b></>}</span>
        </div>
      ))}
    </div>
  );
}

/** A small 🍺 button: raise a mug to one person (or one hero). */
export function ToastButton({ campaignId, toUserId, toCharacterId, name, className }: { campaignId: number; toUserId?: number; toCharacterId?: number; name: string; className?: string }) {
  const { toast } = useStatus();
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try { await api.post(`/campaigns/${campaignId}/toast`, { toUserId, toCharacterId }); }
    catch (e) { toast((e as Error).message); }
    setTimeout(() => setBusy(false), 1200);
  };
  return <button type="button" className={className ?? "small"} disabled={busy} title={`Raise a mug to ${name}`} aria-label={`Raise a mug to ${name}`} onClick={go}>🍺{className ? "" : " Toast"}</button>;
}

/** In the chat bar: pick someone and raise a mug to them. */
export function ToastPicker({ campaign, me }: { campaign: Campaign; me: number }) {
  const [open, setOpen] = useState(false);
  const { toast } = useStatus();
  const others = campaign.members.filter((m) => m.id !== me);
  const send = async (id: number) => {
    setOpen(false);
    try { await api.post(`/campaigns/${campaign.id}/toast`, { toUserId: id }); } catch (e) { toast((e as Error).message); }
  };
  return (
    <span className="toast-picker">
      <button type="button" title="Raise a mug to someone" aria-label="Raise a mug to someone" aria-expanded={open} onClick={() => setOpen(!open)}>🍺</button>
      {open && (
        <div className="toast-menu card" role="menu">
          <div className="muted" style={{ fontSize: 12, marginBottom: 4 }}>Raise a mug to…</div>
          {others.map((m) => <button key={m.id} role="menuitem" className="small" onClick={() => send(m.id)}>{m.id === campaign.dmUserId ? "The DM" : m.displayName}</button>)}
          {!others.length && <span className="muted">Nobody else is here yet.</span>}
        </div>
      )}
    </span>
  );
}
