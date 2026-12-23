import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { go, useLoad, useStatus } from "../hooks";
import type { Campaign } from "./Campaign";
import type { CampaignSocket } from "../socket";
import { Markdown } from "../components/Markdown";
import { sceneIcon } from "../components/AmbienceControl";
import { EndTheNight } from "../components/LastOrders";
import { Spotlight } from "../components/Spotlight";
import { BreakControl } from "../components/Break";
import { SceneCards } from "../components/SceneCard";
import { CallRollButton } from "../components/Suspense";
import { MonsterReference } from "../components/MonsterReference";

interface Dash {
  plan: string; notes: string; nextSessionAt: string | null; sessionNote: string; mapName: string | null; inFight: boolean;
  party: { id: number; name: string; player: string; ownerId: number; summary: string; hp: number; maxHp: number; tempHp: number; ac: number; passivePerception: number; conditions: string[]; concentrating: string; inspiration: boolean; deathSaves: { successes: number; failures: number } | null; gold: number }[];
  encounters: { saved: { id: number; name: string; notes: string; monsters: string }[]; mapIdeas: { name: string; area: string; tactics: string; monsters: string }[] };
  journal: { id: number; title: string; kind: string; visibility: string; preview: string; createdAt: string; characterId: number; characterName: string }[];
  npcs: { id: number; name: string; blurb: string; playersCanSee: boolean }[];
  loot: { batch: number; createdAt: string; characterName: string; note: string; gp: number; items: string[] }[];
}

const hpColor = (hp: number, max: number) => (hp <= 0 ? "#6b1d12" : hp / Math.max(1, max) <= 0.25 ? "#b3392b" : hp / Math.max(1, max) <= 0.5 ? "#c79a3b" : "#4f8a3a");

/** DM only: everything you need during the session on one screen. */
export function Tonight({ campaign, changed, live }: { campaign: Campaign; changed: { what: string; at: number }; live: CampaignSocket }) {
  const { toast } = useStatus();
  const { data, reload } = useLoad<Dash>(`/campaigns/${campaign.id}/dashboard`);
  const ambience = useLoad<{ now: { playing: boolean; scene?: string }; scenes: string[]; tracks: { scene: string; kind: string }[] }>(`/campaigns/${campaign.id}/ambience`);
  const [plan, setPlan] = useState<string | null>(null);
  const [saved, setSaved] = useState("");
  const dirty = useRef(false);
  useEffect(() => { if (["characters", "journal", "loot", "campaign", "maps", "fights"].includes(changed.what)) { reload(); ambience.reload(); } }, [changed.at]);
  useEffect(() => { if (data && plan === null) setPlan(data.plan); }, [data]);
  if (!data || plan === null) return <div className="page muted">Loading...</div>;

  const savePlan = async () => {
    if (!dirty.current) return;
    try { await api.put(`/campaigns/${campaign.id}/plan`, { plan }); dirty.current = false; setSaved("Saved ✓"); setTimeout(() => setSaved(""), 2000); }
    catch (e) { toast((e as Error).message); }
  };
  const scene = (s: string) => api.post(`/campaigns/${campaign.id}/ambience/play`, { scene: s }).then(() => ambience.reload()).catch((e) => toast(e.message));
  const musicScenes = new Set((ambience.data?.tracks ?? []).filter((t) => t.kind === "music").map((t) => t.scene));
  const next = data.nextSessionAt ? new Date(data.nextSessionAt) : null;

  return (
    <div className="page tonight">
      <h2>🧭 Tonight</h2>
      <p className="muted" style={{ marginTop: 0 }}>
        Only you see this page. {next && !isNaN(+next) && <>Next session: <b>{next.toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}</b>. </>}
        {data.mapName ? <>On the table: <b>{data.mapName}</b>. </> : "No map on the table. "}
        {data.inFight && <span className="pill warn">⚔ a fight is in progress</span>} <button className="link" onClick={() => go(`c/${campaign.id}/table`)}>Open the table</button>
      </p>

      {musicScenes.size > 0 && (
        <div className="row" style={{ flexWrap: "wrap", marginBottom: 8 }}>
          <b style={{ fontSize: 13 }}>Music:</b>
          {ambience.data!.scenes.filter((s) => musicScenes.has(s)).map((s) => <button key={s} className={`small${ambience.data!.now.playing && ambience.data!.now.scene === s ? " active" : ""}`} onClick={() => scene(s)}>{sceneIcon(s)} {s}</button>)}
          <button className="small danger" disabled={!ambience.data!.now.playing} onClick={() => api.post(`/campaigns/${campaign.id}/ambience/stop`).then(() => ambience.reload())}>⏹ Stop</button>
        </div>
      )}

      <WhoIsHere campaign={campaign} live={live} party={data.party} />

      <div className="col" style={{ marginBottom: 12, gap: 8 }}>
        <BreakControl campaignId={campaign.id} live={live} />
        <EndTheNight campaignId={campaign.id} />
      </div>
      <div style={{ marginBottom: 12 }}><SceneCards campaign={campaign} /></div>

      <details className="card" style={{ marginBottom: 12 }} open>
        <summary><b>🐉 Monster reference</b> <span className="muted" style={{ fontSize: 13 }}>stat blocks from your Compendium and the free rules; pin the ones you need tonight</span></summary>
        <div style={{ marginTop: 8 }}>
          <MonsterReference campaignId={campaign.id} onMap={(live.map?.tokens ?? []).filter((t) => !t.characterId).map((t) => t.name)} />
        </div>
      </details>

      <div className="tonight-grid">
        <div className="card tonight-wide">
          <div className="row"><b className="grow">📝 Tonight's plan</b><span className="muted" style={{ fontSize: 12 }}>{saved || "Saves when you click away"}</span></div>
          <textarea rows={6} value={plan} placeholder="Scenes to run, secrets to drop, things to remember..." aria-label="Tonight's plan" onChange={(e) => { dirty.current = true; setPlan(e.target.value); }} onBlur={savePlan} />
          {data.sessionNote && <p className="muted" style={{ fontSize: 13, margin: "6px 0 0" }}>Reminder note for players: {data.sessionNote}</p>}
          {data.notes.trim() && (
            <details style={{ marginTop: 8 }}>
              <summary>Campaign notes</summary>
              <div style={{ maxHeight: 260, overflow: "auto" }}><Markdown text={data.notes} /></div>
              <button className="link" onClick={() => go(`c/${campaign.id}/settings`)}>Edit in Settings</button>
            </details>
          )}
        </div>

        <Spotlight campaignId={campaign.id} changed={changed} />

        <div className="card tonight-wide">
          <b>🧝 The party</b>
          {!data.party.length && <p className="muted">No approved characters yet.</p>}
          {data.party.map((p) => (
            <div key={p.id} className="party-line">
              <button className="link party-name" onClick={() => go(`c/${campaign.id}/characters/${p.id}`)}>{p.name}{p.inspiration && <span title="Has inspiration"> ★</span>}</button>
              <span className="muted party-player">{p.player}</span>
              <span className="hpbar" role="img" aria-label={`${p.hp} of ${p.maxHp} hit points`}>
                <span className="hpbar-fill" style={{ width: `${Math.max(0, Math.min(100, (p.hp / Math.max(1, p.maxHp)) * 100))}%`, background: hpColor(p.hp, p.maxHp) }} />
                <span className="hpbar-text">{p.hp}/{p.maxHp}{p.tempHp ? ` +${p.tempHp}` : ""}</span>
              </span>
              <span className="pill">AC {p.ac}</span><span className="pill" title="Passive Perception">PP {p.passivePerception}</span><span className="pill" title="Gold carried">💰 {p.gold} gp</span>
              {p.deathSaves && <span className="pill bad">death saves ✔{p.deathSaves.successes} ✘{p.deathSaves.failures}</span>}
              {p.conditions.map((c) => <span key={c} className="pill warn">{c}</span>)}
              {p.concentrating && <span className="pill">🔮 {p.concentrating}</span>}
              <CallRollButton campaignId={campaign.id} characterId={p.id} name={p.name} />
            </div>
          ))}
        </div>

        <div className="card">
          <b>⚔️ Upcoming encounters</b>
          {data.encounters.mapIdeas.length === 0 && data.encounters.saved.length === 0 && <p className="muted">None yet. Build one in the table's encounter builder, or enrich a map to get ideas.</p>}
          {data.encounters.saved.map((e) => <div key={`s${e.id}`} className="dash-item"><b>{e.name}</b><div className="muted">{e.monsters}</div>{e.notes && <div className="muted">{e.notes}</div>}</div>)}
          {data.encounters.mapIdeas.length > 0 && <div className="muted" style={{ fontSize: 12, marginTop: 6 }}>Ideas for this map</div>}
          {data.encounters.mapIdeas.map((e, i) => <div key={`m${i}`} className="dash-item"><b>{e.name}</b> <span className="muted">(area {e.area})</span><div className="muted">{e.monsters}</div>{e.tactics && <div className="muted">{e.tactics}</div>}</div>)}
        </div>

        <div className="card">
          <b>📖 Recent journal entries</b>
          {!data.journal.length && <p className="muted">Nothing in anyone's journal yet.</p>}
          {data.journal.map((j) => (
            <div key={j.id} className="dash-item">
              <button className="link" onClick={() => go(`c/${campaign.id}/characters/${j.characterId}`)}>{j.title}</button> <span className="muted">· {j.characterName}</span>
              {j.visibility === "dm" && <span className="pill warn" style={{ marginLeft: 6 }}>hidden draft</span>}
              {j.visibility === "owner" && <span className="pill" style={{ marginLeft: 6 }}>private</span>}
              {j.preview && <div className="muted" style={{ fontSize: 13 }}>{j.preview}</div>}
            </div>
          ))}
        </div>

        <div className="card">
          <b>🎭 NPCs</b>
          {!data.npcs.length && <p className="muted">No NPCs saved yet. The 🧙 AI Assistant can make some, or add them in the 📖 Compendium.</p>}
          <div className="npc-chips">
            {data.npcs.map((n) => <button key={n.id} className="small" title={n.blurb || n.name} onClick={() => go(`c/${campaign.id}/compendium`)}>{n.name}</button>)}
          </div>
          {data.npcs.filter((n) => n.blurb).slice(0, 5).map((n) => <div key={n.id} className="muted" style={{ fontSize: 13 }}><b>{n.name}:</b> {n.blurb}</div>)}
        </div>

        <div className="card">
          <b>💰 Recent treasure</b>
          {!data.loot.length && <p className="muted">Nothing handed out yet. Use the 💰 Loot tab.</p>}
          {data.loot.map((l, i) => <div key={i} className="dash-item">{l.characterName}: {l.gp ? `${l.gp} gp` : ""}{l.gp && l.items.length ? " and " : ""}{l.items.join(", ")} <span className="muted">· {l.createdAt.slice(0, 10)}{l.note ? ` · ${l.note}` : ""}</span></div>)}
        </div>
      </div>
    </div>
  );
}

/** Who's at the table right now and who hasn't turned up yet. Worked out from the live "who's online" list; only the DM sees this page. */
function WhoIsHere({ campaign, live, party }: { campaign: Campaign; live: CampaignSocket; party: Dash["party"] }) {
  const players = campaign.members.filter((m) => m.role !== "dm" && m.id !== campaign.dmUserId);
  if (!players.length) return <div className="card" style={{ marginBottom: 12 }}><b>🚪 Who's here</b><p className="muted" style={{ margin: "4px 0 0" }}>Nobody has been invited yet. Use <b>Invite players</b> on the Home page.</p></div>;
  const here = new Set(live.presence.map((p) => p.id));
  const heroOf = (uid: number) => party.filter((p) => p.ownerId === uid).map((p) => p.name).join(", ");
  const rows = players.map((m) => ({ id: m.id, name: m.displayName, hero: heroOf(m.id), here: here.has(m.id) }));
  const missing = rows.filter((r) => !r.here);
  return (
    <div className="card here-card" style={{ marginBottom: 12 }} aria-label="Who is here">
      <div className="row"><b className="grow">🚪 Who's here</b><span className={`pill${missing.length ? " warn" : ""}`}>{rows.length - missing.length} of {rows.length} players</span></div>
      <p className="muted" style={{ margin: "4px 0 6px", fontSize: 13 }}>{missing.length ? <>Still on their way: <b>{missing.map((r) => r.name).join(", ")}</b></> : "Everyone's pulled up a chair. Time to begin!"}</p>
      <div className="here-list">
        {rows.map((r) => (
          <span key={r.id} className={`here-chip ${r.here ? "in" : "out"}`} title={r.here ? "At the table" : "Not here yet"}>
            <span aria-hidden="true">{r.here ? "🟢" : "⚪"}</span> <b>{r.name}</b>{r.hero && <span className="muted"> · {r.hero}</span>}<span className="sr-only"> {r.here ? "is here" : "is not here yet"}</span>
          </span>
        ))}
      </div>
    </div>
  );
}
