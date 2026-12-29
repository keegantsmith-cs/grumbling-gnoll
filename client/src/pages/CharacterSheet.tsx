import { useEffect, useRef, useState } from "react";
import { mergeLoot } from "../../../shared/loot";
import { CharacterJournal } from "../components/Journal";
import { TreasureCard } from "../components/Loot";
import { LegendCard } from "../components/Legend";
import { api, downloadFile } from "../api";
import { go, useLoad, useStatus } from "../hooks";
import {
  ABILITIES, ABILITY_NAMES, CLASSES, SKILLS, classInfo, classSummary, derive, fieldLabel, fmtMod, mod, normalizeCharacter,
  type Ability, type CharacterData, type ClassLevel, type RulesVersion, itemMatchKey,
} from "../../../shared/character";
import { ALIGNMENTS, EXTRA_CLASSES, backgroundsFor, speciesFor, subclassesFor } from "../../../shared/options";
import { StatusPill } from "./Home";
import { FullBody, Portrait } from "../components/Portrait";
import { Markdown } from "../components/Markdown";
import { LookupCampaign, RuleInfo, SrdInfo, SrdInput, spellSummary, type SrdEntry } from "../components/SrdLookup";
import { ConditionsCard, PdfButton, Pips, ResourcesCard, RestBar, mergePlay } from "../components/SheetPlay";
import { PlayView } from "../components/PlayView";

type Roll = (expr: string, label: string) => void;

/** The DM's ‹ › arrows: the characters before and after this one in the campaign's list. */
export interface SheetNav { prev?: { id: number; name: string }; next?: { id: number; name: string }; index: number; total: number; open: (id: number) => void }

export function CharacterPage({ id, roll, onDone, changed, nav }: { id: number; roll?: Roll; onDone?: () => void; changed?: { what: string; at: number }; nav?: SheetNav }) {
  const { status, toast } = useStatus();
  const { data: c, error, reload } = useLoad<any>(`/characters/${id}`);
  const campaigns = useLoad<any[]>("/campaigns");
  const [d, setD] = useState<CharacterData | null>(null);
  const [dirty, setDirty] = useState(false);
  // Moving to another character with unsaved edits asks first, so nothing is lost by accident
  const goTo = (to?: { id: number; name: string }) => {
    if (!to || !nav) return;
    if (dirty && !confirm(`You have unsaved changes on this sheet. Leave them and open ${to.name}?`)) return;
    nav.open(to.id);
  };
  useEffect(() => {
    if (!nav) return;
    // ← and → keys flip through the characters (not while typing in a box)
    const key = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (e.altKey || e.ctrlKey || e.metaKey || (el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable))) return;
      if (document.querySelector("[role=dialog]")) return;
      if (e.key === "ArrowLeft" && nav.prev) { e.preventDefault(); goTo(nav.prev); }
      if (e.key === "ArrowRight" && nav.next) { e.preventDefault(); goTo(nav.next); }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
  const [note, setNote] = useState("");
  const [msg, setMsg] = useState("");
  // Edit = the whole sheet. Play = just what you need on your turn. Phones start in Play; the choice is remembered per device.
  const [view, setViewState] = useState<"edit" | "play">(() => {
    try { const v = localStorage.getItem("gnoll-sheet-view"); if (v === "edit" || v === "play") return v; } catch { /* private mode */ }
    return typeof window !== "undefined" && window.innerWidth < 700 ? "play" : "edit";
  });
  const setView = (v: "edit" | "play") => { setViewState(v); try { localStorage.setItem("gnoll-sheet-view", v); } catch { /* private mode */ } };
  const campaignInfo = useLoad<any>(c?.isDM && c.campaignId ? `/campaigns/${c.campaignId}` : null, [c?.isDM, c?.campaignId]);
  const allUsers = useLoad<any[]>(c?.isDM && c.campaignId ? "/users" : null, [c?.isDM, c?.campaignId]);

  // Treasure handed out while this sheet is open shows up straight away, unless you're in the middle of editing it
  // If you are editing, the new treasure is added to your draft instead, so submitting it can't wipe the treasure out.
  const lastServer = useRef<any>(null);
  useEffect(() => {
    if (changed?.what !== "loot") return;
    if (!dirty) { reload(); return; }
    const before = lastServer.current;
    api.get<any>(`/characters/${id}`).then((fresh) => {
      if (before) setD((cur) => (cur ? mergeLoot(cur, normalizeCharacter(before), normalizeCharacter(fresh.data)) : cur));
      lastServer.current = fresh.data;
    }).catch(() => {});
  }, [changed?.at]);

  // The table changed this hero (damage, healing, a condition, a feature use): show it here straight away.
  // While one of your own taps is still being saved the update waits, so a quick second tap isn't undone by the echo of the first.
  const tapSeq = useRef(0), saving = useRef(0), missed = useRef(false);
  const refreshPlay = () => {
    const seq = tapSeq.current;
    api.get<any>(`/characters/${id}`).then((fresh) => {
      if (seq !== tapSeq.current || saving.current > 0) { missed.current = true; return; } // you tapped meanwhile: try again when your save is done
      lastServer.current = fresh.data;
      setD((cur) => (cur ? mergePlay(cur, normalizeCharacter(fresh.data)) : cur));
      if (!dirty) reload(); // never while you have unsaved edits: reloading would throw them away
    }).catch(() => {});
  };
  useEffect(() => {
    if (changed?.what !== "characters") return;
    if (saving.current > 0) { missed.current = true; return; }
    refreshPlay();
  }, [changed?.at]);
  useEffect(() => {
    if (c) {
      lastServer.current = c.data;
      // If there's a pending submission, keep editing that version.
      setD(normalizeCharacter(c.pending?.data ?? c.data));
      setDirty(false);
    }
  }, [c]);

  if (error) return <div className="error">{error}</div>;
  if (!c || !d) return <p className="muted">Loading...</p>;

  const needsApproval = !!c.campaignId && !c.isDM;
  const canEdit = c.canEdit;
  const dv = derive(d);
  const upd = (patch: Partial<CharacterData>) => { setD({ ...d, ...patch }); setDirty(true); };
  // In-play values save instantly and never need approval
  const play = (patch: Record<string, unknown>, local: Partial<CharacterData>) => {
    tapSeq.current++; saving.current++;
    setD({ ...d, ...local });
    api.patch(`/characters/${id}/play`, patch).catch((e) => toast(e.message)).finally(() => {
      saving.current--;
      if (saving.current === 0 && missed.current) { missed.current = false; refreshPlay(); }
    });
  };
  const r: Roll = roll ?? ((expr, label) => toast(`Open this sheet from the campaign's table to roll ${label}`));
  const rollD20 = (bonus: number, label: string) => r(`1d20${bonus >= 0 ? "+" : ""}${bonus}`, `${d.name}: ${label}`);

  async function save() {
    try {
      const res = await api.put(`/characters/${id}`, { data: d, note });
      setMsg(res.pending ? "Saved into the version waiting for approval. Approve it in the 🧝 Party → Approvals to make it official." : res.applied ? "Saved." : "Sent to the DM for approval. You'll see it here once they review it.");
      setNote("");
      reload();
    } catch (e) {
      setMsg((e as Error).message);
    }
  }

  const otherCampaigns = (campaigns.data ?? []).filter((x) => x.id !== c.campaignId);

  return (
    <LookupCampaign.Provider value={c.campaignId ?? null}>
    <div>
      <div className="row sheet-head">
        <Portrait url={d.portraitUrl} canEdit={canEdit} characterId={id} name={d.name}
          onChange={(portraitUrl) => play({ portraitUrl }, { portraitUrl })} />
        <h1 className="grow" style={{ margin: 0 }}>{d.name}</h1>
        <StatusPill c={c} />
        <PdfButton id={id} />
        {onDone && <button onClick={onDone}>← Back</button>}
      </div>
      {nav && nav.total > 1 && (
        <div className="sheet-nav" role="navigation" aria-label="Other characters">
          <button type="button" className="small" disabled={!nav.prev} onClick={() => goTo(nav.prev)} title={nav.prev ? `Previous: ${nav.prev.name} (← key)` : undefined} aria-label={nav.prev ? `Previous character: ${nav.prev.name}` : "No previous character"}>‹ {nav.prev?.name ?? ""}</button>
          <span className="muted">{nav.index + 1} of {nav.total}</span>
          <button type="button" className="small" disabled={!nav.next} onClick={() => goTo(nav.next)} title={nav.next ? `Next: ${nav.next.name} (→ key)` : undefined} aria-label={nav.next ? `Next character: ${nav.next.name}` : "No next character"}>{nav.next?.name ?? ""} ›</button>
        </div>
      )}
      <p className="muted">
        Level {dv.level} {d.species} {classSummary(d)} · played by{" "}
        {c.isDM && campaignInfo.data ? (
          <OwnerPicker c={c} name={d.name} members={campaignInfo.data.members} users={allUsers.data ?? []}
            onDone={() => { reload(); campaignInfo.reload(); }} />
        ) : c.ownerName}
        {c.campaignName ? ` · ${c.campaignName}` : " · not in a campaign"} · {d.rulesVersion} rules
      </p>
      {c.pending && <div className="notice">Changes submitted {c.pending.createdAt} are waiting for the DM. You're editing that version; saving again replaces it.{c.pending.note && <div style={{ marginTop: 4 }}><i>{c.pending.note}</i></div>}</div>}
      {!c.pending && c.lastReview?.status === "rejected" && <div className="error">The DM sent back your last changes{c.lastReview.dmComment ? `: "${c.lastReview.dmComment}"` : "."}</div>}
      {c.lastReview?.status === "approved" && c.lastReview.dmComment && !c.pending && <div className="notice">DM's note on your last approval: "{c.lastReview.dmComment}"</div>}
      {msg && <div className="notice">{msg}</div>}
      <div className="view-switch" role="tablist" aria-label="Sheet view">
        <button type="button" role="tab" aria-selected={view === "play"} onClick={() => setView("play")}>⚔ Play</button>
        <button type="button" role="tab" aria-selected={view === "edit"} onClick={() => setView("edit")}>✎ Edit</button>
      </div>
      {view === "play" && (
        <PlayView id={id} d={d} dv={dv} live={normalizeCharacter(c.data).resources} liveItems={normalizeCharacter(c.data).inventory} onEdit={() => setView("edit")} canEdit={canEdit} play={play} roll={r} dirty={dirty} toast={toast}
          onData={(server) => setD((cur) => (cur ? mergePlay(cur, normalizeCharacter(server)) : cur))} />
      )}
      {view === "edit" && <>

      {/* Look up what the character's class, subclass, species and background do (outside the editing area, so everyone can use it) */}
      {(d.species || d.background || d.classes.some((x) => x.name)) && (
        <div className="lookup-row" aria-label="Look up rules">
          <span className="muted">📚 Look up:</span>
          {d.classes.filter((x) => x.name).map((x, i) => (
            <span key={i} className="lookup-group">
              <RuleInfo kind="class" name={x.name} rules={d.rulesVersion} label={x.name} />
              {x.subclass && <RuleInfo kind="subclass" name={x.subclass} parent={x.name} rules={d.rulesVersion} label={x.subclass} />}
            </span>
          ))}
          {d.species && <RuleInfo kind="species" name={d.species} rules={d.rulesVersion} label={d.species} />}
          {d.background && <RuleInfo kind="background" name={d.background} rules={d.rulesVersion} label={d.background} />}
        </div>
      )}

      </>}

      <div style={view === "edit" ? undefined : { display: "none" }}>
      <fieldset disabled={!canEdit} style={{ border: 0, padding: 0, margin: 0 }}>
        <div className="card">
          <div className="row top">
            <label className="grow">Name<input value={d.name} onChange={(e) => upd({ name: e.target.value })} /></label>
            <Choice className="grow" label={d.rulesVersion === "2024" ? "Species" : "Race"} value={d.species} options={speciesFor(d.rulesVersion)} onChange={(species) => upd({ species })} />
            <Choice className="grow" label="Background" value={d.background} options={backgroundsFor(d.rulesVersion)} onChange={(background) => upd({ background })} />
            <Choice label="Alignment" value={d.alignment} options={ALIGNMENTS} onChange={(alignment) => upd({ alignment })} />
            <label>XP<input type="number" value={d.experience} onChange={(e) => upd({ experience: Number(e.target.value) })} style={{ width: 90 }} /></label>
          </div>
          <ClassesEditor classes={d.classes} rules={d.rulesVersion} onChange={(classes) => {
            // Picking the first class sets its saving throw proficiencies (multiclassing doesn't add saves)
            const first = classInfo(classes[0]?.name ?? "");
            const changedFirst = classes[0]?.name !== d.classes[0]?.name;
            upd(first && changedFirst ? { classes, saveProficiencies: first.saves } : { classes });
          }} />
        </div>

        {roll && <p className="muted roll-hint">🎲 Click any gold number to roll it at the table.</p>}
        <div className="sheet">
          {/* Abilities */}
          <div className="abilities">
            {ABILITIES.map((a) => (
              <div key={a} className="ability">
                <div className="muted" style={{ fontSize: 12 }}>{ABILITY_NAMES[a].toUpperCase()}</div>
                <div className="modv" {...rollable(`${ABILITY_NAMES[a]} check`, () => rollD20(dv.mods[a], `${ABILITY_NAMES[a]} check`))}>{fmtMod(mod(d.abilities[a]))}</div>
                <input type="number" aria-label={`${ABILITY_NAMES[a]} score`} value={d.abilities[a]} onChange={(e) => upd({ abilities: { ...d.abilities, [a]: Number(e.target.value) } })} />
              </div>
            ))}
          </div>

          {/* Combat + skills */}
          <div>
            <div className="stat-boxes">
              <StatBox k="Armor Class" v={dv.ac} />
              <StatBox k="Initiative" v={fmtMod(dv.initiative)} onClick={() => rollD20(dv.initiative, "Initiative")} />
              <StatBox k="Speed" v={`${d.speed} ft`} />
              <StatBox k="Proficiency" v={fmtMod(dv.proficiencyBonus)} />
              <StatBox k="Passive Perc." v={dv.passivePerception} />
              <StatBox k="Hit Dice" v={dv.hitDice || "-"} />
            </div>
            <div className="card">
              <h3>Hit points</h3>
              <div className="row">
                <label>Current<input type="number" value={d.hp.current} style={{ width: 80 }} disabled={!canEdit}
                  onChange={(e) => play({ hp: { current: Number(e.target.value) } }, { hp: { ...d.hp, current: Number(e.target.value) } })} /></label>
                <label>Temp<input type="number" value={d.hp.temp} style={{ width: 70 }}
                  onChange={(e) => play({ hp: { temp: Number(e.target.value) } }, { hp: { ...d.hp, temp: Number(e.target.value) } })} /></label>
                <label>Max <span className="muted">(blank = auto {derive({ ...d, hp: { ...d.hp, max: null } }).maxHp})</span>
                  <input type="number" value={d.hp.max ?? ""} style={{ width: 90 }} onChange={(e) => upd({ hp: { ...d.hp, max: e.target.value === "" ? null : Number(e.target.value) } })} /></label>
              </div>
              <div className="row">
                <label>AC <span className="muted">(blank = auto {derive({ ...d, ac: null }).ac}{(() => { const src = derive({ ...d, ac: null }).acSource; return src ? `: ${src}` : ""; })()})</span><input type="number" value={d.ac ?? ""} style={{ width: 80 }} onChange={(e) => upd({ ac: e.target.value === "" ? null : Number(e.target.value) })} /></label>
                <label>Speed<input type="number" value={d.speed} style={{ width: 70 }} onChange={(e) => upd({ speed: Number(e.target.value) })} /></label>
                <label>Extra initiative<input type="number" value={d.initiativeBonus} style={{ width: 70 }} onChange={(e) => upd({ initiativeBonus: Number(e.target.value) })} /></label>
              </div>
              <div className="row">
                <span className="muted">Death saves</span>
                <span className="pip-group">Successes <Pips label="Death save successes" n={3} filled={d.deathSaves.successes} color="#6aa05a" onSet={(v) => play({ deathSaves: { ...d.deathSaves, successes: v } }, { deathSaves: { ...d.deathSaves, successes: v } })} /></span>
                <span className="pip-group">Failures <Pips label="Death save failures" n={3} filled={d.deathSaves.failures} color="#b5432c" onSet={(v) => play({ deathSaves: { ...d.deathSaves, failures: v } }, { deathSaves: { ...d.deathSaves, failures: v } })} /></span>
                <label className="inline right"><input type="checkbox" checked={d.inspiration} onChange={(e) => play({ inspiration: e.target.checked }, { inspiration: e.target.checked })} /> Inspiration</label>
              </div>
              <RestBar id={id} d={d} canEdit={canEdit} toast={toast} onData={(server) => setD((cur) => (cur ? mergePlay(cur, normalizeCharacter(server)) : cur))} />
              <p className="muted" style={{ fontSize: 12, margin: "8px 0 0" }}>Current HP, temp HP, death saves, inspiration, spell slots, conditions and feature uses save right away without DM approval.</p>
            </div>
            <ConditionsCard d={d} canEdit={canEdit} play={play} />
            <ResourcesCard d={d} live={normalizeCharacter(c.data).resources} canEdit={canEdit} upd={upd} play={play} />
            <div className="card">
              <h3>Saving throws</h3>
              {ABILITIES.map((a) => (
                <div key={a} className="skill-row">
                  <input type="checkbox" aria-label={`Proficient in ${ABILITY_NAMES[a]} saves`} title="Proficient" checked={d.saveProficiencies.includes(a)} onChange={(e) => upd({ saveProficiencies: toggle(d.saveProficiencies, a, e.target.checked) })} />
                  <span className="val" {...rollable(`${ABILITY_NAMES[a]} save`, () => rollD20(dv.saves[a], `${ABILITY_NAMES[a]} save`))}>{fmtMod(dv.saves[a])}</span>
                  <span>{ABILITY_NAMES[a]}</span>
                </div>
              ))}
            </div>
            <div className="card">
              <h3>Skills</h3>
              <p className="muted" style={{ fontSize: 12, marginTop: -4 }}>Prof: proficient · Exp (gold): expertise</p>
              <div className="skill-row skill-head" aria-hidden="true">
                <span title="Proficient">Prof</span>
                <span title="Expertise" style={{ color: "#e3b866" }}>Exp</span>
              </div>
              {SKILLS.map((s) => (
                <div key={s.key} className="skill-row">
                  <input type="checkbox" aria-label={`Proficient in ${s.name}`} title="Proficient" checked={d.skillProficiencies.includes(s.key)} onChange={(e) => upd({ skillProficiencies: toggle(d.skillProficiencies, s.key, e.target.checked) })} />
                  <input type="checkbox" title="Expertise" aria-label={`Expertise in ${s.name}`} checked={d.skillExpertise.includes(s.key)} onChange={(e) => upd({ skillExpertise: toggle(d.skillExpertise, s.key, e.target.checked) })} style={{ accentColor: "#e3b866" }} />
                  <span className="val" {...rollable(s.name, () => rollD20(dv.skills[s.key], s.name))}>{fmtMod(dv.skills[s.key])}</span>
                  <span>{s.name} <span className="muted">({s.ability})</span></span>
                </div>
              ))}
            </div>
          </div>

          {/* Attacks, spells, gear, story */}
          <div>
            <FullBody url={d.fullBodyUrl} canEdit={canEdit} characterId={id} name={d.name} onChange={(fullBodyUrl) => play({ fullBodyUrl }, { fullBodyUrl })} />
            <AttacksEditor d={d} dv={dv} upd={upd} roll={r} canEdit={canEdit} />
            <SpellsEditor d={d} dv={dv} upd={upd} play={play} />
            <InventoryEditor d={d} dv={dv} upd={upd} play={play} liveItems={normalizeCharacter(c.data).inventory} dmItems={c.isDM && c.campaignId ? { characterId: id, notes: c.itemDmNotes ?? {} } : undefined} />
            <div className="card">
              <h3>Features & traits</h3>
              <textarea rows={6} value={d.features} onChange={(e) => upd({ features: e.target.value })} placeholder="Class features, racial traits, feats..." />
              <label>Proficiencies & languages<textarea value={d.proficienciesText} onChange={(e) => upd({ proficienciesText: e.target.value })} placeholder="Armor, weapons, tools, languages" /></label>
              <label>Personality, ideals, bonds, flaws<textarea value={d.personality} onChange={(e) => upd({ personality: e.target.value })} /></label>
              <label>Backstory<textarea rows={5} value={d.backstory} onChange={(e) => upd({ backstory: e.target.value })} /></label>
            </div>
          </div>
        </div>

        {canEdit && (
          <div className={`card save-bar${dirty || note ? " sticky" : ""}`}>
            {dirty && <span style={{ color: "var(--gold)", fontWeight: 600 }}>● Unsaved changes</span>}
            {needsApproval && <input className="grow" aria-label="Note for the DM" placeholder="Note for the DM (e.g. 'Level 5: took Fireball')" value={note} onChange={(e) => setNote(e.target.value)} style={{ minWidth: 200 }} />}
            {!dirty && !note && !needsApproval && <span className="muted grow">Change anything above, then save.</span>}
            <button className="primary" style={{ marginLeft: "auto" }} onClick={save} disabled={!dirty && !note}>{needsApproval ? "Submit to DM for approval" : "Save"}</button>
          </div>
        )}
      </fieldset>
      </div>

      {/* The sheet comes first; the DM's notes, suggestions, treasure, legend and journal sit under it */}
      {view === "edit" && <>
      {c.isDM && c.campaignId && <DmSecretNotes id={id} initial={c.dmNoteItems ?? []} name={d.name} />}
      {(c.ownerId === status.user?.id || c.isDM) && c.campaignId && <Suggestions id={id} name={d.name} isDM={c.isDM} isOwner={c.ownerId === status.user?.id} />}
      {c.campaignId && c.status === "approved" && (c.ownerId === status.user?.id || c.isDM) && <TreasureCard id={id} name={d.name} changed={changed} />}
      {c.campaignId && c.status === "approved" && <LegendCard id={id} changed={changed} />}
      {c.campaignId && <CharacterJournal id={id} name={d.name} isOwner={c.ownerId === status.user?.id} />}
      </>}

      {view === "edit" && (c.ownerId === status.user?.id || c.isDM) && c.campaignId && <ChangeHistory id={id} />}

      {view === "edit" && <div className="card">
        <h3>More</h3>
        <div className="row">
          <button onClick={() => downloadFile(`${d.name.replace(/\W+/g, "_")}.json`, JSON.stringify({ app: "grumbling-gnoll", data: c.data }, null, 2))}>Download data file (for importing)</button>
          {c.ownerId === status.user?.id && otherCampaigns.length > 0 && (
            <select value="" style={{ width: "auto" }} onChange={async (e) => {
              const target = Number(e.target.value);
              if (!target) return;
              const res = await api.post(`/characters/${id}/import`, { campaignId: target });
              toast("Copied. The DM will review it (the AI checks the rules automatically).");
              go(`character/${res.id}`);
            }}>
              <option value="">Bring a copy into another campaign...</option>
              {otherCampaigns.map((x) => <option key={x.id} value={x.id}>{x.name} ({x.rulesVersion})</option>)}
            </select>
          )}
          {c.campaignId && (c.ownerId === status.user?.id || c.isDM) && (
            <button className="right" onClick={async () => {
              const who = c.isDM && c.ownerId !== status.user?.id ? `${c.ownerName}'s character ${d.name}` : d.name;
              if (!confirm(`Take ${who} out of ${c.campaignName}?\n\n${d.name} is NOT deleted: the whole sheet, portrait, items, gold and journal stay on the site, in the player's "Your characters" list.\n\nThe token comes off the maps and out of the turn order, the rest of the party can no longer see ${d.name}, and the DM's private notes and suggestions are locked away for good. Anything still waiting for approval is dropped. Past fights, session history and loot records stay as they were.\n\nTo play ${d.name} in a campaign again, bring a copy over and the DM approves it.`)) return;
              try {
                const r = await api.post(`/characters/${id}/leave-campaign`);
                toast(`${d.name} left the campaign${r.withdrawnChanges ? " (changes that were waiting for approval were dropped)" : ""}.`);
                if (onDone) onDone(); else go("");
              } catch (e) { toast((e as Error).message); }
            }}>Remove from campaign</button>
          )}
          <button className="danger" style={c.campaignId ? undefined : { marginLeft: "auto" }} onClick={async () => {
            if (!confirm(`Delete ${d.name}? This can't be undone.`)) return;
            await api.del(`/characters/${id}`);
            if (onDone) onDone(); else go("");
          }}>Delete character</button>
        </div>
      </div>}
    </div>
    </LookupCampaign.Provider>
  );
}

const toggle = <T,>(arr: T[], v: T, on: boolean) => (on ? [...new Set([...arr, v])] : arr.filter((x) => x !== v));

/** Makes a number clickable *and* reachable with Tab + Enter. (Not a <button>, so it keeps working on sheets you can't edit.) */
const rollable = (label: string, onRoll: () => void) => ({
  role: "button" as const, tabIndex: 0, title: `Roll ${label}`, "aria-label": `Roll ${label}`,
  onClick: onRoll,
  onKeyDown: (e: React.KeyboardEvent) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onRoll(); } },
});

function StatBox({ k, v, onClick }: { k: string; v: React.ReactNode; onClick?: () => void }) {
  return <div className="stat-box" style={onClick ? { cursor: "pointer" } : undefined} {...(onClick ? rollable(k, onClick) : {})}><div className="v">{v}</div><div className="k">{k}</div></div>;
}

const OTHER = "__other__";

/** A dropdown with common choices, plus "Other" to type anything (homebrew, other books). */
function Choice({ label, value, options, onChange, className, placeholder }: { label: string; value: string; options: string[]; onChange: (v: string) => void; className?: string; placeholder?: string }) {
  const known = value === "" || options.includes(value);
  const [custom, setCustom] = useState(!known);
  useEffect(() => { if (!options.includes(value) && value !== "") setCustom(true); }, [value, options]);
  return (
    <label className={className}>
      {label}
      {custom ? (
        <div className="row" style={{ gap: 4, flexWrap: "nowrap", marginTop: 3 }}>
          <input value={value} autoFocus={value === ""} placeholder={placeholder ?? "Type your own"} onChange={(e) => onChange(e.target.value)} />
          <button type="button" className="small" title="Pick from the list" onClick={() => { setCustom(false); if (!options.includes(value)) onChange(""); }}>▾</button>
        </div>
      ) : (
        <select value={value} onChange={(e) => { if (e.target.value === OTHER) { setCustom(true); onChange(""); } else onChange(e.target.value); }}>
          <option value="">Choose...</option>
          {options.map((o) => <option key={o} value={o}>{o}</option>)}
          <option value={OTHER}>Other (type your own)...</option>
        </select>
      )}
    </label>
  );
}

function ClassesEditor({ classes, rules, onChange }: { classes: ClassLevel[]; rules: RulesVersion; onChange: (c: ClassLevel[]) => void }) {
  const set = (i: number, patch: Partial<ClassLevel>) => onChange(classes.map((c, j) => (j === i ? { ...c, ...patch } : c)));
  return (
    <div>
      {classes.map((c, i) => (
        <div key={i} className="row">
          <Choice className="grow" label="Class" value={c.name} options={[...CLASSES.map((x) => x.name), ...EXTRA_CLASSES]} onChange={(name) => set(i, { name, subclass: name === c.name ? c.subclass : "" })} />
          <Choice className="grow" label="Subclass" value={c.subclass} options={subclassesFor(rules, c.name)} onChange={(subclass) => set(i, { subclass })} placeholder="Subclass (from level 3)" />
          <label>Level<input type="number" min={1} max={20} value={c.level} onChange={(e) => set(i, { level: Number(e.target.value) })} style={{ width: 70 }} /></label>
          <label>Spellcasting
            <select value={c.casterOverride ?? ""} onChange={(e) => set(i, { casterOverride: e.target.value as ClassLevel["casterOverride"] })}>
              <option value="">Normal for class</option>
              <option value="full">Full caster</option>
              <option value="half">Half caster</option>
              <option value="third">Third caster (e.g. Eldritch Knight)</option>
              <option value="pact">Pact magic</option>
              <option value="none">None</option>
            </select>
          </label>
          {classes.length > 1 && <button type="button" className="small danger" onClick={() => onChange(classes.filter((_, j) => j !== i))}>✕</button>}
        </div>
      ))}
      <button type="button" className="small" onClick={() => onChange([...classes, { name: "", subclass: "", level: 1 }])}>+ Multiclass</button>
    </div>
  );
}

function AttacksEditor({ d, dv, upd, roll, canEdit }: { d: CharacterData; dv: ReturnType<typeof derive>; upd: (p: Partial<CharacterData>) => void; roll: Roll; canEdit: boolean }) {
  const set = (i: number, k: string, v: string) => upd({ attacks: d.attacks.map((a, j) => (j === i ? { ...a, [k]: v } : a)) });
  // Fill in bonus and damage from an SRD weapon or spell, using this character's numbers
  const fromSrd = (i: number, e: SrdEntry) => {
    let bonus = "", damage = "", notes = "";
    if (e.type === "equipment") {
      const ability = e.ranged ? dv.mods.dex : e.finesse ? Math.max(dv.mods.str, dv.mods.dex) : dv.mods.str;
      bonus = fmtMod(ability + dv.proficiencyBonus);
      const [dice, ...type] = String(e.damage).split(" ");
      damage = dice ? `${dice}${ability ? fmtMod(ability) : ""} ${type.join(" ")}`.trim() : "";
      notes = [e.range, (e.properties ?? []).join(", ")].filter(Boolean).join(" · ");
    } else if (e.type === "spell") {
      if (e.attack) bonus = fmtMod(dv.spellAttack ?? dv.proficiencyBonus);
      damage = e.damage ? `${e.damage} ${String(e.damageType).toLowerCase()}` : "";
      notes = e.save ? `DC ${dv.spellSaveDC ?? "?"} ${e.save} save` : spellSummary(e);
    }
    upd({ attacks: d.attacks.map((a, j) => (j === i ? { ...a, name: e.name, bonus, damage, notes } : a)) });
  };
  const hitExpr = (a: { bonus: string }) => `1d20${a.bonus && !a.bonus.startsWith("-") && !a.bonus.startsWith("+") ? "+" : ""}${a.bonus || "+0"}`;
  // A sheet you can't edit (someone else's, or a locked one) still lets you roll: plain text plus roll buttons
  // that aren't real <button>s, because the whole form is switched off for people who can't edit.
  if (!canEdit) {
    return (
      <div className="card">
        <h3>Attacks</h3>
        {d.attacks.length === 0 && <p className="muted">No attacks listed.</p>}
        {d.attacks.map((a, i) => (
          <div key={i} className="row" style={{ marginBottom: 4, alignItems: "center" }}>
            <b className="grow">{a.name || "Attack"}</b>
            <span className="muted">{a.bonus || "+0"} to hit</span>
            <span className="muted">{a.damage || "no damage listed"}</span>
            <span className="small-roll" {...rollable(`${a.name || "attack"} to hit`, () => roll(hitExpr(a), `${d.name}: ${a.name} attack`))}>🎲 Hit</span>
            <span className="small-roll" {...rollable(`${a.name || "attack"} damage`, () => roll(a.damage.split(" ")[0] || "1d4", `${d.name}: ${a.name} damage`))}>💥 Damage</span>
            {a.notes && <div className="muted" style={{ width: "100%", fontSize: 11 }}>{a.notes}</div>}
          </div>
        ))}
      </div>
    );
  }
  return (
    <div className="card">
      <h3>Attacks</h3>
      {d.attacks.map((a, i) => (
        <div key={i} className="row" style={{ marginBottom: 4 }}>
          <SrdInput className="grow" value={a.name} placeholder="Longsword, Fire Bolt..." types={["equipment", "spell"]} onChange={(v) => set(i, "name", v)} onPick={(e) => fromSrd(i, e)} />
          <input value={a.bonus} placeholder="+5" aria-label="Attack bonus" title="Attack bonus" style={{ width: 54 }} onChange={(e) => set(i, "bonus", e.target.value)} />
          <input value={a.damage} placeholder="1d8+3 slashing" aria-label="Damage" title="Damage" style={{ width: 140 }} onChange={(e) => set(i, "damage", e.target.value)} />
          <button type="button" className="small" onClick={() => roll(`1d20${a.bonus && !a.bonus.startsWith("-") && !a.bonus.startsWith("+") ? "+" : ""}${a.bonus || "+0"}`, `${d.name}: ${a.name} attack`)} title="Roll to hit" aria-label={`Roll ${a.name || "attack"} to hit`}>🎲</button>
          <button type="button" className="small" onClick={() => roll(a.damage.split(" ")[0] || "1d4", `${d.name}: ${a.name} damage`)} title="Roll damage" aria-label={`Roll ${a.name || "attack"} damage`}>💥</button>
          <button type="button" className="small danger" title="Remove attack" aria-label={`Remove ${a.name || "attack"}`} onClick={() => upd({ attacks: d.attacks.filter((_, j) => j !== i) })}>✕</button>
          {a.notes && <div className="muted" style={{ width: "100%", fontSize: 11, marginTop: -2 }}>{a.notes}</div>}
        </div>
      ))}
      <button type="button" className="small" onClick={() => upd({ attacks: [...d.attacks, { name: "", bonus: "", damage: "", notes: "" }] })}>+ Attack</button>
      <span className="muted" style={{ fontSize: 11, marginLeft: 8 }}>Start typing a weapon or spell to fill in the numbers.</span>
    </div>
  );
}

function SpellsEditor({ d, dv, upd, play }: { d: CharacterData; dv: ReturnType<typeof derive>; upd: (p: Partial<CharacterData>) => void; play: (p: Record<string, unknown>, l: Partial<CharacterData>) => void }) {
  const hasSlots = dv.spellSlots.some((n) => n > 0) || dv.pact.count > 0;
  if (!hasSlots && d.spells.length === 0 && !dv.spellAbility) {
    return <div className="card"><h3>Spells</h3><button type="button" className="small" onClick={() => upd({ spells: [{ name: "", level: 0, prepared: true, notes: "" }] })}>+ Add a spell</button></div>;
  }
  const useSlot = (lvl: number, used: number) => {
    const arr = [...d.spellSlotsUsed];
    arr[lvl] = used;
    play({ spellSlotsUsed: arr }, { spellSlotsUsed: arr });
  };
  const setSpell = (i: number, patch: object) => upd({ spells: d.spells.map((s, j) => (j === i ? { ...s, ...patch } : s)) });
  return (
    <div className="card">
      <h3>Spells</h3>
      {dv.spellAbility && (new Set(dv.casters.map((x) => x.ability)).size > 1 && d.overrides.spellSaveDC == null && d.overrides.spellAttack == null
        ? <p className="muted">{dv.casters.map((x) => <span key={x.className} style={{ marginRight: 12 }}>{x.className}: spell save DC <b>{x.dc}</b> · attack <b>{fmtMod(x.attack)}</b> · {ABILITY_NAMES[x.ability]}</span>)}</p>
        : <p className="muted">Spell save DC <b>{dv.spellSaveDC}</b> · Spell attack <b>{fmtMod(dv.spellAttack ?? 0)}</b> · {ABILITY_NAMES[dv.spellAbility as Ability]}</p>)}
      {dv.spellSlots.map((n, lvl) => n > 0 && (
        <div key={lvl} className="row" style={{ marginBottom: 2 }}>
          <span style={{ width: 90 }}>Level {lvl + 1}</span>
          <Pips label={`Level ${lvl + 1} slots used`} n={n} filled={d.spellSlotsUsed[lvl] ?? 0} color="#e3b866" onSet={(v) => useSlot(lvl, v)} />
        </div>
      ))}
      {dv.pact.count > 0 && (
        <div className="row"><span style={{ width: 90 }}>Pact (lvl {dv.pact.level})</span>
          <Pips label="Pact slots used" n={dv.pact.count} filled={d.pactSlotsUsed} color="#a77ad6" onSet={(v) => play({ pactSlotsUsed: v }, { pactSlotsUsed: v })} />
        </div>
      )}
      {d.spells.map((s, i) => (
        <div key={i} className="row spell-row" style={{ marginBottom: 4 }}>
          <input type="checkbox" title="Prepared" aria-label={`${s.name || "Spell"} prepared`} checked={s.prepared} onChange={(e) => setSpell(i, { prepared: e.target.checked })} />
          <select className="spell-level" value={s.level} aria-label="Spell level" onChange={(e) => setSpell(i, { level: Number(e.target.value) })}>
            {Array.from({ length: 10 }, (_, l) => <option key={l} value={l}>{l === 0 ? "Cantrip" : `Lvl ${l}`}</option>)}
          </select>
          <SrdInput className="grow" value={s.name} placeholder="Spell name" types={["spell"]} onChange={(v) => setSpell(i, { name: v })} onPick={(e) => setSpell(i, { name: e.name, level: e.level, notes: spellSummary(e) })} />
          <SrdInfo type="spell" name={s.name} />
          <button type="button" className="small danger" title="Remove spell" aria-label={`Remove ${s.name || "spell"}`} onClick={() => upd({ spells: d.spells.filter((_, j) => j !== i) })}>✕</button>
        </div>
      ))}
      <button type="button" className="small" onClick={() => upd({ spells: [...d.spells, { name: "", level: 1, prepared: true, notes: "" }] })}>+ Spell</button>
    </div>
  );
}

type ItemDmNotes = Record<string, { name: string; text: string; updatedAt: string }>;
const itemKey = (name: string) => String(name ?? "").trim().toLowerCase().replace(/\s+/g, " ").slice(0, 120);

function InventoryEditor({ d, dv, upd, play, liveItems, dmItems }: { d: CharacterData; dv: ReturnType<typeof derive>; upd: (p: Partial<CharacterData>) => void;
  /** coins, and the count / worn / attuned of items already on the approved sheet, save straight away (no approval) */
  play: (patch: Record<string, unknown>, local: Partial<CharacterData>) => void; liveItems: CharacterData["inventory"];
  /** only for the campaign's DM: secret notes on items, kept off the sheet the player reads */
  dmItems?: { characterId: number; notes: ItemDmNotes } }) {
  const { toast } = useStatus();
  const [dmNotes, setDmNotes] = useState<ItemDmNotes>(dmItems?.notes ?? {});
  useEffect(() => setDmNotes(dmItems?.notes ?? {}), [dmItems?.notes]);
  const saveDmNote = async (name: string, text: string) => {
    try {
      await api.put(`/characters/${dmItems!.characterId}/item-dm-notes`, { item: name, text });
      setDmNotes((n) => { const next = { ...n }; if (text.trim()) next[itemKey(name)] = { name, text: text.trim(), updatedAt: "" }; else delete next[itemKey(name)]; return next; });
      toast(text.trim() ? "Secret note saved" : "Secret note removed");
    } catch (e) { toast((e as Error).message); }
  };
  const onSheet = new Set(d.inventory.map((it) => itemKey(it.name)));
  const orphans = Object.entries(dmNotes).filter(([k]) => !onSheet.has(k));
  const pickItem = (i: number, e: SrdEntry) => {
    const item = { ...d.inventory[i], name: e.name, weight: Number(e.weight) || 0, notes: e.type === "magic" ? `${e.rarity}${e.attunement ? ", requires attunement" : ""}` : [e.damage, e.properties?.join(", ")].filter(Boolean).join(" · ") };
    const inventory = d.inventory.map((it, j) => (j === i ? item : it));
    // Body armor: offer the right AC (shields add +2)
    if (e.type === "equipment" && e.ac && e.name !== "Shield") {
      const dex = e.ac.dex ? (e.ac.max ? Math.min(e.ac.max, dv.mods.dex) : dv.mods.dex) : 0;
      const shield = d.inventory.some((x) => x.name.toLowerCase() === "shield" && x.equipped) ? 2 : 0;
      const ac = e.ac.base + dex + shield;
      upd({ inventory: inventory.map((it, j) => (j === i ? { ...it, equipped: true } : it)), ac });
      toast(`Armor class set to ${ac} (${e.name}${dex ? ` + Dex ${fmtMod(dex)}` : ""}${shield ? " + shield" : ""}). Change it if you have other bonuses.`);
      return;
    }
    upd({ inventory });
  };
  const set = (i: number, patch: object) => upd({ inventory: d.inventory.map((it, j) => (j === i ? { ...it, ...patch } : it)) });
  const onLive = (name: string) => !!name.trim() && liveItems.some((x) => itemMatchKey(x.name) === itemMatchKey(name));
  /** quantity / worn / attuned: instant for items already on the sheet, part of the edit for new ones */
  const setQuick = (i: number, patch: { qty?: number; equipped?: boolean; attuned?: boolean }) => {
    const it = d.inventory[i];
    if (!onLive(it.name)) return set(i, patch);
    play({ items: [{ index: i, name: it.name, ...patch }] }, { inventory: d.inventory.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
  };
  const attuned = d.inventory.filter((i) => i.attuned).length;
  // each item's details (short note + full description) fold open under it
  const [openItems, setOpenItems] = useState<Set<number>>(new Set());
  const toggleItem = (i: number) => setOpenItems((s) => { const n = new Set(s); if (n.has(i)) n.delete(i); else n.add(i); return n; });
  const allOpen = d.inventory.length > 0 && d.inventory.every((_, i) => openItems.has(i));
  return (
    <div className="card">
      <h3>Equipment</h3>
      <div className="row" style={{ marginBottom: 6 }}>
        {(["cp", "sp", "ep", "gp", "pp"] as const).map((k) => (
          <label key={k} className="coin">{k.toUpperCase()}<input type="number" min={0} value={d.currency[k]} onChange={(e) => { const currency = { ...d.currency, [k]: Math.max(0, Number(e.target.value) || 0) }; play({ currency: { [k]: currency[k] } }, { currency }); }} /></label>
        ))}
      </div>
      {d.inventory.some((it) => it.description?.trim() || it.notes?.trim()) && d.inventory.length > 1 && (
        <div className="row" style={{ marginBottom: 4 }}><span className="grow" /><button type="button" className="small" onClick={() => setOpenItems(allOpen ? new Set() : new Set(d.inventory.map((_, i) => i)))}>{allOpen ? "Close all descriptions" : "Open all descriptions"}</button></div>
      )}
      {d.inventory.map((it, i) => (
        <div key={i} className="item-entry">
        <div className="row" style={{ marginBottom: 4 }}>
          <button type="button" className={`small item-toggle${it.description?.trim() ? " has-desc" : ""}`} aria-expanded={openItems.has(i)} aria-label={`${openItems.has(i) ? "Hide" : "Show"} description of ${it.name || "item"}`}
            title={it.description?.trim() ? "Description" : "Add a description"} onClick={() => toggleItem(i)}>{openItems.has(i) ? "▾" : "▸"}{it.description?.trim() ? " 📜" : ""}{dmNotes[itemKey(it.name)] ? " 🔒" : ""}</button>
          <input type="number" min={0} value={it.qty} aria-label="Quantity" title="Quantity" style={{ width: 52 }} onChange={(e) => setQuick(i, { qty: Math.max(0, Number(e.target.value) || 0) })} />
          <SrdInput className="grow" value={it.name} placeholder="Item" types={["equipment", "magic"]} onChange={(v) => set(i, { name: v })} onPick={(e) => pickItem(i, e)} />
          <SrdInfo type="equipment" name={it.name} own={it.description} />
          <span className="item-flags">
          <label className="inline" title="Equipped" style={{ marginRight: 4 }}><input type="checkbox" checked={it.equipped} onChange={(e) => setQuick(i, { equipped: e.target.checked })} />Worn</label>
          <label className="inline" title="Attuned" style={{ marginRight: 4 }}><input type="checkbox" checked={it.attuned} onChange={(e) => setQuick(i, { attuned: e.target.checked })} />Attuned</label>
          <button type="button" className="small danger" title="Remove item" aria-label={`Remove ${it.name || "item"}`} onClick={() => { upd({ inventory: d.inventory.filter((_, j) => j !== i) }); setOpenItems(new Set()); }}>✕</button>
          </span>
        </div>
        {!openItems.has(i) && it.notes?.trim() && <div className="muted item-summary">{it.notes}</div>}
        {openItems.has(i) && (
          <div className="item-details">
            <label>Short note<input value={it.notes ?? ""} maxLength={200} onChange={(e) => set(i, { notes: e.target.value })} placeholder="e.g. +1, rare, requires attunement · 3 charges" /></label>
            <label>Description<textarea rows={4} value={it.description ?? ""} maxLength={4000} onChange={(e) => set(i, { description: e.target.value })}
              placeholder="What it does, charges and how they come back, any homebrew rules, how it looks and where it came from…" /></label>
            {dmItems && (it.name.trim()
              ? <ItemDmNote key={itemKey(it.name)} name={it.name} saved={dmNotes[itemKey(it.name)]?.text ?? ""} onSave={(t) => saveDmNote(it.name, t)} />
              : <p className="muted" style={{ fontSize: 12, margin: 0 }}>🔒 Name the item to add a DM-only note.</p>)}
          </div>
        )}
        </div>
      ))}
      {dmItems && orphans.length > 0 && (
        <details className="item-dm-orphans">
          <summary className="muted">🔒 {orphans.length} DM-only note{orphans.length === 1 ? "" : "s"} for items no longer on the sheet</summary>
          {orphans.map(([k, n]) => (
            <div key={k} className="row" style={{ alignItems: "flex-start", gap: 6, marginTop: 4 }}>
              <span className="grow"><b>{n.name}:</b> <span style={{ whiteSpace: "pre-wrap" }}>{n.text}</span></span>
              <button type="button" className="small danger" onClick={() => confirm(`Delete the secret note for "${n.name}"?`) && saveDmNote(n.name, "")}>Delete</button>
            </div>
          ))}
          <p className="muted" style={{ fontSize: 12, margin: "4px 0 0" }}>A note comes back if an item with that name is added again (for example after renaming it back).</p>
        </details>
      )}
      {attuned > 3 && <div className="error">More than 3 attuned items. 5e allows 3.</div>}
      <button type="button" className="small" onClick={() => upd({ inventory: [...d.inventory, { name: "", qty: 1, weight: 0, equipped: false, attuned: false, notes: "" }] })}>+ Item</button>
    </div>
  );
}

/** The DM's secret note on one item: saved on its own (it never goes into the sheet the player can read). */
function ItemDmNote({ name, saved, onSave }: { name: string; saved: string; onSave: (text: string) => Promise<void> }) {
  const [text, setText] = useState(saved);
  const [busy, setBusy] = useState(false);
  useEffect(() => setText(saved), [saved]);
  const changed = text.trim() !== saved.trim();
  return (
    <div className="item-dm-note">
      <label>🔒 DM only <span className="muted" style={{ fontWeight: 400 }}>(the player never sees this)</span>
        <textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} maxLength={4000}
          placeholder={`Secrets about ${name || "this item"}: it's cursed, its true name, the third charge's hidden effect, who wants it back…`} />
      </label>
      <div className="row" style={{ gap: 6 }}>
        <button type="button" className="small primary" disabled={!changed || busy} onClick={async () => { setBusy(true); await onSave(text); setBusy(false); }}>{busy ? "Saving…" : "Save secret note"}</button>
        {changed && <span className="muted" style={{ fontSize: 12 }}>Not saved yet. This saves on its own, not with the sheet.</span>}
      </div>
    </div>
  );
}

/** Notes only the campaign's DM (and the DM's AI assistant) can see: one secret, plot hook or reminder per note. */
function DmSecretNotes({ id, initial, name }: { id: number; initial: any[]; name: string }) {
  const { toast } = useStatus();
  const [notes, setNotes] = useState<any[]>(initial);
  const [open, setOpen] = useState(initial.length > 0);
  const [text, setText] = useState("");
  const [editing, setEditing] = useState<number | null>(null);
  const [draft, setDraft] = useState("");
  // each note is folded to one line until you open it
  const [shown, setShown] = useState<Set<number>>(new Set());
  const toggle = (nid: number) => setShown((s) => { const next = new Set(s); if (next.has(nid)) next.delete(nid); else next.add(nid); return next; });
  const allOpen = notes.length > 0 && notes.every((n) => shown.has(n.id));
  useEffect(() => setNotes(initial), [initial]);
  const reload = async () => {
    try { const c = await api.get<any>(`/characters/${id}`); setNotes(c.dmNoteItems ?? []); } catch (e) { toast((e as Error).message); }
  };
  const act = async (fn: () => Promise<unknown>, done?: string) => {
    try { await fn(); await reload(); if (done) toast(done); } catch (e) { toast((e as Error).message); }
  };
  const add = () => act(async () => { await api.post(`/characters/${id}/dm-notes/items`, { text }); setText(""); }, "Note added");
  const saveEdit = (nid: number) => act(async () => { await api.patch(`/character-dm-notes/${nid}`, { text: draft }); setEditing(null); }, "Note saved");
  const remove = (n: any) => { if (confirm("Delete this note?")) act(() => api.del(`/character-dm-notes/${n.id}`)); };
  return (
    <div className="card" style={{ border: "1px dashed #8a6fb0", background: "#221a2a" }}>
      <div className="row">
        <button type="button" className="link grow" style={{ textDecoration: "none", color: "var(--text)", fontWeight: 700, textAlign: "left" }} aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "▾" : "▸"} 🔒 DM-only notes {notes.length > 0 && <span className="badge">{notes.length}</span>}</button>
        <span className="muted" style={{ fontSize: 12 }}>Only you and your AI assistant see this. {name}'s player never does.</span>
      </div>
      {open && (
        <div style={{ marginTop: 8 }}>
          <div className="row" style={{ alignItems: "flex-start", marginBottom: 10 }}>
            <textarea className="grow" rows={2} value={text} onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && text.trim()) add(); }}
              placeholder={`New note about ${name}: "Their missing sister is the cult leader." "Owes the thieves' guild 300 gp." "Cursed sword: reveal at level 5."`} />
            <button className="primary" disabled={!text.trim()} onClick={add}>+ Add note</button>
          </div>
          {notes.length === 0 && <p className="muted">No notes yet. Add one secret, plot hook or reminder at a time.</p>}
          {notes.length > 1 && <div className="row" style={{ marginBottom: 6 }}><span className="grow" /><button className="small" onClick={() => setShown(allOpen ? new Set() : new Set(notes.map((n) => n.id)))}>{allOpen ? "Close all" : "Open all"}</button></div>}
          {notes.map((n) => (
            <div key={n.id} style={{ borderLeft: `3px solid ${n.pinned ? "var(--gold)" : "#8a6fb0"}`, padding: "4px 0 6px 10px", marginBottom: 8 }}>
              <div className="row" style={{ alignItems: "center" }}>
                <button type="button" className="link grow dm-note-toggle" aria-expanded={shown.has(n.id) || editing === n.id} onClick={() => toggle(n.id)}>
                  <span aria-hidden="true">{shown.has(n.id) || editing === n.id ? "▾" : "▸"}</span>{" "}
                  {n.pinned && <span className="pill warn">📌</span>}{" "}
                  {shown.has(n.id) || editing === n.id
                    ? <span className="muted" style={{ fontSize: 12 }}>{n.createdAt}{n.updatedAt !== n.createdAt ? ` · edited ${n.updatedAt}` : ""}</span>
                    : <span className="dm-note-preview">{String(n.text).split("\n")[0]}</span>}
                </button>
                <button className="small" title={n.pinned ? "Unpin" : "Pin to the top"} onClick={() => act(() => api.patch(`/character-dm-notes/${n.id}`, { pinned: !n.pinned }))}>{n.pinned ? "Unpin" : "📌 Pin"}</button>
                {editing !== n.id && <button className="small" onClick={() => { setEditing(n.id); setDraft(n.text); }}>✎ Edit</button>}
                <button className="small danger" title="Delete note" onClick={() => remove(n)}>✕</button>
              </div>
              {editing === n.id ? (
                <>
                  <textarea rows={3} value={draft} onChange={(e) => setDraft(e.target.value)} autoFocus />
                  <div className="row">
                    <button className="small primary" disabled={!draft.trim() || draft === n.text} onClick={() => saveEdit(n.id)}>Save</button>
                    <button className="small" onClick={() => setEditing(null)}>Cancel</button>
                  </div>
                </>
              ) : shown.has(n.id) ? <div style={{ whiteSpace: "pre-wrap" }}>{n.text}</div> : null}
            </div>
          ))}
          <p className="muted" style={{ fontSize: 12, marginBottom: 0 }}>The AI assistant uses these when you ask for hooks, NPCs or encounters (pinned notes first), but they never appear in PDFs, exports or anything players see.</p>
        </div>
      )}
    </div>
  );
}

/** DM picks who plays this character: anyone with an account (people not in the campaign get added to it). */
function OwnerPicker({ c, name, members, users, onDone }: { c: any; name: string; members: any[]; users: any[]; onDone: () => void }) {
  const { toast } = useStatus();
  const memberIds = new Set(members.map((m) => m.id));
  const others = users.filter((u) => !memberIds.has(u.id));
  async function change(userId: number) {
    const who = members.find((m) => m.id === userId) ?? others.find((u) => u.id === userId);
    const adding = !memberIds.has(userId);
    if (!confirm(`Give ${name} to ${who?.displayName}?${adding ? ` They'll also be added to this campaign as a player.` : ""} They'll be able to edit it and move its token.`)) return;
    try {
      await api.post(`/characters/${c.id}/owner`, { userId });
      toast(`${name} now belongs to ${who?.displayName}`);
      onDone();
    } catch (err) { toast((err as Error).message); }
  }
  return (
    <>
      <select style={{ width: "auto", padding: "1px 6px" }} value={c.ownerId} title="Change who plays this character" onChange={(e) => change(Number(e.target.value))}>
        <optgroup label="In this campaign">
          {members.map((m) => <option key={m.id} value={m.id}>{m.displayName}{m.role === "dm" ? " (DM)" : ""}</option>)}
        </optgroup>
        {others.length > 0 && (
          <optgroup label="Not in this campaign yet (adds them)">
            {others.map((u) => <option key={u.id} value={u.id}>{u.displayName}</option>)}
          </optgroup>
        )}
      </select>
      {members.length + others.length <= 1 && <span className="muted" style={{ fontSize: 12 }}> (no players yet: create invite codes on the home page)</span>}
    </>
  );
}

const KIND_LABEL: Record<string, string> = { create: "New character", update: "Changes", import: "Brought in / imported" };

/** Everything the DM and the AI did to this character, newest first. */
function ChangeHistory({ id }: { id: number }) {
  const { data } = useLoad<any[]>(`/characters/${id}/history`, [id]);
  const [open, setOpen] = useState(false);
  if (!data) return null;
  const aiCount = data.filter((h) => h.aiFix).length;
  // "abilities.dex: 17 → 15" reads better as "Dexterity: 17 → 15"
  const pretty = (line: string) => {
    const i = line.indexOf(":");
    return i > 0 ? `${fieldLabel(line.slice(0, i))}${line.slice(i)}` : line;
  };
  return (
    <div className="card">
      <div className="row">
        <h3 className="grow" style={{ margin: 0 }}><button type="button" className="link" style={{ textDecoration: "none", font: "inherit", color: "inherit" }} aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "▾" : "▸"} 📜 Change history</button></h3>
        <span className="muted" style={{ fontSize: 12 }}>{data.length} review{data.length === 1 ? "" : "s"}{aiCount ? ` · ${aiCount} AI adjustment${aiCount === 1 ? "" : "s"}` : ""}</span>
      </div>
      {open && (
        <div style={{ marginTop: 10 }}>
          {data.length === 0 && <p className="muted">Nothing reviewed yet.</p>}
          {data.map((h) => (
            <div key={h.id} style={{ borderLeft: `3px solid ${h.aiFix ? "var(--gold)" : h.status === "approved" ? "var(--green)" : "var(--red)"}`, padding: "4px 0 8px 12px", marginBottom: 10 }}>
              <div className="row">
                <b>{KIND_LABEL[h.kind] ?? h.kind}</b>
                <span className={`pill ${h.status === "approved" ? "ok" : "bad"}`}>{h.status === "approved" ? "approved" : "sent back"}</span>
                {h.aiFix && <span className="pill warn">✨ adjusted by AI</span>}
                <span className="muted right" style={{ fontSize: 12 }}>{h.reviewedAt ?? h.submittedAt}</span>
              </div>
              {h.note && <div className="muted" style={{ fontSize: 13, whiteSpace: "pre-wrap" }}>Submitted by {h.submitter}: {h.note}</div>}
              {h.aiCheck && <div style={{ fontSize: 13 }}>🧙 AI check: {h.aiCheck.summary}</div>}
              {h.aiFix && (
                <div className="card" style={{ background: "var(--panel-2)", margin: "6px 0 0", padding: 10 }}>
                  <b>What the AI changed and why</b>
                  {h.aiFix.summary && <p style={{ margin: "4px 0" }}>{h.aiFix.summary}</p>}
                  <ul style={{ margin: "4px 0" }}>
                    {h.aiFix.reasons.map((r: any, i: number) => <li key={i}><b>{fieldLabel(r.field)}:</b> {r.reason}</li>)}
                  </ul>
                  {h.aiFix.changes.length > 0 && (
                    <details>
                      <summary style={{ fontSize: 13 }}>Exact before → after ({h.aiFix.changes.length})</summary>
                      <ul>{h.aiFix.changes.map((c: string, i: number) => <li key={i} style={{ fontFamily: "monospace", fontSize: 12 }}>{pretty(c)}</li>)}</ul>
                    </details>
                  )}
                </div>
              )}
              {h.dmComment && <div style={{ fontSize: 13, marginTop: 4 }}>💬 DM: {h.dmComment}</div>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Suggestions for this character: only its player, the DM and the AI can see them. */
function Suggestions({ id, name, isDM, isOwner }: { id: number; name: string; isDM: boolean; isOwner: boolean }) {
  const { status, toast } = useStatus();
  const { data, reload } = useLoad<any[]>(`/characters/${id}/suggestions`, [id]);
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [focus, setFocus] = useState("");
  const [busy, setBusy] = useState(false);
  const openCount = (data ?? []).filter((s) => !s.resolved).length;

  const add = async () => {
    try { await api.post(`/characters/${id}/suggestions`, { text }); setText(""); reload(); } catch (e) { toast((e as Error).message); }
  };
  const askAI = async () => {
    setBusy(true);
    try { await api.post(`/characters/${id}/suggestions/ai`, { focus }); setFocus(""); reload(); } catch (e) { toast((e as Error).message); }
    finally { setBusy(false); }
  };
  const [editing, setEditing] = useState<number | null>(null);
  const [draft, setDraft] = useState("");
  const saveEdit = async (sid: number) => {
    try { await api.patch(`/character-suggestions/${sid}`, { text: draft }); setEditing(null); reload(); toast("Suggestion updated"); } catch (e) { toast((e as Error).message); }
  };
  const who = (s: any) => (s.authorKind === "ai" ? "🧙 AI assistant" : s.authorKind === "dm" ? `🎲 ${s.authorName} (DM)` : `🧝 ${s.authorName}`);

  return (
    <div className="card" style={{ border: "1px dashed #4f8a6a", background: "#18241d" }}>
      <div className="row">
        <button type="button" className="link grow" style={{ textDecoration: "none", color: "var(--text)", fontWeight: 700, textAlign: "left" }} aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "▾" : "▸"} 💡 Suggestions {openCount > 0 && <span className="badge">{openCount}</span>}</button>
        <span className="muted" style={{ fontSize: 12 }}>Private: only {isOwner ? "you" : `${name}'s player`}, the DM and the AI assistant see this.</span>
      </div>
      {open && (
        <div style={{ marginTop: 8 }}>
          <p className="muted" style={{ fontSize: 13, marginTop: 0 }}>
            {isDM ? "Leave ideas for the player (\"Your patron would love it if you took Pact of the Tome\") or ask the AI. Unlike DM-only notes, the player can read these." : "Ideas for your character from the DM and the AI. You can add your own questions or ideas too."}
          </p>
          <div className="row" style={{ marginBottom: 8 }}>
            <input className="grow" value={text} onChange={(e) => setText(e.target.value)} placeholder={isDM ? "Write a suggestion for the player..." : "Write an idea or a question for your DM..."} onKeyDown={(e) => e.key === "Enter" && text.trim() && add()} />
            <button disabled={!text.trim()} onClick={add}>Add</button>
          </div>
          {status.aiEnabled && (
            <div className="row" style={{ marginBottom: 10 }}>
              <input className="grow" value={focus} onChange={(e) => setFocus(e.target.value)} placeholder="Optional: what should the AI focus on? e.g. 'which spells at level 5', 'how to roleplay her'" />
              <button disabled={busy} onClick={askAI}>{busy ? "Thinking..." : "✨ Ask AI for suggestions"}</button>
            </div>
          )}
          {data?.length === 0 && <p className="muted">No suggestions yet.</p>}
          {data?.map((s) => (
            <div key={s.id} style={{ borderLeft: `3px solid ${s.authorKind === "ai" ? "var(--gold)" : s.authorKind === "dm" ? "var(--red)" : "var(--green)"}`, padding: "4px 0 6px 10px", marginBottom: 8, opacity: s.resolved ? 0.55 : 1 }}>
              <div className="row">
                <b style={{ fontSize: 13 }}>{who(s)}</b>
                <span className="muted" style={{ fontSize: 12 }}>{s.createdAt}{s.editedAt ? ` · edited ${s.editedAt}` : ""}</span>
                <label className="inline right" style={{ fontSize: 12 }}><input type="checkbox" checked={s.resolved} onChange={(e) => api.patch(`/character-suggestions/${s.id}`, { resolved: e.target.checked }).then(reload)} /> Done</label>
                {(isDM || s.authorId === status.user?.id) && editing !== s.id && <button className="small" onClick={() => { setEditing(s.id); setDraft(s.text); }}>✎ Edit</button>}
                {(isDM || s.authorId === status.user?.id) && <button className="small danger" title="Delete suggestion" onClick={() => confirm("Delete this suggestion?") && api.del(`/character-suggestions/${s.id}`).then(reload)}>✕</button>}
              </div>
              {editing === s.id ? (
                <>
                  <textarea rows={Math.min(12, Math.max(3, s.text.split("\n").length + 1))} value={draft} onChange={(e) => setDraft(e.target.value)} autoFocus />
                  <div className="row">
                    <button className="small primary" disabled={!draft.trim() || draft === s.text} onClick={() => saveEdit(s.id)}>Save</button>
                    <button className="small" onClick={() => setEditing(null)}>Cancel</button>
                  </div>
                </>
              ) : s.authorKind === "ai" ? <Markdown text={s.text} /> : <div style={{ whiteSpace: "pre-wrap" }}>{s.text}</div>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
