import { useEffect, useMemo, useState } from "react";
import { api } from "../api";
import { useLoad, useStatus } from "../hooks";
import { Markdown } from "./Markdown";

// A character's journal: conversations, notes, letters, handouts and artifacts to look back on later.
// The player and the DM add entries; each entry is private (player + DM), shared with the party, or a DM draft to reveal later.

const KINDS: Record<string, { icon: string; label: string }> = {
  note: { icon: "📝", label: "Note" }, conversation: { icon: "💬", label: "Conversation" }, journal: { icon: "📔", label: "Journal entry" },
  letter: { icon: "✉️", label: "Letter" }, handout: { icon: "📜", label: "Handout" }, artifact: { icon: "🗝️", label: "Artifact / item" },
  picture: { icon: "🖼️", label: "Picture" }, other: { icon: "📎", label: "Other" },
};
const VIS: Record<string, { label: string; pill: string; hint: string }> = {
  owner: { label: "Private", pill: "", hint: "you and the DM" },
  party: { label: "Shared with party", pill: "ok", hint: "everyone in the campaign" },
  dm: { label: "DM draft (hidden)", pill: "warn", hint: "only the DM, until revealed" },
};

interface Entry { id: number; kind: string; title: string; body: string; fileUrl: string | null; fileName: string | null; fileType: string | null; visibility: string; pinned: boolean; createdAt: string; updatedAt: string; authorName: string; mine: boolean; canEdit: boolean }

export function CharacterJournal({ id, name, isOwner, changed }: { id: number; name: string; isOwner: boolean; changed?: { what: string; at: number } }) {
  const { toast } = useStatus();
  const { data, reload } = useLoad<{ entries: Entry[]; canWrite: boolean; isDM: boolean }>(`/characters/${id}/journal`, [id]);
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [q, setQ] = useState("");
  const [kind, setKind] = useState("");
  const [openId, setOpenId] = useState<number | null>(null);
  const [editing, setEditing] = useState<Entry | null>(null);
  useEffect(() => { if (changed?.what === "journal") reload(); }, [changed?.at]);

  const entries = data?.entries ?? [];
  const shown = useMemo(() => entries.filter((e) => (!kind || e.kind === kind) && (!q.trim() || `${e.title} ${e.body} ${e.fileName ?? ""}`.toLowerCase().includes(q.trim().toLowerCase()))), [entries, q, kind]);
  if (!data) return null;
  // Party members only see the journal if something has been shared with them
  if (!data.canWrite && entries.length === 0) return null;

  const act = async (fn: () => Promise<unknown>, done?: string) => { try { await fn(); reload(); if (done) toast(done); } catch (e) { toast((e as Error).message); } };
  const who = data.isDM ? "you (the DM)" : isOwner ? "you" : `${name}'s player`;

  return (
    <div className="card journal">
      <div className="row">
        <button type="button" className="link grow" style={{ textDecoration: "none", color: "var(--text)", fontWeight: 700, textAlign: "left" }} aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "▾" : "▸"} 📖 Journal & keepsakes {entries.length > 0 && <span className="badge">{entries.length}</span>}
        </button>
        <span className="muted" style={{ fontSize: 12 }}>{data.canWrite ? "Conversations, notes, letters, handouts and artifacts to look back on. The AI assistant can read them too." : `Things ${name} has shared with the party.`}</span>
      </div>
      {open && (
        <div style={{ marginTop: 8 }}>
          {data.canWrite && !adding && !editing && <button className="small primary" onClick={() => setAdding(true)}>+ Add to the journal</button>}
          {(adding || editing) && <EntryForm key={editing?.id ?? "new"} id={id} isDM={data.isDM} entry={editing} who={who} done={(msg) => { setAdding(false); setEditing(null); reload(); if (msg) toast(msg); }} />}
          {entries.length > 3 && (
            <div className="row" style={{ margin: "10px 0 6px", gap: 6 }}>
              <input className="grow" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search the journal…" aria-label="Search the journal" />
              <select value={kind} onChange={(e) => setKind(e.target.value)} style={{ width: "auto" }} aria-label="Show only">
                <option value="">Everything</option>
                {Object.entries(KINDS).map(([k, v]) => <option key={k} value={k}>{v.icon} {v.label}</option>)}
              </select>
            </div>
          )}
          {entries.length === 0 && <p className="muted" style={{ fontSize: 13 }}>Nothing yet. Keep a conversation with an NPC, a letter the DM handed you, notes on a mystery, a sketch of an artifact… You can also save any chat message here with its 📖 button.</p>}
          {shown.map((e) => {
            const k = KINDS[e.kind] ?? KINDS.other;
            const isOpen = openId === e.id;
            return (
              <div key={e.id} className={`journal-entry${e.visibility === "dm" ? " draft" : ""}`}>
                <div className="row" style={{ gap: 6 }}>
                  <button type="button" className="link grow" style={{ textDecoration: "none", color: "var(--text)", textAlign: "left" }} aria-expanded={isOpen} onClick={() => setOpenId(isOpen ? null : e.id)}>
                    <span aria-hidden="true">{k.icon}</span> <b>{e.title || "Untitled"}</b>{e.pinned && " 📌"}
                  </button>
                  {data.canWrite && <span className={`pill ${VIS[e.visibility]?.pill ?? ""}`} title={`Who can see this: ${VIS[e.visibility]?.hint}`}>{VIS[e.visibility]?.label ?? e.visibility}</span>}
                </div>
                <div className="muted" style={{ fontSize: 12 }}>{k.label} · {String(e.createdAt).slice(0, 10)} · added by {e.authorName}{e.fileName ? ` · 📎 ${e.fileName}` : ""}</div>
                {isOpen && (
                  <div style={{ marginTop: 6 }}>
                    {e.body && <Markdown text={e.body} />}
                    {e.fileUrl && (e.fileType?.startsWith("image/")
                      ? <a href={e.fileUrl} target="_blank" rel="noreferrer"><img src={e.fileUrl} alt={e.title || "Attached picture"} className="journal-img" /></a>
                      : <a className="btn small" href={e.fileUrl} target="_blank" rel="noreferrer">📄 Open {e.fileName ?? "the file"}</a>)}
                    {e.canEdit && (
                      <div className="row" style={{ gap: 4, marginTop: 6, flexWrap: "wrap" }}>
                        <button className="small" onClick={() => { setEditing(e); setAdding(false); }}>✎ Edit</button>
                        <button className="small" onClick={() => act(() => api.patch(`/journal/${e.id}`, { pinned: !e.pinned }))}>{e.pinned ? "Unpin" : "📌 Pin"}</button>
                        {data.isDM && e.visibility === "dm" && <button className="small primary" onClick={() => act(() => api.patch(`/journal/${e.id}`, { visibility: "owner" }), `Revealed to ${name}'s player`)}>👁 Reveal to the player</button>}
                        {e.visibility !== "party" && <button className="small" onClick={() => act(() => api.patch(`/journal/${e.id}`, { visibility: "party" }), "Shared with the party")}>Share with party</button>}
                        {e.visibility === "party" && <button className="small" onClick={() => act(() => api.patch(`/journal/${e.id}`, { visibility: "owner" }), "Now private")}>Make private</button>}
                        <button className="small danger" onClick={() => confirm(`Delete "${e.title || "this entry"}"?`) && act(() => api.del(`/journal/${e.id}`), "Deleted")}>✕ Delete</button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
          {shown.length === 0 && entries.length > 0 && <p className="muted">Nothing matches.</p>}
        </div>
      )}
    </div>
  );
}

function EntryForm({ id, isDM, entry, who, done }: { id: number; isDM: boolean; entry: Entry | null; who: string; done: (msg?: string) => void }) {
  const { toast } = useStatus();
  const [kind, setKind] = useState(entry?.kind ?? "note");
  const [title, setTitle] = useState(entry?.title ?? "");
  const [body, setBody] = useState(entry?.body ?? "");
  const [vis, setVis] = useState(entry?.visibility ?? "owner");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      if (entry) {
        await api.patch(`/journal/${entry.id}`, { kind, title, body, visibility: vis });
        done("Saved");
      } else {
        const fd = new FormData();
        fd.append("kind", kind); fd.append("title", title); fd.append("body", body); fd.append("visibility", vis);
        if (file) fd.append("file", file, file.name);
        await api.post(`/characters/${id}/journal`, fd);
        done(vis === "dm" ? "Saved as a hidden draft" : "Added to the journal");
      }
    } catch (e) { toast((e as Error).message); }
    finally { setBusy(false); }
  };
  return (
    <div className="card" style={{ background: "var(--panel-2)", margin: "8px 0" }}>
      <div className="row top" style={{ gap: 8, flexWrap: "wrap" }}>
        <label>What is it?
          <select value={kind} onChange={(e) => setKind(e.target.value)}>
            {Object.entries(KINDS).map(([k, v]) => <option key={k} value={k}>{v.icon} {v.label}</option>)}
          </select>
        </label>
        <label className="grow">Title<input value={title} onChange={(e) => setTitle(e.target.value)} placeholder='e.g. "Talk with Sister Garaele", "The torn map", "Letter from my father"' /></label>
      </div>
      <label>Text (optional: **bold**, - lists)
        <textarea rows={6} value={body} onChange={(e) => setBody(e.target.value)} placeholder="What was said, what you noticed, what the letter says…" />
      </label>
      {!entry && (
        <label>Picture or PDF (optional)
          <input type="file" accept="image/png,image/jpeg,image/webp,image/gif,application/pdf" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </label>
      )}
      <fieldset className="journal-vis">
        <legend>Who can see it</legend>
        <label className="inline"><input type="radio" name="vis" checked={vis === "owner"} onChange={() => setVis("owner")} /> Private: {isDM ? "the player and you" : "you and the DM"}</label>
        <label className="inline"><input type="radio" name="vis" checked={vis === "party"} onChange={() => setVis("party")} /> Shared with the whole party</label>
        {isDM && <label className="inline"><input type="radio" name="vis" checked={vis === "dm"} onChange={() => setVis("dm")} /> Hidden draft: only you, until you reveal it</label>}
      </fieldset>
      <p className="muted" style={{ fontSize: 12, margin: "4px 0 8px" }}>Added by {who}. The AI assistant reads the text (not attached files) when helping with this character; text players read only uses entries they can see.</p>
      <div className="row">
        <button className="primary" disabled={busy || (!title.trim() && !body.trim() && !file)} onClick={save}>{busy ? "Saving…" : entry ? "Save changes" : "Add"}</button>
        <button onClick={() => done()}>Cancel</button>
      </div>
    </div>
  );
}
