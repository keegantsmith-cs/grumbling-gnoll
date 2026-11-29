import { useEffect, useMemo, useState } from "react";
import { api } from "../api";
import { activate, useLoad, useStatus } from "../hooks";
import type { Campaign } from "./Campaign";
import { EntryView } from "../components/StatBlock";
import { Duplicates } from "../components/Duplicates";
import { StatForm } from "../components/StatForm";

const KIND_LABEL: Record<string, string> = { monster: "Monsters", item: "Magic items", npc: "NPCs", note: "Notes & handouts" };

export function Compendium({ campaign, changed }: { campaign: Campaign; changed: { what: string; at: number } }) {
  const { toast } = useStatus();
  const list = useLoad<any[]>(`/campaigns/${campaign.id}/compendium`);
  const [q, setQ] = useState("");
  const [kind, setKind] = useState("");
  const [onlyDrafts, setOnlyDrafts] = useState(false);
  const [openId, setOpenId] = useState<number | null>(null);
  const [newKind, setNewKind] = useState<string | null>(null);
  const [dupes, setDupes] = useState(false);
  useEffect(() => { if (changed.what === "compendium") list.reload(); }, [changed]);

  const shown = useMemo(() => (list.data ?? []).filter((e) =>
    (!kind || e.kind === kind) && (!onlyDrafts || e.status === "draft") && e.name.toLowerCase().includes(q.toLowerCase())), [list.data, q, kind, onlyDrafts]);
  const drafts = (list.data ?? []).filter((e) => e.status === "draft").length;
  const open = list.data?.find((e) => e.id === openId);

  return (
    <div>
      <div className="row page-head">
        <h1 className="grow">Compendium</h1>
        {campaign.isDM && <button onClick={() => setDupes(!dupes)}>🧹 Find duplicates</button>}
        {campaign.isDM && <select style={{ width: "auto" }} aria-label="Add a new entry" value="" onChange={(e) => setNewKind(e.target.value || null)}>
          <option value="">+ Add entry...</option>
          <option value="monster">Monster</option><option value="item">Magic item</option><option value="npc">NPC</option><option value="note">Note / handout</option>
        </select>}
      </div>
      <p className="muted">{campaign.isDM ? "Monsters, items, NPCs and notes for this campaign. Players only see entries you mark \"Players can see\"." : "Things your DM has shared with the party."}</p>
      {campaign.isDM && drafts > 0 && <div className="notice">{drafts} converted entr{drafts === 1 ? "y is" : "ies are"} waiting for review. <button className="link" onClick={() => setOnlyDrafts(true)}>Show drafts</button>{" · "}<button className="link" onClick={() => confirm(`Approve all ${drafts} drafts without reviewing each one?`) && api.post(`/campaigns/${campaign.id}/compendium/approve-all`, {}).then(() => { list.reload(); toast("All drafts approved"); })}>Approve all</button></div>}
      {dupes && campaign.isDM && <Duplicates campaignId={campaign.id} onChanged={() => { list.reload(); setOpenId(null); }} close={() => setDupes(false)} />}
      {newKind && <EntryEditor campaign={campaign} entry={{ kind: newKind, name: "", data: blankData(newKind), status: "approved", playerVisible: false }} close={() => { setNewKind(null); list.reload(); }} />}
      <div className="row" style={{ marginBottom: 10 }}>
        <input className="grow" type="search" aria-label="Search the compendium" placeholder="Search by name..." value={q} onChange={(e) => setQ(e.target.value)} />
        <select style={{ width: "auto" }} aria-label="Show only one kind of entry" value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="">Everything</option>{Object.entries(KIND_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
        {campaign.isDM && <label className="inline"><input type="checkbox" checked={onlyDrafts} onChange={(e) => setOnlyDrafts(e.target.checked)} /> Drafts only</label>}
      </div>
      <div className="row top">
        <div className="comp-list">
          <table className="list"><tbody>
            {shown.map((e) => (
              <tr key={e.id} className={`clickable${e.id === openId ? " selected" : ""}`} aria-current={e.id === openId ? "true" : undefined} {...activate(() => { setOpenId(e.id); if (window.innerWidth <= 900) setTimeout(() => document.querySelector(".comp-detail")?.scrollIntoView({ behavior: "smooth", block: "start" }), 50); })}>
                <td>
                  {e.name}
                  <div className="muted" style={{ fontSize: 12 }}>
                    {KIND_LABEL[e.kind]}{e.kind === "monster" && e.data.challenge_rating ? ` · CR ${e.data.challenge_rating}` : ""}{e.kind === "item" ? ` · ${e.data.rarity}` : ""}
                    {e.status === "draft" && <span className="pill warn" style={{ marginLeft: 6 }}>draft</span>}
                    {campaign.isDM && e.playerVisible && <span className="pill ok" style={{ marginLeft: 6 }}>players</span>}
                  </div>
                </td>
              </tr>
            ))}
          </tbody></table>
          {shown.length === 0 && <div className="empty">{(list.data ?? []).length === 0
            ? (campaign.isDM ? <><b>Nothing here yet.</b><br />Add a monster, item, NPC or note, or upload an adventure and its characters appear here.</> : <><b>Nothing shared yet.</b><br />Your DM hasn't shared anything with the party.</>)
            : <><b>No matches.</b><br />Try a different search or filter.</>}</div>}
        </div>
        <div className="grow comp-detail">
          {!open && shown.length > 0 && <div className="empty">Pick something from the list to read it.</div>}
          {open && (campaign.isDM
            ? <EntryEditor key={open.id} campaign={campaign} entry={open} close={() => { list.reload(); }} onDelete={() => { setOpenId(null); list.reload(); toast("Deleted"); }} />
            : <div className="card"><EntryView e={open} /></div>)}
        </div>
      </div>
    </div>
  );
}

function blankData(kind: string) {
  if (kind === "monster") return { name: "", size: "Medium", type: "humanoid", alignment: "", armor_class: 12, armor_note: "", hit_points: 11, hit_dice: "2d8+2", speed: "30 ft.", str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10, saving_throws: "", skills: "", damage_vulnerabilities: "", damage_resistances: "", damage_immunities: "", condition_immunities: "", senses: "passive Perception 10", languages: "Common", challenge_rating: "1/2", proficiency_bonus: 2, traits: [], actions: [], bonus_actions: [], reactions: [], legendary_actions: [], lore: "", conversion_notes: "", source_page: "" };
  if (kind === "item") return { name: "", item_type: "Wondrous item", rarity: "uncommon", requires_attunement: false, attunement_note: "", description: "", conversion_notes: "", source_page: "" };
  return { markdown: "" };
}

function EntryEditor({ campaign, entry, close, onDelete }: { campaign: Campaign; entry: any; close: () => void; onDelete?: () => void }) {
  const { toast } = useStatus();
  const [data, setData] = useState(entry.data);
  const [json, setJson] = useState(JSON.stringify(entry.data, null, 2));
  const [mode, setMode] = useState<"view" | "edit">(entry.id ? "view" : "edit");
  const [name, setName] = useState(entry.name);
  const [visible, setVisible] = useState(entry.playerVisible);
  const isStruct = entry.kind === "monster" || entry.kind === "item";
  const [statJson, setStatJson] = useState(entry.data.statblock ? JSON.stringify(entry.data.statblock, null, 2) : "");
  const [statRequest, setStatRequest] = useState("");
  const [making, setMaking] = useState(false);
  // The form is the normal way to edit; "Edit as text" is there for unusual stat blocks
  const [raw, setRaw] = useState(false);
  const toggleRaw = () => {
    if (!raw) { setJson(JSON.stringify(data, null, 2)); setStatJson(data.statblock ? JSON.stringify(data.statblock, null, 2) : ""); setRaw(true); return; }
    try {
      let d = isStruct ? JSON.parse(json) : data;
      if (entry.kind === "npc") d = statJson.trim() ? { ...d, statblock: JSON.parse(statJson) } : (({ statblock: _s, ...rest }) => rest)(d);
      setData(d); setRaw(false);
    } catch { toast("The text isn't valid yet. Check for a missing comma or quote, then switch back."); }
  };

  async function makeStats() {
    setMaking(true);
    try {
      const r = await api.post(`/compendium/${entry.id}/npc-stats`, { request: statRequest });
      setData({ ...data, statblock: r.statblock });
      setStatJson(JSON.stringify(r.statblock, null, 2));
      toast("Stat block ready");
    } catch (e) { toast((e as Error).message); }
    finally { setMaking(false); }
  }

  async function save(status = entry.status) {
    let d = data;
    if (isStruct && mode === "edit" && raw) {
      try { d = JSON.parse(json); } catch { return toast("The stat block text isn't valid. Check for a missing comma or quote."); }
    }
    if (entry.kind === "npc" && mode === "edit" && raw && statJson.trim()) {
      try { d = { ...d, statblock: JSON.parse(statJson) }; } catch { return toast("The stat block text isn't valid. Check for a missing comma or quote."); }
    } else if (entry.kind === "npc" && mode === "edit" && raw && !statJson.trim()) {
      const { statblock: _drop, ...rest } = d;
      d = rest;
    }
    const body = { kind: entry.kind, name: name || d.name, data: d, status, playerVisible: visible };
    if (entry.id) await api.patch(`/compendium/${entry.id}`, body);
    else await api.post(`/campaigns/${campaign.id}/compendium`, body);
    setData(d);
    setMode("view");
    toast(status === "approved" && entry.status === "draft" ? "Approved" : "Saved");
    close();
  }

  return (
    <div className="card">
      <div className="row" style={{ marginBottom: 8 }}>
        {entry.status === "draft" && <span className="pill warn">Draft: converted from {entry.sourceEdition}</span>}
        <span className="muted grow" style={{ fontSize: 12 }}>{entry.source}</span>
        {entry.id && <button className="small" onClick={() => setMode(mode === "view" ? "edit" : "view")}>{mode === "view" ? "Edit" : "Preview"}</button>}
      </div>
      {entry.status === "draft" && data.conversion_notes && <div className="notice"><b>Conversion notes:</b> {data.conversion_notes}</div>}
      {mode === "view" ? <EntryView e={{ ...entry, data }} /> : (
        <>
          {!isStruct && <label>Name<input value={name} onChange={(e) => setName(e.target.value)} /></label>}
          {(isStruct || data.statblock || (raw && statJson)) && (
            <div className="row" style={{ justifyContent: "flex-end", marginBottom: 4 }}>
              <button type="button" className="small" onClick={toggleRaw} title="For unusual stat blocks: edit everything as one block of text">{raw ? "← Back to the form" : "Edit as text (advanced)"}</button>
            </div>
          )}
          {isStruct
            ? raw
              ? <label>Stat block as text (edit the values between quotes)<textarea rows={16} style={{ fontFamily: "monospace", fontSize: 12 }} value={json} onChange={(e) => setJson(e.target.value)} /></label>
              : <StatForm value={data} onChange={setData} kind={entry.kind} />
            : <label>Text (Markdown: # heading, **bold**, - list)<textarea rows={14} value={data.markdown ?? ""} onChange={(e) => setData({ ...data, markdown: e.target.value })} /></label>}
          {entry.kind === "npc" && (raw
            ? statJson && <label>Stat block as text (edit the values between quotes; clear it to remove)<textarea rows={14} style={{ fontFamily: "monospace", fontSize: 12 }} value={statJson} onChange={(e) => setStatJson(e.target.value)} /></label>
            : data.statblock && (
              <fieldset className="stat-form-list">
                <legend>Stat block (only you see this)</legend>
                <StatForm value={data.statblock} onChange={(sb) => setData({ ...data, statblock: sb })} kind="monster" />
                <button type="button" className="small danger" onClick={() => { if (confirm("Remove this NPC's stat block?")) { const { statblock: _s, ...rest } = data; setData(rest); } }}>Remove stat block</button>
              </fieldset>
            ))}
        </>
      )}
      {entry.kind === "npc" && entry.id && campaign.isDM && (
        <div className="card" style={{ background: "var(--panel-2)", marginTop: 10, marginBottom: 0 }}>
          <b>⚔️ Stats</b>{" "}
          {data.statReference && <span className="muted">The adventure says: <i>{data.statReference}</i></span>}
          {!data.statblock && !data.statReference && <span className="muted">No stats in the source.</span>}
          <div className="row" style={{ marginTop: 6 }}>
            <input className="grow" value={statRequest} onChange={(e) => setStatRequest(e.target.value)} placeholder="Optional: e.g. 'make her a CR 5 spellcaster' or 'tougher, the party is level 8'" />
            <button disabled={making} onClick={makeStats}>{making ? "Making stats..." : data.statblock ? "✨ Remake stats" : "✨ Make stats with AI"}</button>
          </div>
          <p className="muted" style={{ fontSize: 12, margin: "4px 0 0" }}>Players never see NPC stat blocks, even when the NPC is shared with them.</p>
        </div>
      )}
      <div className="row" style={{ marginTop: 10 }}>
        <label className="inline"><input type="checkbox" checked={visible} onChange={(e) => setVisible(e.target.checked)} /> Players can see</label>
        {entry.status === "draft"
          ? <button className="primary" onClick={() => save("approved")}>Approve</button>
          : <button className="primary" onClick={() => save()}>Save</button>}
        {campaign.isDM && entry.id && (entry.kind === "monster" || data.statblock) && (
          <button className="small" onClick={async () => {
            const n = Number(prompt(`How many ${entry.name} should go on the map? (Initiative is rolled for each.)`, "1"));
            if (!n) return;
            try { const r = await api.post(`/campaigns/${campaign.id}/table/monsters`, { entryId: entry.id, count: n }); toast(`Added ${r.added} to the map and initiative`); }
            catch (e) { toast((e as Error).message); }
          }}>⚔️ Add to the table</button>
        )}
        {campaign.isDM && entry.id && (
          <button className="small" onClick={() => api.post(`/campaigns/${campaign.id}/share`, { title: entry.name, text: shareText(entry.kind, data) }).then(() => toast("Shared in chat"))}>Share in chat</button>
        )}
        {entry.id && onDelete && <button className="danger right" onClick={async () => { if (confirm(`Delete ${entry.name}?`)) { await api.del(`/compendium/${entry.id}`); onDelete(); } }}>Delete</button>}
      </div>
    </div>
  );
}

function shareText(kind: string, d: any) {
  if (kind === "item") return `*${d.item_type}, ${d.rarity}${d.requires_attunement ? " (requires attunement)" : ""}*\n\n${d.description}`;
  if (kind === "monster") return `*${d.size} ${d.type}*\n\n${d.lore || "A creature appears!"}`;
  return d.markdown ?? "";
}
