// Pretend 10 people are at the table at once (dragging tokens, chatting, rolling) and report speed and memory.
// Run from the project folder:  DURATION=60 node scripts/load-test.mjs   (uses a throwaway database)
// Load test: 1 DM + 9 players connected, everyone busy for DURATION seconds. Measures speed and the server's memory.
import { spawn, execSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
const require = createRequire(process.cwd() + "/package.json");
const { io } = require("socket.io-client");

const PORT = 3650;
const B = `http://127.0.0.1:${PORT}/api`;
const DURATION = Number(process.env.DURATION || 60);
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "gnoll-load-"));
const server = spawn("npx", ["tsx", "server/index.ts"], { cwd: process.cwd(), env: { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, NODE_ENV: "production", NODE_OPTIONS: "--max-old-space-size=512", ANTHROPIC_API_KEY: "" }, stdio: "ignore", detached: true });
const kill = () => { try { process.kill(-server.pid); } catch {} fs.rmSync(dataDir, { recursive: true, force: true }); };
process.on("exit", kill);

class C {
  cookie = "";
  async call(m, u, b) {
    const t0 = performance.now();
    const r = await fetch(B + u, { method: m, headers: { "content-type": "application/json", cookie: this.cookie }, body: b ? JSON.stringify(b) : undefined });
    const sc = r.headers.get("set-cookie"); if (sc) this.cookie = sc.split(";")[0];
    const t = await r.text(); let d = t; try { d = JSON.parse(t); } catch {}
    return { status: r.status, data: d, ms: performance.now() - t0 };
  }
}
const q = (a, p) => { const s = [...a].sort((x, y) => x - y); return s.length ? Math.round(s[Math.min(s.length - 1, Math.floor(s.length * p))]) : 0; };
const rss = () => {
  // memory of the node process listening on our port (and its children)
  try {
    const pids = execSync(`pgrep -g ${server.pid}`).toString().trim().split("\n");
    return Math.round(pids.map((p) => Number(execSync(`ps -o rss= -p ${p}`).toString().trim() || 0)).reduce((a, b) => a + b, 0) / 1024);
  } catch { return -1; }
};

for (let i = 0; i < 80; i++) { try { await fetch(`${B}/status`); break; } catch { await new Promise((r) => setTimeout(r, 250)); } }
const baseline = rss();
const dm = new C();
(await dm.call("POST", "/register", { username: "dmkeegan", password: "password1" }));
const cid = (await dm.call("POST", "/campaigns", { name: "Load", rulesVersion: "2014" })).data.id;
const code = (await dm.call("POST", "/invites", { uses: 20, campaignId: cid })).data.code;
const players = [];
for (let i = 0; i < 9; i++) {
  const p = new C();
  await p.call("POST", "/register", { username: `player${i}`, displayName: `Player${i}`, password: "password1", inviteCode: code });
  p.charId = (await p.call("POST", "/characters", { campaignId: cid, data: { name: `Hero${i}`, hp: { max: 30, current: 30, temp: 0 }, classes: [{ name: "Fighter", subclass: "", level: 3 }] } })).data.id;
  players.push(p);
}
const ap = await dm.call("GET", `/campaigns/${cid}/approvals`); if (!Array.isArray(ap.data)) { console.log("approvals:", ap.status, JSON.stringify(ap.data).slice(0,200)); process.exit(1); }
for (const a of ap.data) await dm.call("POST", `/changes/${a.id}/approve`, {});
const mapId = (await dm.call("POST", `/campaigns/${cid}/maps/generate`, { cols: 40, rows: 30, seed: 5, rooms: 8, theme: "stone", name: "Big" })).data.id;
await dm.call("POST", `/campaigns/${cid}/active-map`, { mapId });
const gob = (await dm.call("GET", "/srd/monster/Goblin")).data;

const lat = { chat: [], move: [] };
const socks = [];
async function connect(c, isDM) {
  const s = io(`http://127.0.0.1:${PORT}`, { extraHeaders: { cookie: c.cookie }, transports: ["websocket"], forceNew: true });
  const st = { s, map: null, isDM, bytes: 0, events: 0, pendingChat: new Map() };
  s.onAny((n, d) => { st.events++; try { st.bytes += JSON.stringify(d ?? "").length; } catch {} if (n === "map") st.map = d; });
  s.on("chat", (m) => { const k = m?.body?.text; const t0 = st.pendingChat.get(k); if (t0) { lat.chat.push(performance.now() - t0); st.pendingChat.delete(k); } });
  await new Promise((ok, no) => { s.on("connect", ok); s.on("connect_error", no); });
  s.emit("join", cid);
  return st;
}
const dmS = await connect(dm, true);
const pS = [];
for (const p of players) pS.push(await connect(p, false));
await new Promise((r) => setTimeout(r, 800));
pS.forEach((st, i) => st.s.emit("token:add", { name: `Hero${i}`, x: 400 + i * 70, y: 400, characterId: players[i].charId, hp: 30, maxHp: 30 }));
await new Promise((r) => setTimeout(r, 800));
await dm.call("POST", `/campaigns/${cid}/table/monsters`, { monster: gob, count: 4, initiative: "each" });
await new Promise((r) => setTimeout(r, 500));
const peakStart = rss();

// timers for http probes
const http = { status: [], dash: [], chars: [], history: [], stats: [] };
let stop = false;
async function probes() {
  while (!stop) {
    for (const [k, c, u] of [["status", players[0], "/status"], ["chars", players[1], `/characters?campaignId=${cid}`], ["dash", dm, `/campaigns/${cid}/dashboard`], ["history", dm, `/campaigns/${cid}/history`], ["stats", dm, `/campaigns/${cid}/fights`]]) {
      const r = await c.call("GET", u); http[k].push(r.ms);
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
}
const probeP = probes();

// token dragging: every player drags ~15 moves/sec (heavier than a real finger)
const myTokens = new Map();
const t0 = Date.now(); let n = 0;
let step = 0;
const dragTimer = setInterval(() => {
  step++;
  pS.forEach((st, i) => {
    const mine = st.map?.tokens?.find((t) => t.characterId === players[i].charId || t.name === `Hero${i}`);
    if (!mine) return;
    st.s.emit("token:move", { id: mine.id, x: 400 + i * 70 + Math.round(Math.sin(step / 5) * 200), y: 400 + Math.round(Math.cos(step / 5) * 200) });
  });
}, 65);
// chat + dice
const chatTimer = setInterval(() => {
  pS.forEach((st, i) => {
    const text = `msg ${n++} from ${i}`;
    st.pendingChat.set(text, performance.now());
    st.s.emit("chat", text);
    if (Math.random() < 0.5) st.s.emit("roll", { expr: "1d20+3", label: "Attack" });
  });
}, 2000);
// DM: toasts, scene cards, suspense rolls, break time, new monsters, etc.

await new Promise((r) => setTimeout(r, DURATION * 1000));
clearInterval(dragTimer); clearInterval(chatTimer); stop = true; await probeP.catch(() => {});
const peak = rss();
const tot = pS.reduce((a, s) => a + s.bytes, 0);
console.log(JSON.stringify({
  seconds: DURATION,
  memoryMB: { atStart: baseline, afterSetup: peakStart, atEnd: peak },
  chatEchoMs: { n: lat.chat.length, p50: q(lat.chat, 0.5), p95: q(lat.chat, 0.95), max: q(lat.chat, 1) },
  httpMs: Object.fromEntries(Object.entries(http).map(([k, a]) => [k, { n: a.length, p50: q(a, 0.5), p95: q(a, 0.95), max: q(a, 1) }])),
  perPlayerKBperSec: Math.round(tot / pS.length / DURATION / 1024),
  eventsPerSecPerPlayer: Math.round(pS.reduce((a, s) => a + s.events, 0) / pS.length / DURATION),
}, null, 1));
[dmS, ...pS].forEach((s) => s.s.close());
kill();
process.exit(0);
