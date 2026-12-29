import { keepItemPlay } from "../../../shared/character";
// The "in play" parts of a character sheet: rest buttons, conditions and exhaustion, limited-use features.
// Everything here saves straight away (like HP does) and never needs DM approval, except the list of features itself.
import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { hitDiceLeft, type PlayState } from "../../../shared/rest";
import { conditionRule } from "../../../shared/srd-reference";
import { CONDITIONS } from "../../../shared/combat";
import type { CharacterData, Resource } from "../../../shared/character";

export type PlayFn = (patch: Record<string, unknown>, local: Partial<CharacterData>) => void;

/** Tap-to-use pips (the same look as spell slots). */
export function Pips({ n, filled, color, onSet, label }: { n: number; filled: number; color: string; onSet: (v: number) => void; label: string }) {
  return (
    <span className="slots" role="group" aria-label={`${label}: ${filled} of ${n}`}>
      {Array.from({ length: n }, (_, i) => (
        <button type="button" key={i} className="slot" style={{ borderColor: color, background: i < filled ? color : undefined }}
          aria-label={`${label} ${i + 1}`} aria-pressed={i < filled} title={`${i < filled ? "Used" : "Not used"} (tap to change)`}
          onClick={() => onSet(i < filled ? i : i + 1)} />
      ))}
    </span>
  );
}

/** Just the values that change in play, copied from the server's copy of the sheet onto the one on screen (so unsaved edits stay). */
export function mergePlay(d: CharacterData, s: CharacterData): CharacterData {
  return {
    ...d,
    hp: { ...d.hp, current: s.hp.current, temp: s.hp.temp },
    deathSaves: s.deathSaves,
    spellSlotsUsed: s.spellSlotsUsed,
    pactSlotsUsed: s.pactSlotsUsed,
    hitDiceUsed: s.hitDiceUsed,
    exhaustion: s.exhaustion,
    conditions: s.conditions,
    resources: d.resources.map((r) => { const live = s.resources.find((x) => x.id === r.id); return live ? { ...r, used: Math.min(r.max, live.used) } : r; }),
    // coins and item counts / worn / attuned
    ...(({ currency, inventory }) => ({ currency, inventory }))(keepItemPlay(d, s)),
  };
}

// ---------------------------------------------------------------------------------------------- rests

interface RestReport { kind: "short" | "long"; lines: string[]; warning: string | null; undo: PlayState }

export function RestBar({ id, d, canEdit, onData, toast }: { id: number; d: CharacterData; canEdit: boolean; onData: (server: CharacterData) => void; toast: (m: string) => void }) {
  const [picking, setPicking] = useState(false);
  const [spend, setSpend] = useState<Record<string, number>>({});
  const [report, setReport] = useState<RestReport | null>(null);
  const [busy, setBusy] = useState(false);
  const timer = useRef<number>(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const dice = hitDiceLeft(d);
  const show = (r: RestReport) => {
    setReport(r);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setReport(null), 5 * 60_000); // Undo stays available for five minutes
  };
  async function rest(kind: "short" | "long") {
    setBusy(true);
    try {
      const r = await api.post<any>(`/characters/${id}/rest`, kind === "short" ? { kind, spend } : { kind });
      onData(r.data);
      setPicking(false); setSpend({});
      show({ kind, lines: r.lines, warning: r.warning, undo: r.undo });
    } catch (e) { toast((e as Error).message); }
    setBusy(false);
  }
  async function undo() {
    if (!report) return;
    setBusy(true);
    try {
      const r = await api.post<any>(`/characters/${id}/rest/undo`, { undo: report.undo });
      onData(r.data);
      setReport(null);
      toast("Rest undone. Everything is back the way it was.");
    } catch (e) { toast((e as Error).message); }
    setBusy(false);
  }
  const totalSpend = Object.values(spend).reduce((a, b) => a + b, 0);
  return (
    <div className="rest-bar">
      <div className="rest-buttons">
        <button type="button" className="rest-btn" disabled={!canEdit || busy} onClick={() => setPicking(!picking)} aria-expanded={picking} title="An hour of rest: spend hit dice to heal. Brings back Pact Magic slots and short-rest features."><span className="rest-icon" aria-hidden="true">☕</span><span className="rest-label">Short rest</span><span className="rest-sub" aria-hidden="true">1 hour, spend hit dice</span></button>
        <button type="button" className="rest-btn" disabled={!canEdit || busy} onClick={() => rest("long")} title="Eight hours of rest: full HP, spell slots, features and some hit dice come back."><span className="rest-icon" aria-hidden="true">🌙</span><span className="rest-label">Long rest</span><span className="rest-sub" aria-hidden="true">8 hours, back to full</span></button>
      </div>
      {picking && (
        <div className="rest-pick">
          <p className="muted" style={{ margin: "0 0 8px" }}>Spend hit dice to heal (each rolls the die and adds your Constitution). You can spend none.</p>
          {dice.map((p) => (
            <div key={p.die} className="row die-row">
              <b className="die-name">d{p.die}</b>
              <button type="button" className="small step" aria-label={`Spend one fewer d${p.die}`} disabled={!(spend[`d${p.die}`] > 0)} onClick={() => setSpend({ ...spend, [`d${p.die}`]: (spend[`d${p.die}`] ?? 0) - 1 })}>−</button>
              <span className="die-count" aria-live="polite">{spend[`d${p.die}`] ?? 0}</span>
              <button type="button" className="small step" aria-label={`Spend one more d${p.die}`} disabled={(spend[`d${p.die}`] ?? 0) >= p.left} onClick={() => setSpend({ ...spend, [`d${p.die}`]: (spend[`d${p.die}`] ?? 0) + 1 })}>+</button>
              <span className="muted">{p.left} of {p.total} left</span>
            </div>
          ))}
          {!dice.length && <p className="muted">This character has no class levels, so no hit dice.</p>}
          <div className="row rest-actions">
            <button type="button" className="primary small" disabled={busy} onClick={() => rest("short")}>{totalSpend ? `Take the rest (spend ${totalSpend})` : "Take the rest"}</button>
            <button type="button" className="small link" onClick={() => setPicking(false)}>Cancel</button>
          </div>
        </div>
      )}
      {report && (
        <div className="notice rest-report" role="status" aria-live="polite">
          <b>{report.kind === "short" ? "☕ Short rest done" : "🌙 Long rest done"}</b>
          <ul className="rest-lines">{report.lines.map((l, i) => <li key={i}>{l}</li>)}</ul>
          {report.warning && <p style={{ margin: "4px 0" }}>⚠ {report.warning}</p>}
          <div className="row rest-actions">
            <button type="button" className="small" disabled={busy} onClick={undo}>↶ Undo this rest</button>
            <button type="button" className="small link" onClick={() => setReport(null)}>Dismiss</button>
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------- conditions

export function ConditionsCard({ d, canEdit, play, bare }: { d: CharacterData; canEdit: boolean; play: PlayFn; /** inside another card or fold-out: no card frame or heading of its own */ bare?: boolean }) {
  const [about, setAbout] = useState<string | null>(null);
  const [other, setOther] = useState("");
  const has = (c: string) => d.conditions.some((x) => x.toLowerCase() === c.toLowerCase());
  const toggle = (c: string) => {
    const conditions = has(c) ? d.conditions.filter((x) => x.toLowerCase() !== c.toLowerCase()) : [...d.conditions, c];
    play({ conditions }, { conditions });
  };
  const standard = CONDITIONS.filter((c) => c !== "Exhaustion");
  const custom = d.conditions.filter((c) => !standard.some((s) => s.toLowerCase() === c.toLowerCase()));
  const setExhaustion = (n: number) => { const exhaustion = Math.max(0, Math.min(6, n)); play({ exhaustion }, { exhaustion }); };
  const rule = about ? conditionRule(about, d.rulesVersion) : null;
  return (
    <div className={bare ? "conditions-card" : "card conditions-card"}>
      {!bare && <h3>Conditions</h3>}
      <div className="cond-grid" role="group" aria-label="Conditions">
        {standard.map((c) => (
          <span key={c} className={`cond-chip${has(c) ? " on" : ""}`}>
            <button type="button" className="cond-toggle" aria-pressed={has(c)} disabled={!canEdit} onClick={() => toggle(c)}>{c}</button>
            <button type="button" className="cond-info" aria-label={`What does ${c} do?`} aria-expanded={about === c} onClick={() => setAbout(about === c ? null : c)}>ⓘ</button>
          </span>
        ))}
        {custom.map((c) => (
          <span key={c} className="cond-chip on">
            <button type="button" className="cond-toggle" aria-pressed disabled={!canEdit} onClick={() => toggle(c)} title="Tap to remove">{c} <span aria-hidden="true">✕</span></button>
          </span>
        ))}
      </div>
      <div className="row cond-exhaustion">
        <b>Exhaustion</b>
        <button type="button" className="small step" aria-label="Lower exhaustion" disabled={!canEdit || d.exhaustion <= 0} onClick={() => setExhaustion(d.exhaustion - 1)}>−</button>
        <span className={`exh-level${d.exhaustion ? " on" : ""}`} aria-live="polite">{d.exhaustion} / 6</span>
        <button type="button" className="small step" aria-label="Raise exhaustion" disabled={!canEdit || d.exhaustion >= 6} onClick={() => setExhaustion(d.exhaustion + 1)}>+</button>
        <button type="button" className="cond-info" aria-label="What does exhaustion do?" aria-expanded={about === "Exhaustion"} onClick={() => setAbout(about === "Exhaustion" ? null : "Exhaustion")}>ⓘ</button>
        {d.exhaustion >= 6 && <span className="pill bad">dead</span>}
      </div>
      {canEdit && (
        <form className="cond-add" onSubmit={(e) => { e.preventDefault(); const c = other.trim().slice(0, 30); if (c && !has(c)) toggle(c); setOther(""); }}>
          <input aria-label="Another condition or effect" placeholder="Something else (Hexed, Blessed...)" value={other} maxLength={30} onChange={(e) => setOther(e.target.value)} />
          <button className="small add-btn" disabled={!other.trim()}>Add</button>
        </form>
      )}
      {about && (
        <div className="cond-rule" role="region" aria-label={`${about} rules`}>
          <b>{about}</b>
          {rule ? <ul className="rest-lines">{rule.text.map((t, i) => <li key={i}>{t}</li>)}</ul> : <p className="muted">No rules text for this one.</p>}
          {about === "Exhaustion" && d.rulesVersion === "2024" && d.exhaustion > 0 && <p className="muted" style={{ margin: "6px 0 0" }}>Right now: d20 Tests are −{2 * d.exhaustion}, Speed is −{5 * d.exhaustion} ft.</p>}
          <p className="muted" style={{ fontSize: 11, margin: "6px 0 0" }}>From the free SRD (CC-BY-4.0), {d.rulesVersion === "2024" ? "SRD 5.2" : "SRD 5.1"}.</p>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------- limited-use features

const RESET_LABEL = { short: "Short rest", long: "Long rest", manual: "Doesn't reset on its own" } as const;
const newId = () => `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;

/**
 * Tap-to-use pips for features that come back on a rest. `live` is the approved list: uses can only be spent on features
 * the server already knows. Adding, renaming or changing a feature goes through DM approval like the rest of the sheet.
 */
export function ResourcesCard({ d, live, canEdit, upd, play }: { d: CharacterData; live: Resource[]; canEdit: boolean; upd: (p: Partial<CharacterData>) => void; play: PlayFn }) {
  const [editing, setEditing] = useState(false);
  const liveIds = new Set(live.map((r) => r.id));
  const setUsed = (r: Resource, used: number) => {
    const resources = d.resources.map((x) => (x.id === r.id ? { ...x, used } : x));
    play({ resourcesUsed: { [r.id]: used } }, { resources });
  };
  const edit = (id: string, patch: Partial<Resource>) => upd({ resources: d.resources.map((r) => (r.id === id ? { ...r, ...patch } : r)) });
  return (
    <div className="card resources-card">
      <div className="row res-head">
        <h3 className="grow" style={{ margin: 0 }}>Limited-use features</h3>
        {canEdit && <button type="button" className="small" onClick={() => setEditing(!editing)} aria-expanded={editing}>{editing ? "Done" : "Edit list"}</button>}
      </div>
      {d.resources.length === 0 && !editing && <p className="muted res-empty">Nothing here yet. Rage, Ki, Channel Divinity, Bardic Inspiration... Tap "Edit list" to add anything you can use only so many times, then tap the circles as you use it. A rest puts the right ones back.</p>}
      {d.resources.map((r) => (
        <div key={r.id} className="resource-row">
          {editing ? (
            <div className="row res-edit">
              <label className="grow">Name<input value={r.name} maxLength={60} placeholder="Rage, Ki points..." onChange={(e) => edit(r.id, { name: e.target.value })} /></label>
              <label className="res-uses">Uses<input type="number" min={1} max={99} value={r.max} onChange={(e) => { const max = Math.max(1, Math.min(99, Number(e.target.value) || 1)); edit(r.id, { max, used: Math.min(r.used, max) }); }} /></label>
              <label>Comes back after
                <select value={r.reset} onChange={(e) => edit(r.id, { reset: e.target.value as Resource["reset"] })}>
                  {(Object.keys(RESET_LABEL) as (keyof typeof RESET_LABEL)[]).map((k) => <option key={k} value={k}>{RESET_LABEL[k]}</option>)}
                </select>
              </label>
              <label>Shown in Play under
                <select value={r.use ?? ""} onChange={(e) => edit(r.id, { use: e.target.value as Resource["use"] })}>
                  <option value="">Features</option>
                  <option value="bonus">Bonus actions</option>
                  <option value="reaction">Reactions</option>
                </select>
              </label>
              <button type="button" className="small danger" aria-label={`Remove ${r.name || "feature"}`} onClick={() => upd({ resources: d.resources.filter((x) => x.id !== r.id) })}>✕</button>
            </div>
          ) : (
            <div className="row res-line">
              <b className="resource-name">{r.name || "Unnamed feature"}</b>
              {liveIds.has(r.id)
                ? (r.max <= 12
                  ? <Pips n={r.max} filled={r.used} color="#e3b866" label={`${r.name} uses`} onSet={(v) => setUsed(r, v)} />
                  : <span className="row res-count"><button type="button" className="small step" disabled={!canEdit || r.used <= 0} onClick={() => setUsed(r, r.used - 1)} aria-label={`${r.name}: one fewer used`}>−</button><span>{r.used} / {r.max} used</span><button type="button" className="small step" disabled={!canEdit || r.used >= r.max} onClick={() => setUsed(r, r.used + 1)} aria-label={`${r.name}: one more used`}>+</button></span>)
                : <span className="muted">Waiting for the DM to approve before it can be used.</span>}
              {r.reset !== "manual" && <span className="muted resource-reset">{`Back on ${r.reset === "short" ? "a short or long" : "a long"} rest`}</span>}
              {r.reset === "manual" && liveIds.has(r.id) && r.used > 0 && <button type="button" className="small" onClick={() => setUsed(r, 0)}>↺ Reset</button>}
            </div>
          )}
          {r.note && !editing && <div className="muted resource-note">{r.note}</div>}
        </div>
      ))}
      {editing && <button type="button" className="small add-feature" onClick={() => upd({ resources: [...d.resources, { id: newId(), name: "", max: 1, used: 0, reset: "long", note: "" }] })}>+ Add a feature</button>}
      {editing && <p className="muted resource-note">Changes to this list are saved with the Save button below (players' changes go to the DM). Tapping circles saves straight away.</p>}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------- PDF download options

const PDF_CHOICES: { key: string; label: string; hint: string }[] = [
  { key: "printer", label: "Printer-friendly", hint: "No parchment background, so it uses far less ink." },
  { key: "cards", label: "Spell cards", hint: "A page of cards with the full text of each spell (free-rules spells only)." },
  { key: "ref", label: "Quick reference", hint: "Combat actions and what each condition does." },
  { key: "large", label: "Larger text", hint: "Easier to read. The sheet may run to an extra page." },
  { key: "fillable", label: "Fillable on a computer or tablet", hint: "Type HP, slots, feature uses and notes right into the PDF." },
];

export function PdfButton({ id }: { id: number }) {
  const [open, setOpen] = useState(false);
  const [on, setOn] = useState<Record<string, boolean>>(() => {
    try { return JSON.parse(localStorage.getItem("gnoll-pdf-options") ?? "{}"); } catch { return {}; }
  });
  const set = (k: string, v: boolean) => { const next = { ...on, [k]: v }; setOn(next); try { localStorage.setItem("gnoll-pdf-options", JSON.stringify(next)); } catch { /* private mode */ } };
  const query = PDF_CHOICES.filter((c) => on[c.key]).map((c) => `${c.key}=1`).join("&");
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, [open]);
  return (
    <span className="pdf-button">
      <button type="button" aria-expanded={open} title="Download a printable PDF of this character sheet" onClick={() => setOpen(!open)}>📄 Download PDF ▾</button>
      {open && (
        <div className="pdf-options card" role="dialog" aria-label="PDF options">
          <b>What should the PDF include?</b>
          {PDF_CHOICES.map((c) => (
            <label key={c.key} className="inline pdf-choice">
              <input type="checkbox" checked={!!on[c.key]} onChange={(e) => set(c.key, e.target.checked)} />
              <span><span>{c.label}</span><br /><span className="muted" style={{ fontSize: 12 }}>{c.hint}</span></span>
            </label>
          ))}
          <div className="row" style={{ gap: 8, marginTop: 8 }}>
            <a className="btn primary" href={`/api/characters/${id}/pdf${query ? `?${query}` : ""}`} onClick={() => setOpen(false)}>Download</a>
            <button type="button" className="small link" onClick={() => setOpen(false)}>Close</button>
          </div>
        </div>
      )}
    </span>
  );
}
