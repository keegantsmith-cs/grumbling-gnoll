import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { useLoad, useStatus } from "../hooks";
import type { Campaign } from "../pages/Campaign";
import type { CampaignSocket } from "../socket";

// AI companions: a talking weapon, familiar or spirit bonded to one hero. The hero's player chats with it in its own tab;
// the DM sets it up, reads every conversation and can answer as the companion.

export interface Companion { id: number; characterId: number; characterName: string; playerName: string; name: string; icon: string; intro: string; enabled: boolean; persona?: string }
interface Msg { id: number; role: "player" | "companion" | "dm"; text: string; createdAt: string }

const time = (sql: string) => new Date(String(sql).replace(" ", "T") + "Z").toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

/** The conversation itself. The hero's player talks to the AI; the DM reads along and can speak as the companion. */
export function CompanionChat({ companion, live, isDM }: { companion: Companion; live: CampaignSocket; isDM: boolean }) {
  const { toast } = useStatus();
  const { data, reload } = useLoad<Msg[]>(`/companions/${companion.id}/messages`, [companion.id]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { if (live.changed.what === "companions") reload(); }, [live.changed.at]);
  useEffect(() => { end.current?.scrollIntoView({ block: "nearest" }); }, [data?.length, busy]);

  const send = async () => {
    const t = text.trim();
    if (!t || busy) return;
    setBusy(true); setText("");
    try { await api.post(`/companions/${companion.id}/messages`, { text: t, asCompanion: isDM }); await reload(); }
    catch (e) { toast((e as Error).message); setText(t); }
    finally { setBusy(false); }
  };

  return (
    <div className="companion-chat">
      <div className="companion-log" aria-live="polite">
        {companion.intro && <div className="companion-intro"><span aria-hidden="true">{companion.icon}</span> <i>{companion.intro}</i></div>}
        {data?.length === 0 && !companion.intro && <p className="muted">{isDM ? `Nothing said yet. ${companion.characterName}'s player can start the conversation.` : `Say something to ${companion.name}.`}</p>}
        {data?.map((m) => (
          <div key={m.id} className={`companion-msg ${m.role === "player" ? "from-player" : "from-companion"}`}>
            <div className="companion-who">
              {m.role === "player" ? companion.characterName : `${companion.icon} ${companion.name}`}
              {isDM && m.role === "dm" && <span className="pill" style={{ marginLeft: 6 }}>written by you</span>}
              <span className="muted"> · {time(m.createdAt)}</span>
            </div>
            <div style={{ whiteSpace: "pre-wrap" }}>{m.text}</div>
          </div>
        ))}
        {busy && !isDM && <div className="companion-msg from-companion muted"><i>{companion.name} is thinking…</i></div>}
        <div ref={end} />
      </div>
      <div className="row companion-input">
        <textarea rows={2} value={text} onChange={(e) => setText(e.target.value)} maxLength={1000}
          placeholder={isDM ? `Answer as ${companion.name} (the player sees it as ${companion.name}'s own words)…` : `Talk to ${companion.name}…`}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void send(); } }} aria-label={isDM ? `Answer as ${companion.name}` : `Message ${companion.name}`} />
        <button className="primary" disabled={!text.trim() || busy} onClick={send}>{isDM ? "Answer" : "Send"}</button>
      </div>
      {!isDM && <p className="muted" style={{ fontSize: 12, margin: "4px 0 0" }}>Only you and the DM can see this conversation. {companion.name}'s replies are written by AI, in character; the DM decides what really happens in the game.</p>}
    </div>
  );
}

/** The hero's player's tab: one companion's chat. */
export function CompanionTab({ campaign, live, companion }: { campaign: Campaign; live: CampaignSocket; companion: Companion | undefined }) {
  if (!companion) return <div className="muted">This companion isn't here any more.</div>;
  return (
    <div className="companion-page">
      <h2 style={{ marginTop: 0 }}>{companion.icon} {companion.name}</h2>
      <p className="muted" style={{ marginTop: -6 }}>{companion.characterName}'s companion</p>
      <CompanionChat companion={companion} live={live} isDM={campaign.isDM} />
    </div>
  );
}

/** The DM's tab: set up companions, give them a personality, read and join their conversations. */
export function CompanionsDM({ campaign, live, companions, reload }: { campaign: Campaign; live: CampaignSocket; companions: Companion[]; reload: () => void }) {
  const { toast } = useStatus();
  const heroes = useLoad<any[]>(`/characters?campaignId=${campaign.id}`, [campaign.id]);
  const [openId, setOpenId] = useState<number | null>(null);
  const [wantNew, setWantNew] = useState(false);
  // the list arrives after the page opens: show the first companion (or the "new" form when there are none)
  const open = companions.find((c) => c.id === openId) ?? (wantNew ? undefined : companions[0]);
  const creating = wantNew || companions.length === 0;
  const setCreating = (v: boolean) => setWantNew(v);
  const act = async (fn: () => Promise<unknown>, done?: string) => { try { await fn(); reload(); if (done) toast(done); } catch (e) { toast((e as Error).message); } };

  return (
    <div>
      <h2 style={{ marginTop: 0 }}>🧞 Companions</h2>
      <p className="muted" style={{ marginTop: 0 }}>A talking weapon, familiar or spirit bonded to one hero. That hero's player gets a tab to chat with it, and the AI answers in character using only what you write here and the hero's basic sheet (never your campaign notes or other secrets). You can read every conversation and answer as the companion yourself. Each AI reply counts toward your monthly AI limit.</p>
      <div className="row" style={{ flexWrap: "wrap", gap: 6, marginBottom: 10 }}>
        {companions.map((c) => (
          <button key={c.id} className={c.id === open?.id && !creating ? "active" : ""} onClick={() => { setOpenId(c.id); setCreating(false); }}>
            {c.icon} {c.name} <span className="muted">· {c.characterName}</span>{!c.enabled && <span className="pill" style={{ marginLeft: 4 }}>off</span>}
          </button>
        ))}
        <button className={creating ? "active" : ""} onClick={() => setCreating(true)}>+ New companion</button>
      </div>
      {creating && (
        <CompanionForm heroes={(heroes.data ?? []).filter((h) => h.status === "approved")} onSave={(body) => act(async () => {
          const c = await api.post<Companion>(`/campaigns/${campaign.id}/companions`, body);
          setOpenId(c.id); setCreating(false);
        }, "Companion created. Its hero's player now has a tab to talk to it.")} />
      )}
      {!creating && open && (
        <div className="companion-dm">
          <CompanionForm key={open.id} existing={open} heroes={[]} onSave={(body) => act(() => api.patch(`/companions/${open.id}`, body), "Saved")} />
          <div className="row" style={{ gap: 6, flexWrap: "wrap", margin: "8px 0 12px" }}>
            <label className="inline" style={{ margin: 0 }}><input type="checkbox" checked={open.enabled} onChange={(e) => act(() => api.patch(`/companions/${open.id}`, { enabled: e.target.checked }), e.target.checked ? `${open.name} is back` : `${open.name} is switched off (the player's tab disappears)`)} /> Switched on</label>
            <button className="small" onClick={() => confirm(`Clear the whole conversation with ${open.name}?`) && act(() => api.del(`/companions/${open.id}/messages`), "Conversation cleared")}>Clear conversation</button>
            <button className="small danger" onClick={() => confirm(`Remove ${open.name} and its conversation?`) && act(async () => { await api.del(`/companions/${open.id}`); setOpenId(null); }, "Removed")}>Remove</button>
          </div>
          <CompanionNotes key={`n${open.id}`} companion={open} />
          <h3>Conversation with {open.characterName} <span className="muted" style={{ fontSize: 13, fontWeight: 400 }}>({open.playerName})</span></h3>
          <CompanionChat companion={open} live={live} isDM />
        </div>
      )}
    </div>
  );
}

function CompanionForm({ existing, heroes, onSave }: { existing?: Companion; heroes: any[]; onSave: (body: Record<string, unknown>) => void }) {
  const [characterId, setCharacterId] = useState<number | "">(existing?.characterId ?? "");
  const [name, setName] = useState(existing?.name ?? "");
  const [icon, setIcon] = useState(existing?.icon ?? "🗡️");
  const [intro, setIntro] = useState(existing?.intro ?? "");
  const [persona, setPersona] = useState(existing?.persona ?? "");
  const changed = !existing || name !== existing.name || icon !== existing.icon || intro !== existing.intro || persona !== (existing.persona ?? "");
  return (
    <div className="card" style={{ marginBottom: 0 }}>
      <div className="row top" style={{ gap: 8, flexWrap: "wrap" }}>
        {!existing && (
          <label>Bonded to
            <select value={characterId} onChange={(e) => setCharacterId(e.target.value ? Number(e.target.value) : "")}>
              <option value="">Choose a hero…</option>
              {heroes.map((h) => <option key={h.id} value={h.id}>{h.name} ({h.ownerName})</option>)}
            </select>
          </label>
        )}
        <label className="grow">Name<input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Pulverizer" maxLength={60} /></label>
        <label>Icon<select value={icon} onChange={(e) => setIcon(e.target.value)} style={{ width: "auto" }}>
          {["🗡️", "⚔️", "🪓", "🔨", "🛡️", "💍", "📕", "🔮", "🐈‍⬛", "🦉", "🐉", "👻", "💀", "🧞"].map((i) => <option key={i}>{i}</option>)}
        </select></label>
      </div>
      <label>Personality and knowledge (only you see this; the AI uses it to play the companion)
        <textarea rows={7} value={persona} onChange={(e) => setPersona(e.target.value)} maxLength={8000}
          placeholder={`Who it is, how it talks and what it wants. e.g. "Pulverizer is an ancient dwarven warhammer with the soul of a gruff smith. Speaks in short, loud sentences, calls Baeron 'lad', loves a good smash and hates goblins. Wants to be returned to the forge-hall of Kragmoor. Knows the old dwarven roads; does NOT know who forged it."`} />
      </label>
      <p className="muted" style={{ fontSize: 12, margin: "0 0 8px" }}>Anything you write here may come up in its answers to the player, so leave out secrets the companion shouldn't share.</p>
      <label>Opening line the player sees (optional)
        <input value={intro} onChange={(e) => setIntro(e.target.value)} maxLength={2000} placeholder={`e.g. "The warhammer hums in your grip. 'Well, lad? Who are we smashing today?'"`} />
      </label>
      <button className="primary" disabled={!name.trim() || (!existing && !characterId) || !changed}
        onClick={() => onSave({ ...(existing ? {} : { characterId }), name, icon, intro, persona })}>{existing ? "Save changes" : "Create companion"}</button>
    </div>
  );
}

interface Note { id: number; text: string; createdAt: string; updatedAt: string }
const day = (sql: string) => new Date(String(sql).replace(" ", "T") + "Z").toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" });

/** More context the DM adds over time: things the companion has learned, new secrets it keeps, how it has changed. DM-only. */
function CompanionNotes({ companion }: { companion: Companion }) {
  const { toast } = useStatus();
  const { data, reload } = useLoad<Note[]>(`/companions/${companion.id}/notes`, [companion.id]);
  const [text, setText] = useState("");
  const [editing, setEditing] = useState<{ id: number; text: string } | null>(null);
  const act = async (fn: () => Promise<unknown>, done?: string) => { try { await fn(); await reload(); if (done) toast(done); } catch (e) { toast((e as Error).message); } };
  const add = () => text.trim() && act(async () => { await api.post(`/companions/${companion.id}/notes`, { text }); setText(""); }, `Added. ${companion.name} will remember it from its next reply.`);

  return (
    <div className="card companion-notes" style={{ margin: "0 0 12px" }}>
      <b>📝 More about {companion.name}</b>
      <p className="muted" style={{ fontSize: 13, margin: "2px 0 8px" }}>Add to {companion.name}'s story as the campaign goes on: what it has learned, who it has met, how it has changed. Only you see these; the AI reads them along with the personality above (newer notes win if they disagree). Like the personality, anything here may come up in its answers.</p>
      {data?.length === 0 && <p className="muted" style={{ fontSize: 13 }}>No notes yet.</p>}
      {data?.map((n) => (
        <div key={n.id} className="companion-note">
          {editing?.id === n.id ? (
            <>
              <textarea rows={3} value={editing.text} onChange={(e) => setEditing({ id: n.id, text: e.target.value })} maxLength={2000} aria-label="Edit note" />
              <div className="row" style={{ gap: 6, marginTop: 4 }}>
                <button className="small primary" disabled={!editing.text.trim()} onClick={() => act(async () => { await api.patch(`/companion-notes/${n.id}`, { text: editing.text }); setEditing(null); }, "Saved")}>Save</button>
                <button className="small" onClick={() => setEditing(null)}>Cancel</button>
              </div>
            </>
          ) : (
            <>
              <div style={{ whiteSpace: "pre-wrap" }}>{n.text}</div>
              <div className="row" style={{ gap: 6, alignItems: "center" }}>
                <span className="muted" style={{ fontSize: 12 }}>{day(n.createdAt)}{n.updatedAt !== n.createdAt ? " · edited" : ""}</span>
                <span className="grow" />
                <button className="small" onClick={() => setEditing({ id: n.id, text: n.text })}>Edit</button>
                <button className="small danger" onClick={() => confirm("Remove this note?") && act(() => api.del(`/companion-notes/${n.id}`), "Removed")}>Remove</button>
              </div>
            </>
          )}
        </div>
      ))}
      <textarea rows={2} value={text} onChange={(e) => setText(e.target.value)} maxLength={2000} style={{ marginTop: 6 }} aria-label={`New note about ${companion.name}`}
        placeholder={`e.g. "Session 4: ${companion.name} learned that the forge-hall of Kragmoor was burned by the Ash Cult. It's furious and wants revenge."`} />
      <button className="primary" style={{ marginTop: 4 }} disabled={!text.trim()} onClick={add}>Add note</button>
    </div>
  );
}
