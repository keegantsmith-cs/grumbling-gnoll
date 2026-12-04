// Ambience, handouts, the DM dashboard and loot: what works, and the basic rules about who may do or see what.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { io as ioClient, type Socket } from "socket.io-client";
import { freePort } from "./port.ts";

const PORT = freePort();
const ORIGIN = `http://localhost:${PORT}`;
const B = `${ORIGIN}/api`;
const sockets: Socket[] = [];
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "gnoll-extras-"));
let server: ChildProcess;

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
  put = (u: string, b: unknown) => this.call("PUT", u, b);
  patch = (u: string, b: unknown) => this.call("PATCH", u, b);
  delete = (u: string) => this.call("DELETE", u);
  async raw(url: string) { return fetch(ORIGIN + url, { headers: { cookie: this.cookie } }); }
  /** Join the live table and collect everything it sends. */
  async listen(campaignId: number) {
    const s: Socket = ioClient(ORIGIN, { extraHeaders: { cookie: this.cookie }, transports: ["websocket"] });
    sockets.push(s);
    const got: { event: string; payload: any }[] = [];
    s.onAny((event, payload) => got.push({ event, payload }));
    await new Promise<void>((res) => s.on("connect", () => res()));
    s.emit("join", campaignId);
    await new Promise((r) => setTimeout(r, 300));
    return { s, got, of: (e: string) => got.filter((g) => g.event === e).map((g) => g.payload) };
  }
}

const dm = new Client(), sam = new Client(), jo = new Client(), outsider = new Client();
let cid = 0, samChar = 0, joChar = 0, samUser = 0, joUser = 0;
const has = (x: unknown, s: string) => JSON.stringify(x ?? null).includes(s);
const audioFile = (name = "tavern.mp3", type = "audio/mpeg") => { const f = new FormData(); f.append("file", new Blob([Buffer.from("ID3 not really music")], { type }), name); return f; };
const pngFile = () => { const f = new FormData(); f.append("file", new Blob([Buffer.from("89504e470d0a1a0a", "hex")], { type: "image/png" }), "map.png"); return f; };

before(async () => {
  server = spawn(process.execPath, ["--import", "tsx", "server/index.ts"], { env: { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, ANTHROPIC_API_KEY: "" }, stdio: "ignore" });
  for (let i = 0; i < 50; i++) { try { await fetch(`${B}/status`); break; } catch { await new Promise((r) => setTimeout(r, 200)); } }
  await dm.post("/register", { username: "keegan", password: "password1" });
  cid = (await dm.post("/campaigns", { name: "Extras", rulesVersion: "2014" })).data.id;
  const code = (await dm.post("/invites", { uses: 2, campaignId: cid })).data.code;
  await sam.post("/register", { username: "sam", displayName: "Sam", password: "password1", inviteCode: code });
  await jo.post("/register", { username: "joanna", displayName: "Jo", password: "password1", inviteCode: code });
  const outsiderCode = (await dm.post("/invites", { uses: 1 })).data.code;
  await outsider.post("/register", { username: "eve", displayName: "Eve", password: "password1", inviteCode: outsiderCode });
  samChar = (await sam.post("/characters", { campaignId: cid, data: { name: "Mirabel" } })).data.id;
  joChar = (await jo.post("/characters", { campaignId: cid, data: { name: "Bram" } })).data.id;
  for (const a of (await dm.get(`/campaigns/${cid}/approvals`)).data) await dm.post(`/changes/${a.id}/approve`, {});
  const members = (await dm.get(`/campaigns/${cid}`)).data.members as { id: number; username: string }[];
  samUser = members.find((m) => m.username === "sam")!.id;
  joUser = members.find((m) => m.username === "joanna")!.id;
});
after(() => { sockets.forEach((x) => x.close()); server.kill(); fs.rmSync(dataDir, { recursive: true, force: true }); });

// ---------------- ambience ----------------
test("ambience: the DM uploads and plays a scene, everyone hears it, nobody but the DM sees the library", async () => {
  const up = await dm.post(`/campaigns/${cid}/ambience/tracks`, (() => { const f = audioFile("Secret Dragon Lair.mp3"); f.append("scene", "tavern"); f.append("name", "Dragon reveal"); return f; })());
  assert.equal(up.status, 200);
  const sfx = await dm.post(`/campaigns/${cid}/ambience/tracks`, (() => { const f = audioFile("door.ogg", "audio/ogg"); f.append("kind", "sfx"); f.append("name", "Door slam"); return f; })());
  assert.equal(sfx.status, 200);
  const lib = await dm.get(`/campaigns/${cid}/ambience`);
  assert.equal(lib.data.tracks.length, 2);
  assert.match(lib.data.tracks[0].url, /^\/uploads\/[0-9a-f]{24}\.(mp3|ogg)$/, "the server picks the file name");

  const ear = await sam.listen(cid);
  const boss = await dm.listen(cid);
  assert.equal((await sam.post(`/campaigns/${cid}/ambience/play`, { scene: "tavern" })).status, 403, "a player can't start music");
  assert.equal((await dm.post(`/campaigns/${cid}/ambience/play`, { scene: "dungeon" })).status, 404, "a scene with no songs");
  assert.equal((await dm.post(`/campaigns/${cid}/ambience/play`, { scene: "tavern" })).status, 200);
  await new Promise((r) => setTimeout(r, 300));
  const heard = ear.of("ambience").at(-1);
  assert.equal(heard.playing, true);
  assert.equal(heard.scene, "tavern");
  assert.ok(heard.url.startsWith("/uploads/"));
  assert.equal(has(ear.got, "Dragon reveal"), false, "players never get track names");
  assert.equal(has(ear.got, "Secret Dragon Lair"), false);
  assert.ok(boss.of("ambience").at(-1).playing);

  // a player who arrives late is told what's playing and how far in
  const late = await jo.listen(cid);
  assert.equal(late.of("ambience").at(-1).playing, true);
  assert.ok(late.of("ambience").at(-1).elapsedMs >= 0);

  // players get only "what's playing", never the library
  const asPlayer = await sam.get(`/campaigns/${cid}/ambience`);
  assert.equal(asPlayer.data.tracks, undefined);
  assert.equal(has(asPlayer.data, "Dragon reveal"), false);

  // sound effects reach everyone once, but a player can't fire one
  const effect = lib.data.tracks.find((t: any) => t.kind === "sfx");
  assert.equal((await sam.post(`/campaigns/${cid}/ambience/sfx`, { trackId: effect.id })).status, 403);
  assert.equal((await dm.post(`/campaigns/${cid}/ambience/sfx`, { trackId: effect.id })).status, 200);
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(ear.of("sfx").length, 1);

  assert.equal((await dm.post(`/campaigns/${cid}/ambience/stop`)).status, 200);
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(ear.of("ambience").at(-1).playing, false);
  for (const x of [ear, boss, late]) x.s.close();
});

test("ambience: the DM chooses what happens when a song ends (repeat, the scene's other songs, or once)", async () => {
  const add = (n: string) => dm.post(`/campaigns/${cid}/ambience/tracks`, (() => { const f = audioFile(`${n}.mp3`); f.append("scene", "battle"); f.append("name", n); return f; })());
  const a = (await add("Clash")).data.id, b = (await add("Drums")).data.id;
  assert.equal((await dm.get(`/campaigns/${cid}/ambience`)).data.now.mode, "repeat", "songs repeat unless the DM says otherwise");
  assert.equal((await sam.patch(`/campaigns/${cid}/ambience/mode`, { mode: "once" })).status, 403, "a player can't change it");
  assert.equal((await dm.patch(`/campaigns/${cid}/ambience/mode`, { mode: "shuffle-forever" })).status, 400);

  const ear = await sam.listen(cid);
  assert.equal((await dm.patch(`/campaigns/${cid}/ambience/mode`, { mode: "scene" })).status, 200);
  assert.equal((await dm.post(`/campaigns/${cid}/ambience/play`, { trackId: a })).status, 200);
  await new Promise((r) => setTimeout(r, 300));
  const first = ear.of("ambience").at(-1);
  assert.equal(first.mode, "scene", "everyone's browser knows not to repeat the song");
  assert.equal(first.trackId, a);

  // a browser saying "it ended" too early (or about an old song) changes nothing
  assert.equal((await sam.post(`/campaigns/${cid}/ambience/ended`, { startedAt: first.startedAt, duration: 180 })).data.advanced, false);
  assert.equal((await sam.post(`/campaigns/${cid}/ambience/ended`, { startedAt: 12345, duration: 1 })).data.advanced, false);
  assert.equal((await outsider.post(`/campaigns/${cid}/ambience/ended`, { startedAt: first.startedAt, duration: 1 })).status, 404, "people outside the campaign can't");

  // pretend the song started 3 minutes ago: now its end really has come, and the other battle song starts for everyone
  const { default: Database } = await import("better-sqlite3");
  const db = new Database(path.join(dataDir, "grumbling-gnoll.db"));
  const earlier = Date.now() - 180_000;
  db.prepare("UPDATE campaigns SET ambience = ? WHERE id = ?").run(JSON.stringify({ trackId: a, scene: "battle", startedAt: earlier }), cid);
  db.close();
  const r1 = await sam.post(`/campaigns/${cid}/ambience/ended`, { startedAt: earlier, duration: 175 });
  assert.equal(r1.data.advanced, true);
  const again = await jo.post(`/campaigns/${cid}/ambience/ended`, { startedAt: earlier, duration: 175 });
  assert.equal(again.data.advanced, false, "the second browser reporting the same ending doesn't skip another song");
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(ear.of("ambience").at(-1).trackId, b);

  // play once: songs aren't advanced
  await dm.patch(`/campaigns/${cid}/ambience/mode`, { mode: "once" });
  await new Promise((r) => setTimeout(r, 300));
  const once = ear.of("ambience").at(-1);
  assert.equal(once.mode, "once");
  assert.equal(once.trackId, b, "changing the setting doesn't restart the song");
  assert.equal((await sam.post(`/campaigns/${cid}/ambience/ended`, { startedAt: once.startedAt, duration: 0 })).data.advanced, false);
  await dm.patch(`/campaigns/${cid}/ambience/mode`, { mode: "repeat" });
  await dm.post(`/campaigns/${cid}/ambience/stop`);
  ear.s.close();
});

test("ambience: only audio files are accepted, and other campaigns' people can't touch it", async () => {
  const bad = new FormData(); bad.append("file", new Blob(["<script>alert(1)</script>"], { type: "text/html" }), "evil.html");
  assert.equal((await dm.post(`/campaigns/${cid}/ambience/tracks`, bad)).status, 400);
  assert.equal((await outsider.get(`/campaigns/${cid}/ambience`)).status, 404);
  assert.equal((await outsider.post(`/campaigns/${cid}/ambience/stop`)).status, 404);
  assert.equal((await sam.post(`/campaigns/${cid}/ambience/tracks`, audioFile())).status, 403);
});

// ---------------- handouts ----------------
test("handouts: shown to chosen players only, saved in their journals, hidden ones stay hidden", async () => {
  const made = await dm.post(`/campaigns/${cid}/handouts`, (() => { const f = new FormData(); f.append("title", "The Baron's letter"); f.append("body", "Meet me at midnight. Tell no one about the **crypt**."); return f; })());
  assert.equal(made.status, 200);
  // an unshown handout is invisible to players and outsiders
  assert.equal((await sam.get(`/campaigns/${cid}/handouts`)).status, 403);
  assert.equal((await outsider.get(`/campaigns/${cid}/handouts`)).status, 404);
  assert.equal(has((await sam.get(`/characters/${samChar}/journal`)).data, "Baron"), false);

  const s = await sam.listen(cid), j = await jo.listen(cid), d = await dm.listen(cid);
  assert.equal((await sam.post(`/campaigns/${cid}/handouts/${made.data.id}/show`, { to: "all" })).status, 403);
  const shown = await dm.post(`/campaigns/${cid}/handouts/${made.data.id}/show`, { to: [samUser] });
  assert.equal(shown.status, 200);
  assert.deepEqual(shown.data.shownTo, ["Sam"]);
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(s.of("handout").length, 1);
  assert.equal(s.of("handout")[0].title, "The Baron's letter");
  assert.equal(s.of("handout")[0].shownTo, undefined, "a player isn't told who else was shown it");
  assert.equal(j.of("handout").length, 0, "Jo was not chosen, so she never receives it");
  assert.equal(has(j.got, "crypt"), false, "nothing about it reaches Jo, not even in chat");
  assert.deepEqual(d.of("handout")[0].shownTo, ["Sam"], "the DM sees who it went to");
  // saved to Sam's journal (private to Sam and the DM), not Jo's
  const sj = (await sam.get(`/characters/${samChar}/journal`)).data.entries;
  assert.equal(sj.length, 1);
  assert.equal(sj[0].visibility, "owner");
  assert.equal(sj[0].kind, "letter");
  assert.equal((await jo.get(`/characters/${samChar}/journal`)).status === 200 && has((await jo.get(`/characters/${samChar}/journal`)).data, "Baron"), false);
  assert.equal(has((await jo.get(`/characters/${joChar}/journal`)).data, "Baron"), false);
  assert.equal((await dm.post(`/campaigns/${cid}/handouts/${made.data.id}/show`, { to: [] })).status, 400, "must pick someone");

  // everyone
  const all = await dm.post(`/campaigns/${cid}/handouts/${made.data.id}/show`, { to: "all" });
  assert.deepEqual(all.data.shownTo.sort(), ["Jo", "Sam"]);
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(j.of("handout").length, 1);
  for (const x of [s, j, d]) x.s.close();
});

test("handouts: a hidden DM journal draft can be revealed, and shows up for the player afterwards", async () => {
  const draft = await dm.post(`/characters/${joChar}/journal`, { kind: "letter", title: "Note from the thieves' guild", body: "We know where you sleep.", visibility: "dm" });
  assert.equal(has((await jo.get(`/characters/${joChar}/journal`)).data, "thieves"), false);
  const list = await dm.get(`/campaigns/${cid}/handouts/drafts`);
  assert.ok(list.data.some((x: any) => x.id === draft.data.id));
  assert.equal((await sam.get(`/campaigns/${cid}/handouts/drafts`)).status, 403);
  const r = await dm.post(`/campaigns/${cid}/handouts/show-journal`, { journalId: draft.data.id, to: [joUser] });
  assert.equal(r.status, 200);
  const entries = (await jo.get(`/characters/${joChar}/journal`)).data.entries.filter((e: any) => e.title.includes("thieves"));
  assert.equal(entries.length, 1, "revealed in place, not duplicated");
  assert.equal(entries[0].visibility, "owner");
  assert.equal(has((await sam.get(`/characters/${samChar}/journal`)).data, "thieves"), false);
});

test("handouts: a picture can be shown, and deleting a journal copy keeps the file the handout still uses", async () => {
  const f = pngFile(); f.append("title", "Map scrap");
  const made = await dm.post(`/campaigns/${cid}/handouts`, f);
  assert.equal(made.status, 200);
  const list = (await dm.get(`/campaigns/${cid}/handouts`)).data;
  const h = list.find((x: any) => x.id === made.data.id);
  assert.equal(h.kind, "picture");
  await dm.post(`/campaigns/${cid}/handouts/${h.id}/show`, { to: [samUser] });
  const entry = (await sam.get(`/characters/${samChar}/journal`)).data.entries.find((e: any) => e.title === "Map scrap");
  assert.equal(entry.fileUrl, h.fileUrl);
  await sam.delete(`/journal/${entry.id}`);
  assert.equal((await dm.raw(h.fileUrl)).status, 200, "the handout's picture is still there");
  const notImg = new FormData(); notImg.append("file", new Blob(["x"], { type: "text/html" }), "a.html");
  assert.equal((await dm.post(`/campaigns/${cid}/handouts`, notImg)).status, 400);
});

// ---------------- dashboard ----------------
test("dashboard: DM only, shows the party and tonight's plan", async () => {
  assert.equal((await sam.get(`/campaigns/${cid}/dashboard`)).status, 403);
  assert.equal((await outsider.get(`/campaigns/${cid}/dashboard`)).status, 404);
  assert.equal((await sam.put(`/campaigns/${cid}/plan`, { plan: "x" })).status, 403);
  assert.equal((await dm.put(`/campaigns/${cid}/plan`, { plan: "Ambush at the bridge, then the Baron's feast." })).status, 200);
  const d = (await dm.get(`/campaigns/${cid}/dashboard`)).data;
  assert.equal(d.plan, "Ambush at the bridge, then the Baron's feast.");
  assert.deepEqual(d.party.map((p: any) => p.name).sort(), ["Bram", "Mirabel"]);
  assert.ok(d.party[0].maxHp > 0);
  assert.ok(Array.isArray(d.journal) && Array.isArray(d.npcs) && Array.isArray(d.encounters.saved));
  assert.ok(d.journal.some((j: any) => j.title.includes("Baron")), "recent journal entries");
  // the plan never reaches the player's view of the campaign
  assert.equal(has((await sam.get(`/campaigns/${cid}`)).data, "Ambush"), false);
});

test("dashboard: journal previews are plain text, with no ** or # marks", async () => {
  const e = await dm.post(`/characters/${samChar}/journal`, { kind: "note", title: "Marked up", body: "# Heading\nWe met **Brother Aldric** and _hid_ the [map](http://x.y).", visibility: "party" });
  assert.equal(e.status, 200, JSON.stringify(e.data));
  const p = (await dm.get(`/campaigns/${cid}/dashboard`)).data.journal.find((j: any) => j.title === "Marked up");
  assert.equal(p.preview, "Heading We met Brother Aldric and hid the map.");
});

// ---------------- loot ----------------
test("loot: coins split evenly, items go where the DM says, sheets update, each player is told privately", async () => {
  const s = await sam.listen(cid), j = await jo.listen(cid);
  assert.equal((await sam.post(`/campaigns/${cid}/loot`, { coins: { gp: 10 }, recipients: [samChar] })).status, 403, "players can't hand out loot");
  const r = await dm.post(`/campaigns/${cid}/loot`, { coins: { gp: 25, sp: 3 }, recipients: [samChar, joChar], items: [{ name: "Potion of Healing", qty: 2, to: samChar }, { name: "Elven cloak", qty: 1, to: joChar }], note: "Goblin hoard" });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const total = r.data.shares.reduce((n: number, x: any) => n + x.coins.gp * 100 + x.coins.sp * 10 + x.coins.cp, 0);
  assert.equal(total, 2530, "all the coins were handed out, none lost");
  const sheet = (await sam.get(`/characters/${samChar}`)).data;
  assert.ok(sheet.data.currency.gp >= 12);
  assert.ok(sheet.data.inventory.some((i: any) => i.name === "Potion of Healing" && i.qty === 2));
  assert.equal(sheet.data.inventory.some((i: any) => i.name === "Elven cloak"), false, "items only go to the chosen character");
  await new Promise((r2) => setTimeout(r2, 300));
  const sChat = JSON.stringify(s.of("chat")), jChat = JSON.stringify(j.of("chat"));
  assert.ok(sChat.includes("Potion of Healing"), "Sam is told about Sam's share");
  assert.equal(sChat.includes("Elven cloak"), false, "…and not about Jo's");
  assert.ok(jChat.includes("Elven cloak"));
  assert.equal(jChat.includes("Potion of Healing"), false);
  s.s.close(); j.s.close();
});

test("loot: the ledger is private to the player and the DM", async () => {
  const mine = await sam.get(`/characters/${samChar}/loot`);
  assert.equal(mine.status, 200);
  assert.ok(mine.data.log.length >= 1);
  assert.equal(has(mine.data, "Elven cloak"), false);
  assert.equal((await jo.get(`/characters/${samChar}/loot`)).status, 404, "another player gets nothing");
  assert.equal((await outsider.get(`/characters/${samChar}/loot`)).status, 404);
  assert.equal((await sam.get(`/campaigns/${cid}/loot`)).status, 403, "the whole ledger is the DM's");
  const all = (await dm.get(`/campaigns/${cid}/loot`)).data;
  assert.ok(has(all, "Elven cloak") && has(all, "Potion of Healing"));
  assert.equal(all.party.length, 2);
  // the DM dashboard shows recent loot too
  assert.ok((await dm.get(`/campaigns/${cid}/dashboard`)).data.loot.length >= 1);
  // other players can't read this loot through the character sheet endpoint either (the sheet itself is the same as before this feature)
  assert.equal((await jo.post(`/characters/${samChar}/spend`, { coins: { gp: 1 } })).status, 404);
});

test("loot: spending makes change, can't go below zero, and is written in the ledger", async () => {
  const before = (await sam.get(`/characters/${samChar}`)).data.data.currency;
  const cost = { gp: 1, cp: 5 };
  const r = await sam.post(`/characters/${samChar}/spend`, { coins: cost, note: "Room at the inn" });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const after2 = (await sam.get(`/characters/${samChar}`)).data.data.currency;
  const cp = (c: any) => c.gp * 100 + c.sp * 10 + c.cp + c.pp * 1000 + c.ep * 50;
  assert.equal(cp(before) - cp(after2), 105);
  const broke = await sam.post(`/characters/${samChar}/spend`, { coins: { pp: 500 } });
  assert.equal(broke.status, 400);
  assert.match(broke.data.error, /Not enough/);
  assert.ok((await sam.get(`/characters/${samChar}/loot`)).data.log.some((l: any) => l.kind === "spend" && l.note === "Room at the inn"));
  assert.equal((await dm.post(`/campaigns/${cid}/loot`, { coins: { gp: 5 }, recipients: [] })).status, 400);
  assert.equal((await dm.post(`/campaigns/${cid}/loot`, { items: [{ name: "Gem" }] })).status, 400, "an item needs an owner");
});

test("loot: treasure given while a sheet waits for approval isn't wiped out when it's approved", async () => {
  const d = (await jo.get(`/characters/${joChar}`)).data;
  await jo.put(`/characters/${joChar}`, { data: { ...d.data, features: "Took a level of bravery" }, note: "small edit" });
  await dm.post(`/campaigns/${cid}/loot`, { coins: { gp: 40 }, recipients: [joChar], note: "Reward" });
  for (const a of (await dm.get(`/campaigns/${cid}/approvals`)).data) await dm.post(`/changes/${a.id}/approve`, {});
  const after2 = (await jo.get(`/characters/${joChar}`)).data.data;
  assert.equal(after2.features, "Took a level of bravery");
  assert.ok(after2.currency.gp >= 40, "the 40 gp survived the approval");
});
