// Live table: maps, tokens, fog of war, chat, dice, initiative.
import type { Server as HttpServer } from "node:http";
import { Server, type Socket } from "socket.io";
import { all, one, parseJSON, run, type Row, tvCampaign, TV_COOKIE } from "./db.ts";
import { COOKIE, campaignRole, userFromToken } from "./auth.ts";
import { serverTroubleMessage } from "./trouble.ts";
import { describeRoll, diceList, rollDice } from "../shared/dice.ts";
import { derive, normalizeCharacter } from "../shared/character.ts";
import { freeSpots } from "../shared/placement.ts";
import { discordChat, discordCombatEnd, discordTurn } from "./discord.ts";
import { publicHealth, registerCombat, turnChanged, loadSheet } from "./combat.ts";
import { recordStat, ensureEncounter, endEncounter } from "./stats.ts";
import { pullTokenToSheet, syncTokenFromSheet } from "./sheetsync.ts";
import { ambienceState } from "./ambience.ts";
import { bardMoment } from "./bard.ts";
import { breakState, suspenseState } from "./scene.ts";
import type { MonsterCombat } from "../shared/combat.ts";

let io: Server;

function parseCookie(header: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

export interface SocketData {
  user: Row;
  token?: string;
  campaignId?: number;
  isDM?: boolean;
  /** a TV / table screen: watches one campaign exactly like a player with no character, and can't send anything */
  tv?: number;
}
/** The id a TV screen uses: no real person has it, so it never matches a whisper, a token owner or a handout list. */
export const TV_USER_ID = -1;

const room = (campaignId: number) => `campaign:${campaignId}`;

/** Is this point in a revealed (unfogged) area? The map starts fully fogged; shapes apply in order, the last one covering the point wins. */
export function pointRevealed(fog: Row[], x: number, y: number) {
  let revealed = false;
  for (const f of fog) {
    let inside = false;
    if (f.kind === "all") inside = true;
    else if (f.kind === "rect") inside = x >= Math.min(f.x, f.x + f.w) && x <= Math.max(f.x, f.x + f.w) && y >= Math.min(f.y, f.y + f.h) && y <= Math.max(f.y, f.y + f.h);
    else if (f.kind === "poly") {
      // A painted brush stroke: everything within the brush radius of the line
      const pts: number[] = Array.isArray(f.points) ? f.points : [];
      for (let i = 0; i + 1 < pts.length && !inside; i += 2) {
        const ax = pts[i], ay = pts[i + 1];
        const bx = pts[i + 2] ?? ax, by = pts[i + 3] ?? ay;
        const dx = bx - ax, dy = by - ay;
        const len2 = dx * dx + dy * dy;
        const u = len2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len2)) : 0;
        inside = Math.hypot(x - (ax + u * dx), y - (ay + u * dy)) <= f.r;
      }
    } else inside = Math.hypot(x - f.x, y - f.y) <= f.r;
    if (inside) revealed = f.mode === "reveal";
  }
  return revealed;
}

/** Fog settings of a map, read once so several tokens can be checked against them. */
export function fogOf(mapId: number) {
  const m = one("SELECT fog_enabled, fog FROM maps WHERE id = ?", mapId);
  return { enabled: !!m?.fog_enabled, shapes: parseJSON<Row[]>(m?.fog, []) };
}

/**
 * Should this person's browser be told about this token at all? The DM sees everything.
 * Players never get hidden tokens, and (with fog of war on) nothing standing in fog,
 * except player characters and tokens handed to players, which they always get.
 */
export function tokenVisible(t: Row, isDM: boolean, fog: { enabled: boolean; shapes: Row[] }) {
  if (isDM) return true;
  if (t.hidden) return false;
  if (!fog.enabled) return true;
  if (t.character_id || t.controlled_by) return true;
  return pointRevealed(fog.shapes, t.x, t.y);
}

export function mapPayload(mapId: number | null, isDM: boolean, viewerId?: number) {
  if (!mapId) return null;
  const m = one("SELECT * FROM maps WHERE id = ?", mapId);
  if (!m) return null;
  const fogState = { enabled: !!m.fog_enabled, shapes: parseJSON<Row[]>(m.fog, []) };
  const tokens = all("SELECT * FROM tokens WHERE map_id = ? ORDER BY id", mapId).filter((t) => tokenVisible(t, isDM, fogState));
  let generated = parseJSON<any>(m.generated, null);
  if (generated && !isDM) {
    // Players never see secret doors on generated maps: draw them as walls.
    generated = { ...generated, tiles: generated.tiles.map((r: string) => r.replace(/S/g, " ")) };
  }
  return {
    id: m.id,
    name: m.name,
    imageUrl: m.image_url,
    generated,
    width: m.width,
    height: m.height,
    gridType: m.grid_type,
    gridSize: m.grid_size,
    gridOffsetX: m.grid_offset_x,
    gridOffsetY: m.grid_offset_y,
    feetPerCell: m.feet_per_cell,
    fogEnabled: !!m.fog_enabled,
    fog: parseJSON(m.fog, []),
    dmKey: isDM ? m.dm_key : undefined,
    // Points of interest: the DM sees everything; players only see revealed markers, without the DM's notes
    pois: parseJSON<Row[]>(m.pois, []).filter((p) => isDM || p.revealed).map((p) => (isDM ? p : { id: p.id, kind: p.kind, label: p.label, title: p.title, x: p.x, y: p.y, revealed: true })),
    enrichment: isDM ? parseJSON(m.enrichment, {}) : undefined,
    tokens: tokens.map((t) => tokenOut(t, isDM, viewerId)),
  };
}

function tokenOut(t: Row, isDM: boolean, viewerId?: number) {
  // Monster HP is DM-only: players just see when a monster is down (0 HP), never its numbers or health bar.
  // Player characters keep their HP visible to everyone. A monster the DM hands to a player shows its exact
  // numbers only to that player; everyone else gets the rough word (healthy / bloodied / near death).
  const monster = !t.character_id && (!t.controlled_by || t.controlled_by !== viewerId);
  const hideHp = !isDM && monster;
  return {
    id: t.id,
    name: t.name,
    x: t.x,
    y: t.y,
    size: t.size,
    color: t.color,
    imageUrl: t.image_url,
    characterId: t.character_id,
    controlledBy: t.controlled_by,
    hidden: !!t.hidden,
    hp: hideHp ? (t.hp != null && t.hp <= 0 ? 0 : null) : t.hp,
    maxHp: hideHp ? null : t.max_hp,
    conditions: t.conditions,
    ...publicHealth(t, isDM, viewerId),
    rings: parseJSON(t.rings, []),
    // A monster's movement and attack names come from its stat block: only the DM gets them
    meta: hideHp ? {} : parseJSON(t.meta, {}),
  };
}

export function chatOut(c: Row) {
  return { id: c.id, userId: c.user_id, name: c.name ?? "System", kind: c.kind, body: parseJSON(c.body, {}), whisperTo: c.whisper_to, createdAt: c.created_at };
}

/** The latest chat lines this person may see (what the chat panel shows when you open the table). */
export function chatHistoryFor(campaignId: number, userId: number, isDM: boolean) {
  return all(
    "SELECT c.*, u.display_name AS name FROM chat c LEFT JOIN users u ON u.id = c.user_id WHERE c.campaign_id = ? ORDER BY c.id DESC LIMIT 150",
    campaignId,
  ).reverse().map(chatOut).filter((m) => canSee(m, userId, isDM));
}

export function canSee(msg: { userId: number | null; whisperTo: number | null }, userId: number, isDM: boolean) {
  if (msg.whisperTo == null) return true;
  return isDM || msg.userId === userId || msg.whisperTo === userId;
}

/** Send something to everyone in a campaign, letting each person get their own version (DM vs player). */
export function eachSocket(campaignId: number, fn: (s: Socket, data: SocketData) => void) {
  for (const s of io.sockets.adapter.rooms.get(room(campaignId)) ?? []) {
    const sock = io.sockets.sockets.get(s);
    if (sock) fn(sock, sock.data as SocketData);
  }
}

export function broadcastMap(campaignId: number) {
  if (!io) return;
  const c = one("SELECT active_map_id FROM campaigns WHERE id = ?", campaignId);
  eachSocket(campaignId, (s, d) => s.emit("map", mapPayload(c?.active_map_id ?? null, !!d.isDM, d.user.id)));
  broadcastInitiative(campaignId); // monsters in the fog show as "???" in the turn order until revealed
}

/** A monster at 0 HP is skipped in the turn order. Player characters (death saves) and creatures a player runs never are. */
export function isDownedMonster(e: Row | undefined, campaignId: number): boolean {
  if (!e?.tokenId) return false;
  const t = tokenOnActiveMap(Number(e.tokenId), campaignId);
  return !!t && !t.character_id && !t.controlled_by && t.hp != null && t.hp <= 0;
}

export function broadcastInitiative(campaignId: number) {
  if (!io) return;
  const c = one("SELECT initiative FROM campaigns WHERE id = ?", campaignId);
  const state = parseJSON(c?.initiative, { round: 1, turn: 0, entries: [] });
  eachSocket(campaignId, (s, d) => s.emit("initiative", initiativeFor(state, !!d.isDM, campaignId)));
}

/**
 * Players see hidden monsters, and monsters standing in the fog, in the turn order as "???"
 * so they can't learn names or count them in advance.
 */
function initiativeFor(state: { round: number; turn: number; entries: Row[] }, isDM: boolean, campaignId?: number) {
  if (isDM) return state;
  const activeMap = campaignId ? one("SELECT active_map_id FROM campaigns WHERE id = ?", campaignId)?.active_map_id : null;
  const fog = fogOf(activeMap ?? 0);
  const inFog = (e: Row) => {
    if (!e.tokenId) return false;
    const t = one("SELECT * FROM tokens WHERE id = ?", e.tokenId);
    if (!t) return false;
    // A monster left on a map that isn't showing any more can't be seen by anyone either
    if (t.map_id !== activeMap) return !t.character_id && !t.controlled_by;
    return !tokenVisible(t, false, fog);
  };
  return { ...state, entries: state.entries.map((e) => (e.hidden || inFog(e) ? { id: e.id, name: "???", init: null, hidden: true } : e)) };
}

export function postChat(campaignId: number, userId: number | null, kind: string, body: unknown, whisperTo: number | null = null) {
  // Rolls carry the roller's chosen dice look, so everyone sees their dice the way they picked
  if (kind === "roll" && userId && body && typeof body === "object") {
    (body as Record<string, unknown>).style = one("SELECT dice_style FROM users WHERE id = ?", userId)?.dice_style ?? "ruby";
  }
  const r = run("INSERT INTO chat (campaign_id, user_id, kind, body, whisper_to) VALUES (?,?,?,?,?)", campaignId, userId, kind, JSON.stringify(body), whisperTo);
  const row = one("SELECT c.*, u.display_name AS name FROM chat c LEFT JOIN users u ON u.id = c.user_id WHERE c.id = ?", r.lastInsertRowid)!;
  const msg = chatOut(row);
  // A natural 20 that everyone could see, rolled by a player (never the DM's rolls, never secret ones)
  if (kind === "roll" && userId && whisperTo == null && (body as Record<string, unknown>)?.crit === "success" && userId !== one("SELECT dm_user_id FROM campaigns WHERE id = ?", campaignId)?.dm_user_id) {
    const label = String((body as Record<string, unknown>).label ?? "");
    const hero = one("SELECT name FROM characters WHERE campaign_id = ? AND owner_id = ? AND status = 'approved' ORDER BY id LIMIT 1", campaignId, userId)?.name as string | undefined;
    bardMoment(campaignId, { type: "nat20", hero: hero && label.toLowerCase().startsWith(hero.toLowerCase()) ? hero : one("SELECT display_name FROM users WHERE id = ?", userId)?.display_name ?? "A hero", what: label.replace(/^[^:]*:\s*/, "") });
  }
  discordChat(campaignId, msg.name, kind, body, whisperTo != null);
  if (!io) return msg;
  eachSocket(campaignId, (s, d) => {
    if (canSee(msg, d.user.id, !!d.isDM)) s.emit("chat", msg);
  });
  return msg;
}

/** Someone was removed from a campaign: stop sending them its live table and chat. */
export function dropFromCampaign(campaignId: number, userId: number) {
  if (!io) return;
  eachSocket(campaignId, (s, d) => {
    if (d.user.id !== userId) return;
    s.leave(room(campaignId));
    d.campaignId = undefined;
    d.isDM = false;
  });
  io.to(room(campaignId)).emit("presence", presence(campaignId));
}

/** Send one event to everyone in a campaign (the same thing for all). */
export function emitCampaign(campaignId: number, event: string, payload?: unknown) {
  if (io) io.to(room(campaignId)).emit(event, payload);
}

/** Send one event only to chosen people (plus the DM, who always sees what was shown). Others never receive it. */
export function emitToUsers(campaignId: number, userIds: number[] | "all", event: string, payload: unknown) {
  if (!io) return;
  eachSocket(campaignId, (s, d) => {
    if (d.isDM || userIds === "all" || userIds.includes(d.user.id)) s.emit(event, payload);
  });
}

/** Tell everyone in the campaign to reload a list (characters, approvals, compendium...). */
export function notify(campaignId: number, what: string) {
  if (io) io.to(room(campaignId)).emit("changed", what);
}

function findUserInCampaign(campaignId: number, name: string): Row | undefined {
  const members = all(
    `SELECT u.id, u.username, u.display_name FROM users u WHERE u.id IN (
       SELECT user_id FROM campaign_members WHERE campaign_id = ? UNION SELECT dm_user_id FROM campaigns WHERE id = ?)`,
    campaignId,
    campaignId,
  );
  const n = name.toLowerCase();
  return (
    members.find((m) => m.username.toLowerCase() === n || m.display_name.toLowerCase() === n) ??
    (n === "dm" || n === "gm" ? one("SELECT u.id, u.username, u.display_name FROM campaigns c JOIN users u ON u.id = c.dm_user_id WHERE c.id = ?", campaignId) : undefined)
  );
}

export function dmIdOf(campaignId: number): number {
  return one("SELECT dm_user_id FROM campaigns WHERE id = ?", campaignId)!.dm_user_id;
}

function doRoll(campaignId: number, userId: number, expr: string, label: string, whisperTo: number | null, socket: Socket) {
  try {
    const r = rollDice(expr);
    postChat(campaignId, userId, "roll", { expression: r.expression, label, total: r.total, detail: describeRoll(r), crit: r.crit, dice: diceList(r) }, whisperTo);
  } catch (e) {
    socket.emit("toast", (e as Error).message);
  }
}

function canMoveToken(t: Row, d: SocketData) {
  if (d.isDM) return true;
  if (t.controlled_by === d.user.id) return true;
  if (t.character_id) {
    const c = one("SELECT owner_id FROM characters WHERE id = ?", t.character_id);
    if (c?.owner_id === d.user.id) return true;
  }
  return false;
}

export function tokenOnActiveMap(tokenId: number, campaignId: number) {
  return one(
    "SELECT t.* FROM tokens t JOIN maps m ON m.id = t.map_id JOIN campaigns c ON c.id = m.campaign_id AND c.active_map_id = m.id WHERE t.id = ? AND m.campaign_id = ?",
    tokenId,
    campaignId,
  );
}

/** Cut live connections (e.g. after a log out or a password reset) so a revoked session can't keep listening. */
export function disconnectSockets(match: (d: SocketData) => boolean) {
  if (!io) return;
  for (const s of io.sockets.sockets.values()) if (match(s.data as SocketData)) s.disconnect(true);
}

/** Browsers always say which web page opened a connection: refuse pages from some other site (cross-site hijacking). */
export function originAllowed(origin: string | undefined, host: string | undefined) {
  if (!origin) return true; // not a browser page (or same-origin without the header)
  try {
    const o = new URL(origin);
    if (o.host === host) return true;
    return o.hostname === "localhost" || o.hostname === "127.0.0.1"; // local development
  } catch { return false; }
}

const MAX_TOKENS_PER_MAP = 400;
const MAX_INITIATIVE_ENTRIES = 100;

export function initRealtime(server: HttpServer) {
  io = new Server(server, {
    maxHttpBufferSize: 1e6,
    allowRequest: (req, cb) => cb(null, originAllowed(req.headers.origin, req.headers.host)),
  });

  io.use((socket, next) => {
    const cookies = parseCookie(socket.handshake.headers.cookie ?? "");
    const user = userFromToken(cookies[COOKIE]);
    if (!user) {
      const tv = tvCampaign(cookies[TV_COOKIE]);
      if (!tv) return next(new Error("Please log in"));
      (socket.data as SocketData).user = { id: TV_USER_ID, display_name: "Table screen" };
      (socket.data as SocketData).tv = tv;
      return next();
    }
    (socket.data as SocketData).user = user;
    (socket.data as SocketData).token = cookies[COOKIE];
    next();
  });

  io.on("connection", (socket) => {
    const d = socket.data as SocketData;

    // A mistake inside one handler must never take the whole site down for everyone: log it and tell this person kindly.
    const rawOn = socket.on.bind(socket) as (ev: string, fn: (...a: unknown[]) => unknown) => unknown;
    const report = (e: unknown) => {
      console.error(e);
      socket.emit("toast", serverTroubleMessage(e)?.message ?? "Something went wrong. Please try again.");
    };
    // Flood guard: one connection can't hammer the server (or fill the chat history) with hundreds of events.
    let windowStart = Date.now(), seen = 0, chatSeen = 0, combatSeen = 0, warned = false;
    const FLOOD = new Set(["chat", "roll"]);
    const tooMany = (ev: string) => {
      const now = Date.now();
      if (now - windowStart > 5000) { windowStart = now; seen = 0; chatSeen = 0; combatSeen = 0; warned = false; }
      seen++;
      if (FLOOD.has(ev)) chatSeen++;
      if (ev === "combat:roll") combatSeen++;
      if (seen > 800 || chatSeen > 40 || combatSeen > 60) {
        if (!warned) { warned = true; socket.emit("toast", "Slow down a little, too many messages at once."); }
        return true;
      }
      return false;
    };
    (socket as unknown as { on: typeof rawOn }).on = (ev, fn) => rawOn(ev, (...args: unknown[]) => {
      // the TV only watches: it may join its own campaign and nothing else
      if (d.tv && ev !== "join" && ev !== "disconnect") return;
      if (tooMany(ev)) { const ack = args[args.length - 1]; if (typeof ack === "function") (ack as (r: unknown) => void)({ error: "Slow down a little." }); return; }
      try { const r = fn(...args); if (r && typeof (r as Promise<unknown>).catch === "function") (r as Promise<unknown>).catch(report); } catch (e) { report(e); }
    });

    socket.on("join", (campaignId: number) => {
      const role = d.tv ? (d.tv === Number(campaignId) ? "tv" : null) : campaignRole(Number(campaignId), d.user.id);
      if (!role) return socket.emit("toast", "You're not in that campaign");
      if (d.campaignId) socket.leave(room(d.campaignId));
      d.campaignId = Number(campaignId);
      d.isDM = role === "dm";
      socket.join(room(d.campaignId));
      const c = one("SELECT active_map_id, initiative FROM campaigns WHERE id = ?", d.campaignId)!;
      socket.emit("map", mapPayload(c.active_map_id, d.isDM, d.user.id));
      socket.emit("initiative", initiativeFor(parseJSON(c.initiative, { round: 1, turn: 0, entries: [] }), d.isDM, d.campaignId));
      socket.emit("chatHistory", chatHistoryFor(d.campaignId, d.user.id, !!d.isDM));
      socket.emit("ambience", ambienceState(d.campaignId));
      socket.emit("suspense", suspenseState(d.campaignId));
      socket.emit("break", breakState(d.campaignId));
      socket.emit("presence", presence(d.campaignId));
      socket.to(room(d.campaignId)).emit("presence", presence(d.campaignId));
      if (!d.tv) announceArrival(d.campaignId, d.user.id, d.user.display_name, socket);
    });

    socket.on("disconnect", () => {
      if (d.campaignId) io.to(room(d.campaignId)).emit("presence", presence(d.campaignId));
    });

    // ---- chat & dice ----
    socket.on("chat", (text: string) => {
      if (!d.campaignId || typeof text !== "string") return;
      const t = text.trim().slice(0, 2000);
      if (!t) return;
      const cid = d.campaignId;
      let m: RegExpMatchArray | null;
      if ((m = t.match(/^\/(?:pr|publicroll)\s+(\S+)\s*(.*)$/i))) return doRoll(cid, d.user.id, m[1], m[2], null, socket);
      if ((m = t.match(/^\/(?:r|roll)\s+(\S+)\s*(.*)$/i))) return doRoll(cid, d.user.id, m[1], m[2], d.isDM ? d.user.id : null, socket);
      if ((m = t.match(/^\/(?:gmr|gmroll|dmroll)\s+(\S+)\s*(.*)$/i))) return doRoll(cid, d.user.id, m[1], m[2], dmIdOf(cid), socket);
      if ((m = t.match(/^\/(?:w|whisper)\s+("[^"]+"|\S+)\s+([\s\S]+)$/i))) {
        const target = findUserInCampaign(cid, m[1].replace(/"/g, ""));
        if (!target) return socket.emit("toast", `No one called ${m[1]} in this campaign`);
        return postChat(cid, d.user.id, "text", { text: m[2], toName: target.display_name }, target.id);
      }
      if (t.startsWith("/")) return socket.emit("toast", d.isDM ? "Commands: /r 1d20+5 (only you see it), /pr 1d20+5 (show the players), /w name message" : "Commands: /r 1d20+5, /gmr 1d20 (secret roll to DM), /w name message");
      postChat(cid, d.user.id, "text", { text: t });
    });

    socket.on("roll", (p: { expr: string; label?: string; secret?: boolean; public?: boolean }) => {
      if (!d.campaignId || typeof p?.expr !== "string") return;
      // The DM's rolls stay behind the screen unless the DM chooses to show one
      const whisper = d.isDM ? (p.public ? null : d.user.id) : p.secret ? dmIdOf(d.campaignId) : null;
      doRoll(d.campaignId, d.user.id, p.expr, String(p.label ?? "").slice(0, 100), whisper, socket);
    });

    registerCombat(socket);

    socket.on("ping", (p: { x: number; y: number }) => {
      if (!d.campaignId) return;
      io.to(room(d.campaignId)).emit("ping", { x: Number(p.x), y: Number(p.y), name: d.user.display_name, userId: d.user.id });
    });

    // ---- tokens ----
    socket.on("token:move", (p: { id: number; x: number; y: number }) => {
      if (!d.campaignId) return;
      const t = tokenOnActiveMap(Number(p.id), d.campaignId);
      if (!t || !canMoveToken(t, d)) return;
      run("UPDATE tokens SET x = ?, y = ? WHERE id = ?", Number(p.x), Number(p.y), t.id);
      const moved = { id: t.id, x: Number(p.x), y: Number(p.y) };
      const fog = fogOf(t.map_id);
      const after = { ...t, x: moved.x, y: moved.y };
      const activeMap = one("SELECT active_map_id FROM campaigns WHERE id = ?", d.campaignId)?.active_map_id;
      let needInit = false;
      eachSocket(d.campaignId, (s, sd) => {
        if (sd.isDM) return void s.emit("token:moved", moved);
        const before = tokenVisible(t, false, fog), now = tokenVisible(after, false, fog);
        if (before && now) s.emit("token:moved", moved);
        // Walked out of the fog: this player's browser has never heard of the token, so send the fresh map.
        // Walked into the fog: send the fresh map so the token disappears.
        else if (before !== now && t.map_id === activeMap) { s.emit("map", mapPayload(t.map_id, false, sd.user.id)); needInit = true; }
      });
      if (needInit) broadcastInitiative(d.campaignId);
    });

    socket.on("token:add", (p: Row) => {
      if (!d.campaignId) return;
      const c = one("SELECT active_map_id FROM campaigns WHERE id = ?", d.campaignId)!;
      if (!c.active_map_id) return socket.emit("toast", "Pick a map to show first");
      if ((one("SELECT COUNT(*) AS n FROM tokens WHERE map_id = ?", c.active_map_id)!.n as number) >= MAX_TOKENS_PER_MAP) return socket.emit("toast", "This map is full of tokens. Remove some first.");
      // Players may place a token for their own character only.
      let characterId: number | null = p.characterId ? Number(p.characterId) : null;
      if (!d.isDM) {
        const ch = characterId ? one("SELECT owner_id FROM characters WHERE id = ? AND campaign_id = ?", characterId, d.campaignId) : null;
        if (!ch || ch.owner_id !== d.user.id) return socket.emit("toast", "Only the DM can add tokens that aren't your character");
      }
      // Adding several heroes "in the middle of the view" used to stack them on one square: step aside to the nearest free square instead.
      const newSize = Math.min(6, Math.max(0.25, Number(p.size) || 1));
      let nx = Number(p.x) || 0, ny = Number(p.y) || 0;
      const mp = one("SELECT width, height, grid_size, grid_offset_x, grid_offset_y FROM maps WHERE id = ?", c.active_map_id);
      if (mp && mp.width && mp.height) {
        const g = mp.grid_size || 70;
        const taken = (all("SELECT x, y, size FROM tokens WHERE map_id = ?", c.active_map_id) as Row[]).map((t) => ({ x: Number(t.x), y: Number(t.y), size: Number(t.size) || 1 }));
        if (taken.some((t) => Math.abs(t.x - nx) < g / 4 && Math.abs(t.y - ny) < g / 4)) {
          const [spot] = freeSpots({ count: 1, size: newSize, grid: g, offX: mp.grid_offset_x || 0, offY: mp.grid_offset_y || 0, cx: nx, cy: ny, width: mp.width, height: mp.height, taken });
          if (spot) { nx = spot.x; ny = spot.y; }
        }
      }
      run(
        "INSERT INTO tokens (map_id, name, x, y, size, color, image_url, character_id, controlled_by, hidden, hp, max_hp) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
        c.active_map_id,
        String(p.name ?? "Token").slice(0, 60),
        nx,
        ny,
        newSize,
        typeof p.color === "string" ? p.color.slice(0, 20) : "#c0392b",
        typeof p.imageUrl === "string" && p.imageUrl.startsWith("/uploads/") ? p.imageUrl : null,
        characterId,
        d.isDM ? (p.controlledBy ? Number(p.controlledBy) : null) : d.user.id,
        d.isDM && p.hidden ? 1 : 0,
        p.hp != null && p.hp !== "" ? Number(p.hp) : null,
        p.maxHp != null && p.maxHp !== "" ? Number(p.maxHp) : null,
      );
      if (characterId) syncTokenFromSheet(characterId); // a new token shows the sheet's conditions from the start
      broadcastMap(d.campaignId);
    });

    socket.on("token:update", (p: Row) => {
      if (!d.campaignId) return;
      const t = tokenOnActiveMap(Number(p.id), d.campaignId);
      if (!t) return;
      const owner = canMoveToken(t, d);
      if (!owner) return;
      // Players can change HP/conditions on their own tokens; everything else is DM-only.
      const fields: Record<string, unknown> = {};
      // Hit points never go below 0 (5e): extra damage doesn't stack up as negative HP
      if (p.hp !== undefined) fields.hp = p.hp === null || p.hp === "" ? null : Math.max(0, Math.round(Number(p.hp)) || 0);
      if (p.conditions !== undefined) fields.conditions = String(p.conditions).slice(0, 200);
      // Range rings (movement, reach, spell ranges, sight...) can be set by whoever controls the token
      if (Array.isArray(p.rings)) {
        fields.rings = JSON.stringify(p.rings.slice(0, 10).map((r: Row) => ({
          label: String(r.label ?? "").slice(0, 40),
          feet: Math.max(1, Math.min(2000, Math.round(Number(r.feet) || 5))),
          color: /^#[0-9a-f]{6}$/i.test(String(r.color)) ? r.color : "#e3b866",
          kind: r.kind === "sight" ? "sight" : "ring",
        })));
      }
      if (d.isDM) {
        if (p.name !== undefined) fields.name = String(p.name).slice(0, 60);
        if (p.size !== undefined) fields.size = Math.min(6, Math.max(0.25, Number(p.size) || 1));
        if (p.color !== undefined) fields.color = String(p.color).slice(0, 20);
        if (p.hidden !== undefined) fields.hidden = p.hidden ? 1 : 0;
        if (p.maxHp !== undefined) fields.max_hp = p.maxHp === null || p.maxHp === "" ? null : Number(p.maxHp);
        if (p.controlledBy !== undefined) fields.controlled_by = p.controlledBy ? Number(p.controlledBy) : null;
      }
      // ...and never above the maximum (the character's sheet maximum, or the token's Max HP)
      if (typeof fields.hp === "number") {
        let max: number | null = fields.max_hp !== undefined ? (fields.max_hp as number | null) : t.max_hp;
        if (t.character_id) {
          const ch = one("SELECT data FROM characters WHERE id = ?", t.character_id);
          if (ch) max = derive(normalizeCharacter(parseJSON(ch.data, {}))).maxHp;
        }
        if (max != null && max > 0) fields.hp = Math.min(max, fields.hp);
      }
      const keys = Object.keys(fields);
      if (!keys.length) return;
      // HP typed in by hand still counts in the encounter stats (no attacker or healer known)
      if (typeof fields.hp === "number") {
        const before: number | null = t.character_id ? loadSheet(t.character_id)?.data.hp.current ?? t.hp : t.hp;
        const after = fields.hp;
        if (before != null && after !== before) {
          recordStat(d.campaignId, { kind: after < before ? "damage" : "heal", target: t, amount: Math.abs(after - before), manual: true });
          if (after === 0 && before > 0) recordStat(d.campaignId, { kind: t.character_id ? "down" : "kill", target: t, manual: true });
        }
      }
      run(`UPDATE tokens SET ${keys.map((k) => `${k} = ?`).join(", ")} WHERE id = ?`, ...keys.map((k) => fields[k]), t.id);
      // Conditions typed on the token also show on the character's sheet
      if (fields.conditions !== undefined && t.character_id) { const cid = pullTokenToSheet(t.id); if (cid) notify(cid, "characters"); }
      // Showing or hiding a token does the same to its place in the turn order
      if (fields.hidden !== undefined && fields.hidden !== t.hidden) {
        const c = one("SELECT initiative FROM campaigns WHERE id = ?", d.campaignId)!;
        const state = parseJSON<{ round: number; turn: number; entries: Row[] }>(c.initiative, { round: 1, turn: 0, entries: [] });
        if (state.entries.some((e) => e.tokenId === t.id)) {
          state.entries = state.entries.map((e) => (e.tokenId === t.id ? { ...e, hidden: !!fields.hidden } : e));
          run("UPDATE campaigns SET initiative = ? WHERE id = ?", JSON.stringify(state), d.campaignId);
          broadcastInitiative(d.campaignId);
        }
      }
      // A player character's token and sheet share the same current HP
      if (t.character_id && fields.hp != null) {
        const ch = one("SELECT data FROM characters WHERE id = ?", t.character_id);
        if (ch) {
          const data = parseJSON<Row>(ch.data, {});
          data.hp = { ...(data.hp ?? {}), current: fields.hp };
          run("UPDATE characters SET data = ? WHERE id = ?", JSON.stringify(data), t.character_id);
          run("UPDATE tokens SET hp = ? WHERE character_id = ?", fields.hp, t.character_id);
          notify(d.campaignId, "characters");
        }
      }
      broadcastMap(d.campaignId);
    });

    socket.on("token:delete", (id: number) => {
      if (!d.campaignId) return;
      const t = tokenOnActiveMap(Number(id), d.campaignId);
      if (!t || !(d.isDM || canMoveToken(t, d))) return;
      run("DELETE FROM tokens WHERE id = ?", t.id);
      broadcastMap(d.campaignId);
    });

    // ---- points of interest (DM only) ----
    socket.on("poi", (p: { op: "reveal" | "hide" | "delete" | "add" | "revealAll" | "hideAll"; id?: number; x?: number; y?: number; title?: string; note?: string }) => {
      if (!d.campaignId || !d.isDM) return;
      const c = one("SELECT active_map_id FROM campaigns WHERE id = ?", d.campaignId)!;
      if (!c.active_map_id) return;
      let pois = parseJSON<Row[]>(one("SELECT pois FROM maps WHERE id = ?", c.active_map_id)!.pois, []);
      if (p.op === "reveal" || p.op === "hide") pois = pois.map((x) => (x.id === p.id ? { ...x, revealed: p.op === "reveal" } : x));
      else if (p.op === "revealAll" || p.op === "hideAll") pois = pois.map((x) => ({ ...x, revealed: p.op === "revealAll" }));
      else if (p.op === "delete") pois = pois.filter((x) => x.id !== p.id);
      else if (p.op === "add") pois.push({ id: Math.max(0, ...pois.map((x) => x.id)) + 1, kind: "feature", label: "", title: String(p.title ?? "Note").slice(0, 80), note: String(p.note ?? "").slice(0, 1000), x: Number(p.x) || 0, y: Number(p.y) || 0, revealed: false });
      run("UPDATE maps SET pois = ? WHERE id = ?", JSON.stringify(pois.slice(0, 200)), c.active_map_id);
      broadcastMap(d.campaignId);
    });

    // ---- fog of war (DM only) ----
    socket.on("fog", (p: { op: "add" | "reset" | "clear" | "undo"; shape?: Row }) => {
      if (!d.campaignId || !d.isDM) return;
      const c = one("SELECT active_map_id FROM campaigns WHERE id = ?", d.campaignId)!;
      if (!c.active_map_id) return;
      const m = one("SELECT fog FROM maps WHERE id = ?", c.active_map_id)!;
      let fog = parseJSON<Row[]>(m.fog, []);
      if (p.op === "reset") fog = [];
      else if (p.op === "clear") fog = [{ mode: "reveal", kind: "all" }];
      else if (p.op === "undo") fog.pop();
      else if (p.op === "add" && p.shape) {
        const s = p.shape;
        fog.push({
          mode: s.mode === "hide" ? "hide" : "reveal",
          kind: s.kind === "rect" ? "rect" : s.kind === "poly" ? "poly" : "circle",
          x: Number(s.x) || 0,
          y: Number(s.y) || 0,
          r: Number(s.r) || 0,
          w: Number(s.w) || 0,
          h: Number(s.h) || 0,
          points: Array.isArray(s.points) ? s.points.slice(0, 2000).map(Number) : undefined,
        });
        if (fog.length > 3000) fog = fog.slice(-3000);
      }
      run("UPDATE maps SET fog = ? WHERE id = ?", JSON.stringify(fog), c.active_map_id);
      // Tokens standing in newly revealed or newly covered areas appear or disappear for players, so everyone gets a fresh map
      broadcastMap(d.campaignId);
    });

    // ---- initiative ----
    socket.on("initiative", (p: Row) => {
      if (!d.campaignId) return;
      const c = one("SELECT initiative FROM campaigns WHERE id = ?", d.campaignId)!;
      const state = parseJSON<{ round: number; turn: number; entries: Row[] }>(c.initiative, { round: 1, turn: 0, entries: [] });
      let prevEntry: Row | undefined, prevRound = state.round;
      const sortEntries = () => state.entries.sort((a, b) => b.init - a.init || (b.dex ?? 0) - (a.dex ?? 0));
      // Players may only tie a turn-order entry to a token they control
      if (!d.isDM && p.tokenId != null) {
        const own = tokenOnActiveMap(Number(p.tokenId), d.campaignId);
        p.tokenId = own && canMoveToken(own, d) ? own.id : null;
      }
      // A player who leaves the name blank joins as their own character
      if (!d.isDM && (p.op === "roll" || p.op === "add") && !String(p.name ?? "").trim()) {
        const mine = one("SELECT data FROM characters WHERE campaign_id = ? AND owner_id = ? AND status = 'approved' ORDER BY id LIMIT 1", d.campaignId, d.user.id);
        p.name = (mine && parseJSON<{ name?: string }>(mine.data, {}).name) || d.user.display_name;
      }
      if ((p.op === "roll" || p.op === "add") && state.entries.length >= MAX_INITIATIVE_ENTRIES) return socket.emit("toast", "The turn order is full.");
      if (p.op === "roll") {
        // Server rolls initiative so nobody can fudge it: d20 + bonus, posted to chat too.
        const bonus = Math.max(-10, Math.min(20, Math.round(Number(p.bonus) || 0)));
        const r = rollDice(`1d20${bonus >= 0 ? "+" : ""}${bonus}`);
        const name = String(p.name ?? d.user.display_name).slice(0, 60);
        const hidden = d.isDM && !!p.hidden;
        // DM initiative rolls (monsters) are private; players' are public
        postChat(d.campaignId, d.user.id, "roll", { expression: r.expression, label: `${name} initiative`, total: r.total, detail: describeRoll(r), crit: r.crit, dice: diceList(r) }, d.isDM ? d.user.id : null);
        state.entries = state.entries.filter((e) => !(e.ownerId === d.user.id && e.name === name));
        state.entries.push({ id: Date.now() + Math.random(), name, init: r.total, dex: bonus, hidden, ownerId: d.user.id, tokenId: p.tokenId ?? null });
        sortEntries();
      } else if (p.op === "add") {
        // Players can add their own character; the DM can add anything.
        const entry = { id: Date.now() + Math.random(), name: String(p.name ?? "?").slice(0, 60), init: Number(p.init) || 0, dex: Number(p.dex) || 0, hidden: d.isDM && !!p.hidden, ownerId: d.user.id, tokenId: p.tokenId ?? null };
        if (!d.isDM) state.entries = state.entries.filter((e) => !(e.ownerId === d.user.id && e.name === entry.name));
        state.entries.push(entry);
        sortEntries();
      } else if (!d.isDM) {
        return socket.emit("toast", "Only the DM can change the turn order");
      } else if (p.op === "remove") {
        state.entries = state.entries.filter((e) => e.id !== p.id);
        state.turn = Math.min(state.turn, Math.max(0, state.entries.length - 1));
      } else if (p.op === "set") {
        const e = state.entries.find((x) => x.id === p.id);
        if (e) {
          if (p.init !== undefined) e.init = Number(p.init) || 0;
          if (p.hidden !== undefined) e.hidden = !!p.hidden;
        }
        sortEntries();
      } else if (p.op === "next") {
        if (state.entries.length) {
          prevEntry = state.entries[state.turn]; prevRound = state.round;
          let newRound = false;
          // Step forward, passing over monsters at 0 HP. Every wrap past the end of the list is a new round, skipped or not.
          // (If everyone is down, take a single plain step so this can't loop forever.)
          const n = state.entries.length;
          const startTurn = state.turn, startRound = state.round;
          for (let i = 0; i < n; i++) {
            state.turn++;
            if (state.turn >= n) { state.turn = 0; state.round++; newRound = true; }
            if (!isDownedMonster(state.entries[state.turn], d.campaignId)) break;
          }
          if (isDownedMonster(state.entries[state.turn], d.campaignId)) {
            // Everyone is down: one plain step (no going all the way round and landing back on the same creature)
            state.turn = startTurn + 1; state.round = startRound; newRound = false;
            if (state.turn >= n) { state.turn = 0; state.round++; newRound = true; }
          }
          const cur = state.entries[state.turn];
          // Hidden creatures and monsters still in the fog are never named outside the site
          const curTok = cur.tokenId ? tokenOnActiveMap(Number(cur.tokenId), d.campaignId) : null;
          const unseen = cur.hidden || (curTok ? !tokenVisible(curTok, false, fogOf(curTok.map_id)) : false);
          discordTurn(d.campaignId, state.round, unseen ? null : cur.name, newRound);
        }
      } else if (p.op === "prev") {
        // Step back, also passing over downed monsters. Stops at the very start (round 1, first place).
        const startTurn = state.turn, startRound = state.round;
        for (let i = 0; i < state.entries.length; i++) {
          if (state.turn > 0) state.turn--;
          else if (state.round > 1) { state.round--; state.turn = Math.max(0, state.entries.length - 1); }
          else break;
          if (!isDownedMonster(state.entries[state.turn], d.campaignId)) break;
        }
        // Nobody earlier is standing: stay where we were rather than land on a downed monster
        if (isDownedMonster(state.entries[state.turn], d.campaignId)) { state.turn = startTurn; state.round = startRound; }
      } else if (p.op === "clear") {
        if (state.entries.length) discordCombatEnd(d.campaignId);
        // Clearing the turn order ends the fight's stats
        if (endEncounter(d.campaignId) != null) notify(d.campaignId, "fights");
        state.entries = []; state.turn = 0; state.round = 1;
      }
      run("UPDATE campaigns SET initiative = ? WHERE id = ?", JSON.stringify(state), d.campaignId);
      // Rolling into the turn order starts the fight's stats
      if ((p.op === "roll" || p.op === "add") && state.entries.length) ensureEncounter(d.campaignId);
      broadcastInitiative(d.campaignId);
      // Reminders: effects that wear off, death saves, recharge rolls
      if (p.op === "next" && state.entries.length) turnChanged(d.campaignId, { prev: prevEntry, prevRound, cur: state.entries[state.turn], round: state.round });
    });
  });
}

const arrivedAt = new Map<string, number>();
/**
 * "Sam has arrived": a live-only note (never saved in the chat history, so it can't disturb session history or stats) sent to the
 * OTHER people at the table. Only campaign members are in the room, and presence already tells them who is online, so nothing new is revealed.
 * Quiet when the DM has switched it off, when the person already has another tab open, and when a flaky connection bounces within 2 minutes.
 */
function announceArrival(campaignId: number, userId: number, name: string, socket: Socket) {
  const c = one("SELECT announce_arrivals AS a, play_mode FROM campaigns WHERE id = ?", campaignId);
  // quiet when switched off, and on in-person nights (everyone's in the same room)
  if (c?.a === 0 || c?.play_mode === "in_person") return;
  let tabs = 0;
  eachSocket(campaignId, (_s, d) => { if (d.user.id === userId) tabs++; });
  if (tabs > 1) return;
  const key = `${campaignId}:${userId}`, now = Date.now();
  if (now - (arrivedAt.get(key) ?? 0) < 120_000) return;
  arrivedAt.set(key, now);
  if (arrivedAt.size > 500) for (const [k, t] of arrivedAt) if (now - t > 120_000) arrivedAt.delete(k);
  socket.to(room(campaignId)).emit("arrived", { id: userId, name: userId === dmIdOf(campaignId) ? "The DM" : name });
}

/** Who has the table open right now (user ids). */
export function onlineUserIds(campaignId: number): Set<number> {
  const ids = new Set<number>();
  if (io) eachSocket(campaignId, (_s, d) => { if (!d.tv) ids.add(d.user.id); });
  return ids;
}

function presence(campaignId: number) {
  const names = new Map<number, string>();
  eachSocket(campaignId, (_s, d) => { if (!d.tv) names.set(d.user.id, d.user.display_name); });
  return [...names.entries()].map(([id, name]) => ({ id, name }));
}

// ---------- one-click monsters onto the map ----------

export interface MonsterDrop {
  meta?: Record<string, unknown>;
  /** The monster's stat-block numbers and actions, kept on the token for the DM's combat panel (never sent to players) */
  combat?: MonsterCombat;
  name: string; count: number; hitPoints: number; hitDice?: string; rollHp?: boolean; size?: number; color?: string;
  hidden?: boolean; initiative?: "none" | "each" | "group"; dexMod?: number; x?: number; y?: number; imageUrl?: string | null;
}

const SIZE_CELLS: Record<string, number> = { tiny: 0.5, small: 1, medium: 1, large: 2, huge: 3, gargantuan: 4 };
export const sizeToCells = (s: string) => SIZE_CELLS[String(s).toLowerCase()] ?? 1;

/** Places N tokens for a monster on the active map (and optionally rolls them into initiative). */
export function addMonsterTokens(campaignId: number, userId: number, m: MonsterDrop): number {
  const c = one("SELECT active_map_id, initiative FROM campaigns WHERE id = ?", campaignId)!;
  if (!c.active_map_id) throw new Error("Show a map on the table first (📚 Prep → Maps → Show to players).");
  const map = one("SELECT * FROM maps WHERE id = ?", c.active_map_id)!;
  const count = Math.max(1, Math.min(20, Math.round(m.count) || 1));
  const onMap = one("SELECT COUNT(*) AS n FROM tokens WHERE map_id = ?", map.id)!.n as number;
  if (onMap + count > MAX_TOKENS_PER_MAP) throw new Error("This map is full of tokens. Remove some first.");
  if (m.initiative && m.initiative !== "none" && parseJSON<{ entries: unknown[] }>(c.initiative, { entries: [] }).entries.length + count > MAX_INITIATIVE_ENTRIES) throw new Error("The turn order is full. Clear some entries first, or add these without initiative.");
  const g = map.grid_size || 70;
  const size = Math.min(6, Math.max(0.5, m.size ?? 1));
  const step = g * Math.max(1, size);
  const perRow = Math.min(count, 5);
  // Dropped on a spot: lay the block out from there. Added from a list: find free squares near the middle, clear of every token.
  const dropped = m.x != null;
  const x0 = (m.x ?? map.width / 2) - ((perRow - 1) * step) / 2;
  const y0 = m.y ?? map.height / 2;
  const free = dropped ? null : freeSpots({
    count, size, grid: g, offX: map.grid_offset_x || 0, offY: map.grid_offset_y || 0, cx: map.width / 2, cy: map.height / 2, width: map.width, height: map.height,
    taken: (all("SELECT x, y, size FROM tokens WHERE map_id = ?", map.id) as Row[]).map((t) => ({ x: Number(t.x), y: Number(t.y), size: Number(t.size) || 1 })),
  });
  const state = parseJSON<{ round: number; turn: number; entries: Row[] }>(c.initiative, { round: 1, turn: 0, entries: [] });
  const dex = Math.round(m.dexMod ?? 0);
  // Dropping the same monster again carries on the numbering (Goblin 4, Goblin 5) so every token has its own name
  const same = (all("SELECT name FROM tokens WHERE map_id = ?", map.id) as Row[]).map((t) => String(t.name).match(new RegExp(`^${m.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?: (\\d+))?$`))).filter(Boolean) as RegExpMatchArray[];
  const firstNumber = same.length ? Math.max(1, ...same.map((x) => Number(x[1]) || 0)) + 1 : 1;
  const groupInit = m.initiative === "group" ? rollDice(`1d20${dex >= 0 ? "+" : ""}${dex}`).total : null;
  const dmId = dmIdOf(campaignId);
  for (let i = 0; i < count; i++) {
    let hp = Math.max(1, Math.round(m.hitPoints) || 1);
    if (m.rollHp && m.hitDice && /^\d+d\d+([+-]\d+)?$/.test(m.hitDice.replace(/\s/g, ""))) {
      try { hp = Math.max(1, rollDice(m.hitDice.replace(/\s/g, "")).total); } catch { /* keep the average */ }
    }
    const name = count > 1 || same.length ? `${m.name} ${firstNumber + i}` : m.name;
    // line each token up with the grid
    const snapTo = (v: number, off: number) => (Math.round(size) % 2 === 0 ? Math.round((v - off) / g) * g + off : Math.floor((v - off) / g) * g + off + g / 2);
    const x = free ? free[i].x : snapTo(x0 + (i % perRow) * step, map.grid_offset_x || 0), y = free ? free[i].y : snapTo(y0 + Math.floor(i / perRow) * step, map.grid_offset_y || 0);
    const r = run(
      "INSERT INTO tokens (map_id, name, x, y, size, color, image_url, hidden, hp, max_hp, meta, ac, combat) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
      map.id, name.slice(0, 60), x, y, size, m.color ?? "#7a2e1f", m.imageUrl ?? null, m.hidden ? 1 : 0, hp, hp, JSON.stringify(m.meta ?? {}), m.combat?.ac ?? null, JSON.stringify(m.combat ?? {}),
    );
    if (m.initiative && m.initiative !== "none") {
      const init = groupInit ?? rollDice(`1d20${dex >= 0 ? "+" : ""}${dex}`).total;
      state.entries.push({ id: Date.now() + Math.random(), name, init, dex, hidden: !!m.hidden, ownerId: userId, tokenId: Number(r.lastInsertRowid) });
    }
  }
  if (m.initiative && m.initiative !== "none") {
    state.entries.sort((a, b) => b.init - a.init || (b.dex ?? 0) - (a.dex ?? 0));
    run("UPDATE campaigns SET initiative = ? WHERE id = ?", JSON.stringify(state), campaignId);
    ensureEncounter(campaignId);
    postChat(campaignId, null, "text", { text: `🎲 Initiative rolled for ${count} × ${m.name}${groupInit != null ? ` (as a group: ${groupInit})` : ""}.` }, dmId);
    broadcastInitiative(campaignId);
  }
  broadcastMap(campaignId);
  return count;
}

/** Average hit points from a hit dice expression like "2d6" or "18d10+36". */
export function averageHp(expr: string, fallback: number) {
  const m = String(expr ?? "").replace(/\s/g, "").match(/^(\d+)d(\d+)([+-]\d+)?$/);
  if (!m) return fallback;
  return Math.floor(Number(m[1]) * (Number(m[2]) + 1) / 2) + Number(m[3] ?? 0);
}

/** Movement, senses and attack ranges pulled from a stat block, for the range rings. */
export function monsterMeta(m: Row) {
  const speed = String(m.speed ?? "");
  // Creatures that only swim or fly (e.g. "swim 40 ft.") have no walking speed
  const walk = Number(speed.match(/^\s*(\d+)\s*ft/i)?.[1] ?? speed.match(/walk\s*(\d+)/i)?.[1] ?? (/(fly|swim|climb|burrow)\s*\d+/i.test(speed) ? 0 : 30));
  const other = [...speed.matchAll(/(fly|swim|climb|burrow)\s*(\d+)/gi)].map((x) => ({ kind: x[1].toLowerCase(), feet: Number(x[2]) }));
  const senses = String(m.senses ?? "");
  const vision = [...senses.matchAll(/(darkvision|blindsight|tremorsense|truesight)\s*(\d+)/gi)].map((x) => ({ kind: x[1].toLowerCase(), feet: Number(x[2]) }));
  const attacks: { name: string; reach?: number; normal?: number; long?: number }[] = [];
  for (const a of [...(m.actions ?? []), ...(m.bonus_actions ?? [])] as { name: string; description: string }[]) {
    const d = String(a.description ?? "");
    const reach = d.match(/reach\s*(\d+)\s*ft/);
    const range = d.match(/range\s*(\d+)(?:\/(\d+))?\s*ft/);
    if (reach || range) attacks.push({ name: a.name, reach: reach ? Number(reach[1]) : undefined, normal: range ? Number(range[1]) : undefined, long: range?.[2] ? Number(range[2]) : undefined });
  }
  return { speed: walk, otherSpeeds: other, vision, attacks: attacks.slice(0, 6) };
}

/** The DM replaced or switched off the TV link: hang up on screens still using the old one. */
export function dropTvScreens(campaignId: number) {
  if (!io) return;
  eachSocket(campaignId, (s, d) => { if (d.tv) s.disconnect(true); });
}
