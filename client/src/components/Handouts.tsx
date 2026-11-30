import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { useLoad, useStatus } from "../hooks";
import type { Campaign } from "../pages/Campaign";
import type { CampaignSocket, HandoutShown } from "../socket";
import { Markdown } from "./Markdown";
import { SceneCards } from "./SceneCard";

/** The full-screen reveal everyone gets when the DM shows a handout. Esc, a click outside, or the button closes it. */
export function HandoutOverlay({ live, isDM }: { live: CampaignSocket; isDM: boolean }) {
  const h = live.handout;
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!h) return;
    close.current?.focus();
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") live.closeHandout(); };
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, [h?.id]);
  if (!h) return null;
  const isImage = !!h.fileUrl && (h.fileType ?? "").startsWith("image/");
  return (
    <div className="handout-backdrop" role="dialog" aria-modal="true" aria-label={`Handout: ${h.title}`} onMouseDown={(e) => { if (e.target === e.currentTarget) live.closeHandout(); }}>
      <div className={`handout-card ${isImage ? "picture" : "letter"}`}>
        <div className="handout-title">📜 {h.title}</div>
        {isImage && <img className="handout-img" src={h.fileUrl!} alt={h.title} />}
        {!isImage && h.fileUrl && <p><a href={h.fileUrl} target="_blank" rel="noreferrer">Open the attached file</a></p>}
        {h.body && <div className="handout-body"><Markdown text={h.body} /></div>}
        <div className="handout-foot">
          <span className="muted">{isDM ? `Shown to ${h.everyone ? "everyone" : h.shownTo?.join(", ")}.` : "Saved in your character's journal."}</span>
          <button ref={close} className="primary" onClick={live.closeHandout}>Close</button>
        </div>
      </div>
    </div>
  );
}

interface Handout { id: number; kind: string; title: string; body: string; fileUrl: string | null; fileType: string | null; lastShownAt: string | null }

/** DM: prepare pictures and letters, then show them to everyone (or chosen players) at once. */
export function HandoutsTab({ campaign }: { campaign: Campaign }) {
  const { toast } = useStatus();
  const list = useLoad<Handout[]>(`/campaigns/${campaign.id}/handouts`);
  const drafts = useLoad<{ id: number; title: string; kind: string; characterName: string }[]>(`/campaigns/${campaign.id}/handouts/drafts`);
  const players = campaign.members.filter((m) => m.role !== "dm" && m.id !== campaign.dmUserId);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [who, setWho] = useState<"all" | number[]>("all");
  const [draft, setDraft] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const base = `/campaigns/${campaign.id}/handouts`;

  const report = (r: { shownTo: string[]; saved: string[]; notSaved: string[] }) =>
    toast(`Shown to ${r.shownTo.join(", ")}.${r.notSaved.length ? ` ${r.notSaved.join(", ")} has no approved character yet, so nothing was saved to a journal.` : " Saved in their journals."}`);
  const act = async (fn: () => Promise<any>, shows = false) => {
    try { const r = await fn(); if (shows) report(r); list.reload(); drafts.reload(); } catch (e) { toast((e as Error).message); }
  };
  const to = who === "all" ? "all" : who;
  const create = async (show: boolean) => {
    if (show && who !== "all" && !who.length) return toast("Pick at least one player first.");
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append("title", title); fd.append("body", body); if (file) fd.append("file", file);
      const { id } = await api.post<{ id: number }>(base, fd);
      if (show) report(await api.post(`${base}/${id}/show`, { to }));
      else toast("Saved. It's in your list below, hidden from players.");
      setTitle(""); setBody(""); setFile(null); if (fileInput.current) fileInput.current.value = "";
      list.reload();
    } catch (e) { toast((e as Error).message); }
    setBusy(false);
  };
  const toggle = (id: number) => setWho((w) => { const cur = w === "all" ? [] : w; return cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]; });

  const picker = (
    <div className="row" style={{ flexWrap: "wrap", gap: 8, margin: "6px 0" }}>
      <b style={{ fontSize: 13 }}>Show to:</b>
      <label className="row" style={{ gap: 4 }}><input type="radio" name="who" checked={who === "all"} onChange={() => setWho("all")} /> Everyone</label>
      <label className="row" style={{ gap: 4 }}><input type="radio" name="who" checked={who !== "all"} onChange={() => setWho([])} /> Chosen players</label>
      {who !== "all" && players.map((p) => <label key={p.id} className="row pill" style={{ gap: 4 }}><input type="checkbox" checked={who.includes(p.id)} onChange={() => toggle(p.id)} /> {p.displayName}</label>)}
    </div>
  );

  return (
    <div className="page">
      <h2>📜 Handouts & reveals</h2>
      <p className="muted" style={{ marginTop: 0 }}>Show a picture or a letter full-screen to everyone (or just chosen players) at the same moment. Whoever sees it also gets a copy in their character's 📖 journal. Handouts you haven't shown stay hidden from players.</p>

      <SceneCards campaign={campaign} />

      <div className="card">
        <b>New handout</b>
        <div className="row top" style={{ marginTop: 6, flexWrap: "wrap" }}>
          <label className="grow">Title<input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="A letter from the baron" maxLength={120} /></label>
          <label className="grow">Picture (optional; png, jpg, webp, gif)<input ref={fileInput} type="file" accept="image/png,image/jpeg,image/webp,image/gif" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></label>
        </div>
        <label>Letter or note (optional; **bold** and *italic* work)<textarea rows={4} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Dear friends, ..." /></label>
        {picker}
        <div className="row" style={{ flexWrap: "wrap" }}>
          <button className="primary" disabled={busy || (!file && !body.trim())} onClick={() => create(true)}>✨ Show now</button>
          <button disabled={busy || (!file && !body.trim())} onClick={() => create(false)}>Save for later</button>
        </div>
      </div>

      {(drafts.data?.length ?? 0) > 0 && (
        <div className="card">
          <b>Reveal a hidden journal draft</b>
          <p className="muted" style={{ margin: "2px 0 6px", fontSize: 13 }}>Letters and notes you wrote on a character's journal as DM-only drafts.</p>
          <div className="row" style={{ flexWrap: "wrap" }}>
            <select value={draft} onChange={(e) => setDraft(e.target.value)} style={{ width: "auto", maxWidth: "100%" }} aria-label="Hidden journal draft">
              <option value="">Choose a draft…</option>
              {drafts.data!.map((d) => <option key={d.id} value={d.id}>{d.title} ({d.characterName})</option>)}
            </select>
            <button className="primary" disabled={!draft || (who !== "all" && !who.length)} onClick={() => act(() => api.post(`${base}/show-journal`, { journalId: Number(draft), to }), true)}>✨ Show it (to the people chosen above)</button>
          </div>
        </div>
      )}

      <h3>Ready to show</h3>
      {list.data?.length === 0 && <p className="muted">No handouts yet. Make one above, then show it when the moment comes.</p>}
      {list.data?.map((h) => (
        <div key={h.id} className="card" style={{ padding: 10 }}>
          <div className="row top" style={{ flexWrap: "wrap" }}>
            {h.fileUrl && <img src={h.fileUrl} alt="" style={{ width: 72, height: 72, objectFit: "cover", borderRadius: 6, border: "1px solid var(--line)" }} />}
            <div className="grow" style={{ minWidth: 160 }}>
              <b>{h.kind === "picture" ? "🖼️" : "✉️"} {h.title}</b>
              {h.body && <div className="muted" style={{ fontSize: 13 }}>{h.body.slice(0, 120)}{h.body.length > 120 ? "…" : ""}</div>}
              <div className="muted" style={{ fontSize: 12 }}>{h.lastShownAt ? `Last shown ${h.lastShownAt.slice(0, 16)} UTC` : "Not shown yet"}</div>
            </div>
            <button className="primary small" disabled={who !== "all" && !who.length} title="To the people chosen above" onClick={() => act(() => api.post(`${base}/${h.id}/show`, { to }), true)}>✨ Show</button>
            <button className="small danger" aria-label={`Delete ${h.title}`} onClick={() => { if (confirm(`Delete "${h.title}"? Copies already in journals stay.`)) void act(() => api.del(`${base}/${h.id}`)); }}>✕</button>
          </div>
        </div>
      ))}
    </div>
  );
}
