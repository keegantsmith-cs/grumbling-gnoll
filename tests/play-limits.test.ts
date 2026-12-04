// Heavy-but-normal play must not be blocked by the flood limits, and every limit that does apply must say so kindly.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { io as ioClient, type Socket } from "socket.io-client";

const PORT = 4500 + Math.floor(Math.random() * 90);
const ROOT = `http://localhost:${PORT}`;
const B = `${ROOT}/api`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "gnoll-limits-"));
let server: ChildProcess;
let cookie = "";
let campaignId = 0;
const sockets: Socket[] = [];

async function call(method: string, url: string, body?: unknown) {
  const r = await fetch(B + url, { method, headers: { "content-type": "application/json", cookie }, body: body ? JSON.stringify(body) : undefined });
  const sc = r.headers.get("set-cookie");
  if (sc && /tt_session/.test(sc)) cookie = sc.split(";")[0];
  const text = await r.text();
  let data: any = text;
  try { data = JSON.parse(text); } catch { /* not JSON */ }
  return { status: r.status, data };
}

before(async () => {
  server = spawn(process.execPath, ["--import", "tsx", "server/index.ts"], { env: { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, ANTHROPIC_API_KEY: "" }, stdio: "ignore" });
  for (let i = 0; i < 50; i++) {
    try { await fetch(`${B}/status`); break; } catch { await new Promise((r) => setTimeout(r, 200)); }
  }
  await call("POST", "/register", { username: "keegan", password: "password1" });
  campaignId = (await call("POST", "/campaigns", { name: "Camp", rulesVersion: "2014" })).data.id;
  const g = await call("POST", `/campaigns/${campaignId}/maps/generate`, { kind: "dungeon" });
  await call("POST", `/campaigns/${campaignId}/active-map`, { mapId: g.data.id });
});
after(() => { for (const s of sockets) s.close(); server.kill(); fs.rmSync(dataDir, { recursive: true, force: true }); });

function connect(): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const s = ioClient(ROOT, { extraHeaders: { cookie }, transports: ["websocket"], reconnection: false });
    sockets.push(s);
    s.on("connect", () => { s.emit("join", campaignId); setTimeout(() => resolve(s), 300); });
    s.on("connect_error", reject);
  });
}

test("a burst of 30 dice rolls is all kept, and a bigger flood gets a friendly message", async () => {
  const s = await connect();
  const rolls: unknown[] = []; const toasts: string[] = [];
  s.on("chat", (m: { kind: string }) => { if (m.kind === "roll") rolls.push(m); });
  s.on("toast", (m: string) => toasts.push(m));
  for (let i = 0; i < 30; i++) s.emit("roll", { expr: "4d6", label: "burst", public: true });
  await new Promise((r) => setTimeout(r, 800));
  assert.equal(rolls.length, 30);
  assert.deepEqual(toasts, []);
  await new Promise((r) => setTimeout(r, 5200)); // a fresh window
  for (let i = 0; i < 100; i++) s.emit("roll", { expr: "1d20", public: true });
  await new Promise((r) => setTimeout(r, 800));
  assert.ok(toasts.some((t) => /slow down/i.test(t)), "the player is told, not silently ignored");
});

test("the DM can drop 30 monsters at once, but the map and the turn order still have a friendly top", async () => {
  for (const name of ["Goblin", "Wolf"]) {
    const r = await call("POST", `/campaigns/${campaignId}/table/monsters`, { monster: { name, hit_points: 7, size: "Small" }, count: 15, initiative: "each" });
    assert.equal(r.status, 200);
    assert.equal(r.data.added, 15);
  }
  // 30 on the turn order so far; three more groups of 20 fit, the next one doesn't
  for (let i = 0; i < 3; i++) assert.equal((await call("POST", `/campaigns/${campaignId}/table/monsters`, { monster: { name: "Rat", hit_points: 2, size: "Tiny" }, count: 20, initiative: "each" })).status, 200);
  const full = await call("POST", `/campaigns/${campaignId}/table/monsters`, { monster: { name: "Rat", hit_points: 2, size: "Tiny" }, count: 20, initiative: "each" });
  assert.equal(full.status, 400);
  assert.match(full.data.error, /turn order is full/);
  // without initiative they still go on the map, up to 400 tokens
  for (let i = 0; i < 15; i++) assert.equal((await call("POST", `/campaigns/${campaignId}/table/monsters`, { monster: { name: "Bat", hit_points: 2, size: "Tiny" }, count: 20, initiative: "none" })).status, 200);
  const mapFull = await call("POST", `/campaigns/${campaignId}/table/monsters`, { monster: { name: "Bat", hit_points: 2, size: "Tiny" }, count: 20, initiative: "none" });
  assert.equal(mapFull.status, 400);
  assert.match(mapFull.data.error, /full of tokens/);
});

test("the upload limit says so in plain words", async () => {
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
  let last: { status: number; error: string } | null = null;
  for (let i = 0; i < 82; i++) {
    const fd = new FormData();
    fd.append("image", new Blob([png], { type: "image/png" }), "m.png");
    const r = await fetch(`${B}/images`, { method: "POST", headers: { cookie }, body: fd });
    if (r.status === 429) { last = { status: r.status, error: (await r.json()).error }; break; }
    assert.equal(r.status, 200, `upload ${i + 1} should work`);
  }
  assert.ok(last, "the 81st upload is refused");
  assert.match(last!.error, /lot of uploads/);
  assert.doesNotMatch(last!.error, /attempts/);
});
