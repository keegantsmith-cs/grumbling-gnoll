// Suspense rolls, break time and the spotlight: who may do what, who hears what, and what the AI is (and isn't) told.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { io as ioClient, type Socket } from "socket.io-client";
import { freePort } from "./port.ts";

const PORT = freePort();
const ORIGIN = `http://localhost:${PORT}`;
const B = `${ORIGIN}/api`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "gnoll-moments-"));
let server: ChildProcess;
const sockets: Socket[] = [];

class Client {
  cookie = "";
  async call(method: string, url: string, body?: unknown) {
    const form = body instanceof FormData;
    const r = await fetch(B + url, { method, headers: { ...(form ? {} : { "content-type": "application/json" }), cookie: this.cookie }, body: body === undefined ? undefined : form ? body : JSON.stringify(body) });
    const sc = r.headers.get("set-cookie");
    if (sc) this.cookie = sc.split(";")[0];
    const text = await r.text();
    let data: any = text;
    try { data = JSON.parse(text); } catch { /* not JSON */ }
    return { status: r.status, data };
  }
  get = (u: string) => this.call("GET", u);
  post = (u: string, b: unknown = {}) => this.call("POST", u, b);
  delete = (u: string) => this.call("DELETE", u);
  async listen(cid: number) {
    const s: Socket = ioClient(ORIGIN, { extraHeaders: { cookie: this.cookie }, transports: ["websocket"] });
    sockets.push(s);
    const got: { event: string; payload: any }[] = [];
    s.onAny((event, payload) => got.push({ event, payload }));
    await new Promise<void>((res) => s.on("connect", () => res()));
    s.emit("join", cid);
    await wait(300);
    return { s, got, of: (e: string) => got.filter((g) => g.event === e).map((g) => g.payload) };
  }
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const has = (x: unknown, s: string) => JSON.stringify(x ?? null).includes(s);

const dm = new Client(), sam = new Client(), jo = new Client(), eve = new Client();
let cid = 0, samChar = 0, joChar = 0, samUser = 0, joUser = 0, db: Database.Database;

before(async () => {
  process.env.DATA_DIR = dataDir;
  process.env.ANTHROPIC_API_KEY ??= "test-key";
  server = spawn(process.execPath, ["--import", "tsx", "server/index.ts"], { env: { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, ANTHROPIC_API_KEY: "" }, stdio: "ignore" });
  for (let i = 0; i < 50; i++) { try { await fetch(`${B}/status`); break; } catch { await wait(200); } }
  await dm.post("/register", { username: "keegan", password: "password1" });
  cid = (await dm.post("/campaigns", { name: "Moments", rulesVersion: "2014" })).data.id;
  const code = (await dm.post("/invites", { uses: 2, campaignId: cid })).data.code;
  await sam.post("/register", { username: "sam", displayName: "Sam", password: "password1", inviteCode: code });
  await jo.post("/register", { username: "joanna", displayName: "Jo", password: "password1", inviteCode: code });
  await eve.post("/register", { username: "eve", displayName: "Eve", password: "password1", inviteCode: (await dm.post("/invites", { uses: 1 })).data.code });
  samChar = (await sam.post("/characters", { campaignId: cid, data: { name: "Mirabel", abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 14, cha: 10 }, skillProficiencies: ["perception"], classes: [{ name: "Cleric", level: 1 }], backstory: "Raised in a lighthouse." } })).data.id;
  joChar = (await jo.post("/characters", { campaignId: cid, data: { name: "Bram" } })).data.id;
  for (const a of (await dm.get(`/campaigns/${cid}/approvals`)).data) await dm.post(`/changes/${a.id}/approve`, {});
  const members = (await dm.get(`/campaigns/${cid}`)).data.members as { id: number; username: string }[];
  samUser = members.find((m) => m.username === "sam")!.id; joUser = members.find((m) => m.username === "joanna")!.id;
  db = new Database(path.join(dataDir, "grumbling-gnoll.db"));
});
after(() => { sockets.forEach((s) => s.close()); db?.close(); server.kill(); fs.rmSync(dataDir, { recursive: true, force: true }); });

// ---------------- suspense ----------------
test("suspense: only the DM calls a roll; everyone sees it waiting; only that hero's player (or the DM) can roll it", async () => {
  const S = await sam.listen(cid), J = await jo.listen(cid);
  assert.equal((await sam.post(`/campaigns/${cid}/suspense`, { characterId: samChar, kind: "skill", key: "perception" })).status, 403);
  assert.equal((await eve.post(`/campaigns/${cid}/suspense`, { characterId: samChar, kind: "skill", key: "perception" })).status, 404);
  assert.equal((await dm.post(`/campaigns/${cid}/suspense`, { characterId: samChar, kind: "skill", key: "basket-weaving" })).status, 400);
  assert.equal((await dm.post(`/campaigns/${cid}/suspense`, { characterId: 99999, kind: "skill", key: "perception" })).status, 404);
  assert.equal((await dm.post(`/campaigns/${cid}/suspense/roll`)).status, 409, "nothing is waiting yet");
  assert.equal((await dm.post(`/campaigns/${cid}/suspense`, { characterId: samChar, kind: "skill", key: "perception" })).status, 200);
  await wait(300);
  for (const w of [S, J]) {
    const st = w.of("suspense").at(-1);
    assert.equal(st.status, "waiting");
    assert.equal(st.hero, "Mirabel");
    assert.equal(st.label, "Perception check");
    assert.equal(st.ownerUserId, samUser);
    assert.equal(has(st, "bonus"), false, "no modifiers or DCs in what players get");
  }
  assert.equal((await jo.post(`/campaigns/${cid}/suspense/roll`)).status, 403, "Jo can't roll Sam's check");
  assert.equal((await eve.post(`/campaigns/${cid}/suspense/roll`)).status, 404);
  // typed real dice must be a real d20 face
  for (const bad of [0, 21, 1.5, "abc"]) assert.equal((await sam.post(`/campaigns/${cid}/suspense/roll`, { typed: bad })).status, 400, `typed ${bad}`);
  const ok = await sam.post(`/campaigns/${cid}/suspense/roll`, { typed: 20 });
  assert.equal(ok.status, 200);
  await wait(300);
  const result = J.of("suspense").at(-1);
  assert.equal(result.status, "rolled");
  assert.equal(result.crit, "success");
  assert.equal(result.natural, 20);
  assert.equal(result.total, 20 + 4, "wisdom 14 (+2) and proficiency (+2) come from the sheet, on the server");
  // posted as a public roll everyone can read
  const chat = J.of("chat").filter((c: any) => c.kind === "roll").at(-1);
  assert.equal(chat.body.label, "Mirabel: Perception check");
  assert.equal(chat.whisperTo, null);
  assert.equal((await sam.post(`/campaigns/${cid}/suspense/roll`, { typed: 5 })).status, 409, "can't roll it twice");
  // someone arriving just after still sees the result; the DM can cancel
  const late = await eve.listen(cid);
  assert.equal(late.of("suspense").length, 0, "an outsider can't join the table");
  assert.equal((await dm.delete(`/campaigns/${cid}/suspense`)).status, 200);
  await wait(300);
  assert.equal(S.of("suspense").at(-1), null);
});

test("suspense: a server roll uses the sheet's bonus, advantage rolls two dice, and the DM can roll for a hero", async () => {
  await dm.post(`/campaigns/${cid}/suspense`, { characterId: samChar, kind: "save", key: "wis", mode: "adv" });
  const J = await jo.listen(cid);
  assert.equal(J.of("suspense").at(-1).mode, "adv", "a late joiner is told what's waiting");
  assert.equal((await dm.post(`/campaigns/${cid}/suspense/roll`)).status, 200, "the DM can roll for the hero");
  await wait(300);
  const roll = J.of("chat").filter((c: any) => c.kind === "roll").at(-1);
  assert.match(roll.body.label, /Wisdom save \(advantage\)/);
  assert.equal(roll.body.dice.filter((d: any) => d.sides === 20).length, 2);
  const natural = roll.body.dice.find((d: any) => d.kept).value;
  assert.equal(roll.body.total, natural + 2, "a Wisdom save, not proficient: +2");
});

// ---------------- break ----------------
test("break time: DM only, everyone sees the countdown, late joiners too, and the DM can extend or end it", async () => {
  const S = await sam.listen(cid);
  assert.equal((await sam.post(`/campaigns/${cid}/break`, { minutes: 5 })).status, 403);
  assert.equal((await eve.post(`/campaigns/${cid}/break`, { minutes: 5 })).status, 404);
  const r = await dm.post(`/campaigns/${cid}/break`, { minutes: 500, message: "Back at the top of the hour" });
  assert.equal(r.data.minutes, 60, "capped at an hour");
  await dm.post(`/campaigns/${cid}/break`, { minutes: 10, message: "Snacks!" });
  await wait(300);
  const b = S.of("break").at(-1);
  assert.ok(Math.abs(b.until - Date.now() - 10 * 60_000) < 5000);
  assert.equal(b.message, "Snacks!");
  assert.ok(Math.abs(b.serverNow - Date.now()) < 5000);
  assert.match(JSON.stringify(S.of("chat").at(-1)), /Break time! Back in 10 minutes/);
  const late = await jo.listen(cid);
  assert.ok(late.of("break").at(-1).until > Date.now(), "a late joiner sees the countdown");
  assert.equal((await sam.post(`/campaigns/${cid}/break/extend`, { minutes: 5 })).status, 403);
  await dm.post(`/campaigns/${cid}/break/extend`, { minutes: 5 });
  await wait(300);
  assert.ok(S.of("break").at(-1).until - Date.now() > 14 * 60_000 - 5000);
  assert.equal((await sam.delete(`/campaigns/${cid}/break`)).status, 403);
  await dm.delete(`/campaigns/${cid}/break`);
  await wait(300);
  assert.equal(S.of("break").at(-1), null);
  assert.match(JSON.stringify(S.of("chat").at(-1)), /Break's over/);
  assert.equal((await dm.post(`/campaigns/${cid}/break/extend`, {})).status, 409);
});

test("break time can switch the music to a calm tavern scene", async () => {
  const f = new FormData(); f.append("file", new Blob([Buffer.from("ID3 x")], { type: "audio/mpeg" }), "t.mp3"); f.append("scene", "tavern"); f.append("name", "Fire");
  await dm.post(`/campaigns/${cid}/ambience/tracks`, f);
  const S = await sam.listen(cid);
  const r = await dm.post(`/campaigns/${cid}/break`, { minutes: 5, music: true });
  assert.equal(r.data.music, true);
  await wait(300);
  assert.equal(S.of("ambience").at(-1).scene, "tavern");
  await dm.delete(`/campaigns/${cid}/break`);
});

// ---------------- spotlight ----------------
test("spotlight: DM only; the quietest online player comes first; options never use the DM's notes or unrevealed markers", async () => {
  assert.equal((await sam.get(`/campaigns/${cid}/spotlight`)).status, 403);
  assert.equal((await eve.get(`/campaigns/${cid}/spotlight`)).status, 404);
  // Sam has been chatting; Jo has said nothing
  for (let i = 0; i < 3; i++) db.prepare("INSERT INTO chat (campaign_id, user_id, kind, body) VALUES (?,?,?,?)").run(cid, samUser, "text", JSON.stringify({ text: "I look around" }));
  const S = await sam.listen(cid), J = await jo.listen(cid);
  // an uploaded map with described areas and two markers: one revealed, one secret
  const map = (await dm.post(`/campaigns/${cid}/maps/generate`, { kind: "dungeon", cols: 20, rows: 15, seed: 3 })).data;
  const mapId = map.id;
  db.prepare("UPDATE maps SET generated = NULL, width = 1000, height = 800, enrichment = ?, pois = ? WHERE id = ?").run(
    JSON.stringify({ areas: [{ label: "B", name: "The Cellar", x_pct: 20, y_pct: 20, read_aloud: "Damp stone.", sensory: "Smells of mould.", dm_notes: "SECRET: the cask hides a trapdoor" }] }),
    JSON.stringify([{ id: 1, kind: "feature", title: "Old Fountain", note: "plain", x: 200, y: 180, revealed: true }, { id: 2, kind: "secret", title: "Hidden Lever", note: "SECRET: opens the vault", x: 230, y: 190, revealed: false }]), mapId);
  await dm.post(`/campaigns/${cid}/active-map`, { mapId });
  const D = await dm.listen(cid);
  D.s.emit("token:add", { name: "Mirabel", x: 210, y: 170, characterId: samChar, hp: 8, maxHp: 8 });
  D.s.emit("token:add", { name: "Bram", x: 900, y: 700, characterId: joChar, hp: 8, maxHp: 8 });
  await wait(600);
  const { players } = (await dm.get(`/campaigns/${cid}/spotlight`)).data;
  assert.equal(players[0].name, "Bram", "nothing said all evening: first");
  assert.equal(players[0].quietMinutes, null);
  assert.equal(players[1].name, "Mirabel");
  assert.equal(players[1].messages, 3);
  const mir = players[1];
  assert.match(mir.area.name, /The Cellar/);
  assert.equal(mir.area.nearby.length, 2, "the DM sees both markers");
  assert.match(mir.area.dmNotes, /trapdoor/, "the DM sees the area's notes");
  // what could be sent to a player is built from public facts only
  const sendable = JSON.stringify(mir.options);
  assert.match(sendable, /Old Fountain/);
  for (const secret of ["Hidden Lever", "SECRET", "trapdoor", "vault", "Cellar", "mould"]) assert.equal(sendable.includes(secret), false, `option text contained "${secret}"`);
  assert.ok(mir.options.some((o: any) => o.kind === "roll" && o.skill === "perception"), "her best skill is offered as a roll");
  assert.equal(players[0].area.source === "map", true, "far from any described area: just the map");
  // players hear nothing of this
  assert.equal(has(S.got, "Cellar") || has(J.got, "Cellar") || has(S.got, "Hidden Lever"), false);
});

test("spotlight: a generated map names the room the hero stands in", async () => {
  const map = (await dm.post(`/campaigns/${cid}/maps/generate`, { kind: "dungeon", cols: 24, rows: 18, seed: 11 })).data;
  const gen = JSON.parse((db.prepare("SELECT generated, grid_size FROM maps WHERE id = ?").get(map.id) as any).generated);
  const grid = (db.prepare("SELECT grid_size FROM maps WHERE id = ?").get(map.id) as any).grid_size || 70;
  const room = gen.rooms[0];
  await dm.post(`/campaigns/${cid}/active-map`, { mapId: map.id });
  const D = await dm.listen(cid);
  D.s.emit("token:add", { name: "Mirabel", x: (room.x + room.w / 2) * grid, y: (room.y + room.h / 2) * grid, characterId: samChar, hp: 8, maxHp: 8 });
  await wait(500);
  const mir = (await dm.get(`/campaigns/${cid}/spotlight`)).data.players.find((p: any) => p.name === "Mirabel");
  assert.match(mir.area.name, new RegExp(`room ${room.label}`));
});

test("spotlight: sending is the DM's choice; a whisper reaches only that player, a table line reaches everyone", async () => {
  const S = await sam.listen(cid), J = await jo.listen(cid);
  assert.equal((await sam.post(`/campaigns/${cid}/spotlight/send`, { characterId: samChar, text: "x" })).status, 403);
  assert.equal((await dm.post(`/campaigns/${cid}/spotlight/send`, { characterId: samChar, text: "  " })).status, 400);
  assert.equal((await dm.post(`/campaigns/${cid}/spotlight/send`, { characterId: 99999, text: "x" })).status, 404);
  await dm.post(`/campaigns/${cid}/spotlight/send`, { characterId: samChar, text: "Mirabel, the lamp flickers. What do you do?" });
  await dm.post(`/campaigns/${cid}/spotlight/send`, { characterId: joChar, text: "Bram, the table turns to you.", to: "table" });
  await wait(400);
  assert.ok(has(S.got, "the lamp flickers"));
  assert.equal(has(J.got, "the lamp flickers"), false, "Jo never sees Sam's whisper");
  assert.ok(has(J.got, "the table turns to you"));
});

test("spotlight AI idea: the DM-only facts go to the AI for the DM, and nothing from it is sent to players", async () => {
  const ai = await import("../server/ai.ts");
  const { ideaFacts } = await import("../server/spotlight.ts");
  const calls: any[] = [];
  ai.setAIClientForTests({ beta: { messages: { parse: async (req: any) => { calls.push(req); return { stop_reason: "end_turn", model: "claude-sonnet-5-5", usage: { input_tokens: 400, output_tokens: 120 }, parsed_output: { roll: { skill: "Perception", reason: "It fits." }, moment: "A lamp flickers.", hook: "Like the lighthouse." }, content: [] }; } } } });
  try {
    const { facts, name } = ideaFacts(cid, samChar);
    assert.equal(name, "Mirabel");
    assert.match(facts, /Raised in a lighthouse/, "the DM's idea may use the hero's backstory");
    const idea = await ai.spotlightIdea(cid, 1, facts);
    assert.equal(idea.roll.skill, "Perception");
    assert.equal(calls.length, 1);
    assert.ok(calls[0].max_tokens <= 800);
    const cost = db.prepare("SELECT cost_usd FROM ai_history WHERE kind = 'spotlight'").all() as any[];
    assert.equal(cost.length, 1);
    assert.ok(cost[0].cost_usd > 0 && cost[0].cost_usd < 0.01);
  } finally { ai.setAIClientForTests(null); }
  // players can't ask for it, and without a key the DM gets a friendly message
  assert.equal((await sam.post(`/campaigns/${cid}/spotlight/idea`, { characterId: samChar })).status, 403);
  assert.equal((await dm.post(`/campaigns/${cid}/spotlight/idea`, { characterId: samChar })).status, 400);
});
