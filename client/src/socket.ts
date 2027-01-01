import { useEffect, useRef, useState } from "react";
import { io, type Socket } from "socket.io-client";
import { announceRoll } from "./components/DiceTray";
import { audio } from "./audio";

export interface Token {
  id: number; name: string; x: number; y: number; size: number; color: string; imageUrl: string | null;
  characterId: number | null; controlledBy: number | null; hidden: boolean; hp: number | null; maxHp: number | null; conditions: string;
  ac?: number | null; tempHp?: number; health?: "healthy" | "bloodied" | "near death" | "down" | null; concentrating?: string; deathSaves?: { successes: number; failures: number };
  rings: Ring[]; meta: { speed?: number; otherSpeeds?: { kind: string; feet: number }[]; vision?: { kind: string; feet: number }[]; attacks?: { name: string; reach?: number; normal?: number; long?: number }[] };
}
export interface Ring { label: string; feet: number; color: string; kind: "ring" | "sight" }
export interface FogShape { mode: "reveal" | "hide"; kind: "circle" | "rect" | "poly" | "all"; x: number; y: number; r: number; w: number; h: number; points?: number[] }
export interface MapState {
  id: number; name: string; imageUrl: string | null; generated: any; width: number; height: number;
  gridType: "square" | "hex" | "none"; gridSize: number; gridOffsetX: number; gridOffsetY: number; feetPerCell: number;
  fogEnabled: boolean; fog: FogShape[]; dmKey?: string; tokens: Token[];
  pois: Poi[]; enrichment?: { suggestedName?: string; atmosphere?: string; grid?: { has_grid: boolean; cells_across: number }; encounters?: { name: string; area_label: string; tactics: string; monsters: { name: string; count: number; cr: string; srdName?: string; entryId?: number }[] }[]; enrichedAt?: string };
}
export interface ChatMsg { id: number; userId: number | null; name: string; kind: string; body: any; whisperTo: number | null; createdAt: string }
export interface InitEntry { id: number; name: string; init: number | null; dex?: number; hidden?: boolean; ownerId: number; tokenId?: number | null }
export interface Initiative { round: number; turn: number; entries: InitEntry[] }
export interface HandoutShown { id: string; kind: "letter" | "picture" | "handout"; title: string; body: string; fileUrl: string | null; fileType: string | null; shownTo?: string[]; everyone?: boolean }
export interface NightShown { awards: { key: string; icon: string; title: string; names: string[]; detail: string }[]; fights: number; rounds: number; felled: number; campaignName: string; you: string[] }
export interface SuspenseShown { id: string; hero: string; label: string; ownerUserId: number; mode: "normal" | "adv" | "dis"; status: "waiting" | "rolled"; total?: number; natural?: number; crit?: "success" | "fail" }
export interface BreakShown { until: number; startedAt: number; message: string; serverNow: number; offset: number }
export interface Mug { id: number; fromId: number; fromName: string; toId: number; toName: string }
export interface SceneShown { id: string; title: string; subtitle: string }
export interface Ping { x: number; y: number; name: string; at: number }

export const SIGNED_OUT_EVENT = "gnoll-signed-out";

/** One live connection per open campaign. Keeps map, chat, initiative and who's online up to date. */
export function useCampaignSocket(campaignId: number, onToast: (m: string) => void, opts: { /** the TV / table screen: no login; tell it when its link stops working */ onTvGone?: () => void } = {}) {
  const [socket, setSocket] = useState<Socket | null>(null);
  const [map, setMap] = useState<MapState | null>(null);
  const [chat, setChat] = useState<ChatMsg[]>([]);
  const [initiative, setInitiative] = useState<Initiative>({ round: 1, turn: 0, entries: [] });
  const [presence, setPresence] = useState<{ id: number; name: string }[]>([]);
  const [pings, setPings] = useState<Ping[]>([]);
  const [connected, setConnected] = useState(false);
  const [handout, setHandout] = useState<HandoutShown | null>(null);
  const [sceneCard, setSceneCard] = useState<SceneShown | null>(null);
  const [mugs, setMugs] = useState<Mug[]>([]);
  const [night, setNight] = useState<NightShown | null>(null);
  const [suspense, setSuspense] = useState<SuspenseShown | null>(null);
  const [breakState, setBreak] = useState<BreakShown | null>(null);
  const [changed, setChanged] = useState<{ what: string; at: number }>({ what: "", at: 0 });
  const toastRef = useRef(onToast);
  toastRef.current = onToast;
  const optsRef = useRef(opts);
  optsRef.current = opts;

  useEffect(() => {
    const s = io({ transports: ["websocket", "polling"] });
    setSocket(s);
    s.on("connect", () => { setConnected(true); s.emit("join", campaignId); });
    // The server hangs up on purpose when a session ends (logged out elsewhere, password changed). The browser then never retries by itself,
    // so check: if we're signed out say so and go to the login screen, otherwise just reconnect.
    const checkSession = () => {
      if (optsRef.current.onTvGone) { optsRef.current.onTvGone(); return; }
      fetch("/api/status", { credentials: "same-origin" }).then((r) => r.json()).then((st) => {
        if (st?.user) s.connect(); else window.dispatchEvent(new Event(SIGNED_OUT_EVENT));
      }).catch(() => setTimeout(checkSession, 3000));
    };
    s.on("disconnect", (reason) => { setConnected(false); if (reason === "io server disconnect") checkSession(); });
    // While the site restarts the browser keeps retrying by itself; the "reconnecting" light shows it, so no scary technical message
    s.on("connect_error", (e) => { if (e.message === "Please log in") checkSession(); });
    s.on("map", setMap);
    s.on("token:moved", (p: { id: number; x: number; y: number }) =>
      setMap((m) => (m ? { ...m, tokens: m.tokens.map((t) => (t.id === p.id ? { ...t, x: p.x, y: p.y } : t)) } : m)));
    s.on("fog", (fog: FogShape[]) => setMap((m) => (m ? { ...m, fog } : m)));
    s.on("chatHistory", setChat);
    s.on("chat", (msg: ChatMsg) => {
      setChat((c) => [...c.slice(-300), msg]);
      if (msg.kind === "roll") announceRoll({ name: msg.name, body: msg.body });
    });
    s.on("chat:update", (msg: ChatMsg) => setChat((c) => c.map((m) => (m.id === msg.id ? msg : m))));
    s.on("initiative", setInitiative);
    s.on("presence", setPresence);
    s.on("ambience", (a) => audio.setAmbience(a));
    s.on("sfx", (x: { url: string; volume: number }) => audio.playSfx(x.url, x.volume));
    s.on("suspense", (x: SuspenseShown | null) => setSuspense(x));
    s.on("break", (b: Omit<BreakShown, "offset"> | null) => setBreak(b ? { ...b, offset: b.serverNow - Date.now() } : null));
    s.on("scene", (c: SceneShown) => { setSceneCard(c); audio.moment("gong"); });
    s.on("mug", (m: Mug) => {
      setMugs((x) => [...x.slice(-3), m]);
      audio.moment("clink");
      setTimeout(() => setMugs((x) => x.filter((y) => y.id !== m.id)), 4200);
    });
    s.on("notice", (n: { id: number; kind: string; title: string }) => {
      // a live-only line in the chat (not saved) and a soft chime when the DM posts something new on the board
      setChat((c) => [...c.slice(-300), { id: -(Date.now() % 1e9) - Math.floor(Math.random() * 1000), userId: null, name: "", kind: "arrival", body: { text: `📌 New on the notice board: "${n.title}"` }, whisperTo: null, createdAt: new Date().toISOString().replace("T", " ").slice(0, 19) }]);
      audio.moment("reveal");
    });
    s.on("arrived", (a: { id: number; name: string }) => {
      // a live-only line in the chat (it is not saved), plus a soft door chime
      setChat((c) => [...c.slice(-300), { id: -(Date.now() % 1e9) - Math.floor(Math.random() * 1000), userId: null, name: "", kind: "arrival", body: { text: `${a.name} has arrived.` }, whisperTo: null, createdAt: new Date().toISOString().replace("T", " ").slice(0, 19) }]);
      audio.moment("door");
    });
    s.on("night", (n: NightShown) => { setNight(n); audio.moment("victory"); });
    s.on("handout", (h: HandoutShown) => { setHandout(h); audio.chime(); });
    s.on("toast", (m: string) => toastRef.current(m));
    s.on("changed", (what: string) => setChanged({ what, at: Date.now() }));
    s.on("ping", (p: Omit<Ping, "at">) => {
      const ping = { ...p, at: Date.now() };
      setPings((ps) => [...ps, ping]);
      setTimeout(() => setPings((ps) => ps.filter((x) => x !== ping)), 2500);
    });
    return () => { s.disconnect(); audio.stop(); };
  }, [campaignId]);

  return { socket, map, chat, initiative, presence, pings, connected, changed, handout, closeHandout: () => setHandout(null), mugs, sceneCard, closeSceneCard: () => setSceneCard(null), night, closeNight: () => setNight(null), suspense, breakState, clearBreak: () => setBreak(null) };
}

export type CampaignSocket = ReturnType<typeof useCampaignSocket>;

export interface Poi { id: number; kind: string; label: string; title: string; note?: string; x: number; y: number; revealed: boolean }
