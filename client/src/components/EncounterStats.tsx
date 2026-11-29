import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { useLoad, useStatus } from "../hooks";
import type { CampaignSocket } from "../socket";
import type { Campaign } from "../pages/Campaign";

interface Combatant {
  key: string; name: string; side: "pc" | "ally" | "monster"; characterId: number | null;
  dealt: number; taken: number; healed: number; healingReceived: number; tempGiven: number;
  attacks: number; hits: number; misses: number; crits: number; fumbles: number;
  kills: number; knockdowns: number; downed: number; died: boolean; biggestHit: number; biggestHitWith: string;
  deathSaves: { successes: number; failures: number };
}
interface Summary {
  id: number; name: string; startedAt: string; endedAt: string | null; shared: boolean; rounds: number;
  combatants: Combatant[]; defeated: { name: string; by: string | null; side: string }[]; highlights: string[];
  totals: { dealt: number; healed: number; crits: number; misses: number; knockdowns: number; kills: number };
}
interface Totals { characterId: number; name: string; encounters: number; dealt: number; taken: number; healed: number; kills: number; knockdowns: number; downed: number; crits: number; hits: number; misses: number; biggestHit: number }

/** Damage, healing, hits and knockouts for each fight, plus campaign totals. Players see the fights the DM has shared. */
export function EncounterStats({ campaign, live }: { campaign: Campaign; live: CampaignSocket }) {
  const { toast } = useStatus();
  const isDM = campaign.isDM;
  const { data, reload } = useLoad<{ current: Summary | null; encounters: Summary[]; totals: Totals[] }>(`/campaigns/${campaign.id}/fights`, [campaign.id]);
  const [open, setOpen] = useState<number | null>(null);

  useEffect(() => { if (live.changed.what === "fights") reload(); }, [live.changed]);
  // The DM's live view follows the fight: every attack, heal or knockout posts to chat, so refresh shortly after (at most once a second)
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (!isDM) return;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(reload, 800);
    return () => window.clearTimeout(timer.current);
  }, [live.chat.length, live.initiative.round]);

  const act = async (fn: () => Promise<unknown>, done?: string) => {
    try { await fn(); reload(); if (done) toast(done); } catch (e) { toast((e as Error).message); }
  };

  if (!data) return <p className="muted">Loading…</p>;
  const empty = !data.current && data.encounters.length === 0;
  return (
    <div className="stats-panel">
      {isDM && (
        <p className="muted" style={{ fontSize: 13, marginTop: 0 }}>
          Fights are recorded automatically from the Combat tab (and HP you change by hand). A fight starts when you roll initiative or someone attacks, and ends when you clear the turn order. Players only see fights you share, without hidden creatures or monster HP.
        </p>
      )}
      {data.current && (
        <div className="card stats-current">
          <div className="row">
            <b className="grow">⚔ In progress: {data.current.name}</b>
            <button className="small" onClick={() => confirm("End this encounter? Its stats are saved and you can share them with the players.") && act(() => api.post(`/campaigns/${campaign.id}/fights/end`), "Encounter ended")}>End encounter</button>
          </div>
          <SummaryView s={data.current} isDM={isDM} />
        </div>
      )}
      {empty && <p className="muted">{isDM ? "No fights recorded yet. Roll initiative or make an attack from the Combat tab to start one." : "No fight stats shared yet. Your DM can share them after a fight."}</p>}

      {data.encounters.length > 0 && <h4 style={{ margin: "12px 0 6px" }}>Past encounters</h4>}
      {data.encounters.map((s) => (
        <div key={s.id} className="card stats-enc">
          <div className="row">
            <button type="button" className="link grow" aria-expanded={open === s.id} onClick={() => setOpen(open === s.id ? null : s.id)}
              style={{ textDecoration: "none", color: "var(--text)", fontWeight: 700, textAlign: "left" }}>
              {open === s.id ? "▾" : "▸"} {s.name}
            </button>
            {isDM && (s.shared ? <span className="pill ok" style={{ flexShrink: 0 }}>shared</span> : <span className="pill" style={{ flexShrink: 0 }}>DM only</span>)}
          </div>
          <div className="muted" style={{ fontSize: 12 }}>
            {String(s.startedAt).slice(0, 16)} · {s.rounds} round{s.rounds === 1 ? "" : "s"} · {s.totals.dealt} damage · {s.totals.healed} healed
          </div>
          {open === s.id && (
            <>
              <SummaryView s={s} isDM={isDM} />
              {isDM && (
                <div className="row" style={{ marginTop: 8, flexWrap: "wrap", gap: 4 }}>
                  {s.shared
                    ? <button className="small" onClick={() => act(() => api.post(`/fights/${s.id}/unshare`), "Hidden from players")}>Hide from players</button>
                    : <button className="small primary" title="Players see it in their Stats tab; it's also posted to chat (and Discord, if connected). Hidden creatures and monster HP are left out." onClick={() => act(() => api.post(`/fights/${s.id}/share`), "Shared with the players")}>📣 Share with players</button>}
                  <button className="small" onClick={() => { const n = prompt("Name this encounter", s.name); if (n != null && n.trim()) act(() => api.patch(`/fights/${s.id}`, { name: n }), "Renamed"); }}>✎ Rename</button>
                  <button className="small danger" onClick={() => confirm(`Delete the stats for "${s.name}"?`) && act(() => api.del(`/fights/${s.id}`), "Deleted")}>✕ Delete</button>
                </div>
              )}
            </>
          )}
        </div>
      ))}

      {data.totals.length > 0 && (
        <>
          <h4 style={{ margin: "14px 0 6px" }}>Campaign totals{isDM ? "" : " (shared fights)"}</h4>
          <div className="muted" style={{ fontSize: 12, marginBottom: 4 }}>Dmg dealt · Took damage · Heal given · Fell = foes felled · Down = times dropped · Crit hits · Best single hit. (Number of fights in brackets.)</div>
          <div className="stats-scroll">
            <table className="list stats-table">
              <thead><tr><th>Character</th><th title="Damage dealt">Dmg</th><th title="Damage taken">Took</th><th title="Healing done">Heal</th><th title="Foes felled">Fell</th><th title="Times dropped to 0 HP">Down</th><th title="Critical hits">Crit</th><th title="Biggest single hit">Best</th></tr></thead>
              <tbody>
                {data.totals.map((t) => (
                  <tr key={t.characterId}><td title={`${t.encounters} fight${t.encounters === 1 ? "" : "s"}`}>{t.name} <span className="muted">({t.encounters})</span></td><td>{t.dealt}</td><td>{t.taken}</td><td>{t.healed}</td><td>{t.kills}</td><td>{t.downed}</td><td>{t.crits}</td><td>{t.biggestHit}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

function SummaryView({ s, isDM }: { s: Summary; isDM: boolean }) {
  if (!s.combatants.length) return <p className="muted" style={{ fontSize: 13 }}>Nothing has happened yet.</p>;
  const sideIcon = (c: Combatant) => (c.side === "monster" ? "👹 " : c.side === "ally" ? "🤝 " : "");
  return (
    <div style={{ marginTop: 6 }}>
      {s.highlights.length > 0 && (
        <ul className="stats-highlights">{s.highlights.map((h) => <li key={h}>{h}</li>)}</ul>
      )}
      <div className="stats-scroll">
        <table className="list stats-table">
          <thead><tr><th>Who</th><th title="Damage dealt">Dmg</th><th title="Damage taken">Took</th><th title="Healing done">Heal</th><th title="Hits / attacks (✦ = critical hits)">Hits</th><th title="Foes felled">Fell</th><th title="Times dropped to 0 HP">Down</th></tr></thead>
          <tbody>
            {s.combatants.map((c) => (
              <tr key={c.key} className={c.side === "monster" ? "stats-monster" : ""}>
                <td title={c.name}>{sideIcon(c)}{c.name}{c.died ? " ☠" : ""}</td>
                <td>{c.dealt}</td><td>{c.taken}</td><td>{c.healed || ""}</td>
                <td title={c.attacks ? `${c.hits} hits out of ${c.attacks} attacks${c.crits ? `, ${c.crits} critical` : ""}` : undefined}>{c.attacks ? `${c.hits}/${c.attacks}` : ""}{c.crits ? ` ✦${c.crits}` : ""}</td><td>{c.kills || ""}</td><td>{c.downed || ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {s.defeated.length > 0 && (
        <div style={{ fontSize: 13, marginTop: 6 }}>
          <b>Fallen:</b> {s.defeated.map((d, i) => <span key={i}>{i ? ", " : ""}{d.name}{d.by ? ` (by ${d.by})` : ""}</span>)}
        </div>
      )}
      {isDM && <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>You see exact damage after resistances. Players' version counts damage to monsters as rolled and leaves out monsters' rows and anything hidden.</div>}
    </div>
  );
}
