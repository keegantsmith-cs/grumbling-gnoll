import { useEffect, useState } from "react";
import { go, useLoad } from "../hooks";
import type { Campaign } from "./Campaign";
import { Markdown } from "../components/Markdown";

// Session history: pick an evening and see what happened. Everything here is what you could see at the table.

interface SessionRow { id: number; number: number; start: string; end: string; title: string | null; messages: number; rolls: number; fights: number; nat20s: number }

const when = (sql: string) => new Date(String(sql).replace(" ", "T") + "Z");
const day = (sql: string) => when(sql).toLocaleDateString([], { weekday: "long", month: "long", day: "numeric", year: "numeric" });
const time = (sql: string) => when(sql).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const KIND_ICON: Record<string, string> = { note: "📝", conversation: "💬", journal: "📔", letter: "✉️", handout: "📜", artifact: "🗝️", picture: "🖼️", other: "📎" };

export function History({ campaign, openId, changed }: { campaign: Campaign; openId?: string; changed: { what: string; at: number } }) {
  const list = useLoad<SessionRow[]>(`/campaigns/${campaign.id}/history`, [campaign.id]);
  useEffect(() => { if (changed.what === "recaps" || changed.what === "fights") list.reload(); }, [changed.at]);
  if (openId) return <SessionView campaign={campaign} sid={Number(openId)} back={() => go(`c/${campaign.id}/history`)} />;
  if (!list.data) return <div className="page muted">Loading…</div>;
  return (
    <div className="page">
      <h1>🕰️ Session history</h1>
      <p className="muted" style={{ marginTop: 0 }}>Every evening at the table is kept. Pick one to see its chat and rolls, fights, treasure, journal entries and recap.{campaign.isDM ? " Players see the same page with only what they could see at the time (no whispers to others, secret rolls or hidden things)." : ""}</p>
      {list.data.length === 0 && <p className="muted">Nothing yet. Once you've played a session, it shows up here.</p>}
      <div className="history-list">
        {list.data.map((s) => (
          <button key={s.id} type="button" className="card history-row" onClick={() => go(`c/${campaign.id}/history/${s.id}`)}>
            <div className="row" style={{ gap: 8 }}>
              <span className="history-num" aria-hidden="true">{s.number}</span>
              <span className="grow" style={{ textAlign: "left" }}>
                <b>{s.title ?? `Session ${s.number}`}</b>
                <div className="muted" style={{ fontSize: 13 }}>{day(s.start)} · {time(s.start)}–{time(s.end)}</div>
              </span>
              <span className="muted history-counts">
                {s.messages} messages · {s.rolls} rolls{s.fights ? ` · ⚔ ${s.fights} fight${s.fights === 1 ? "" : "s"}` : ""}{s.nat20s ? ` · ✨ ${s.nat20s} nat 20${s.nat20s === 1 ? "" : "s"}` : ""}
              </span>
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}

function SessionView({ campaign, sid, back }: { campaign: Campaign; sid: number; back: () => void }) {
  const { data, error } = useLoad<any>(`/campaigns/${campaign.id}/history/${sid}`, [sid]);
  const [showAll, setShowAll] = useState(false);
  if (error) return <div className="page"><button className="small" onClick={back}>← All sessions</button><p className="error">{error}</p></div>;
  if (!data) return <div className="page muted">Loading…</div>;
  const h = data.highlights;
  const chat: any[] = showAll ? data.chat : data.chat.slice(-200);
  return (
    <div className="page">
      <div className="row" style={{ flexWrap: "wrap", gap: 8 }}>
        <button className="small" onClick={back}>← All sessions</button>
        <span className="grow" />
        <a className="btn small" href={`/api/campaigns/${campaign.id}/history/${sid}/export`}>⬇ Download this evening</a>
      </div>
      <h1 style={{ marginBottom: 4 }}>{data.recap?.title ?? day(data.start)}</h1>
      <p className="muted" style={{ marginTop: 0 }}>{data.recap ? `${day(data.start)} · ` : ""}{time(data.start)}–{time(data.end)}{h.players.length ? ` · at the table: ${h.players.join(", ")}` : ""}</p>

      <div className="history-stats">
        <div><b>{h.messages}</b><span>messages</span></div>
        <div><b>{h.rolls}</b><span>rolls</span></div>
        <div><b>{h.nat20s}</b><span>natural 20s</span></div>
        <div><b>{h.nat1s}</b><span>natural 1s</span></div>
        <div><b>{data.fights.length}</b><span>fights</span></div>
      </div>

      {data.recap ? (
        <div className="card">
          <h3 style={{ marginTop: 0 }}>📜 Recap{campaign.isDM && !data.recap.shared ? <span className="pill" style={{ marginLeft: 8 }}>not shared yet</span> : null}</h3>
          <Markdown text={data.recap.playerRecap} />
          {data.recap.dmNotes && <details><summary>🔒 Your DM notes</summary><Markdown text={data.recap.dmNotes} /></details>}
        </div>
      ) : campaign.isDM ? <p className="muted">No recap for this evening. You can write one in Settings → Session recaps.</p> : null}

      {data.fights.length > 0 && (
        <div className="card">
          <h3 style={{ marginTop: 0 }}>⚔ Fights</h3>
          {data.fights.map((f: any) => (
            <div key={f.id} style={{ marginBottom: 10 }}>
              <b>{f.name}</b> <span className="muted">· {f.rounds} round{f.rounds === 1 ? "" : "s"} · {f.totals.dealt} damage · {f.totals.healed} healed{campaign.isDM && !f.shared ? " · not shared with players" : ""}</span>
              {f.highlights.length > 0 && <ul style={{ margin: "4px 0" }}>{f.highlights.map((x: string) => <li key={x}>{x}</li>)}</ul>}
              {f.defeated.length > 0 && <div className="muted" style={{ fontSize: 13 }}>Fallen: {f.defeated.map((d: any) => `${d.name}${d.by ? ` (by ${d.by})` : ""}`).join(", ")}</div>}
            </div>
          ))}
          <p className="muted" style={{ fontSize: 12, margin: 0 }}>Full numbers are in the 📊 Stats tab on the Table.</p>
        </div>
      )}

      {data.loot.length > 0 && (
        <div className="card">
          <h3 style={{ marginTop: 0 }}>💰 Treasure{campaign.isDM ? "" : " (yours)"}</h3>
          <ul style={{ margin: 0 }}>
            {data.loot.map((l: any) => {
              const coins = Object.entries(l.coins).filter(([, n]) => n).map(([k, n]) => `${n} ${k}`).join(", ");
              const items = l.items.map((x: any) => `${x.qty > 1 ? `${x.qty}× ` : ""}${x.name}`).join(", ");
              return <li key={l.id}><b>{l.characterName}</b> {l.kind === "spend" ? "spent" : "got"} {[coins, items].filter(Boolean).join(" and ")}{l.note ? <span className="muted"> ({l.note})</span> : null}</li>;
            })}
          </ul>
        </div>
      )}

      {(data.journal.length > 0 || data.handouts?.length > 0) && (
        <div className="card">
          <h3 style={{ marginTop: 0 }}>📖 Journals & handouts</h3>
          {data.handouts?.length > 0 && <p style={{ margin: "0 0 6px" }}>Handouts you showed: {data.handouts.map((x: any) => `"${x.title}" (${time(x.shownAt)})`).join(", ")}</p>}
          {data.journal.map((j: any) => (
            <details key={j.id} className="history-journal">
              <summary>{KIND_ICON[j.kind] ?? "📎"} <b>{j.title || "Untitled"}</b> <span className="muted">· {j.characterName} · {time(j.createdAt)}{campaign.isDM && j.visibility === "dm" ? " · your hidden draft" : j.visibility === "party" ? " · shared with the party" : ""}</span></summary>
              {j.body && <Markdown text={j.body} />}
              {j.fileUrl && (j.fileType?.startsWith("image/") ? <img src={j.fileUrl} alt={j.title || "Attached picture"} className="journal-img" /> : <a className="btn small" href={j.fileUrl} target="_blank" rel="noreferrer">📄 Open {j.fileName ?? "the file"}</a>)}
            </details>
          ))}
        </div>
      )}

      <div className="card">
        <h3 style={{ marginTop: 0 }}>💬 Chat & rolls</h3>
        {data.chat.length > 200 && !showAll && <button className="small" onClick={() => setShowAll(true)}>Show the earlier {data.chat.length - 200} messages</button>}
        <div className="history-chat">
          {chat.map((m: any) => (
            <div key={m.id} className={`history-msg${m.whisperTo != null ? " whisper" : ""}`}>
              <span className="muted history-time">{time(m.createdAt)}</span>
              <b>{m.name}</b>{m.whisperTo != null && <span className="muted"> (private)</span>}{": "}
              {m.kind === "roll" ? (
                <span><span className={`history-roll${m.body.crit === "success" ? " crit" : m.body.crit === "fail" ? " fumble" : ""}`}>{m.body.total}</span> {m.body.label ?? ""} <span className="muted">{m.body.expression}</span></span>
              ) : m.kind === "share" ? (
                <span>{m.body.title && <b>{m.body.title} </b>}<span className="muted">{String(m.body.text ?? "").slice(0, 400)}</span></span>
              ) : <span style={{ whiteSpace: "pre-wrap" }}>{m.body.text}</span>}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
