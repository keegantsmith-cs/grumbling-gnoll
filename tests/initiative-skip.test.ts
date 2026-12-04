// "Next turn" / "Previous turn" skip monsters at 0 HP (never player characters), proven against a real server and live sockets.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { io as ioClient, type Socket } from "socket.io-client";
import { freePort } from "./port.ts";

const PORT = freePort();
const HOOK_PORT = PORT + 100;
const B = `http://localhost:${PORT}/api`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "gnoll-init-skip-"));
let server: ChildProcess, hook: http.Server;
const hookBodies: any[] = [];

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
  patch = (u: string, b: unknown) => this.call("PATCH", u, b);
}
const dm = new Client(), sam = new Client();
let campaignId = 0, samId = 0, charId = 0, samTok = 0;
const mon: Record<"A" | "B" | "C" | "D", { id: number; name: string }> = { A: { id: 0, name: "" }, B: { id: 0, name: "" }, C: { id: 0, name: "" }, D: { id: 0, name: "" } };
type Key = keyof typeof mon;

async function live(c: Client) {
  const s: Socket = ioClient(`http://localhost:${PORT}`, { extraHeaders: { cookie: c.cookie }, transports: ["websocket"], forceNew: true });
  const events: { name: string; data: any }[] = [];
  s.onAny((name, data) => events.push({ name, data }));
  await new Promise<void>((ok, fail) => { s.on("connect", () => ok()); s.on("connect_error", (e) => { s.close(); fail(e); }); });
  s.emit("join", campaignId);
  await waitFor(() => events.some((e) => e.name === "chatHistory" || e.name === "toast"));
  const ask = (name: string, payload: unknown) => new Promise<any>((ok) => s.emit(name, payload, ok));
  return { s, events, ask, last: (n: string) => [...events].reverse().find((e) => e.name === n)?.data, all: (n: string) => events.filter((e) => e.name === n).map((e) => e.data) };
}
type Live = Awaited<ReturnType<typeof live>>;
async function waitFor(fn: () => boolean, ms = 10000) {
  const t = Date.now();
  while (!fn()) { if (Date.now() - t > ms) throw new Error("timed out waiting"); await new Promise((r) => setTimeout(r, 20)); }
}
const pause = (ms = 200) => new Promise((r) => setTimeout(r, ms));
let D: Live, S: Live;

/** "initiative" has no ack: emit, then wait for the next broadcast */
async function step(op: string, extra: Record<string, unknown> = {}) {
  const n = D.all("initiative").length;
  D.s.emit("initiative", { op, ...extra });
  await waitFor(() => D.all("initiative").length > n);
  return D.last("initiative") as { round: number; turn: number; entries: any[] };
}
const next = () => step("next");
const prev = () => step("prev");
const kill = (k: Key) => D.ask("combat:apply", { targets: [{ tokenId: mon[k].id, amount: 500 }] });
const heal = (k: Key) => D.ask("combat:heal", { tokenId: mon[k].id, amount: 500 });
const names = (st: { entries: any[] }) => st.entries.map((e) => e.name);

/** Turn order (indexes): 0 A(25), 1 Mirabel(20), 2 B(15), 3 C(12), 4 Bard (no token, 5), 5 D(1). Everyone alive, round 1, turn 0. */
async function setup() {
  await step("clear");
  for (const k of ["A", "B", "C", "D"] as Key[]) { await heal(k); D.s.emit("token:update", { id: mon[k].id, controlledBy: null }); }
  await D.ask("combat:heal", { tokenId: samTok, amount: 500 });
  const adds: [string, number, number | null][] = [[mon.A.name, 25, mon.A.id], ["Mirabel", 20, samTok], [mon.B.name, 15, mon.B.id], [mon.C.name, 12, mon.C.id], ["Bard", 5, null], [mon.D.name, 1, mon.D.id]];
  let st: any;
  for (const [name, init, tokenId] of adds) st = await step("add", { name, init, tokenId });
  assert.deepEqual(names(st), [mon.A.name, "Mirabel", mon.B.name, mon.C.name, "Bard", mon.D.name]);
  assert.equal(st.turn, 0); assert.equal(st.round, 1);
}
const texts = (L: Live) => L.all("chat").map((m) => String(m.body?.text ?? ""));

before(async () => {
  hook = http.createServer((req, res) => { let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => { try { hookBodies.push(JSON.parse(b)); } catch { /* ignore */ } res.statusCode = 204; res.end(); }); });
  await new Promise<void>((ok) => hook.listen(HOOK_PORT, ok));
  server = spawn(process.execPath, ["--import", "tsx", "server/index.ts"], { env: { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, ANTHROPIC_API_KEY: "" }, stdio: "ignore" });
  for (let i = 0; i < 50; i++) { try { await fetch(`${B}/status`); break; } catch { await pause(200); } }
  await dm.post("/register", { username: "keegan", password: "password1" });
  campaignId = (await dm.post("/campaigns", { name: "Skip Test", rulesVersion: "2014" })).data.id;
  const code = (await dm.post("/invites", { uses: 1, campaignId })).data.code;
  await sam.post("/register", { username: "sam", displayName: "Sam", password: "password1", inviteCode: code });
  samId = ((await sam.get("/users")).data as any[]).find((u) => u.username === "sam").id;
  charId = (await sam.post("/characters", { campaignId, data: { name: "Mirabel", hp: { max: 44, current: 44, temp: 0 }, classes: [{ name: "Fighter", subclass: "", level: 3 }], abilities: { str: 16, dex: 12, con: 14, int: 10, wis: 10, cha: 8 }, saveProficiencies: ["str", "con"], attacks: [], inventory: [] } })).data.id;
  for (const a of (await dm.get(`/campaigns/${campaignId}/approvals`)).data) await dm.post(`/changes/${a.id}/approve`, {});
  const mapId = (await dm.post(`/campaigns/${campaignId}/maps/generate`, { cols: 30, rows: 24, seed: 3, rooms: 6, theme: "stone", name: "Arena" })).data.id;
  await dm.post(`/campaigns/${campaignId}/active-map`, { mapId });
  await dm.patch(`/maps/${mapId}`, { fogEnabled: false });
  D = await live(dm); S = await live(sam);
  S.s.emit("token:add", { name: "Mirabel", x: 200, y: 200, characterId: charId });
  await dm.post(`/campaigns/${campaignId}/table/monsters`, { monster: (await dm.get("/srd/monster/Goblin")).data, count: 4, initiative: "none", x: 400, y: 200 });
  await waitFor(() => D.last("map")?.tokens?.length === 5);
  const toks = D.last("map").tokens as any[];
  samTok = toks.find((t) => t.characterId).id;
  toks.filter((t) => !t.characterId).forEach((t, i) => { const k = "ABCD"[i] as Key; mon[k] = { id: t.id, name: t.name }; });
  // Discord webhook pointed at a local listener (set straight in the database; the validation is for the settings form)
  const { default: Database } = await import("better-sqlite3");
  const db = new Database(path.join(dataDir, "grumbling-gnoll.db"));
  db.prepare("UPDATE campaigns SET discord_webhook = ? WHERE id = ?").run(`http://localhost:${HOOK_PORT}/hook`, campaignId);
  db.close();
});
after(() => { D?.s.close(); S?.s.close(); server.kill(); hook.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });

test("a dead monster in the middle of the list is skipped; the round does not change", async () => {
  await setup();
  await kill("C");
  assert.deepEqual([(await next()).turn, (await next()).turn], [1, 2]);
  const st = await next();
  assert.equal(st.turn, 4); assert.equal(st.round, 1); // C (index 3) passed over; Bard has no token and is never skipped
  assert.equal(st.entries.length, 6); // it stays in the list
});

test("several dead monsters in a row are all skipped", async () => {
  await setup();
  await kill("B"); await kill("C");
  assert.equal((await next()).turn, 1);
  const st = await next();
  assert.equal(st.turn, 4); assert.equal(st.round, 1);
});

test("wrapping past skipped entries at the end of the list is one new round, exactly once", async () => {
  await setup();
  await kill("A"); await kill("D"); // the first and the last entries are both dead
  assert.equal((await next()).turn, 1); // A (turn 0) is passed over only when moving on
  await next(); await next();
  let st = await next();
  assert.equal(st.turn, 4); assert.equal(st.round, 1);
  st = await next(); // D skipped, wrap, A skipped, Mirabel
  assert.equal(st.turn, 1); assert.equal(st.round, 2);
  st = await next();
  assert.equal(st.turn, 2); assert.equal(st.round, 2);
});

test("a player character at 0 HP is never skipped (death saves), nor is a monster a player controls, nor a manual entry", async () => {
  await setup();
  await kill("A"); await kill("B");
  await D.ask("combat:apply", { targets: [{ tokenId: samTok, amount: 50 }] }); // 44 max HP: down, not killed outright
  assert.equal(D.last("map").tokens.find((t: any) => t.id === samTok).hp, 0);
  let st = await next();
  assert.equal(st.turn, 1); // Mirabel at 0 HP gets her turn
  await pause(150);
  assert.ok(texts(D).some((t) => /Mirabel is at 0 HP: roll a death saving throw/.test(t)));
  assert.equal((await next()).turn, 3); // B (dead monster) skipped
  // a dead monster handed to a player stays in rotation
  D.s.emit("token:update", { id: mon.D.id, controlledBy: samId });
  await kill("D");
  await pause(200);
  st = await next(); assert.equal(st.turn, 4);
  st = await next(); assert.equal(st.turn, 5); assert.equal(st.round, 1);
  st = await next(); assert.equal(st.turn, 1); assert.equal(st.round, 2); // A (dead, turn 0) skipped
  D.s.emit("token:update", { id: mon.D.id, controlledBy: null });
});

test("healing a dead monster puts it back in the rotation (next and previous)", async () => {
  await setup();
  await kill("B"); await kill("C");
  assert.equal((await next()).turn, 1);
  assert.equal((await next()).turn, 4);
  await heal("B");
  let st = await prev();
  assert.equal(st.turn, 2); // C (3) is skipped, B is back
  st = await next(); assert.equal(st.turn, 4);
  await heal("C");
  st = await prev(); assert.equal(st.turn, 3);
  assert.equal((await next()).turn, 4);
});

test("previous turn skips dead monsters, never goes below round 1 or the first place, and crosses rounds correctly", async () => {
  await setup();
  await kill("B"); await kill("C");
  await next(); await next(); // turn 4
  let st = await prev(); assert.equal(st.turn, 1); assert.equal(st.round, 1);
  st = await prev(); assert.equal(st.turn, 0); assert.equal(st.round, 1);
  st = await prev(); assert.equal(st.turn, 0); assert.equal(st.round, 1); // can't go before the start
  // from round 2, going back lands on a standing creature in round 1
  await setup();
  await kill("A"); await kill("D");
  for (let i = 0; i < 5; i++) await next(); // 1,2,3,4 then wrap to 1 in round 2
  st = D.last("initiative"); assert.equal(st.turn, 1); assert.equal(st.round, 2);
  st = await prev(); assert.equal(st.turn, 4); assert.equal(st.round, 1); // A (0) dead, D (5) dead, so Bard of round 1
  // nobody earlier is standing: stay put instead of landing on a dead monster
  await setup();
  await kill("A");
  await next(); // Mirabel
  st = await prev(); assert.equal(st.turn, 1); assert.equal(st.round, 1);
});

test("when every creature in the list is down it does not hang or spin: one plain step each time", async () => {
  await step("clear");
  await step("add", { name: mon.A.name, init: 10, tokenId: mon.A.id });
  await step("add", { name: mon.B.name, init: 5, tokenId: mon.B.id });
  await kill("A"); await kill("B"); await kill("C"); await kill("D");
  let st = await next(); assert.equal(st.turn, 1); assert.equal(st.round, 1);
  st = await next(); assert.equal(st.turn, 0); assert.equal(st.round, 2);
  st = await next(); assert.equal(st.turn, 1); assert.equal(st.round, 2);
  st = await prev(); assert.equal(st.turn, 1); // nothing standing earlier: stays
  // a single dead monster alone
  await step("clear");
  await step("add", { name: mon.A.name, init: 10, tokenId: mon.A.id });
  st = await next(); assert.equal(st.turn, 0); assert.equal(st.round, 2);
  // only a manual entry plus dead monsters: the manual entry always gets the turn
  await step("clear");
  await step("add", { name: mon.A.name, init: 10, tokenId: mon.A.id });
  await step("add", { name: "Bard", init: 5 });
  st = await next(); assert.equal(st.turn, 1);
  st = await next(); assert.equal(st.turn, 1); assert.equal(st.round, 2);
});

test("effect reminders land on the right creatures: end of the previous turn, start of the new one, nothing for skipped ones", async () => {
  await setup();
  await kill("C");
  await next(); // Mirabel (turn 1)
  await D.ask("combat:condition", { tokenId: mon.B.id, name: "Frightened", ends: { kind: "end" } }); // end of B's turn
  await D.ask("combat:condition", { tokenId: mon.C.id, name: "Poisoned", ends: { kind: "start" } }); // C is dead and skipped
  await D.ask("combat:condition", { tokenId: mon.D.id, name: "Prone", ends: { kind: "start" } }); // start of D's turn
  const before = texts(D).length;
  await next(); // B: nothing yet
  await pause(200);
  assert.equal(texts(D).slice(before).some((t) => /⏰/.test(t)), false);
  let st = await next(); // B ends, C skipped, Bard
  assert.equal(st.turn, 4);
  await pause(250);
  assert.ok(texts(D).some((t) => t.includes(`End of ${mon.B.name}'s turn: Frightened`)));
  assert.equal(texts(D).some((t) => t.includes(`Start of ${mon.C.name}'s turn`)), false);
  assert.equal(texts(D).some((t) => t.includes(`Start of ${mon.D.name}'s turn`)), false);
  st = await next(); // D starts
  assert.equal(st.turn, 5);
  await pause(250);
  assert.ok(texts(D).some((t) => t.includes(`Start of ${mon.D.name}'s turn: Prone`)));
  // a skipped creature's reminder waits until it is back in play, then fires at its start
  await heal("C");
  await next(); await next(); await next(); // wrap to A (round 2), Mirabel, B
  await next(); // C is alive again: its turn starts
  await pause(250);
  assert.ok(texts(D).some((t) => t.includes(`Start of ${mon.C.name}'s turn: Poisoned`)));
  // monster reminders are whispers: players never see them
  assert.equal(texts(S).some((t) => /⏰/.test(t)), false);
});

test("Discord announces the creature whose turn it really is, flags new rounds, and keeps hidden creatures unnamed", async () => {
  await setup();
  await kill("B"); await kill("D");
  hookBodies.length = 0;
  const said = async (n: number) => { await waitFor(() => hookBodies.length >= n); return String(hookBodies[n - 1].content); };
  await next(); // Mirabel
  assert.match(await said(1), /It's \*\*Mirabel\*\*'s turn/);
  assert.doesNotMatch(await said(1), /Round/);
  await next(); // B skipped: C
  const c = await said(2);
  assert.ok(c.includes(`**${mon.C.name}**`)); assert.ok(!c.includes(mon.B.name)); assert.doesNotMatch(c, /Round/);
  await next(); await next(); // Bard, then D skipped, wrap, A
  const bard = await said(3); assert.match(bard, /Bard/);
  const wrap = await said(4);
  assert.match(wrap, /Round 2/); assert.ok(wrap.includes(`**${mon.A.name}**`)); assert.ok(!wrap.includes(mon.D.name));
  await next(); // Mirabel again in round 2: no round header
  assert.doesNotMatch(await said(5), /Round/);
  // a hidden creature's turn is never named
  const st = D.last("initiative");
  const hiddenEntry = st.entries.find((e: any) => e.name === mon.C.name);
  await step("set", { id: hiddenEntry.id, hidden: true });
  await next(); // B skipped, C hidden
  const hid = await said(6);
  assert.ok(!hid.includes(mon.C.name)); assert.match(hid, /creatures are acting/);
});

test("players get the turn order without any monster HP, and dead monsters still show in the list", async () => {
  await setup();
  await kill("B");
  await pause(200);
  const list = S.last("initiative");
  assert.equal(list.entries.length, 6);
  assert.ok(list.entries.some((e: any) => e.name === mon.B.name));
  const json = JSON.stringify(list);
  assert.equal(/"hp"|"maxHp"|health|HP/.test(json), false);
  // the map players get shows the dead monster only as "down", with no numbers
  const g = S.last("map").tokens.find((t: any) => t.id === mon.B.id);
  assert.equal(g.hp, 0); assert.equal(g.maxHp, null);
  const alive = S.last("map").tokens.find((t: any) => t.id === mon.A.id);
  assert.equal(alive.hp, null);
});
