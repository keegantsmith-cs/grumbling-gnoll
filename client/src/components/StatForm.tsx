import { useEffect, useState } from "react";

// A friendly form for a monster stat block or magic item, instead of editing raw text with quotes and commas.
// It works for any shape: known fields get proper boxes, lists of abilities get one card each, and anything unusual
// falls back to a small text box for just that field.

const LABELS: Record<string, string> = {
  armor_class: "Armor Class", armor_note: "Armor (e.g. natural armor)", hit_points: "Hit points", hit_dice: "Hit dice (e.g. 2d6)",
  challenge_rating: "Challenge rating", proficiency_bonus: "Proficiency bonus", saving_throws: "Saving throws (e.g. Dex +4, Wis +2)",
  skills: "Skills (e.g. Stealth +6)", damage_vulnerabilities: "Damage vulnerabilities", damage_resistances: "Damage resistances",
  damage_immunities: "Damage immunities", condition_immunities: "Condition immunities", bonus_actions: "Bonus actions",
  legendary_actions: "Legendary actions", item_type: "Item type", requires_attunement: "Requires attunement", attunement_note: "Attunement (e.g. by a wizard)",
  conversion_notes: "Conversion notes (for you)", source_page: "Source page", lore: "Lore",
};
const ABILITIES = ["str", "dex", "con", "int", "wis", "cha"];
const LONG = /^(description|desc|lore|conversion_notes|notes|text|markdown)$/;
const RARITIES = ["mundane", "common", "uncommon", "rare", "very rare", "legendary", "artifact", "varies"];
const label = (k: string) => LABELS[k] ?? k.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
const mod = (n: number) => { const m = Math.floor((Number(n) - 10) / 2); return m >= 0 ? `+${m}` : String(m); };

/** A list of {name, description} entries (traits, actions...). */
const isNamedList = (v: unknown): v is { name: string; description?: string; desc?: string }[] =>
  Array.isArray(v) && v.every((x) => x && typeof x === "object" && !Array.isArray(x) && "name" in x);

export function StatForm({ value, onChange, kind }: { value: Record<string, any>; onChange: (v: Record<string, any>) => void; kind?: string }) {
  const set = (k: string, v: unknown) => onChange({ ...value, [k]: v });
  const keys = Object.keys(value);
  const hasAbilities = ABILITIES.every((a) => typeof value[a] === "number");
  // Short fields sit side by side; long text and lists get the full width
  const listKeys = keys.filter((k) => isNamedList(value[k]) || (Array.isArray(value[k]) && value[k].length === 0 && /actions|traits|reactions/.test(k)));
  const simple = keys.filter((k) => !listKeys.includes(k) && !(hasAbilities && ABILITIES.includes(k)));
  return (
    <div className="stat-form">
      <div className="stat-form-grid">
        {simple.filter((k) => !LONG.test(k) && !(typeof value[k] === "string" && value[k].length > 90)).map((k) => (
          <Field key={k} k={k} v={value[k]} set={(v) => set(k, v)} kind={kind} />
        ))}
      </div>
      {hasAbilities && (
        <div className="stat-form-abilities">
          {ABILITIES.map((a) => (
            <label key={a}>{a.toUpperCase()} <span className="muted">{mod(value[a])}</span>
              <input type="number" min={1} max={30} value={value[a]} onChange={(e) => set(a, Number(e.target.value) || 0)} />
            </label>
          ))}
        </div>
      )}
      {simple.filter((k) => LONG.test(k) || (typeof value[k] === "string" && value[k].length > 90)).map((k) => (
        <label key={k}>{label(k)}<textarea rows={k === "conversion_notes" ? 2 : 5} value={value[k] ?? ""} onChange={(e) => set(k, e.target.value)} /></label>
      ))}
      {listKeys.map((k) => <NamedList key={k} title={label(k)} items={value[k] ?? []} set={(v) => set(k, v)} />)}
    </div>
  );
}

function Field({ k, v, set, kind }: { k: string; v: any; set: (v: unknown) => void; kind?: string }) {
  if (typeof v === "boolean") return <label className="inline"><input type="checkbox" checked={v} onChange={(e) => set(e.target.checked)} /> {label(k)}</label>;
  if (typeof v === "number") return <label>{label(k)}<input type="number" value={v} onChange={(e) => set(e.target.value === "" ? 0 : Number(e.target.value))} /></label>;
  if (k === "rarity" && kind === "item") {
    return <label>Rarity<select value={v ?? ""} onChange={(e) => set(e.target.value)}>{[...new Set([...RARITIES, String(v ?? "")])].filter(Boolean).map((r) => <option key={r}>{r}</option>)}</select></label>;
  }
  if (typeof v === "string" || v == null) return <label>{label(k)}<input value={v ?? ""} onChange={(e) => set(e.target.value)} /></label>;
  return <JsonField k={k} v={v} set={set} />;
}

/** Anything unusual (nested lists, numbers with notes...) is edited as text for just that one field. */
function JsonField({ k, v, set }: { k: string; v: unknown; set: (v: unknown) => void }) {
  const [text, setText] = useState(JSON.stringify(v, null, 1));
  const [bad, setBad] = useState(false);
  useEffect(() => { setText(JSON.stringify(v, null, 1)); setBad(false); }, [JSON.stringify(v)]);
  return (
    <label className="stat-form-wide">{label(k)} <span className="muted" style={{ fontSize: 11 }}>(advanced: keep the quotes and brackets)</span>
      <textarea rows={3} style={{ fontFamily: "monospace", fontSize: 12, borderColor: bad ? "var(--red)" : undefined }} value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => { try { set(JSON.parse(text)); setBad(false); } catch { setBad(true); } }} />
      {bad && <span className="error" style={{ fontSize: 12 }}>This field isn't valid yet, so it hasn't changed. Check for a missing quote, comma or bracket.</span>}
    </label>
  );
}

function NamedList({ title, items, set }: { title: string; items: any[]; set: (v: any[]) => void }) {
  const textKey = (x: any) => ("desc" in x && !("description" in x) ? "desc" : "description");
  const upd = (i: number, patch: Record<string, unknown>) => set(items.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  return (
    <fieldset className="stat-form-list">
      <legend>{title}</legend>
      {items.length === 0 && <div className="muted" style={{ fontSize: 13 }}>None.</div>}
      {items.map((x, i) => (
        <div key={i} className="stat-form-item">
          <div className="row" style={{ gap: 6 }}>
            <input className="grow" aria-label={`${title} name`} placeholder="Name (e.g. Bite)" value={x.name ?? ""} onChange={(e) => upd(i, { name: e.target.value })} />
            <button type="button" className="small danger" title="Remove" aria-label={`Remove ${x.name || "this entry"}`} onClick={() => set(items.filter((_, j) => j !== i))}>✕</button>
          </div>
          <textarea rows={3} aria-label={`${x.name || title} description`} placeholder="What it does, e.g. Melee Weapon Attack: +4 to hit, reach 5 ft., one target. Hit: 5 (1d6 + 2) piercing damage."
            value={x[textKey(x)] ?? ""} onChange={(e) => upd(i, { [textKey(x)]: e.target.value })} />
        </div>
      ))}
      <button type="button" className="small" onClick={() => set([...items, { name: "", description: "" }])}>+ Add</button>
    </fieldset>
  );
}
