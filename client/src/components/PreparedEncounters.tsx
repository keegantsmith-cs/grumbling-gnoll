import { useEffect, useState } from "react";
import { api } from "../api";
import { useLoad, useStatus } from "../hooks";
import type { Campaign } from "../pages/Campaign";
import type { CampaignSocket } from "../socket";
import { derive, normalizeCharacter } from "../../../shared/character";
import { evaluateEncounter } from "../../../shared/encounter";
import { EncounterBuilder } from "./EncounterBuilder";

// The DM's prepared encounters: build and save them ahead of the night, then start one in a tap when the party is ready
// (monsters onto the map that's showing, initiative rolled). DM-only: the encounter routes refuse anyone else.

interface Enc { id: number; name: string; monsters: { name: string; cr: string; count: number; entryId?: number; srdName?: string }[]; notes: string; createdAt: string; lastStartedAt: string | null }

const DIFF_CLASS: Record<string, string> = { Trivial: "", Easy: "good", Low: "good", Medium: "warn", Moderate: "warn", Hard: "bad", High: "bad", Deadly: "bad", "Above High": "bad", "Beyond High: very dangerous": "bad" };
const ago = (sql: string) => {
  const d = new Date(sql.replace(" ", "T") + "Z"), days = Math.floor((Date.now() - d.getTime()) / 86400000);
  return days <= 0 ? "today" : days === 1 ? "yesterday" : d.toLocaleDateString([], { month: "short", day: "numeric" });
};

export function PreparedEncounters({ campaign, live, compact = false }: { campaign: Campaign; live: CampaignSocket; compact?: boolean }) {
  const { toast } = useStatus();
  const list = useLoad<Enc[]>(`/campaigns/${campaign.id}/encounters`, [campaign.id]);
  const chars = useLoad<any[]>(`/characters?campaignId=${campaign.id}`, [campaign.id]);
  const [starting, setStarting] = useState<number | null>(null);
  const [opts, setOpts] = useState({ initiative: "each", hidden: false, rollHp: false });
  const [busy, setBusy] = useState(false);
  const [builder, setBuilder] = useState<null | { edit?: Enc }>(null);
  useEffect(() => { if (live.changed.what === "encounters") list.reload(); }, [live.changed.at]);

  const levels = (chars.data ?? []).filter((c) => c.status === "approved").map((c) => derive(normalizeCharacter(c.data)).level);
  const hasMap = !!live.map;

  const start = async (e: Enc) => {
    setBusy(true);
    try {
      const r = await api.post<{ added: number }>(`/campaigns/${campaign.id}/encounters/${e.id}/start`, opts);
      toast(`⚔️ ${e.name}: ${r.added} monster${r.added === 1 ? "" : "s"} on the map${opts.initiative !== "none" ? " and in the turn order" : ""}${opts.hidden ? " (hidden)" : ""}`);
      setStarting(null);
      list.reload();
    } catch (err) { toast((err as Error).message); }
    finally { setBusy(false); }
  };

  return (
    <div className={`prepared${compact ? " compact" : ""}`}>
      {list.data?.length === 0 && <p className="muted" style={{ fontSize: 13, margin: "4px 0" }}>No encounters prepared yet. Build one ahead of time, then start it here in one tap when the party gets there.</p>}
      {list.data?.map((e) => {
        const r = evaluateEncounter(campaign.rulesVersion, levels, e.monsters);
        const total = e.monsters.reduce((s, m) => s + m.count, 0);
        return (
          <div key={e.id} className="prepared-enc">
            <div className="row" style={{ gap: 6, alignItems: "baseline", flexWrap: "wrap" }}>
              <b className="grow">{e.name}</b>
              {levels.length > 0 && <span className={`pill ${DIFF_CLASS[r.difficulty] ?? ""}`}>{r.difficulty}</span>}
              {e.lastStartedAt && <span className="muted" style={{ fontSize: 12 }}>started {ago(e.lastStartedAt)}</span>}
            </div>
            <div className="muted" style={{ fontSize: 13 }}>{e.monsters.map((m) => `${m.count}× ${m.name}`).join(", ")}</div>
            {e.notes && <div style={{ fontSize: 13, whiteSpace: "pre-wrap", marginTop: 2 }}>📝 {e.notes}</div>}
            {starting === e.id ? (
              <div className="prepared-start">
                <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
                  <label style={{ margin: 0 }}>Initiative
                    <select value={opts.initiative} onChange={(ev) => setOpts({ ...opts, initiative: ev.target.value })} style={{ width: "auto" }}>
                      <option value="each">Roll for each</option><option value="group">One roll per group</option><option value="none">Don't add</option>
                    </select>
                  </label>
                  <label className="inline" style={{ margin: 0 }}><input type="checkbox" checked={opts.hidden} onChange={(ev) => setOpts({ ...opts, hidden: ev.target.checked })} /> Start hidden</label>
                  <label className="inline" style={{ margin: 0 }}><input type="checkbox" checked={opts.rollHp} onChange={(ev) => setOpts({ ...opts, rollHp: ev.target.checked })} /> Roll HP</label>
                </div>
                <div className="row" style={{ gap: 6, marginTop: 6 }}>
                  <button className="primary" disabled={busy || !hasMap} onClick={() => start(e)}>{busy ? "Starting…" : `⚔️ Put ${total} on the map`}</button>
                  <button onClick={() => setStarting(null)}>Cancel</button>
                </div>
                {!hasMap && <p className="muted" style={{ fontSize: 12, margin: "4px 0 0" }}>Show a map on the table first (📚 Prep → 🗺️ Maps → Show to players).</p>}
              </div>
            ) : (
              <div className="row" style={{ gap: 6, marginTop: 4 }}>
                <button className="small primary" onClick={() => setStarting(e.id)}>▶ Start</button>
                <button className="small" onClick={() => setBuilder({ edit: e })}>Edit</button>
                <button className="small danger" aria-label={`Delete ${e.name}`} onClick={() => confirm(`Delete "${e.name}"?`) && api.del(`/campaigns/${campaign.id}/encounters/${e.id}`).then(() => { list.reload(); toast("Deleted"); }, (err: Error) => toast(err.message))}>Delete</button>
              </div>
            )}
          </div>
        );
      })}
      <button className="small" style={{ marginTop: 8 }} onClick={() => setBuilder({})}>+ Prepare an encounter</button>

      {builder && (
        <div className="prepared-modal" onMouseDown={(ev) => ev.target === ev.currentTarget && setBuilder(null)}>
          <div style={{ maxWidth: 900, margin: "0 auto" }}>
            <EncounterBuilder campaign={campaign} prepOnly edit={builder.edit} close={() => { setBuilder(null); list.reload(); }} />
          </div>
        </div>
      )}
    </div>
  );
}
