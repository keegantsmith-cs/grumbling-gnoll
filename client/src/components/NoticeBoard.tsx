import { useEffect, useState } from "react";
import { api } from "../api";
import { useLoad, useStatus } from "../hooks";
import type { Campaign } from "../pages/Campaign";
import { Markdown } from "./Markdown";

interface Notice { id: number; kind: "rumour" | "quest" | "notice"; title: string; body: string; done: boolean; postedAt: string | null; pinned: boolean; posted?: boolean }
const KIND: Record<string, { icon: string; label: string; hint: string }> = {
  rumour: { icon: "🗣️", label: "Rumour", hint: "Overheard in the tavern. May or may not be true." },
  quest: { icon: "⚔️", label: "Quest", hint: "A job someone wants done." },
  notice: { icon: "📜", label: "Notice", hint: "An announcement, a warning, a reward poster." },
};

/** The tavern notice board. Everyone sees what the DM has posted; only the DM sees (and can write) hidden drafts. */
export function NoticeBoard({ campaign, changed }: { campaign: Campaign; changed: { what: string; at: number } }) {
  const { toast } = useStatus();
  const dm = campaign.isDM;
  const { data, reload } = useLoad<Notice[]>(`/campaigns/${campaign.id}/notices`);
  const [editing, setEditing] = useState<Notice | "new" | null>(null);
  useEffect(() => { if (changed.what === "notices") reload(); }, [changed.at]);
  const base = `/campaigns/${campaign.id}/notices`;
  const act = async (fn: () => Promise<unknown>, ok?: string) => {
    try { await fn(); if (ok) toast(ok); reload(); } catch (e) { toast((e as Error).message); }
  };
  if (!data) return <div className="muted">Loading...</div>;
  const up = data.filter((n) => dm ? n.posted : true);
  const drafts = dm ? data.filter((n) => !n.posted) : [];

  return (
    <div className="notice-board">
      <div className="row" style={{ alignItems: "baseline" }}>
        <h2 className="grow" style={{ margin: 0 }}>📌 The notice board</h2>
        {dm && <button className="primary" onClick={() => setEditing("new")}>+ New notice</button>}
      </div>
      <p className="muted" style={{ marginTop: 4 }}>
        {dm ? "Rumours, quests and notices for the party. Save one as a hidden draft (only you see it) and post it when the time is right."
          : "Rumours, quests and notices posted for the party. Press 📌 Pin to my journal to keep one."}
      </p>
      {dm && editing && <NoticeForm key={editing === "new" ? "new" : editing.id} notice={editing === "new" ? null : editing} cancel={() => setEditing(null)}
        save={(f, post) => act(async () => {
          if (editing === "new") await api.post(base, { ...f, post });
          else { await api.patch(`${base}/${editing.id}`, f); if (post) await api.post(`${base}/${editing.id}/post`); }
          setEditing(null);
        }, post ? "Posted on the board" : "Saved as a hidden draft")} />}

      {up.length === 0 && <div className="card muted">{dm ? "Nothing is posted yet. Write a notice above, then press Post." : "The board is empty for now. Check back after the DM has been busy."}</div>}
      <div className="notice-grid">
        {up.map((n) => <NoticeCard key={n.id} n={n} dm={dm} act={act} base={base} edit={() => setEditing(n)} />)}
      </div>

      {dm && drafts.length > 0 && (
        <>
          <h3 style={{ marginBottom: 4 }}>🔒 Hidden drafts <span className="muted" style={{ fontSize: 13, fontWeight: 400 }}>(players can't see these)</span></h3>
          <div className="notice-grid">
            {drafts.map((n) => <NoticeCard key={n.id} n={n} dm={dm} act={act} base={base} edit={() => setEditing(n)} />)}
          </div>
        </>
      )}
    </div>
  );
}

function NoticeCard({ n, dm, act, base, edit }: { n: Notice; dm: boolean; act: (fn: () => Promise<unknown>, ok?: string) => void; base: string; edit: () => void }) {
  const { toast } = useStatus();
  const k = KIND[n.kind] ?? KIND.notice;
  const draft = dm && !n.posted;
  return (
    <article className={`notice-card ${n.kind}${n.done ? " done" : ""}${draft ? " draft" : ""}`}>
      <div className="notice-head">
        <span className="notice-kind" title={k.hint}>{k.icon} {k.label}</span>
        {draft && <span className="pill warn">hidden draft</span>}
        {n.done && <span className="pill ok">{n.kind === "quest" ? "✔ done" : "old news"}</span>}
      </div>
      <h3 className="notice-title">{n.title}</h3>
      {n.body && <div className="notice-body"><Markdown text={n.body} /></div>}
      <div className="notice-actions">
        {!dm && (n.pinned
          ? <span className="muted" style={{ fontSize: 13 }}>📌 Pinned in your journal</span>
          : <button className="small" onClick={() => act(async () => { const r: any = await api.post(`${base}/${n.id}/pin`, {}); toast(`Pinned to ${r.characterName}'s journal`); })}>📌 Pin to my journal</button>)}
        {dm && (draft
          ? <button className="small primary" onClick={() => act(() => api.post(`${base}/${n.id}/post`), "Posted on the board")}>📌 Post to the board</button>
          : <button className="small" onClick={() => act(() => api.post(`${base}/${n.id}/hide`), "Taken down. It's a hidden draft again")}>Take down</button>)}
        {dm && !draft && <button className="small" onClick={() => act(() => api.patch(`${base}/${n.id}`, { done: !n.done }))}>{n.done ? "Reopen" : n.kind === "quest" ? "Mark done" : "Mark old news"}</button>}
        {dm && <button className="small" onClick={edit}>Edit</button>}
        {dm && <button className="small danger" onClick={() => { if (confirm(`Delete "${n.title}" for good?`)) act(() => api.del(`${base}/${n.id}`)); }}>Delete</button>}
      </div>
    </article>
  );
}

function NoticeForm({ notice, save, cancel }: { notice: Notice | null; save: (f: { kind: string; title: string; body: string }, post: boolean) => void; cancel: () => void }) {
  const [kind, setKind] = useState<string>(notice?.kind ?? "rumour");
  const [title, setTitle] = useState(notice?.title ?? "");
  const [body, setBody] = useState(notice?.body ?? "");
  const f = { kind, title, body };
  const live = !!notice?.posted;
  return (
    <form className="card notice-form" onSubmit={(e) => { e.preventDefault(); save(f, false); }}>
      <b>{notice ? "Edit notice" : "New notice"}</b>
      <div className="row" style={{ flexWrap: "wrap", alignItems: "flex-end" }}>
        <label style={{ width: 160 }}>Kind<select value={kind} onChange={(e) => setKind(e.target.value)}>{Object.entries(KIND).map(([k, v]) => <option key={k} value={k}>{v.icon} {v.label}</option>)}</select></label>
        <label className="grow" style={{ minWidth: 200 }}>Title<input value={title} maxLength={120} placeholder="Wanted: someone brave to clear the cellar" onChange={(e) => setTitle(e.target.value)} /></label>
      </div>
      <label>What it says (players read this once it's posted)<textarea rows={5} value={body} maxLength={5000} placeholder="Rats the size of dogs have taken over the Gilded Mug's cellar. Reward: 50 gp. Ask for Marta." onChange={(e) => setBody(e.target.value)} /></label>
      <div className="row" style={{ flexWrap: "wrap" }}>
        {live
          ? <button className="primary" disabled={!title.trim()}>Save changes</button>
          : <>
              <button type="button" className="primary" disabled={!title.trim()} onClick={() => save(f, true)}>📌 Post to the board now</button>
              <button disabled={!title.trim()}>🔒 Save as hidden draft</button>
            </>}
        <button type="button" className="link" onClick={cancel}>Cancel</button>
      </div>
    </form>
  );
}
