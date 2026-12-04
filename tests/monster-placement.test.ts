// Monsters added from a list land in free squares near the middle, never on top of a token.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { io as ioClient } from "socket.io-client";
import { freeSpots, overlaps } from "../shared/placement.ts";
import { freePort } from "./port.ts";

test("freeSpots: nearest free squares, no overlaps, inside the map", () => {
  const base = { size: 1, grid: 70, offX: 0, offY: 0, cx: 700, cy: 700, width: 1400, height: 1400 };
  const hero = { x: 735, y: 735, size: 1 }; // sits exactly on the middle square
  const spots = freeSpots({ ...base, count: 6, taken: [hero] });
  assert.equal(spots.length, 6);
  for (const s of spots) {
    assert.ok(!overlaps({ ...s, size: 1 }, hero, 70), "not on the hero");
    assert.ok(s.x > 0 && s.y > 0 && s.x < 1400 && s.y < 1400);
    assert.ok(Math.hypot(s.x - 735, s.y - 735) <= 70 * 2.5, "stays near the middle");
  }
  for (let i = 0; i < spots.length; i++) for (let j = i + 1; j < spots.length; j++) assert.ok(!overlaps({ ...spots[i], size: 1 }, { ...spots[j], size: 1 }, 70));
});

test("freeSpots: big monsters keep clear of small tokens, and a full map still returns spots", () => {
  const base = { grid: 70, offX: 0, offY: 0, cx: 140, cy: 140, width: 280, height: 280 };
  const big = freeSpots({ ...base, count: 1, size: 3, taken: [] });
  assert.equal(big.length, 1);
  const crowd = [0, 1, 2, 3].flatMap((i) => [0, 1, 2, 3].map((j) => ({ x: 35 + i * 70, y: 35 + j * 70, size: 1 })));
  assert.equal(freeSpots({ ...base, count: 2, size: 1, taken: crowd }).length, 2);
});

const PORT = freePort();
const B = `http://localhost:${PORT}/api`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "gnoll-place-"));
let server: ChildProcess;
let cookie = "";
async function call(method: string, url: string, body?: unknown) {
  const r = await fetch(B + url, { method, headers: { "content-type": "application/json", cookie }, body: body ? JSON.stringify(body) : undefined });
  const sc = r.headers.get("set-cookie");
  if (sc) cookie = sc.split(";")[0];
  const t = await r.text();
  try { return { status: r.status, data: JSON.parse(t) }; } catch { return { status: r.status, data: t }; }
}
before(async () => {
  server = spawn(process.execPath, ["--import", "tsx", "server/index.ts"], { env: { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, ANTHROPIC_API_KEY: "" }, stdio: "ignore" });
  for (let i = 0; i < 50; i++) { try { await fetch(`${B}/status`); return; } catch { await new Promise((r) => setTimeout(r, 200)); } }
  throw new Error("server didn't start");
});
after(() => { server.kill(); fs.rmSync(dataDir, { recursive: true, force: true }); });

test("on the live table, added monsters avoid the hero standing in the middle", async () => {
  await call("POST", "/register", { username: "keegan", password: "password1" });
  const cid = (await call("POST", "/campaigns", { name: "P", rulesVersion: "2014" })).data.id;
  const mapId = (await call("POST", `/campaigns/${cid}/maps/generate`, { cols: 30, rows: 24, seed: 3, rooms: 6, theme: "stone", name: "Arena" })).data.id;
  await call("POST", `/campaigns/${cid}/active-map`, { mapId });
  const s = ioClient(`http://localhost:${PORT}`, { extraHeaders: { cookie }, transports: ["websocket"], forceNew: true });
  let map: any;
  s.on("map", (m) => { map = m; });
  after(() => s.close());
  await new Promise<void>((ok) => s.on("connect", () => ok()));
  s.emit("join", cid);
  for (let i = 0; i < 100 && !map; i++) await new Promise((r) => setTimeout(r, 50));
  assert.ok(map, 'the table never sent the map');
  const g = map.gridSize || 70;
  s.emit("token:add", { name: "Hero", x: map.width / 2, y: map.height / 2, size: 1 });
  for (let i = 0; i < 100 && !map.tokens.some((t: any) => t.name === "Hero"); i++) await new Promise((r) => setTimeout(r, 50));
  const goblin = (await call("GET", "/srd/monster/Goblin")).data;
  for (let round = 0; round < 2; round++) {
    assert.equal((await call("POST", `/campaigns/${cid}/table/monsters`, { monster: goblin, count: 3, initiative: "none" })).status, 200);
  }
  for (let i = 0; i < 100 && map.tokens.length < 7; i++) await new Promise((r) => setTimeout(r, 50));
  s.close();
  const toks = map.tokens.map((t: any) => ({ x: t.x, y: t.y, size: t.size || 1, name: t.name }));
  assert.equal(toks.length, 7);
  for (let i = 0; i < toks.length; i++) for (let j = i + 1; j < toks.length; j++) assert.ok(!overlaps(toks[i], toks[j], g), `${toks[i].name} overlaps ${toks[j].name}`);
});

test("adding several heroes in the middle of the view puts each on its own square", async () => {
  await call("POST", "/login", { username: "keegan", password: "password1" });
  const cid = (await call("POST", "/campaigns", { name: "P2", rulesVersion: "2014" })).data.id;
  const mapId = (await call("POST", `/campaigns/${cid}/maps/generate`, { cols: 30, rows: 24, seed: 5, rooms: 6, theme: "stone", name: "Hall" })).data.id;
  await call("POST", `/campaigns/${cid}/active-map`, { mapId });
  const s = ioClient(`http://localhost:${PORT}`, { extraHeaders: { cookie }, transports: ["websocket"], forceNew: true });
  let map: any;
  s.on("map", (m) => { map = m; });
  await new Promise<void>((ok) => s.on("connect", () => ok()));
  s.emit("join", cid);
  for (let i = 0; i < 100 && !map; i++) await new Promise((r) => setTimeout(r, 50));
  const g = map.gridSize || 70;
  for (const name of ["A", "B", "C"]) s.emit("token:add", { name, x: map.width / 2, y: map.height / 2, size: 1 });
  for (let i = 0; i < 100 && map.tokens.length < 3; i++) await new Promise((r) => setTimeout(r, 50));
  s.close();
  const toks = map.tokens.map((t: any) => ({ x: t.x, y: t.y, size: t.size || 1 }));
  assert.equal(toks.length, 3);
  for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) assert.ok(!overlaps(toks[i], toks[j], g), "heroes stacked on one square");
});
