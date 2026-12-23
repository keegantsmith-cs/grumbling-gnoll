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
}

export function CampaignPage({ id, tab, sub }: { id: number; tab: string; sub?: string }) {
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
  const tabs: [string, string, number?][] = [
    ["table", "🎲 Table"],
    ...(dm ? ([["tonight", "🧭 Tonight"]] as [string, string][]) : []),
    ["characters", "🧝 Characters"],
    // a player's companions each get their own tab, e.g. "🗡️ Pulverizer"
    ...(!dm ? (companions.data ?? []).map((c) => [`companion-${c.id}`, `${c.icon} ${c.name}`] as [string, string]) : []),
    ...(dm ? ([["approvals", "✅ Approvals", approvals.data?.length ?? 0]] as [string, string, number][]) : []),
    ...(dm ? ([["maps", "🗺️ Maps"], ["adventures", "📚 Adventures"]] as [string, string][]) : []),
    ...(dm ? ([["ambience", "🎵 Ambience"], ["handouts", "📜 Handouts"], ["loot", "💰 Loot"]] as [string, string][]) : []),
    ["notices", "📌 Notice board"],
    ["compendium", "📖 Compendium"],
    ["history", "🕰️ History"],
    ...(dm ? ([["companions", "🧞 Companions"], ["assistant", "🧙 AI Assistant"], ["convert", "🔄 Convert editions"]] as [string, string][]) : []),
    ["settings", dm ? "⚙️ Settings" : "ℹ️ About"],
    ["help", "❓ How to play"],
  ];

  return (
    <>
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
        {tabs.map(([k, label, count]) => (
          <button key={k} className={tab === k ? "active" : ""} aria-current={tab === k ? "page" : undefined} onClick={() => go(`c/${id}/${k}`)}>
            <span className="tab-icon" aria-hidden="true">{label.split(" ")[0]} </span>{label.slice(label.indexOf(" ") + 1)}
            {!!count && <span className="badge">{count}</span>}
          </button>
        ))}
        </div>
        <AmbienceControl />
        <span className="voice-slot"><VoiceButton campaign={campaign} /></span>
        <span style={{ marginLeft: 12, alignSelf: "center", whiteSpace: "nowrap" }} className="muted online-badge" title={live.presence.map((p) => p.name).join(", ")}>
          {live.connected ? `🟢 ${live.presence.length} online` : "🔴 reconnecting..."}
        </span>
      </div>
      <SceneCardOverlay live={live} />
      <MugLayer live={live} me={status.user?.id ?? 0} />
      <BreakBanner live={live} />
      {tab !== "help" && <HelpBanner campaign={campaign} />}
      {tab === "table" ? (
        <TableView campaign={campaign} live={live} />
      ) : (
        <div className="page">
          <Suspense fallback={<div className="muted">Loading...</div>}>
          {tab === "tonight" && dm && <Tonight campaign={campaign} changed={live.changed} live={live} />}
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
    </>
  );
}
