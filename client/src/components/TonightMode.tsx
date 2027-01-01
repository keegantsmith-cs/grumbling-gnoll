import { useEffect, useState } from "react";
import { api } from "../api";
import { useLoad, useStatus } from "../hooks";
import type { Campaign } from "../pages/Campaign";
import type { CampaignSocket } from "../socket";
import type { How, PlayMode } from "../tonight";

// The DM's controls for an in-person (or mixed) night, on the Tonight page: how we're playing, the TV / table screen link,
// and who's here. Only the DM sees this page.

const MODES: { key: PlayMode; label: string; hint: string }[] = [
  { key: "in_person", label: "🪑 In person", hint: "Everyone's in the room: real dice by default, players' phones stay quiet (the TV plays the sound), and their phones open on their character." },
  { key: "online", label: "💻 Online", hint: "Everyone joins from home: everything works as usual." },
  { key: "mixed", label: "🔀 Mixed", hint: "Some at the table, some online: each player gets the right setup from how they're checked in below." },
];

export function TonightMode({ campaign, reload }: { campaign: Campaign; reload: () => void }) {
  const { toast } = useStatus();
  const [busy, setBusy] = useState(false);
  const mode = campaign.playMode ?? "online";
  const setMode = async (m: PlayMode) => {
    if (m === mode) return;
    setBusy(true);
    try { await api.patch(`/campaigns/${campaign.id}/play-mode`, { mode: m }); reload(); toast(m === "in_person" ? "Tonight is in person" : m === "online" ? "Tonight is online" : "Tonight is mixed"); }
    catch (e) { toast((e as Error).message); }
    finally { setBusy(false); }
  };
  const link = campaign.tvToken ? `${location.origin}/#/tv/${campaign.tvToken}` : "";
  const tv = async (method: "post" | "del") => {
    try {
      if (method === "post" && campaign.tvToken && !confirm("Make a new link? The old one stops working, so any screen using it will need the new link.")) return;
      if (method === "del" && !confirm("Switch off the table screen link? Any screen using it goes blank.")) return;
      if (method === "post") await api.post(`/campaigns/${campaign.id}/tv`, {}); else await api.del(`/campaigns/${campaign.id}/tv`);
      reload();
      toast(method === "post" ? "Table screen link ready" : "Table screen link switched off");
    } catch (e) { toast((e as Error).message); }
  };

  return (
    <div className="card tonight-mode" style={{ marginBottom: 12 }}>
      <b>🍻 Tonight we're playing…</b>
      <div className="seg tonight-seg" role="group" aria-label="How we're playing tonight">
        {MODES.map((m) => <button key={m.key} className={mode === m.key ? "active" : ""} aria-pressed={mode === m.key} disabled={busy} onClick={() => setMode(m.key)}>{m.label}</button>)}
      </div>
      <p className="muted" style={{ margin: "4px 0 10px", fontSize: 13 }}>{MODES.find((m) => m.key === mode)?.hint}</p>

      <div className="tv-link">
        <b>📺 Table screen</b>
        <span className="muted" style={{ fontSize: 13 }}> for a TV or laptop facing the players: the map with fog, whose turn it is, big dice rolls, break and last-orders cards. It only ever shows what players can see, and it needs no login.</span>
        {link ? (
          <>
            <div className="row" style={{ gap: 6, marginTop: 6, flexWrap: "wrap" }}>
              <input readOnly value={link} className="grow" aria-label="Table screen link" onFocus={(e) => e.target.select()} style={{ minWidth: 220 }} />
              <button className="small" onClick={() => navigator.clipboard?.writeText(link).then(() => toast("Link copied"), () => toast("Couldn't copy: select the link and copy it"))}>Copy</button>
              <a className="button small" href={link} target="_blank" rel="noreferrer">Open</a>
            </div>
            <div className="row" style={{ gap: 6, marginTop: 6 }}>
              <span className="muted" style={{ fontSize: 12 }} >Open it on the TV's browser, then tap "Start". Keep the link to yourself: anyone with it can watch the table.</span>
              <span className="grow" />
              <button className="small" onClick={() => tv("post")}>New link</button>
              <button className="small danger" onClick={() => tv("del")}>Switch off</button>
            </div>
          </>
        ) : <div style={{ marginTop: 6 }}><button className="small primary" onClick={() => tv("post")}>Make a table screen link</button></div>}
      </div>
    </div>
  );
}

interface Player { id: number; name: string; hero: string | null; how: How | null }

/** Who's here tonight: online presence as before, plus a check-in for people at the table (who may never open the site). */
export function WhoIsHere({ campaign, live }: { campaign: Campaign; live: CampaignSocket }) {
  const { toast } = useStatus();
  const list = useLoad<{ players: Player[] }>(`/campaigns/${campaign.id}/attendance`, [campaign.id]);
  useEffect(() => { if (live.changed.what === "attendance") list.reload(); }, [live.changed.at]);
  const players = list.data?.players ?? [];
  if (list.data && !players.length) return <div className="card" style={{ marginBottom: 12 }}><b>🚪 Who's here</b><p className="muted" style={{ margin: "4px 0 0" }}>Nobody has been invited yet. Use <b>Invite players</b> on the Home page.</p></div>;
  const online = new Set(live.presence.map((p) => p.id));
  const mark = async (p: Player, how: How | null) => {
    try { await api.put(`/campaigns/${campaign.id}/attendance`, { userId: p.id, how: p.how === how ? null : how }); list.reload(); }
    catch (e) { toast((e as Error).message); }
  };
  const here = players.filter((p) => (p.how && p.how !== "away") || online.has(p.id));
  const inPersonNight = campaign.playMode !== "online";
  return (
    <div className="card here-card" style={{ marginBottom: 12 }} aria-label="Who is here">
      <div className="row"><b className="grow">🚪 Who's here</b><span className={`pill${here.length < players.length ? " warn" : ""}`}>{here.length} of {players.length} players</span></div>
      <p className="muted" style={{ margin: "4px 0 6px", fontSize: 13 }}>
        {inPersonNight ? "Tick who's at the table and who's joining online. It's saved with tonight's session history." : "🟢 means they have the table open. You can still tick who's here; it's saved with tonight's session history."}
      </p>
      <div className="attend-list">
        {players.map((p) => (
          <div key={p.id} className="attend-row">
            <span className="grow"><span aria-hidden="true">{online.has(p.id) ? "🟢" : "⚪"}</span> <b>{p.name}</b>{p.hero && <span className="muted"> · {p.hero}</span>}</span>
            <span className="seg attend-seg" role="group" aria-label={`Where is ${p.name} tonight`}>
              <button className={p.how === "in_person" ? "active" : ""} aria-pressed={p.how === "in_person"} onClick={() => mark(p, "in_person")}>🪑 At the table</button>
              <button className={p.how === "online" ? "active" : ""} aria-pressed={p.how === "online"} onClick={() => mark(p, "online")}>💻 Online</button>
              <button className={p.how === "away" ? "active" : ""} aria-pressed={p.how === "away"} onClick={() => mark(p, "away")}>Away</button>
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

/** For players on an in-person or mixed night: say how tonight works, and let them check themselves in. */
export function TonightBanner({ campaign, me, inPerson, myCharacterId }: { campaign: Campaign; me: How | null; inPerson: boolean; myCharacterId: number | null }) {
  const { toast } = useStatus();
  const [hidden, setHidden] = useState(false);
  if (campaign.isDM || campaign.playMode === "online" || hidden) return null;
  const checkIn = async (how: How) => {
    try { await api.put(`/campaigns/${campaign.id}/attendance`, { how }); toast(how === "in_person" ? "Checked in at the table" : "Checked in online"); }
    catch (e) { toast((e as Error).message); }
  };
  const open = () => { if (myCharacterId) location.hash = `#/c/${campaign.id}/characters/${myCharacterId}`; };
  return (
    <div className="help-banner tonight-banner" role="status">
      {campaign.playMode === "mixed" && !me ? (
        <span className="grow">🔀 Tonight's game is mixed. Where are you joining from?</span>
      ) : inPerson ? (
        <span className="grow">🪑 Tonight's game is in person: the map is on the table screen, and your phone stays quiet. Roll your real dice; the Combat tab asks what they showed.</span>
      ) : (
        <span className="grow">💻 You're joining online tonight; the others are at the table.</span>
      )}
      {campaign.playMode === "mixed" && !me && <><button className="small primary" onClick={() => checkIn("in_person")}>🪑 At the table</button><button className="small" onClick={() => checkIn("online")}>💻 Online</button></>}
      {inPerson && myCharacterId && <button className="small primary" onClick={open}>Open my character</button>}
      <button className="small" onClick={() => setHidden(true)} aria-label="Hide this message">Got it</button>
    </div>
  );
}
