import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { useStatus } from "../hooks";
import type { CampaignSocket, NightShown } from "../socket";

/** The end-of-night card everyone sees when the DM rings the bell. */
export function NightOverlay({ live }: { live: CampaignSocket }) {
  const n = live.night;
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!n) return;
    close.current?.focus();
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") live.closeNight(); };
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, [n]);
  if (!n) return null;
  return (
    <div className="handout-backdrop" role="dialog" aria-modal="true" aria-label="Last orders" onMouseDown={(e) => { if (e.target === e.currentTarget) live.closeNight(); }}>
      <div className="handout-card night-card">
        <div className="night-head">🍻 Last orders!</div>
        <div className="muted night-sub">{n.campaignName}{n.fights ? ` · ${n.fights} fight${n.fights === 1 ? "" : "s"}, ${n.rounds} round${n.rounds === 1 ? "" : "s"}${n.felled ? `, ${n.felled} foe${n.felled === 1 ? "" : "s"} felled` : ""}` : ""}</div>
        {!n.awards.length && <p className="muted" style={{ textAlign: "center" }}>A quiet night. The fire's warm and the ale is cold.</p>}
        <div className="night-awards">
          {n.awards.map((a, i) => (
            <div key={a.key} className="night-award" style={{ animationDelay: `${0.25 + i * 0.35}s` }}>
              <span className="night-icon" aria-hidden="true">{a.icon}</span>
              <div><div className="night-title">{a.title}</div><div className="night-names">{a.names.join(" & ")}</div><div className="muted">{a.detail}</div></div>
            </div>
          ))}
        </div>
        {n.you.map((l, i) => <p key={i} className="night-you">{l}</p>)}
        <div className="handout-foot"><span className="muted">Until next time, adventurers.</span><button ref={close} className="primary" onClick={live.closeNight}>Raise a mug 🍺</button></div>
      </div>
    </div>
  );
}

/** DM: look over the awards, untick any you'd rather skip, then ring the bell for everyone. */
export function EndTheNight({ campaignId }: { campaignId: number }) {
  const { toast } = useStatus();
  const [card, setCard] = useState<NightShown | null>(null);
  const [skip, setSkip] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const open = async () => { try { setSkip([]); setCard(await api.get(`/campaigns/${campaignId}/night/preview`)); } catch (e) { toast((e as Error).message); } };
  const ring = async () => {
    setBusy(true);
    try { await api.post(`/campaigns/${campaignId}/night/end`, { awards: card!.awards.filter((a) => !skip.includes(a.key)).map((a) => a.key) }); setCard(null); toast("Last orders called! Everyone is seeing the card."); }
    catch (e) { toast((e as Error).message); }
    setBusy(false);
  };
  if (!card) return <button onClick={open} title="Show everyone fun awards from tonight's fights and rolls">🍻 End the night…</button>;
  return (
    <div className="card" style={{ marginTop: 8 }}>
      <b>🍻 Last orders: tonight's awards</b>
      <p className="muted" style={{ margin: "2px 0 6px", fontSize: 13 }}>Worked out only from what players can already see (their own side's numbers and public dice rolls). Untick any you'd rather skip. Each player also gets a private line about their own treasure.</p>
      {!card.awards.length && <p className="muted">No awards yet: no fights or notable rolls this session. You can still ring the bell.</p>}
      {card.awards.map((a) => (
        <label key={a.key} className="row" style={{ gap: 8, padding: "3px 0" }}>
          <input type="checkbox" checked={!skip.includes(a.key)} onChange={() => setSkip(skip.includes(a.key) ? skip.filter((k) => k !== a.key) : [...skip, a.key])} />
          <span>{a.icon} <b>{a.title}</b>: {a.names.join(" & ")} <span className="muted">({a.detail})</span></span>
        </label>
      ))}
      <div className="row" style={{ marginTop: 8 }}>
        <button className="primary" disabled={busy} onClick={ring}>🔔 Ring the bell for everyone</button>
        <button onClick={() => setCard(null)}>Not yet</button>
      </div>
    </div>
  );
}
