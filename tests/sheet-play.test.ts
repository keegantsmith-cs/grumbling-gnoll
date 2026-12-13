// In-play values on the sheet (feature uses, conditions, exhaustion), rests with undo, and sheet <-> table conditions.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { io as ioClient, type Socket } from "socket.io-client";
import { freePort } from "./port.ts";

const PORT = freePort();
const B = `http://localhost:${PORT}/api`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "gnoll-play-"));
let server: ChildProcess;
class Client {
  cookie = "";
  async call(method: string, url: string, body?: unknown) {
    const r = await fetch(B + url, { method, headers: { "content-type": "application/json", cookie: this.cookie }, body: body ? JSON.stringify(body) : undefined });
    const sc = r.headers.get("set-cookie");
    if (sc) this.cookie = sc.split(";")[0];
    const text = await r.text();
    let data: any = text;
    try { data = JSON.parse(text); } catch { /* not JSON */ }
    return { status: r.status, data };
  }
  get = (u: string) => this.call("GET", u);
  post = (u: string, b: unknown = {}) => this.call("POST", u, b);
  put = (u: string, b: unknown) => this.call("PUT", u, b);
  patch = (u: string, b: unknown) => this.call("PATCH", u, b);
}
const dm = new Client(), sam = new Client(), jo = new Client();
let campaignId = 0, charId = 0, mapId = 0;
const pause = (ms = 150) => new Promise((r) => setTimeout(r, ms));
const sheet = async (c = sam) => (await c.get(`/characters/${charId}`)).data;

before(async () => {
  server = spawn(process.execPath, ["--import", "tsx", "server/index.ts"], { env: { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, ANTHROPIC_API_KEY: "" }, stdio: "ignore" });
  for (let i = 0; i < 50; i++) { try { await fetch(`${B}/status`); break; } catch { await pause(200); } }
  await dm.post("/register", { username: "keegan", password: "password1" });
  campaignId = (await dm.post("/campaigns", { name: "Play Test", rulesVersion: "2014" })).data.id;
  const code = (await dm.post("/invites", { uses: 2, campaignId })).data.code;
  await sam.post("/register", { username: "sam", displayName: "Sam", password: "password1", inviteCode: code });
  await jo.post("/register", { username: "joanna", displayName: "Jo", password: "password1", inviteCode: code });
  const data = {
    name: "Brak", hp: { max: 40, current: 40, temp: 0 }, classes: [{ name: "Barbarian", subclass: "", level: 4 }], abilities: { str: 16, dex: 12, con: 14, int: 8, wis: 10, cha: 8 },
    resources: [{ id: "rage", name: "Rage", max: 3, used: 0, reset: "long", note: "" }, { id: "sw", name: "Second Wind", max: 1, used: 0, reset: "short", note: "" }],
  };
  charId = (await sam.post("/characters", { campaignId, data })).data.id;
  for (const a of (await dm.get(`/campaigns/${campaignId}/approvals`)).data) await dm.post(`/changes/${a.id}/approve`, {});
  mapId = (await dm.post(`/campaigns/${campaignId}/maps/generate`, { cols: 20, rows: 20, seed: 3, rooms: 4, theme: "stone", name: "Arena" })).data.id;
  await dm.post(`/campaigns/${campaignId}/active-map`, { mapId });
});
after(() => { server.kill(); fs.rmSync(dataDir, { recursive: true, force: true }); });

test("spending feature uses saves straight away, is clamped, and ignores features that don't exist", async () => {
  assert.equal((await sam.patch(`/characters/${charId}/play`, { resourcesUsed: { rage: 2, nope: 5 } })).status, 200);
  let d = (await sheet()).data;
  assert.equal(d.resources.find((r: any) => r.id === "rage").used, 2);
  assert.equal(d.resources.length, 2);
  await sam.patch(`/characters/${charId}/play`, { resourcesUsed: { rage: 99 } });
  d = (await sheet()).data;
  assert.equal(d.resources.find((r: any) => r.id === "rage").used, 3);
});

test("another player can't spend someone else's feature uses or rest their character", async () => {
  assert.equal((await jo.patch(`/characters/${charId}/play`, { resourcesUsed: { rage: 0 } })).status, 403);
  assert.equal((await jo.post(`/characters/${charId}/rest`, { kind: "long" })).status, 403);
});

test("long rest resets the sheet, says what changed, and Undo puts it all back", async () => {
  await sam.patch(`/characters/${charId}/play`, { hp: { current: 12, temp: 4 }, exhaustion: 2, conditions: ["Poisoned"] });
  const r = await sam.post(`/characters/${charId}/rest`, { kind: "long" });
  assert.equal(r.status, 200);
  assert.ok(r.data.lines.length >= 3);
  let d = (await sheet()).data;
  assert.equal(d.hp.current, 40);
  assert.equal(d.hp.temp, 0);
  assert.equal(d.exhaustion, 1);
  assert.equal(d.resources.find((x: any) => x.id === "rage").used, 0);
  const u = await sam.post(`/characters/${charId}/rest/undo`, { undo: r.data.undo });
  assert.equal(u.status, 200);
  d = (await sheet()).data;
  assert.deepEqual([d.hp.current, d.hp.temp, d.exhaustion, d.resources.find((x: any) => x.id === "rage").used], [12, 4, 2, 3]);
  assert.deepEqual(d.conditions, ["Poisoned"]);
});

test("short rest spends hit dice and brings back short-rest features only", async () => {
  await sam.patch(`/characters/${charId}/play`, { resourcesUsed: { sw: 1, rage: 3 } });
  const r = await sam.post(`/characters/${charId}/rest`, { kind: "short", spend: { d12: 1 } });
  assert.equal(r.status, 200);
  const d = (await sheet()).data;
  assert.equal(d.hitDiceUsed.d12, 1);
  assert.equal(d.resources.find((x: any) => x.id === "sw").used, 0);
  assert.equal(d.resources.find((x: any) => x.id === "rage").used, 3);
  assert.equal((await sam.post(`/characters/${charId}/rest`, { kind: "nap" })).status, 400);
});

test("a player's edit waiting for approval doesn't lose uses spent in the meantime, and uses aren't shown to the DM as changes", async () => {
  const cur = (await sheet()).data;
  const edited = { ...cur, features: "Rage, Reckless Attack", resources: cur.resources.map((r: any) => ({ ...r, used: 0 })), conditions: [], exhaustion: 0 };
  const put = await sam.put(`/characters/${charId}`, { data: edited, note: "added features" });
  assert.equal(put.data.applied, false);
  await sam.patch(`/characters/${charId}/play`, { resourcesUsed: { rage: 2 }, conditions: ["Prone"] });
  const ap = (await dm.get(`/campaigns/${campaignId}/approvals`)).data[0];
  assert.ok(ap.changes.every((l: string) => !/used|conditions|exhaustion|hitDice/.test(l)), ap.changes.join("\n"));
  await dm.post(`/changes/${ap.id}/approve`, {});
  const d = (await sheet()).data;
  assert.equal(d.features, "Rage, Reckless Attack");
  assert.equal(d.resources.find((x: any) => x.id === "rage").used, 2);
  assert.deepEqual(d.conditions, ["Prone"]);
});

test("conditions on the sheet show on the token, and conditions set at the table show on the sheet", async () => {
  const s: Socket = ioClient(`http://localhost:${PORT}`, { extraHeaders: { cookie: dm.cookie }, transports: ["websocket"], forceNew: true });
  const events: { name: string; data: any }[] = [];
  s.onAny((name, data) => events.push({ name, data }));
  await new Promise<void>((ok) => s.on("connect", () => ok()));
  s.emit("join", campaignId);
  await pause(400);
  s.emit("token:add", { name: "Brak", x: 100, y: 100, characterId: charId });
  await pause(400);
  const tok = () => [...events].reverse().find((e) => e.name === "map")?.data.tokens.find((t: any) => t.name === "Brak");
  await sam.patch(`/characters/${charId}/play`, { conditions: ["Poisoned", "Prone"], exhaustion: 1 });
  await pause(300);
  assert.equal(tok().conditions, "Poisoned, Prone, Exhaustion");
  // the table adds Stunned through the combat panel
  const ack = await new Promise<any>((ok) => s.emit("combat:condition", { tokenId: tok().id, id: tok().id, name: "Stunned" }, ok));
  assert.ok(ack?.ok, JSON.stringify(ack));
  await pause(200);
  let d = (await sheet()).data;
  assert.deepEqual(d.conditions, ["Poisoned", "Prone", "Stunned"]);
  assert.equal(d.exhaustion, 1);
  await new Promise<any>((ok) => s.emit("combat:condition", { tokenId: tok().id, id: tok().id, name: "Exhaustion", op: "remove" }, ok));
  await pause(200);
  d = (await sheet()).data;
  assert.equal(d.exhaustion, 0);
  // a token put on the map later starts out with the sheet's conditions
  s.emit("token:add", { name: "Brak (late)", x: 400, y: 400, characterId: charId });
  await pause(400);
  assert.equal([...events].reverse().find((e) => e.name === "map")?.data.tokens.find((t: any) => t.name === "Brak (late)")?.conditions, "Poisoned, Prone, Stunned");
  s.close();
});

test("old sheets without any of the new fields still open", async () => {
  const old = (await sheet()).data;
  for (const k of ["resources", "conditions", "exhaustion", "hitDiceUsed"]) delete old[k];
  const id = (await sam.post("/characters", { campaignId: null, data: old })).data.id;
  const got = (await sam.get(`/characters/${id}`)).data.data;
  assert.deepEqual([got.resources, got.conditions, got.exhaustion], [[], [], 0]);
});

test("the PDF link takes the download options, and only people who may see the character can use it", async () => {
  const asBytes = async (c: Client, q = "") => { const r = await fetch(`${B}/characters/${charId}/pdf${q}`, { headers: { cookie: c.cookie } }); return { status: r.status, type: r.headers.get("content-type"), bytes: Buffer.from(await r.arrayBuffer()) }; };
  const plain = await asBytes(sam);
  assert.equal(plain.status, 200);
  assert.equal(plain.type, "application/pdf");
  const full = await asBytes(sam, "?printer=1&cards=1&ref=1&large=1&fillable=1");
  assert.equal(full.status, 200);
  assert.ok(full.bytes.length > plain.bytes.length);
  assert.equal((await asBytes(dm)).status, 200);
  assert.equal((await asBytes(jo)).status, 200); // approved character: the rest of the party can print it
  const outsider = new Client();
  const code = (await dm.post("/invites", { uses: 1 })).data.code;
  await outsider.post("/register", { username: "stranger", password: "password1", inviteCode: code });
  assert.equal((await asBytes(outsider)).status, 404);
});

test("the Combat tab and the sheet share feature uses, and only the character's player or the DM can change them", async () => {
  const connect = async (c: Client) => {
    const s: Socket = ioClient(`http://localhost:${PORT}`, { extraHeaders: { cookie: c.cookie }, transports: ["websocket"], forceNew: true });
    const events: { name: string; data: any }[] = [];
    s.onAny((name, data) => events.push({ name, data }));
    await new Promise<void>((ok) => s.on("connect", () => ok()));
    s.emit("join", campaignId);
    await pause(500);
    const tok = [...events].reverse().find((e) => e.name === "map")?.data.tokens.find((t: any) => t.name === "Brak");
    return { s, tok, ask: (n: string, p: unknown) => new Promise<any>((ok) => s.emit(n, p, ok)) };
  };
  await sam.patch(`/characters/${charId}/play`, { resourcesUsed: { rage: 0, sw: 0 } });
  const S = await connect(sam), J = await connect(jo);
  assert.ok(S.tok, "Sam sees Brak's token");
  const actor = (await S.ask("combat:actor", { tokenId: S.tok.id })).actor;
  assert.deepEqual(actor.resources.map((r: any) => [r.id, r.max, r.used]), [["rage", 3, 0], ["sw", 1, 0]]);
  // spend from the Combat tab: the sheet sees it
  assert.ok((await S.ask("combat:resource", { tokenId: S.tok.id, id: "rage", used: 2 })).ok);
  assert.equal((await sheet()).data.resources.find((r: any) => r.id === "rage").used, 2);
  // spend from the sheet: the Combat tab sees it
  await sam.patch(`/characters/${charId}/play`, { resourcesUsed: { rage: 3 } });
  assert.equal((await S.ask("combat:actor", { tokenId: S.tok.id })).actor.resources.find((r: any) => r.id === "rage").used, 3);
  // limits and strangers
  assert.equal((await S.ask("combat:resource", { tokenId: S.tok.id, id: "rage", used: 99 })).used, 3);
  assert.ok((await S.ask("combat:resource", { tokenId: S.tok.id, id: "nope", used: 1 })).error);
  assert.ok((await J.ask("combat:resource", { tokenId: S.tok.id, id: "rage", used: 0 })).error);
  assert.equal((await sheet()).data.resources.find((r: any) => r.id === "rage").used, 3);
  S.s.close(); J.s.close();
});
