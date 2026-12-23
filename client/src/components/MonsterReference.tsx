import { useEffect, useMemo, useState } from "react";
import { api } from "../api";
import { StatBlock } from "./StatBlock";

// The DM's monster reference: search the campaign's Compendium (monsters, and NPCs with stat blocks) and the free SRD,
// open full stat blocks, and pin the ones you need for tonight's fight. DM-only: it's only shown to the DM, and the
// Compendium only sends stat blocks to the DM anyway.

interface Hit { key: string; name: string; detail: string; entryId?: number; srdName?: string }
interface Pinned { key: string; name: string; m: any }

const PIN_KEY = (campaignId: number) => `gnoll.monsterRef.${campaignId}`;
const loadPins = (campaignId: number): Pinned[] => { try { return JSON.parse(localStorage.getItem(PIN_KEY(campaignId)) ?? "[]"); } catch { return []; } };
const savePins = (campaignId: number, p: Pinned[]) => { try { localStorage.setItem(PIN_KEY(campaignId), JSON.stringify(p.slice(0, 12))); } catch { /* private window: pins just aren't remembered */ } };
/** "Goblin 3" and "Goblin (2)" are both goblins */
const baseName = (n: string) => n.replace(/\s+\d+$/, "").replace(/\s*\(\d+\)$/, "").trim();

export function MonsterReference({ campaignId, onMap = [], compact = false }: { campaignId: number; onMap?: string[]; compact?: boolean }) {
  const [entries, setEntries] = useState<any[]>([]);
  const [q, setQ] = useState("");
  const [srd, setSrd] = useState<Hit[]>([]);
  const [open, setOpen] = useState<Pinned | null>(null);
  const [pins, setPins] = useState<Pinned[]>(() => loadPins(campaignId));
  const [err, setErr] = useState("");

  useEffect(() => {
    api.get<any[]>(`/campaigns/${campaignId}/compendium`).then((list) => setEntries(list.filter((e) => e.kind === "monster" || (e.kind === "npc" && e.data?.statblock)))).catch(() => {});
  }, [campaignId]);
  useEffect(() => {
    if (q.trim().length < 2) { setSrd([]); return; }
    const t = setTimeout(() => api.get<any[]>(`/srd/search?type=monster&q=${encodeURIComponent(q)}&limit=8`)
      .then((r) => setSrd(r.map((m) => ({ key: `s${m.name}`, name: m.name, detail: `SRD · CR ${m.challenge_rating} · AC ${m.armor_class} · ${m.hit_points} HP`, srdName: m.name })))).catch(() => {}), 150);
    return () => clearTimeout(t);
  }, [q]);

  const ql = q.trim().toLowerCase();
  const mine: Hit[] = entries
    .filter((e) => !ql || e.name.toLowerCase().includes(ql))
    .slice(0, ql ? 8 : 6)
    .map((e) => {
      const sb = e.kind === "npc" ? e.data.statblock : e.data;
      return { key: `c${e.id}`, name: e.name, detail: `${e.kind === "npc" ? "NPC" : "Your Compendium"}${sb?.challenge_rating ? ` · CR ${sb.challenge_rating}` : ""}${sb?.armor_class ? ` · AC ${sb.armor_class}` : ""}${sb?.hit_points ? ` · ${sb.hit_points} HP` : ""}${e.status === "draft" ? " · draft" : ""}`, entryId: e.id };
    });
  const results = ql ? [...mine, ...srd.filter((s) => !mine.some((m) => m.name.toLowerCase() === s.name.toLowerCase()))] : mine;
  const mapNames = useMemo(() => [...new Set(onMap.map(baseName).filter(Boolean))].slice(0, 12), [onMap]);

  /** The stat block for a search result, or for a name (from a token on the map): your Compendium first, then the SRD. */
  async function show(hit: Hit | string) {
    setErr("");
    const h: Hit | undefined = typeof hit === "string"
      ? (() => { const e = entries.find((x) => x.name.toLowerCase() === hit.toLowerCase()); return e ? { key: `c${e.id}`, name: e.name, detail: "", entryId: e.id } : { key: `s${hit}`, name: hit, detail: "", srdName: hit }; })()
      : hit;
    try {
      let m: any;
      if (h.entryId) { const e = entries.find((x) => x.id === h.entryId); m = e?.kind === "npc" ? e.data.statblock : e?.data; }
      else m = await api.get(`/srd/monster/${encodeURIComponent(h.srdName!)}`);
      if (!m) throw new Error("No stat block saved for that one");
      setOpen({ key: h.key, name: h.name, m: { ...m, name: m.name || h.name } });
    } catch { setErr(`No stat block found for "${h.name}". It may only be in a book you own: add it in the 📖 Compendium.`); }
  }
  const pin = (p: Pinned) => { const next = [p, ...pins.filter((x) => x.key !== p.key)]; setPins(next); savePins(campaignId, next); };
  const unpin = (key: string) => { const next = pins.filter((x) => x.key !== key); setPins(next); savePins(campaignId, next); };

  return (
    <div className={`monster-ref${compact ? " compact" : ""}`}>
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Look up a monster: goblin, owlbear, your NPCs…" aria-label="Search monsters" />
      {mapNames.length > 0 && (
        <div className="monster-ref-chips" aria-label="Monsters on the map">
          <span className="muted">On the map:</span>
          {mapNames.map((n) => <button key={n} type="button" className="small" onClick={() => show(n)}>{n}</button>)}
        </div>
      )}
      {results.length > 0 && (
        <div className="monster-ref-results">
          {!ql && <div className="muted" style={{ fontSize: 12 }}>From your Compendium</div>}
          {results.map((h) => (
            <button key={h.key} type="button" className={`monster-ref-hit${open?.key === h.key ? " active" : ""}`} onClick={() => show(h)}>
              <b>{h.name}</b> <span className="muted">{h.detail}</span>
            </button>
          ))}
        </div>
      )}
      {ql.length >= 2 && results.length === 0 && <p className="muted">Nothing matches "{q}". Monsters from your own books can be added in the 📖 Compendium.</p>}
      {err && <p className="error">{err}</p>}

      {open && (
        <div className="monster-ref-open">
          <div className="row" style={{ gap: 6, marginBottom: 4 }}>
            <span className="grow" />
            {!pins.some((p) => p.key === open.key) && <button type="button" className="small" onClick={() => pin(open)} title="Keep it here for the fight">📌 Pin</button>}
            <button type="button" className="small" onClick={() => setOpen(null)} aria-label="Close stat block">✕</button>
          </div>
          <StatBlock m={open.m} />
        </div>
      )}

      {pins.length > 0 && (
        <div className="monster-ref-pins">
          <div className="muted" style={{ fontSize: 12, margin: "8px 0 4px" }}>📌 Pinned for tonight (only on this device)</div>
          {pins.map((p) => (
            <details key={p.key} className="monster-ref-pin">
              <summary>
                <b>{p.name}</b> <span className="muted">AC {p.m.armor_class} · {p.m.hit_points} HP · CR {p.m.challenge_rating}</span>
                <button type="button" className="small right" onClick={(e) => { e.preventDefault(); unpin(p.key); }} aria-label={`Unpin ${p.name}`}>✕</button>
              </summary>
              <StatBlock m={p.m} />
            </details>
          ))}
        </div>
      )}
    </div>
  );
}
