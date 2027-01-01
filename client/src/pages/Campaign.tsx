import { lazy, Suspense, useEffect, useRef } from "react";
import { go, useLoad, useStatus } from "../hooks";
import { useCampaignSocket } from "../socket";
import { TableView } from "./Table";
import { CharactersTab } from "./Characters";
import { HelpBanner } from "../components/HelpBanner";
import { DiceTray } from "../components/DiceTray";
import { VoiceButton } from "../components/VoiceButton";
import { AmbienceControl } from "../components/AmbienceControl";
import { HandoutOverlay } from "../components/Handouts";
import { NightOverlay } from "../components/LastOrders";
import { PreviouslyOn } from "../components/PreviouslyOn";
import { SuspenseOverlay } from "../components/Suspense";
import { BreakBanner } from "../components/Break";
import { MugLayer } from "../components/Toasts";
import { SceneCardOverlay } from "../components/SceneCard";
import { MomentBanner, useMoments } from "../moments";
import { TonightContext, useTonightState, type PlayMode } from "../tonight";
import { TonightBanner } from "../components/TonightMode";

// The pages other than the table are fetched the first time someone opens them, so the table (and the login) load faster.
const Approvals = lazy(() => import("./Approvals").then((m) => ({ default: m.Approvals })));
const MapsTab = lazy(() => import("./Maps").then((m) => ({ default: m.MapsTab })));
const Compendium = lazy(() => import("./Compendium").then((m) => ({ default: m.Compendium })));
const Assistant = lazy(() => import("./Assistant").then((m) => ({ default: m.Assistant })));
const Converter = lazy(() => import("./Converter").then((m) => ({ default: m.Converter })));
const Settings = lazy(() => import("./Settings").then((m) => ({ default: m.Settings })));
const Adventures = lazy(() => import("./Adventures").then((m) => ({ default: m.Adventures })));
const Help = lazy(() => import("./Help").then((m) => ({ default: m.Help })));
const AmbienceTab = lazy(() => import("../components/AmbienceTab").then((m) => ({ default: m.AmbienceTab })));
const HandoutsTab = lazy(() => import("../components/Handouts").then((m) => ({ default: m.HandoutsTab })));
const LootTab = lazy(() => import("../components/Loot").then((m) => ({ default: m.LootTab })));
const Tonight = lazy(() => import("./Tonight").then((m) => ({ default: m.Tonight })));
const History = lazy(() => import("./History").then((m) => ({ default: m.History })));
const CompanionTab = lazy(() => import("../components/Companions").then((m) => ({ default: m.CompanionTab })));
const CompanionsDM = lazy(() => import("../components/Companions").then((m) => ({ default: m.CompanionsDM })));
const NoticeBoard = lazy(() => import("../components/NoticeBoard").then((m) => ({ default: m.NoticeBoard })));

export interface Campaign {
  id: number; name: string; description: string; rulesVersion: "2014" | "2024"; showMonsterResults: boolean; bardLines: boolean; announceArrivals: boolean; dmUserId: number; dmName: string;
  activeMapId: number | null; dmNotes?: string; isDM: boolean;
  nextSessionAt: string | null; sessionNote: string; sessionWeekly: boolean; hasNotesBackup?: boolean;
  discord?: { webhook: string; dmWebhook: string; options: Record<string, boolean>; invite: string; serverId: string };
  discordVoice: { invite: string | null; widget: boolean };
  members: { id: number; username: string; displayName: string; role: string }[];
  playMode: PlayMode;
  /** DM only: the TV / table screen link's key (null when switched off) */
  tvToken?: string | null;
}

export function CampaignPage({ id, tab, sub, defaulted = false }: { id: number; tab: string; sub?: string; /** no tab in the link: the usual starting page */ defaulted?: boolean }) {
  const { toast } = useStatus();
  const live = useCampaignSocket(id, toast);
  const { data: campaign, error, reload } = useLoad<Campaign>(`/campaigns/${id}`);
  const tabStrip = useRef<HTMLDivElement>(null);
  // On a phone the tab strip scrolls sideways: keep the tab you're on in view (a link can open a tab that's off-screen)
  useEffect(() => {
    const strip = tabStrip.current, on = strip?.querySelector<HTMLElement>(".active");
    if (strip && on) strip.scrollTo({ left: on.offsetLeft - (strip.clientWidth - on.offsetWidth) / 2 });
  }, [tab, !!campaign]);
  const { status } = useStatus();
  const moments = useMoments(live, id, status.user?.id ?? 0, !!campaign?.isDM);
  const approvals = useLoad<any[]>(campaign?.isDM ? `/campaigns/${id}/approvals` : null, [campaign?.isDM]);
  // AI companions: the DM sees all of them; a player only the ones bonded to their own heroes (each gets its own tab)
  const tonight = useTonightState(id, campaign?.playMode ?? "online", !!campaign?.isDM, live.changed);
  // in person tonight: a player opening the campaign lands on their own character (the map is on the TV)
  const myChars = useLoad<any[]>(campaign && !campaign.isDM && campaign.playMode !== "online" ? `/characters?campaignId=${id}` : null, [campaign?.isDM, campaign?.playMode]);
  const myCharacterId = (myChars.data ?? []).find((c) => c.ownerId === status.user?.id && c.status === "approved")?.id ?? null;
  useEffect(() => {
    if (!defaulted || !tonight.inPerson || !myChars.data || !status.user) return;
    const mine = myChars.data.find((c) => c.ownerId === status.user!.id && c.status === "approved");
    if (mine) go(`c/${id}/characters/${mine.id}`);
  }, [myChars.data, tonight.inPerson]);
  const companions = useLoad<import("../components/Companions").Companion[]>(`/campaigns/${id}/companions`, [id]);

  useEffect(() => {
    if (live.changed.what === "campaign") reload();
    if (live.changed.what === "approvals" || live.changed.what === "characters") approvals.reload();
    if (live.changed.what === "companions") companions.reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live.changed]);

  if (error) return <div className="page"><div className="error">{error}</div></div>;
  if (!campaign) return <div className="page muted">Loading...</div>;

  const dm = campaign.isDM;
  // The tabs are grouped by what you're doing; each group's own tabs sit on a small second row. Web addresses
  // stay the same (#/c/<id>/<tab>), so old links keep working.
  type Sub = { key: string; label: string; count?: number };
  type Group = { key: string; label: string; subs: Sub[] };
  const groups: Group[] = (dm ? [
    { key: "table", label: "🎲 Table", subs: [{ key: "table", label: "🎲 Table" }] },
    { key: "tonight", label: "🧭 Tonight", subs: [{ key: "tonight", label: "🧭 Tonight" }] },
    { key: "party", label: "🧝 Party", subs: [
      { key: "characters", label: "🧝 Characters" }, { key: "approvals", label: "✅ Approvals", count: approvals.data?.length ?? 0 },
      { key: "companions", label: "🧞 Companions" }, { key: "loot", label: "💰 Loot" },
    ] },
    { key: "prep", label: "📚 Prep", subs: [
      { key: "adventures", label: "📚 Adventures" }, { key: "maps", label: "🗺️ Maps" }, { key: "handouts", label: "📜 Handouts" }, { key: "ambience", label: "🎵 Ambience" },
    ] },
    { key: "compendium", label: "📖 Compendium", subs: [{ key: "compendium", label: "📖 Compendium" }, { key: "convert", label: "🔄 Convert editions" }] },
    { key: "assistant", label: "🧙 AI Assistant", subs: [{ key: "assistant", label: "🧙 AI Assistant" }] },
    { key: "history", label: "🕰️ History", subs: [{ key: "history", label: "🕰️ History" }, { key: "notices", label: "📌 Notice board" }] },
  ] : [
    { key: "table", label: "🎲 Table", subs: [{ key: "table", label: "🎲 Table" }] },
    // a player's companions (e.g. "🗡️ Pulverizer") sit with their characters
    { key: "party", label: "🧝 Characters", subs: [
      { key: "characters", label: "🧝 Characters" },
      ...(companions.data ?? []).map((c) => ({ key: `companion-${c.id}`, label: `${c.icon} ${c.name}` })),
    ] },
    { key: "notices", label: "📌 Notice board", subs: [{ key: "notices", label: "📌 Notice board" }] },
    { key: "compendium", label: "📖 Compendium", subs: [{ key: "compendium", label: "📖 Compendium" }] },
    { key: "history", label: "🕰️ History", subs: [{ key: "history", label: "🕰️ History" }] },
  ]);
  const current = groups.find((g) => g.subs.some((s) => s.key === tab));
  const lastKey = `gnoll.tab.${id}`;
  if (current && current.subs.length > 1) { try { const m = JSON.parse(localStorage.getItem(lastKey) ?? "{}"); if (m[current.key] !== tab) localStorage.setItem(lastKey, JSON.stringify({ ...m, [current.key]: tab })); } catch { /* private window */ } }
  /** a group opens on the tab you last used in it */
  const openGroup = (g: Group) => {
    let to = g.subs[0].key;
    try { const m = JSON.parse(localStorage.getItem(lastKey) ?? "{}"); if (g.subs.some((s) => s.key === m[g.key])) to = m[g.key]; } catch { /* use the first */ }
    go(`c/${id}/${to}`);
  };
  const labelParts = (label: string) => [label.split(" ")[0], label.slice(label.indexOf(" ") + 1)] as const;

  return (
    <TonightContext.Provider value={tonight}>
      <DiceTray />
      <HandoutOverlay live={live} isDM={dm} />
      <NightOverlay live={live} />
      <PreviouslyOn campaign={campaign} live={live} />
      <SuspenseOverlay live={live} campaignId={id} me={status.user?.id ?? 0} isDM={dm} />
      <MomentBanner banner={moments.banner} dismiss={moments.dismiss} />
      <div className="tabs">
        <span className="brand" style={{ alignSelf: "center", marginRight: 12, whiteSpace: "nowrap" }}>{campaign.name}</span>
        <span className="tabs-break" aria-hidden="true" />
        <div className="tab-scroll" ref={tabStrip}>
        {groups.map((g) => {
          const [icon, text] = labelParts(g.label);
          const count = g.subs.reduce((n, sub) => n + (sub.count ?? 0), 0);
          const on = current?.key === g.key;
          return (
            <button key={g.key} className={on ? "active" : ""} aria-current={on && g.subs.length === 1 ? "page" : undefined} onClick={() => openGroup(g)}>
              <span className="tab-icon" aria-hidden="true">{icon} </span>{text}
              {!!count && <span className="badge">{count}</span>}
            </button>
          );
        })}
        </div>
        <span className="tab-tools">
          <button className={`tab-tool${tab === "settings" ? " active" : ""}`} aria-current={tab === "settings" ? "page" : undefined} onClick={() => go(`c/${id}/settings`)} title={dm ? "Settings" : "About this campaign"} aria-label={dm ? "Settings" : "About this campaign"}>{dm ? "⚙️" : "ℹ️"}</button>
          <button className={`tab-tool${tab === "help" ? " active" : ""}`} aria-current={tab === "help" ? "page" : undefined} onClick={() => go(`c/${id}/help`)} title="How to play" aria-label="How to play">❓</button>
        </span>
        <AmbienceControl />
        <span className="voice-slot"><VoiceButton campaign={campaign} /></span>
        <span style={{ marginLeft: 12, alignSelf: "center", whiteSpace: "nowrap" }} className="muted online-badge" title={live.presence.map((p) => p.name).join(", ")}>
          {live.connected ? `🟢 ${live.presence.length} online` : "🔴 reconnecting..."}
        </span>
      </div>
      {current && current.subs.length > 1 && (
        <div className="subtabs" role="group" aria-label={labelParts(current.label)[1]}>
          {current.subs.map((sub) => (
            <button key={sub.key} className={tab === sub.key ? "active" : ""} aria-current={tab === sub.key ? "page" : undefined} onClick={() => go(`c/${id}/${sub.key}`)}>
              {sub.label}{!!sub.count && <span className="badge">{sub.count}</span>}
            </button>
          ))}
        </div>
      )}
      <SceneCardOverlay live={live} />
      <MugLayer live={live} me={status.user?.id ?? 0} />
      <BreakBanner live={live} />
      {tab !== "help" && <HelpBanner campaign={campaign} />}
      {(tab === "table" || tab === "characters") && <TonightBanner campaign={campaign} me={tonight.me} inPerson={tonight.inPerson} myCharacterId={tab === "characters" && sub === String(myCharacterId) ? null : myCharacterId} />}
      {tab === "table" ? (
        <TableView campaign={campaign} live={live} />
      ) : (
        <div className="page">
          <Suspense fallback={<div className="muted">Loading...</div>}>
          {tab === "tonight" && dm && <Tonight campaign={campaign} changed={live.changed} live={live} reloadCampaign={reload} />}
          {tab === "ambience" && dm && <AmbienceTab campaign={campaign} />}
          {tab === "handouts" && dm && <HandoutsTab campaign={campaign} />}
          {tab === "loot" && dm && <LootTab campaign={campaign} changed={live.changed} />}
          {tab === "characters" && <CharactersTab campaign={campaign} changed={live.changed} openId={sub} roll={(expr, label) => live.socket?.emit("roll", { expr, label })} />}
          {tab === "approvals" && dm && <Approvals campaign={campaign} data={approvals.data} reload={approvals.reload} />}
          {tab === "maps" && dm && <MapsTab campaign={campaign} live={live} onChange={reload} />}
          {tab === "adventures" && dm && <Adventures campaign={campaign} changed={live.changed} openId={sub} />}
          {tab === "history" && <History campaign={campaign} openId={sub} changed={live.changed} />}
          {tab === "notices" && <NoticeBoard campaign={campaign} changed={live.changed} />}
          {tab === "compendium" && <Compendium campaign={campaign} changed={live.changed} />}
          {tab === "companions" && dm && <CompanionsDM campaign={campaign} live={live} companions={companions.data ?? []} reload={companions.reload} />}
          {tab.startsWith("companion-") && !dm && <CompanionTab campaign={campaign} live={live} companion={(companions.data ?? []).find((c) => `companion-${c.id}` === tab)} />}
          {tab === "assistant" && dm && <Assistant campaign={campaign} />}
          {tab === "convert" && dm && <Converter campaign={campaign} changed={live.changed} />}
          {tab === "settings" && <Settings campaign={campaign} reload={reload} />}
          {tab === "help" && <Help campaign={campaign} />}
          </Suspense>
        </div>
      )}
    </TonightContext.Provider>
  );
}
