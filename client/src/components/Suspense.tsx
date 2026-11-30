import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { audio } from "../audio";
import { useStatus } from "../hooks";
import type { CampaignSocket } from "../socket";
import { ABILITIES, ABILITY_NAMES, SKILLS } from "../../../shared/character";

/** The big waiting d20 everyone watches when the DM calls for a roll, and the reveal when it lands. */
export function SuspenseOverlay({ live, campaignId, me, isDM }: { live: CampaignSocket; campaignId: number; me: number; isDM: boolean }) {
  const { toast } = useStatus();
  const s = live.suspense;
  const [typed, setTyped] = useState("");
  const [reveal, setReveal] = useState(false);
  const [hidden, setHidden] = useState<string | null>(null);
  const witnessed = useRef<string | null>(null); // only play the reveal for a roll we watched being called
  const mine = !!s && (s.ownerUserId === me);

  useEffect(() => {
    if (!s) { setReveal(false); return; }
    if (s.status === "waiting") { witnessed.current = s.id; setReveal(false); setTyped(""); return; }
    if (witnessed.current !== s.id) { setHidden(s.id); return; }
    // let the 3D dice settle before the number is shown
    const t = setTimeout(() => { setReveal(true); audio.moment("reveal"); }, 1700);
    const gone = setTimeout(() => setHidden(s.id), 8000);
    return () => { clearTimeout(t); clearTimeout(gone); };
  }, [s?.id, s?.status]);

  // a slow heartbeat while the table waits
  useEffect(() => {
    if (s?.status !== "waiting") return;
    audio.moment("thump");
    const t = setInterval(() => audio.moment("thump"), 1300);
    return () => clearInterval(t);
  }, [s?.id, s?.status]);

  if (!s || hidden === s.id) return null;
  const roll = (body: object = {}) => api.post(`/campaigns/${campaignId}/suspense/roll`, body).catch((e) => toast(e.message));
  const waiting = s.status === "waiting";
  const cls = !waiting && reveal ? (s.crit === "success" ? "crit" : s.crit === "fail" ? "fumble" : "shown") : "";
  return (
    <div className="suspense-backdrop" role="dialog" aria-label={`${s.hero} must roll ${s.label}`} onKeyDown={(e) => { if (e.key === "Escape" && !waiting) setHidden(s.id); }}>
      <div className="suspense-card">
        <div className="suspense-title">{waiting ? `${s.hero} must roll…` : `${s.hero} rolled…`}</div>
        <div className="suspense-label">{s.label}{s.mode === "adv" ? " · advantage" : s.mode === "dis" ? " · disadvantage" : ""}</div>
        <div className={`suspense-die ${waiting ? "waiting" : cls}`} aria-live="polite">
          <span>{waiting || !reveal ? "?" : s.total}</span>
        </div>
        {!waiting && reveal && s.crit === "success" && <div className="suspense-note good">Natural 20!</div>}
        {!waiting && reveal && s.crit === "fail" && <div className="suspense-note bad">Natural 1…</div>}
        {!waiting && reveal && !s.crit && s.natural != null && <div className="muted suspense-note">the die showed {s.natural}</div>}
        {waiting && (mine || isDM) && (
          <div className="suspense-actions">
            <button className="primary big" onClick={() => roll()}>🎲 {mine ? "Roll!" : `Roll for ${s.hero}`}</button>
            <span className="muted">or roll a real d20 and type it:</span>
            <input type="number" min={1} max={20} inputMode="numeric" value={typed} onChange={(e) => setTyped(e.target.value)} aria-label="Your real d20 result" style={{ width: 70 }} />
            <button disabled={!typed} onClick={() => roll({ typed })}>Use it</button>
          </div>
        )}
        {waiting && !mine && !isDM && <div className="muted suspense-note">Everyone holds their breath…</div>}
        <div className="suspense-foot">
          {waiting && isDM && <button className="small danger" onClick={() => api.del(`/campaigns/${campaignId}/suspense`).catch((e) => toast(e.message))}>Cancel the roll</button>}
          {!waiting && <button className="small" onClick={() => setHidden(s.id)}>Close</button>}
        </div>
      </div>
    </div>
  );
}

/** DM: pick a check and call for a roll from one hero. */
export function CallRollButton({ campaignId, characterId, name, preset, label }: { campaignId: number; characterId: number; name: string; preset?: string; label?: string }) {
  const { toast } = useStatus();
  const [open, setOpen] = useState(false);
  const [pick, setPick] = useState(preset ? `skill:${preset}` : "skill:perception");
  const [mode, setMode] = useState("normal");
  useEffect(() => { if (preset) setPick(`skill:${preset}`); }, [preset]);
  const call = async () => {
    const [kind, key] = pick.split(":");
    try { await api.post(`/campaigns/${campaignId}/suspense`, { characterId, kind, key, mode }); setOpen(false); }
    catch (e) { toast((e as Error).message); }
  };
  if (!open) return <button className="small" onClick={() => setOpen(true)} title={`Call for a roll from ${name}`}>{label ?? "🎲 Call a roll"}</button>;
  return (
    <span className="row" style={{ gap: 6, flexWrap: "wrap" }}>
      <select value={pick} onChange={(e) => setPick(e.target.value)} aria-label={`What ${name} should roll`} style={{ width: "auto" }}>
        <optgroup label="Skills">{SKILLS.map((s) => <option key={s.key} value={`skill:${s.key}`}>{s.name}</option>)}</optgroup>
        <optgroup label="Ability checks">{ABILITIES.map((a) => <option key={a} value={`ability:${a}`}>{ABILITY_NAMES[a]}</option>)}</optgroup>
        <optgroup label="Saving throws">{ABILITIES.map((a) => <option key={a} value={`save:${a}`}>{ABILITY_NAMES[a]} save</option>)}</optgroup>
      </select>
      <select value={mode} onChange={(e) => setMode(e.target.value)} aria-label="Advantage" style={{ width: "auto" }}>
        <option value="normal">Normal</option><option value="adv">Advantage</option><option value="dis">Disadvantage</option>
      </select>
      <button className="small primary" onClick={call}>Call it</button>
      <button className="small" onClick={() => setOpen(false)}>Cancel</button>
    </span>
  );
}
