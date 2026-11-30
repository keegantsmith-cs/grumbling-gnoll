import { useEffect, useRef } from "react";
import { api } from "../api";
import { audio } from "../audio";
import { useLoad } from "../hooks";
import type { Campaign } from "../pages/Campaign";
import type { CampaignSocket } from "../socket";
import { Markdown } from "./Markdown";

interface Recap { id: number; title: string; playerRecap: string; createdAt: string }

/** "Previously on...": once per player, the newest shared recap appears as a story card when they open the campaign (or when the DM shares one). */
export function PreviouslyOn({ campaign, live }: { campaign: Campaign; live: CampaignSocket }) {
  const { data, reload, setData } = useLoad<Recap | null>(campaign.isDM ? null : `/campaigns/${campaign.id}/recaps/unseen`, [campaign.id]);
  useEffect(() => { if (live.changed.what === "recaps") reload(); }, [live.changed]);
  // Not in the middle of a fight, and never on top of a handout or the end-of-night card
  const busy = live.initiative.entries.length > 0 || !!live.handout || !!live.night;
  const shown = useRef<number | null>(null);
  const close = useRef<HTMLButtonElement>(null);
  const r = campaign.isDM || busy ? null : data;
  useEffect(() => {
    if (!r) return;
    if (shown.current !== r.id) { shown.current = r.id; audio.chime(); }
    close.current?.focus();
  }, [r?.id]);
  if (!r) return null;
  const done = () => { setData(null); api.post(`/recaps/${r.id}/seen`).catch(() => {}); };
  return (
    <div className="handout-backdrop" role="dialog" aria-modal="true" aria-label="Previously on" onMouseDown={(e) => { if (e.target === e.currentTarget) done(); }} onKeyDown={(e) => { if (e.key === "Escape") done(); }}>
      <div className="handout-card previously-card">
        <div className="night-sub">Previously on…</div>
        <div className="handout-title" style={{ textAlign: "center", marginTop: 0 }}>{campaign.name}</div>
        <div className="prev-title">{r.title}</div>
        <div className="handout-body prev-body"><Markdown text={r.playerRecap} /></div>
        <div className="handout-foot"><span className="muted">{r.createdAt.slice(0, 10)}</span><button ref={close} className="primary" onClick={done}>To the table! ⚔️</button></div>
      </div>
    </div>
  );
}
