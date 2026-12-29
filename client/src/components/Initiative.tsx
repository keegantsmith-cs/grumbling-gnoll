import { PreparedEncounters } from "./PreparedEncounters";
import { useState } from "react";
import type { CampaignSocket, Token } from "../socket";
import type { Campaign } from "../pages/Campaign";
import { useStatus } from "../hooks";
import { HpBar, tokenForEntry } from "./CombatPanel";

export function InitiativePanel({ campaign, live }: { campaign: Campaign; live: CampaignSocket }) {
  const { status } = useStatus();
  const { round, turn, entries } = live.initiative;
  const [f, setF] = useState({ name: "", init: "", bonus: "" , hidden: false });
  const emit = (p: object) => live.socket?.emit("initiative", p);
  const dm = campaign.isDM;
  return (
    <div>
      <div className="row" style={{ marginBottom: 8 }}>
        <h3 className="grow" style={{ margin: 0 }}>Round {round}</h3>
        {dm && <>
          <button className="small" onClick={() => emit({ op: "prev" })} aria-label="Previous turn" title="Previous turn">◀</button>
          <button className="small primary" onClick={() => emit({ op: "next" })}>Next turn ▶</button>
        </>}
      </div>
      <ul className="init-list">
        {entries.map((e, i) => {
          // A monster at 0 HP is skipped by "Next turn": show it greyed out (the DM can still bring it back with healing)
          const tok = e.hidden && !dm ? undefined : tokenForEntry(e, live.map?.tokens ?? []);
          const downed = !!tok && !tok.characterId && !tok.controlledBy && (tok.hp != null ? tok.hp <= 0 : tok.health === "down");
          return (
          <li key={e.id} className={`${i === turn ? "current" : ""}${downed ? " downed" : ""}`.trim()} aria-current={i === turn ? "step" : undefined}>
            {dm ? (
              <input className="score" type="number" aria-label={`Initiative for ${e.name}`} defaultValue={e.init ?? 0} onBlur={(ev) => emit({ op: "set", id: e.id, init: ev.target.value })} style={{ width: 52, padding: 2 }} />
            ) : <span className="score">{e.init ?? "?"}</span>}
            <span className="grow">
              {e.name} {downed && <span className="pill bad" title="Down: skipped in the turn order. Heal it to bring it back.">☠ down · skipped</span>} {e.hidden && dm && <span className="muted">(hidden)</span>}
              <TokenStatus t={e.hidden && !dm ? undefined : tokenForEntry(e, live.map?.tokens ?? [])} />
            </span>
            {dm && <button className="small" title={e.hidden ? "Show to players" : "Hide from players"} aria-label={e.hidden ? `Show ${e.name} to players` : `Hide ${e.name} from players`} onClick={() => emit({ op: "set", id: e.id, hidden: !e.hidden })}>{e.hidden ? "🙈" : "👁"}</button>}
            {(dm || e.ownerId === status.user?.id) && dm && <button className="small danger" aria-label={`Remove ${e.name}`} title="Remove from turn order" onClick={() => emit({ op: "remove", id: e.id })}>✕</button>}
          </li>
          );
        })}
      </ul>
      {entries.length === 0 && <p className="muted">No one in the turn order yet. {dm ? "Monsters you add to the map join automatically; add anyone else below." : "Roll for your character below when the DM calls for initiative."}</p>}
      {dm && (
        <details className="init-prepared" open={entries.length === 0}>
          <summary><b>⚔️ Prepared encounters</b> <span className="muted" style={{ fontSize: 12 }}>start one in a tap</span></summary>
          <PreparedEncounters campaign={campaign} live={live} compact />
        </details>
      )}
      <hr />
      <h3 style={{ marginBottom: 6 }}>{dm ? "Add to the turn order" : "Join the turn order"}</h3>
      <form onSubmit={(e) => {
        e.preventDefault();
        if (dm && !f.name.trim()) return;
        if (f.init !== "") emit({ op: "add", name: f.name, init: Number(f.init), hidden: f.hidden });
        else emit({ op: "roll", name: f.name, bonus: Number(f.bonus) || 0, hidden: f.hidden });
        setF({ ...f, name: "", init: "", bonus: "" });
      }}>
        <label>Name<input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder={dm ? "Goblin 1" : "Leave blank to use your character"} /></label>
        <div className="row">
          <label className="grow">Roll with bonus<input type="number" value={f.bonus} onChange={(e) => setF({ ...f, bonus: e.target.value })} placeholder="+2" /></label>
          <label className="grow">or enter result<input type="number" value={f.init} onChange={(e) => setF({ ...f, init: e.target.value })} /></label>
        </div>
        {dm && <label className="inline"><input type="checkbox" checked={f.hidden} onChange={(e) => setF({ ...f, hidden: e.target.checked })} /> Hidden</label>}
        <div className="row" style={{ marginTop: 6 }}>
          <button className="primary">{f.init !== "" ? "Add" : "Roll & add"}</button>
          {dm && <button type="button" className="danger right" onClick={() => confirm("End combat and clear the turn order?") && emit({ op: "clear" })}>End combat</button>}
        </div>
      </form>
    </div>
  );
}

/** HP, AC, conditions, concentration and death saves, at a glance under a name in the turn order. */
function TokenStatus({ t }: { t?: Token }) {
  if (!t) return null;
  const conds = t.conditions.split(",").map((c) => c.trim()).filter(Boolean);
  const down = t.hp != null && t.hp <= 0;
  const ds = t.deathSaves;
  return (
    <span className="init-status">
      <HpBar t={t} />
      {t.ac != null && <span className="pill" title="Armor Class">🛡 {t.ac}</span>}
      {t.concentrating && <span className="pill warn" title={`Concentrating on ${t.concentrating}`}>🔵</span>}
      {down && ds && t.characterId != null && <span className="pill bad" title={`Death saves: ${ds.successes} successes, ${ds.failures} failures`}>☠ {"✓".repeat(ds.successes) || "–"} / {"✗".repeat(ds.failures) || "–"}</span>}
      {conds.map((c) => <span key={c} className="pill bad">{c}</span>)}
    </span>
  );
}
