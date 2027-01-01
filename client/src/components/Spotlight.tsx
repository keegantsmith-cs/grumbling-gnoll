import { useEffect, useState } from "react";
import { api } from "../api";
import { useStatus } from "../hooks";
import { CallRollButton } from "./Suspense";

interface Option { kind: "roll" | "scene" | "action"; text: string; skill?: string; why?: string }
interface Quiet {
  characterId: number; name: string; userId: number; player: string; summary: string; online: boolean; quietMinutes: number | null; messages: number; rolls: number; atTable?: boolean;
  area: { name: string; source: string; readAloud?: string; sensory?: string; dmNotes?: string; nearby: { title: string; note: string; revealed: boolean }[] };
  options: Option[];
}
interface Idea { roll: { skill: string; reason: string }; moment: string; hook: string; skillKey: string | null; skillName: string }

const quietText = (q: Quiet) => (q.quietMinutes == null ? "hasn't said or rolled anything yet tonight" : q.quietMinutes < 1 ? "just spoke" : `quiet for ${q.quietMinutes} min`);

/** DM only: the players who've gone quiet, where their heroes are standing, and ideas to bring them in. */
export function Spotlight({ campaignId, changed }: { campaignId: number; changed: { what: string; at: number } }) {
  const { toast } = useStatus();
  const [data, setData] = useState<{ players: Quiet[]; aiEnabled: boolean } | null>(null);
  const [all, setAll] = useState(false);
  const load = () => api.get(`/campaigns/${campaignId}/spotlight`).then(setData).catch(() => {});
  useEffect(() => { load(); const t = setInterval(load, 45000); return () => clearInterval(t); }, [campaignId]);
  useEffect(() => { if (["characters", "maps", "presence"].includes(changed.what)) load(); }, [changed.at]);
  if (!data) return null;
  const online = data.players.filter((p) => p.online || p.atTable);
  const list = all ? data.players : online.slice(0, 3);
  return (
    <div className="card tonight-wide">
      <div className="row"><b className="grow">🔦 Spotlight</b>
        <button className="small" onClick={load} title="Look again">↻</button>
        {data.players.length > 3 && <button className="small" onClick={() => setAll(!all)}>{all ? "Just the quietest" : "Show everyone"}</button>}
      </div>
      <p className="muted" style={{ margin: "2px 0 6px", fontSize: 13 }}>Players who've said or rolled the least this evening, quietest first. The area line is for you only: it uses where their hero is standing on the map. Anything you send is your choice; players never see this page.</p>
      {!list.length && <p className="muted">Nobody is at the table yet.</p>}
      {list.map((q) => <QuietCard key={q.characterId} q={q} campaignId={campaignId} aiEnabled={data.aiEnabled} toast={toast} />)}
    </div>
  );
}

function QuietCard({ q, campaignId, aiEnabled, toast }: { q: Quiet; campaignId: number; aiEnabled: boolean; toast: (m: string) => void }) {
  const [draft, setDraft] = useState("");
  const [idea, setIdea] = useState<Idea | null>(null);
  const [busy, setBusy] = useState(false);
  const [preset, setPreset] = useState<string | undefined>();
  const send = async (to: "player" | "table") => {
    try { await api.post(`/campaigns/${campaignId}/spotlight/send`, { characterId: q.characterId, text: draft, to }); setDraft(""); toast(to === "table" ? "Said to the table." : `Whispered to ${q.player}.`); }
    catch (e) { toast((e as Error).message); }
  };
  const ask = async () => {
    setBusy(true);
    try { setIdea(await api.post(`/campaigns/${campaignId}/spotlight/idea`, { characterId: q.characterId })); }
    catch (e) { toast((e as Error).message); }
    setBusy(false);
  };
  const rolls = q.options.filter((o) => o.kind === "roll"), prompts = q.options.filter((o) => o.kind !== "roll");
  return (
    <div className="spot-card">
      <div className="row" style={{ flexWrap: "wrap", gap: 8 }}>
        <b>{q.name}</b><span className="muted">{q.player}</span>
        {q.atTable && !q.online ? <span className="pill">🪑 at the table</span> : <span className={`pill ${q.quietMinutes == null || q.quietMinutes >= 20 ? "warn" : ""}`}>{quietText(q)}</span>}
        <span className="muted" style={{ fontSize: 12 }}>{q.messages} message{q.messages === 1 ? "" : "s"}, {q.rolls} roll{q.rolls === 1 ? "" : "s"} this evening</span>
        {!q.online && !q.atTable && <span className="pill">away</span>}
      </div>
      <div className="spot-area">📍 <b>{q.area.name}</b>
        {q.area.nearby.length > 0 && <span className="muted"> · near {q.area.nearby.map((p) => `${p.title}${p.revealed ? "" : " (hidden from players)"}`).join(", ")}</span>}
        {q.area.dmNotes && <div className="muted" style={{ fontSize: 13 }}>Your notes here: {q.area.dmNotes}</div>}
      </div>
      <div className="row" style={{ flexWrap: "wrap", gap: 6, margin: "6px 0" }}>
        <span className="muted" style={{ fontSize: 13 }}>Ask for a roll:</span>
        {rolls.map((o) => <CallRollButton key={o.skill} campaignId={campaignId} characterId={q.characterId} name={q.name} preset={o.skill} label={`🎲 ${o.text}`} />)}
        {preset && <CallRollButton key={preset} campaignId={campaignId} characterId={q.characterId} name={q.name} preset={preset} label={`🎲 ${preset.replace(/_/g, " ")}`} />}
      </div>
      <div className="row" style={{ flexWrap: "wrap", gap: 6 }}>
        <span className="muted" style={{ fontSize: 13 }}>Or a prompt:</span>
        {prompts.map((o, i) => <button key={i} className="small" onClick={() => setDraft(o.text)}>{o.kind === "scene" ? "🎭 Scene" : "🧭 Ask for a plan"}</button>)}
        {aiEnabled && <button className="small" disabled={busy} onClick={ask} title="A short AI idea using where they're standing. Costs a fraction of a cent.">{busy ? "Thinking…" : "💡 Idea for this spot"}</button>}
      </div>
      {idea && (
        <div className="notice" style={{ marginTop: 8 }}>
          <div><b>🎲 {idea.skillName}</b> <span className="muted">{idea.roll.reason}</span> {idea.skillKey && <button className="small" onClick={() => setPreset(idea.skillKey!)}>Use this roll</button>}</div>
          <div style={{ marginTop: 4 }}><b>🎭 Moment:</b> {idea.moment} <button className="small" onClick={() => setDraft(idea.moment)}>Use as a draft</button></div>
          <div style={{ marginTop: 4 }}><b>🔗 Hook:</b> {idea.hook}</div>
          <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>For your eyes only. If you use it as a draft, read it over first: it was written knowing your notes about this spot.</div>
        </div>
      )}
      {draft !== "" && (
        <div style={{ marginTop: 8 }}>
          <textarea rows={2} value={draft} onChange={(e) => setDraft(e.target.value)} aria-label={`Message for ${q.name}`} />
          <div className="row" style={{ gap: 6 }}>
            <button className="small primary" onClick={() => send("player")}>💬 Whisper to {q.player}</button>
            <button className="small" onClick={() => send("table")}>📣 Say to the table</button>
            <button className="small" onClick={() => setDraft("")}>Clear</button>
          </div>
        </div>
      )}
    </div>
  );
}
