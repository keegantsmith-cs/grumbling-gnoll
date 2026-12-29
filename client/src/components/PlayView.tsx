// The "Play" view of a character sheet: everything you need on your turn, big enough to tap on a phone.
// Attacks, spells you can cast right now, bonus actions and reactions, features with uses, HP, conditions.
// In-play values save straight away (like HP always has); nothing here needs DM approval.
import { useEffect, useMemo, useState } from "react";
import "../play.css";
import { api } from "../api";
import { ABILITIES, ABILITY_NAMES, SKILLS, fmtMod, itemMatchKey, type CharacterData, type Derived, type Resource } from "../../../shared/character";
import { COMBAT_ACTIONS } from "../../../shared/srd-reference";
import { hitDiceLeft } from "../../../shared/rest";
import { ConditionsCard, Pips, RestBar, type PlayFn } from "./SheetPlay";
import { SrdInfo } from "./SrdLookup";

type Roll = (expr: string, label: string) => void;

interface SpellData { name: string; level: number; castingTime: string; range: string; duration: string; attack?: string; save?: string; damage?: string; damageType?: string; desc?: string }

// One request per spell for the whole visit, so flipping between views never re-asks
const spellCache = new Map<string, Promise<SpellData | null>>();
const lookupSpell = (name: string) => {
  const key = name.trim().toLowerCase();
  if (!spellCache.has(key)) spellCache.set(key, api.get<SpellData>(`/srd/spell/${encodeURIComponent(name.trim())}`).catch(() => null));
  return spellCache.get(key)!;
};
function useSpellData(names: string[]) {
  const [data, setData] = useState<Record<string, SpellData | null>>({});
  const key = names.join("|");
  useEffect(() => {
    let live = true;
    Promise.all(names.map(async (n) => [n.trim().toLowerCase(), await lookupSpell(n)] as const)).then((rows) => live && setData(Object.fromEntries(rows)));
    return () => { live = false; };
  }, [key]);
  return (name: string) => data[name.trim().toLowerCase()] ?? null;
}

const ordinal = (n: number) => (n === 1 ? "1st" : n === 2 ? "2nd" : n === 3 ? "3rd" : `${n}th`);
const hitExpr = (bonus: string) => `1d20${bonus && !bonus.startsWith("-") && !bonus.startsWith("+") ? "+" : ""}${bonus || "+0"}`;
/** "8d6 fire" or "1d8+3 slashing" -> the part the dice roller understands */
const diceOf = (damage: string) => (damage.match(/^[\ddD+\-\s]+/)?.[0] ?? "").replace(/\s+/g, "").replace(/[+-]+$/, "");

/** How a spell is cast, from its SRD casting time. */
const timing = (s: SpellData | null): "action" | "bonus" | "reaction" | "long" => {
  const t = (s?.castingTime ?? "1 action").toLowerCase();
  return t.includes("bonus") ? "bonus" : t.includes("reaction") ? "reaction" : /minute|hour/.test(t) ? "long" : "action";
};

export function PlayView({ id, d, dv, live, liveItems = [], canEdit, play, roll, onData, toast, dirty, onEdit }: {
  id: number; d: CharacterData; dv: Derived; live: Resource[]; canEdit: boolean; play: PlayFn; roll: Roll;
  onData: (server: CharacterData) => void; toast: (m: string) => void; dirty: boolean;
  /** the approved sheet's items: only these can be changed from here */
  liveItems?: CharacterData["inventory"];
  /** open the Edit view (to add, remove or rename items) */
  onEdit?: () => void;
}) {
  const [showAll, setShowAll] = useState(false);
  const spellNames = useMemo(() => d.spells.filter((s) => s.name).map((s) => s.name), [d.spells]);
  const spell = useSpellData(spellNames);
  const liveIds = new Set(live.map((r) => r.id));
  const name = d.name || "Character";
  const maxHp = dv.maxHp;

  // ---- hit points ----
  const setHp = (n: number) => { const current = Math.max(0, Math.min(maxHp > 0 ? maxHp : Infinity, Math.round(n))); play({ hp: { current } }, { hp: { ...d.hp, current } }); };
  const hpPct = maxHp > 0 ? Math.max(0, Math.min(100, (d.hp.current / maxHp) * 100)) : 0;
  const down = d.hp.current <= 0;
  const [custom, setCustom] = useState("");

  // ---- spell slots ----
  const slotLevels = dv.spellSlots.map((n, i) => ({ lvl: i + 1, n })).filter((s) => s.n > 0);
  const slotsLeft = (lvl: number) => Math.max(0, (dv.spellSlots[lvl - 1] ?? 0) - (d.spellSlotsUsed[lvl - 1] ?? 0));
  const pactLeft = dv.pact.count > 0 ? Math.max(0, dv.pact.count - d.pactSlotsUsed) : 0;
  /** Which slot levels could cast a spell of this level (pact slots count as their own level) */
  const castOptions = (lvl: number) => {
    const out: { key: string; label: string }[] = [];
    for (const s of slotLevels) if (s.lvl >= lvl && slotsLeft(s.lvl) > 0) out.push({ key: `s${s.lvl}`, label: `${ordinal(s.lvl)}-level slot` });
    if (pactLeft > 0 && dv.pact.level >= lvl) out.push({ key: "pact", label: `Pact slot (${ordinal(dv.pact.level)})` });
    return out;
  };
  const [castAt, setCastAt] = useState<Record<string, string>>({});
  function cast(spellName: string, lvl: number) {
    const opts = castOptions(lvl);
    const pick = opts.find((o) => o.key === castAt[spellName]) ?? opts[0];
    if (!pick) { toast(`No slots left for ${spellName}.`); return; }
    if (pick.key === "pact") play({ pactSlotsUsed: d.pactSlotsUsed + 1 }, { pactSlotsUsed: d.pactSlotsUsed + 1 });
    else {
      const i = Number(pick.key.slice(1)) - 1;
      const arr = [...d.spellSlotsUsed]; arr[i] = (arr[i] ?? 0) + 1;
      play({ spellSlotsUsed: arr }, { spellSlotsUsed: arr });
    }
    toast(`${spellName}: used a ${pick.label}.`);
  }
  const useSlot = (lvl: number, used: number) => { const arr = [...d.spellSlotsUsed]; arr[lvl - 1] = used; play({ spellSlotsUsed: arr }, { spellSlotsUsed: arr }); };

  // ---- feature uses ----
  const setUsed = (r: Resource, used: number) => play({ resourcesUsed: { [r.id]: used } }, { resources: d.resources.map((x) => (x.id === r.id ? { ...x, used } : x)) });
  const featureRow = (r: Resource) => (
    <div key={r.id} className="play-row">
      <div className="play-row-main">
        <b>{r.name || "Unnamed feature"}</b>
        {r.note && <div className="muted" style={{ fontSize: 12 }}>{r.note}</div>}
      </div>
      {liveIds.has(r.id)
        ? (r.max <= 12
          ? <Pips n={r.max} filled={r.used} color="#e3b866" label={`${r.name} uses`} onSet={(v) => setUsed(r, v)} />
          : <span className="row" style={{ gap: 6 }}><button type="button" className="small" disabled={!canEdit || r.used <= 0} onClick={() => setUsed(r, r.used - 1)} aria-label={`${r.name}: one fewer used`}>−</button><span>{r.used}/{r.max}</span><button type="button" className="small" disabled={!canEdit || r.used >= r.max} onClick={() => setUsed(r, r.used + 1)} aria-label={`${r.name}: one more used`}>+</button></span>)
        : <span className="muted" style={{ fontSize: 12 }}>waiting for DM approval</span>}
    </div>
  );
  const features = d.resources.filter((r) => r.name);
  const bonusFeatures = features.filter((r) => r.use === "bonus");
  const reactionFeatures = features.filter((r) => r.use === "reaction");
  const otherFeatures = features.filter((r) => r.use !== "bonus" && r.use !== "reaction");

  // ---- spells ----
  const spells = d.spells.filter((s) => s.name);
  const shown = spells.filter((s) => showAll || s.level === 0 || s.prepared);
  const hiddenCount = spells.length - shown.length;
  const byTiming = (t: "action" | "bonus" | "reaction" | "long") => shown.filter((s) => timing(spell(s.name)) === t);
  const spellRow = (s: CharacterData["spells"][number]) => {
    const sd = spell(s.name);
    const opts = s.level > 0 ? castOptions(s.level) : [];
    const canCast = s.level === 0 || opts.length > 0;
    const detail = [sd?.castingTime && timing(sd) === "long" ? sd.castingTime : "", sd?.range, sd?.duration && sd.duration !== "Instantaneous" ? sd.duration : "", sd?.save ? `DC ${dv.spellSaveDC ?? "?"} ${sd.save} save` : ""].filter(Boolean).join(" · ");
    const conc = /concentration/i.test(sd?.duration ?? "");
    return (
      <div key={`${s.name}-${s.level}`} className={`play-row spell${canCast ? "" : " dim"}`}>
        <div className="play-row-main">
          <b>{s.name}{conc ? " (C)" : ""}</b> <SrdInfo type="spell" name={s.name} />
          <div className="muted" style={{ fontSize: 12 }}>{s.level === 0 ? "Cantrip" : ordinal(s.level)}{detail ? ` · ${detail}` : ""}{!s.prepared && s.level > 0 ? " · not prepared" : ""}</div>
        </div>
        <div className="play-row-actions">
          {sd?.attack && <button type="button" className="play-roll" onClick={() => roll(hitExpr(fmtMod(dv.spellAttack ?? dv.proficiencyBonus)), `${name}: ${s.name} attack`)}>🎲 {fmtMod(dv.spellAttack ?? dv.proficiencyBonus)}</button>}
          {sd?.damage && <button type="button" className="play-roll" onClick={() => roll(diceOf(sd.damage!), `${name}: ${s.name} damage (${sd.damageType ?? ""})`)}>💥 {sd.damage}</button>}
          {s.level > 0 && opts.length > 1 && (
            <select aria-label={`Slot to use for ${s.name}`} value={castAt[s.name] ?? opts[0].key} onChange={(e) => setCastAt({ ...castAt, [s.name]: e.target.value })} style={{ width: "auto" }}>
              {opts.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
            </select>
          )}
          {s.level > 0 && <button type="button" className="play-cast" disabled={!canEdit || !canCast} onClick={() => cast(s.name, s.level)}>{canCast ? "Cast" : "No slots"}</button>}
        </div>
      </div>
    );
  };
  const section = (title: string, hint: string | null, children: React.ReactNode, empty?: string) => (
    <div className="card play-card">
      <h3>{title}</h3>
      {hint && <p className="muted" style={{ margin: "-4px 0 6px", fontSize: 12 }}>{hint}</p>}
      {children}
      {empty && <p className="muted" style={{ margin: 0 }}>{empty}</p>}
    </div>
  );

  // ---- equipment: coins, counts, worn and attuned save straight away ----
  const [openItem, setOpenItem] = useState<Set<number>>(new Set());
  const onSheet = (n: string) => !!n.trim() && liveItems.some((x) => itemMatchKey(x.name) === itemMatchKey(n));
  const setItem = (i: number, patch: { qty?: number; equipped?: boolean; attuned?: boolean }) => {
    const it = d.inventory[i];
    play({ items: [{ index: i, name: it.name, ...patch }] }, { inventory: d.inventory.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
  };
  const setCoin = (k: keyof CharacterData["currency"], v: number) => { const currency = { ...d.currency, [k]: Math.max(0, Math.round(v) || 0) }; play({ currency: { [k]: currency[k] } }, { currency }); };
  const items = d.inventory.map((it, i) => ({ it, i })).filter(({ it }) => it.name.trim());
  const attunedCount = d.inventory.filter((x) => x.attuned).length;

  const hasSpells = spells.length > 0 || slotLevels.length > 0 || dv.pact.count > 0;
  const dice = hitDiceLeft(d);

  return (
    <div className="play-view">
      {dirty && <div className="notice">You have edits that aren't saved yet. Switch to <b>Edit</b> to save or send them.</div>}

      {/* HP and the numbers you check every turn */}
      <div className="card play-hp">
        <div className="play-hp-top">
          <div className="play-hp-num" aria-live="polite"><span className="big">{d.hp.current}</span><span className="muted"> / {maxHp}</span>{d.hp.temp > 0 && <span className="pill"> +{d.hp.temp} temp</span>}</div>
          <div className="play-hp-buttons" role="group" aria-label="Change hit points">
            {[-5, -1, 1, 5].map((n) => <button key={n} type="button" className={n < 0 ? "hp-down" : "hp-up"} disabled={!canEdit} onClick={() => setHp(d.hp.current + n)}>{n > 0 ? `+${n}` : `−${-n}`}</button>)}
          </div>
        </div>
        <div className="hp-bar" role="img" aria-label={`${d.hp.current} of ${maxHp} hit points`}><div className="hp-fill" style={{ width: `${hpPct}%` }} /></div>
        {down && (
          <div className="row play-death" style={{ gap: 10, alignItems: "center", marginTop: 6 }} role="group" aria-label="Death saves">
            <b>☠ Death saves</b>
            <span className="pip-group">Successes <Pips label="Death save successes" n={3} filled={d.deathSaves.successes} color="#6aa05a" onSet={(v) => play({ deathSaves: { ...d.deathSaves, successes: v } }, { deathSaves: { ...d.deathSaves, successes: v } })} /></span>
            <span className="pip-group">Failures <Pips label="Death save failures" n={3} filled={d.deathSaves.failures} color="#b5432c" onSet={(v) => play({ deathSaves: { ...d.deathSaves, failures: v } }, { deathSaves: { ...d.deathSaves, failures: v } })} /></span>
            <button type="button" className="small" onClick={() => roll("1d20", `${name}: death saving throw`)}>🎲 Roll</button>
          </div>
        )}
      </div>
      <div className="card play-vitals-card">
        <div className="play-vitals">
          <button type="button" className="stat-box" onClick={() => roll(`1d20${dv.initiative >= 0 ? "+" : ""}${dv.initiative}`, `${name}: Initiative`)} title="Roll initiative"><div className="v">{fmtMod(dv.initiative)}</div><div className="k">Init</div></button>
          <div className="stat-box"><div className="v">{dv.ac}</div><div className="k">AC</div></div>
          <div className="stat-box"><div className="v">{d.speed}</div><div className="k">Speed</div></div>
          <div className="stat-box"><div className="v">{dv.passivePerception}</div><div className="k">Passive Perc.</div></div>
        </div>
        <form className="play-hp-custom" onSubmit={(e) => { e.preventDefault(); const n = Number(custom); if (Number.isFinite(n) && n !== 0) setHp(d.hp.current + n); setCustom(""); }}>
          <input inputMode="numeric" aria-label="Amount of damage or healing (use a minus for damage)" placeholder="Other amount, e.g. -12" value={custom} onChange={(e) => setCustom(e.target.value.replace(/[^\d+-]/g, ""))} disabled={!canEdit} />
          <button className="small" disabled={!canEdit || !custom}>Apply</button>
        </form>
        <div className="row" style={{ gap: 10, alignItems: "center", marginTop: 8 }}>
          <label className="inline">Temp HP <input type="number" min={0} value={d.hp.temp} style={{ width: 70 }} disabled={!canEdit} onChange={(e) => { const temp = Math.max(0, Number(e.target.value) || 0); play({ hp: { temp } }, { hp: { ...d.hp, temp } }); }} /></label>
          <label className="inline"><input type="checkbox" checked={d.inspiration} disabled={!canEdit} onChange={(e) => play({ inspiration: e.target.checked }, { inspiration: e.target.checked })} /> {d.rulesVersion === "2024" ? "Heroic Inspiration" : "Inspiration"}</label>
        </div>
        {(d.conditions.length > 0 || d.exhaustion > 0) && (
          <div className="row" style={{ gap: 6, marginTop: 8 }} aria-label="Active conditions">
            {d.conditions.map((c) => <span key={c} className="pill bad">{c}</span>)}
            {d.exhaustion > 0 && <span className="pill bad">Exhaustion {d.exhaustion}</span>}
          </div>
        )}
      </div>

      {section("Attacks", null, d.attacks.filter((a) => a.name).map((a, i) => {
        const bonus = a.bonus || "";
        return (
          <div key={i} className="play-row">
            <div className="play-row-main">
              <b>{a.name}</b>{d.rulesVersion === "2024" && a.mastery && <span className="pill"> {a.mastery}</span>}
              {a.notes && <div className="muted" style={{ fontSize: 12 }}>{a.notes}</div>}
            </div>
            <div className="play-row-actions">
              <button type="button" className="play-roll" onClick={() => roll(hitExpr(bonus), `${name}: ${a.name} attack`)}>🎲 {bonus || "+0"} to hit</button>
              <button type="button" className="play-roll" onClick={() => roll(diceOf(a.damage) || "1d4", `${name}: ${a.name} damage`)}>💥 {a.damage || "damage"}</button>
            </div>
          </div>
        );
      }), d.attacks.some((a) => a.name) ? undefined : "No attacks listed yet. Add them in Edit.")}

      {hasSpells && section("Spells you can cast now", dv.spellAbility ? `Spell save DC ${dv.spellSaveDC} · spell attack ${fmtMod(dv.spellAttack ?? 0)}` : null, (
        <>
          {(slotLevels.length > 0 || dv.pact.count > 0) && (
            <div className="play-slots" aria-label="Spell slots">
              {slotLevels.map((s) => (
                <div key={s.lvl} className="row" style={{ gap: 8, alignItems: "center" }}>
                  <span style={{ width: 84 }}>{ordinal(s.lvl)} level</span>
                  <Pips label={`Level ${s.lvl} slots used`} n={s.n} filled={d.spellSlotsUsed[s.lvl - 1] ?? 0} color="#e3b866" onSet={(v) => useSlot(s.lvl, v)} />
                  <span className="muted">{slotsLeft(s.lvl)} left</span>
                </div>
              ))}
              {dv.pact.count > 0 && (
                <div className="row" style={{ gap: 8, alignItems: "center" }}>
                  <span style={{ width: 84 }}>Pact ({ordinal(dv.pact.level)})</span>
                  <Pips label="Pact slots used" n={dv.pact.count} filled={d.pactSlotsUsed} color="#a77ad6" onSet={(v) => play({ pactSlotsUsed: v }, { pactSlotsUsed: v })} />
                  <span className="muted">{pactLeft} left</span>
                </div>
              )}
            </div>
          )}
          {byTiming("action").map(spellRow)}
          {byTiming("long").length > 0 && <><h4 className="play-sub">Takes longer than a turn</h4>{byTiming("long").map(spellRow)}</>}
          {hiddenCount > 0 && !showAll && <button type="button" className="small" onClick={() => setShowAll(true)}>Show {hiddenCount} unprepared spell{hiddenCount === 1 ? "" : "s"}</button>}
          {showAll && spells.some((s) => !s.prepared && s.level > 0) && <button type="button" className="small" onClick={() => setShowAll(false)}>Hide unprepared spells</button>}
        </>
      ))}

      {section("Bonus actions", null, (
        <>
          {bonusFeatures.map(featureRow)}
          {byTiming("bonus").map(spellRow)}
        </>
      ), bonusFeatures.length + byTiming("bonus").length ? undefined : "Nothing marked as a bonus action. In Edit, mark a feature as a bonus action and it shows up here. Bonus-action spells appear here automatically.")}

      {section("Reactions", null, (
        <>
          {reactionFeatures.map(featureRow)}
          {byTiming("reaction").map(spellRow)}
          <div className="play-row"><div className="play-row-main"><b>Opportunity attack</b><div className="muted" style={{ fontSize: 12 }}>When a creature you can see leaves your reach: one melee attack, using your reaction.</div></div></div>
        </>
      ))}

      {otherFeatures.length > 0 && section("Features with uses", "Tap a circle when you use one. A rest brings the right ones back.", otherFeatures.map(featureRow))}

      <details className="card play-card play-equipment" open={items.length > 0 && items.length <= 8}>
        <summary><b>🎒 Equipment</b> <span className="muted" style={{ fontSize: 13 }}>{items.length} item{items.length === 1 ? "" : "s"} · {d.currency.gp} gp</span></summary>
        <div className="play-coins" role="group" aria-label="Coins">
          {(["cp", "sp", "ep", "gp", "pp"] as const).map((k) => (
            <label key={k} className="coin">{k.toUpperCase()}<input type="number" min={0} inputMode="numeric" disabled={!canEdit} value={d.currency[k]} onChange={(e) => setCoin(k, Number(e.target.value))} /></label>
          ))}
        </div>
        {items.length === 0 && <p className="muted" style={{ margin: "6px 0" }}>No items yet.</p>}
        {items.map(({ it, i }) => {
          const live = onSheet(it.name);
          const open = openItem.has(i);
          const hasMore = !!(it.description?.trim() || it.notes?.trim());
          return (
            <div key={i} className={`play-row play-item${it.qty <= 0 ? " dim" : ""}`}>
              <div className="play-row-main">
                <div className="row" style={{ gap: 4, flexWrap: "nowrap", alignItems: "center" }}>
                  {hasMore && <button type="button" className="small item-toggle" aria-expanded={open} aria-label={`${open ? "Hide" : "Show"} details of ${it.name}`} onClick={() => setOpenItem((s) => { const n = new Set(s); if (n.has(i)) n.delete(i); else n.add(i); return n; })}>{open ? "▾" : "▸"}</button>}
                  <b>{it.name}</b> <SrdInfo type="equipment" name={it.name} own={it.description} />
                </div>
                {!open && it.notes?.trim() && <div className="muted" style={{ fontSize: 12 }}>{it.notes}</div>}
                {open && (
                  <div className="play-item-desc">
                    {it.notes?.trim() && <div className="muted" style={{ fontSize: 12 }}>{it.notes}</div>}
                    {it.description?.trim() && <div style={{ whiteSpace: "pre-wrap", fontSize: 14 }}>{it.description}</div>}
                  </div>
                )}
              </div>
              <div className="play-row-actions">
                {live ? (
                  <>
                    <span className="row" style={{ gap: 4, flexWrap: "nowrap" }} role="group" aria-label={`How many ${it.name}`}>
                      <button type="button" className="small" disabled={!canEdit || it.qty <= 0} onClick={() => setItem(i, { qty: it.qty - 1 })} aria-label={`Use one ${it.name}`} title="Use one / one fewer">−</button>
                      <span className="play-qty">{it.qty}</span>
                      <button type="button" className="small" disabled={!canEdit} onClick={() => setItem(i, { qty: it.qty + 1 })} aria-label={`One more ${it.name}`}>+</button>
                    </span>
                    <label className="inline" style={{ margin: 0 }}><input type="checkbox" disabled={!canEdit} checked={it.equipped} onChange={(e) => setItem(i, { equipped: e.target.checked })} />Worn</label>
                    <label className="inline" style={{ margin: 0 }}><input type="checkbox" disabled={!canEdit} checked={it.attuned} onChange={(e) => setItem(i, { attuned: e.target.checked })} />Attuned</label>
                  </>
                ) : <span className="muted" style={{ fontSize: 12 }}>{it.qty > 1 ? `${it.qty} · ` : ""}waiting for DM approval</span>}
              </div>
            </div>
          );
        })}
        {attunedCount > 3 && <div className="error">More than 3 attuned items. 5e allows 3.</div>}
        <div className="row" style={{ marginTop: 6, gap: 8, alignItems: "center" }}>
          {canEdit && onEdit && <button type="button" className="small" onClick={onEdit}>✎ Add, remove or rename items</button>}
          <span className="muted" style={{ fontSize: 12 }}>Coins, counts, worn and attuned save right away.{canEdit && onEdit ? " New items and descriptions are added in Edit." : ""}</span>
        </div>
      </details>

      <details className="card play-card">
        <summary><b>Saving throws &amp; skills</b></summary>
        <div className="play-rolls">
          {ABILITIES.map((a) => <button key={a} type="button" className="play-roll" onClick={() => roll(`1d20${dv.saves[a] >= 0 ? "+" : ""}${dv.saves[a]}`, `${name}: ${ABILITY_NAMES[a]} save`)}>{ABILITY_NAMES[a].slice(0, 3)} save {fmtMod(dv.saves[a])}{d.saveProficiencies.includes(a) ? " ●" : ""}</button>)}
        </div>
        <div className="play-rolls">
          {SKILLS.map((s) => <button key={s.key} type="button" className="play-roll" onClick={() => roll(`1d20${dv.skills[s.key] >= 0 ? "+" : ""}${dv.skills[s.key]}`, `${name}: ${s.name}`)}>{s.name} {fmtMod(dv.skills[s.key])}{d.skillExpertise.includes(s.key) ? " ◎" : d.skillProficiencies.includes(s.key) ? " ●" : ""}</button>)}
        </div>
        <p className="muted" style={{ fontSize: 11, margin: "6px 0 0" }}>● proficient · ◎ expertise</p>
      </details>

      <details className="card play-card">
        <summary><b>Standard actions</b> <span className="muted">(what anyone can do on a turn)</span></summary>
        {COMBAT_ACTIONS.map((a) => <div key={a.name} className="play-row"><div className="play-row-main"><b>{a.name}</b><div className="muted" style={{ fontSize: 12 }}>{a.text}</div></div></div>)}
      </details>

      <details className="card play-card" open={d.conditions.length > 0 || d.exhaustion > 0}>
        <summary><b>Conditions &amp; exhaustion</b></summary>
        <ConditionsCard d={d} canEdit={canEdit} play={play} bare />
      </details>

      <div className="card play-card">
        <h3>Rest</h3>
        {dice.length > 0 && <p className="muted" style={{ margin: "-4px 0 6px" }}>Hit dice left: {dice.map((p) => `${p.left}d${p.die}`).join(" + ")}</p>}
        <RestBar id={id} d={d} canEdit={canEdit} toast={toast} onData={(server) => onData(server)} />
      </div>
    </div>
  );
}

