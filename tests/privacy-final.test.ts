// Final privacy pass over the newest features: suspense rolls, break time, the spotlight, toasts, history, portraits,
// the Bard's facts, handouts, ambience, sockets, and a few general safety checks. Everything here is a real request to a real server.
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
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "gnoll-final-"));
let server: ChildProcess;
const sockets: Socket[] = [];
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const has = (x: unknown, s: string) => JSON.stringify(x ?? null).includes(s);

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
const dm = new Client(), sam = new Client(), jo = new Client(), eve = new Client(), zed = new Client(), mel = new Client();
let cid = 0, cid2 = 0, samChar = 0, joChar = 0, melChar = 0, melUser = 0;

before(async () => {
  server = spawn(process.execPath, ["--import", "tsx", "server/index.ts"], { env: { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, ANTHROPIC_API_KEY: "" }, stdio: "ignore" });
  for (let i = 0; i < 50; i++) { try { await fetch(`${B}/status`); break; } catch { await wait(200); } }
  await dm.post("/register", { username: "keegan", password: "password1" });
  cid = (await dm.post("/campaigns", { name: "Final", rulesVersion: "2014" })).data.id;
  const code = (await dm.post("/invites", { uses: 2, campaignId: cid })).data.code;
  await sam.post("/register", { username: "sam", displayName: "Sam", password: "password1", inviteCode: code });
  await jo.post("/register", { username: "joanna", displayName: "Jo", password: "password1", inviteCode: code });
  await eve.post("/register", { username: "eve", displayName: "Eve", password: "password1", inviteCode: (await dm.post("/invites", { uses: 1 })).data.code });
  // a second campaign with its own DM and player
  await zed.post("/register", { username: "zed", password: "password1", inviteCode: (await dm.post("/invites", { uses: 1 })).data.code });
  { const adb = new (await import("better-sqlite3")).default(path.join(dataDir, "grumbling-gnoll.db")); adb.prepare("UPDATE users SET is_admin = 1 WHERE username = ?").run("zed"); adb.close(); } // only admins start campaigns
  cid2 = (await zed.post("/campaigns", { name: "Elsewhere", rulesVersion: "2014" })).data.id;
  await mel.post("/register", { username: "mel", displayName: "Mel", password: "password1", inviteCode: (await dm.post("/invites", { uses: 1 })).data.code });
  samChar = (await sam.post("/characters", { campaignId: cid, data: { name: "Mirabel", classes: [{ name: "Rogue", level: 3 }] } })).data.id;
  joChar = (await jo.post("/characters", { campaignId: cid, data: { name: "Bram" } })).data.id;
  await zed.post(`/campaigns/${cid2}/members`, { username: "mel" });
  melChar = (await mel.post("/characters", { campaignId: cid2, data: { name: "Melody" } })).data.id;
  for (const a of (await dm.get(`/campaigns/${cid}/approvals`)).data) await dm.post(`/changes/${a.id}/approve`, {});
  for (const a of (await zed.get(`/campaigns/${cid2}/approvals`)).data) await zed.post(`/changes/${a.id}/approve`, {});
  melUser = ((await zed.get(`/campaigns/${cid2}`)).data.members as { id: number; username: string }[]).find((m) => m.username === "mel")!.id;
});
after(() => { sockets.forEach((s) => s.close()); server.kill(); fs.rmSync(dataDir, { recursive: true, force: true }); });

test("suspense rolls: nobody sees a DC, only the called hero's player (or the DM) can roll, and the result is an ordinary public roll", async () => {
  const S = await sam.listen(cid), J = await jo.listen(cid), D = await dm.listen(cid);
  assert.equal((await sam.post(`/campaigns/${cid}/suspense`, { characterId: samChar, kind: "skill", key: "stealth" })).status, 403);
  assert.equal((await eve.post(`/campaigns/${cid}/suspense`, { characterId: samChar, kind: "skill", key: "stealth" })).status, 404);
  assert.equal((await dm.post(`/campaigns/${cid}/suspense`, { characterId: melChar, kind: "skill", key: "stealth" })).status, 404, "a hero from another campaign can't be called");
  assert.equal((await dm.post(`/campaigns/${cid}/suspense`, { characterId: samChar, kind: "skill", key: "nonsense" })).status, 400);
  assert.equal((await dm.post(`/campaigns/${cid}/suspense`, { characterId: samChar, kind: "skill", key: "stealth", dc: 17, secretDC: 17, DC: 17 })).status, 200);
  await wait(300);
  for (const w of [S, J]) {
    const st = w.of("suspense").at(-1);
    assert.equal(st.hero, "Mirabel");
    assert.equal(st.status, "waiting");
    assert.equal(has(w.got, "secretDC") || has(w.got, "\"DC\""), false, "the DC is never sent");
    assert.equal(has(w.got, "\"dc\""), false);
  }
  // someone joining late gets the same thing, still no DC
  const late = await jo.listen(cid);
  assert.equal(late.of("suspense").at(-1).hero, "Mirabel");
  assert.equal(has(late.got, "\"dc\""), false);
  assert.equal((await eve.post(`/campaigns/${cid}/suspense/roll`)).status, 404);
  assert.equal((await jo.post(`/campaigns/${cid}/suspense/roll`)).status, 403, "another player can't roll for Mirabel");
  assert.equal((await sam.post(`/campaigns/${cid}/suspense/roll`, { typed: 21 })).status, 400);
  assert.equal((await sam.post(`/campaigns/${cid}/suspense/roll`, { typed: 0 })).status, 400);
  assert.equal((await sam.post(`/campaigns/${cid}/suspense/roll`, { typed: 14 })).status, 200);
  await wait(300);
  const roll = J.of("chat").filter((m) => m.kind === "roll").at(-1);
  assert.ok(roll && roll.whisperTo == null, "posted for everyone, not whispered");
  assert.match(roll.body.label, /Mirabel: Stealth check/);
  assert.equal(has(roll, "DC"), false);
  assert.equal((await sam.post(`/campaigns/${cid}/suspense/roll`)).status, 409, "it can only be rolled once");
  // the DM can roll for them; only the DM and players of this campaign can ask
  await dm.post(`/campaigns/${cid}/suspense`, { characterId: samChar, kind: "save", key: "dex", mode: "adv" });
  assert.equal((await dm.post(`/campaigns/${cid}/suspense/roll`)).status, 200);
  assert.equal((await sam.delete(`/campaigns/${cid}/suspense`)).status, 403);
  assert.equal((await dm.delete(`/campaigns/${cid}/suspense`)).status, 200);
  void D;
});

test("break time: only the DM starts, extends or ends it; outsiders get nothing", async () => {
  for (const [m, u] of [["post", "break"], ["post", "break/extend"], ["delete", "break"]] as const) {
    assert.equal((await (sam as any)[m](`/campaigns/${cid}/${u}`, {})).status, 403, `${m} ${u} as a player`);
    assert.equal((await (eve as any)[m](`/campaigns/${cid}/${u}`, {})).status, 404, `${m} ${u} as a stranger`);
    assert.equal((await (zed as any)[m](`/campaigns/${cid}/${u}`, {})).status, 404, `${m} ${u} as another campaign's DM`);
  }
  assert.equal((await dm.post(`/campaigns/${cid}/break`, { minutes: 999, message: "x".repeat(500) })).data.minutes, 60);
  assert.equal((await dm.delete(`/campaigns/${cid}/break`)).status, 200);
});

test("the spotlight is the DM's: players and strangers get nothing, and ready-made prompts never use hidden markers, notes, enrichment or the DM key", async () => {
  assert.equal((await sam.get(`/campaigns/${cid}/spotlight`)).status, 403);
  assert.equal((await eve.get(`/campaigns/${cid}/spotlight`)).status, 404);
  assert.equal((await zed.get(`/campaigns/${cid}/spotlight`)).status, 404);
  assert.equal((await sam.post(`/campaigns/${cid}/spotlight/idea`, { characterId: samChar })).status, 403);
  assert.equal((await sam.post(`/campaigns/${cid}/spotlight/send`, { characterId: samChar, text: "hi" })).status, 403);
  // a map with a hidden marker standing right next to Mirabel, and DM-only notes everywhere
  const mapId = (await dm.post(`/campaigns/${cid}/maps/generate`, { name: "Crypt" })).data.id;
  await dm.patch(`/maps/${mapId}`, { dmKey: "DMKEYSECRET the lich is behind the east door" });
  await dm.post(`/campaigns/${cid}/active-map`, { mapId });
  const D = await dm.listen(cid), S = await sam.listen(cid);
  D.s.emit("token:add", { characterId: samChar, x: 500, y: 500, name: "Mirabel" });
  await wait(300);
  D.s.emit("poi", { op: "add", x: 520, y: 500, title: "TRAPDOORSECRET", note: "NOTESECRET poison needle" });
  await wait(400);
  const list = await dm.get(`/campaigns/${cid}/spotlight`);
  const mira = list.data.players.find((p: any) => p.name === "Mirabel");
  assert.ok(has(mira.area.nearby, "TRAPDOORSECRET"), "the DM sees the marker");
  assert.equal(has(mira.options, "TRAPDOORSECRET"), false, "but no prompt uses an unrevealed marker");
  assert.equal(has(mira.options, "NOTESECRET"), false);
  assert.equal(has(mira.options, "DMKEYSECRET"), false);
  assert.equal(has(S.got, "TRAPDOORSECRET") || has(S.got, "NOTESECRET") || has(S.got, "DMKEYSECRET"), false, "players never hear of it over the socket");
  // once the DM reveals it, a prompt may name it, but never its note
  const poiId = (await (async () => { const m = D.of("map").at(-1); return m.pois.find((p: any) => p.title === "TRAPDOORSECRET").id; })());
  D.s.emit("poi", { op: "reveal", id: poiId });
  await wait(400);
  const after = (await dm.get(`/campaigns/${cid}/spotlight`)).data.players.find((p: any) => p.name === "Mirabel");
  assert.ok(has(after.options, "TRAPDOORSECRET"));
  assert.equal(has(after.options, "NOTESECRET"), false);
  assert.equal(has(S.of("map").at(-1), "NOTESECRET"), false, "players get revealed markers without their notes");
  assert.equal(has(S.of("map").at(-1), "DMKEYSECRET"), false);
  // sending: whispered only to that hero's player; a hero from another campaign can't be reached
  const J = await jo.listen(cid);
  assert.equal((await dm.post(`/campaigns/${cid}/spotlight/send`, { characterId: melChar, text: "hello" })).status, 404);
  assert.equal((await dm.post(`/campaigns/${cid}/spotlight/send`, { characterId: samChar, text: "Mirabel, a quiet moment." })).status, 200);
  await wait(300);
  assert.equal(has(J.got, "a quiet moment"), false, "other players never see a whispered prompt");
  assert.ok(has(S.of("chat"), "a quiet moment"));
  // the AI idea is off here (no key), and only the DM can ask in any case
  assert.equal((await dm.post(`/campaigns/${cid}/spotlight/idea`, { characterId: samChar })).status, 400);
});

test("toasts: nobody can toast across campaigns, and a hero id from another campaign finds no one", async () => {
  assert.equal((await sam.post(`/campaigns/${cid}/toast`, { toUserId: melUser })).status, 404);
  assert.equal((await sam.post(`/campaigns/${cid}/toast`, { toCharacterId: melChar })).status, 404);
  assert.equal((await mel.post(`/campaigns/${cid}/toast`, { toCharacterId: samChar })).status, 404, "a player of another campaign can't toast here");
  assert.equal((await eve.post(`/campaigns/${cid}/toast`, { toCharacterId: samChar })).status, 404);
});

test("session history: strangers and other campaigns' DMs get 404, and deleting reaches only its own campaign", async () => {
  await dm.post(`/campaigns/${cid}/break`, { minutes: 5 }); // puts a line in the chat so there's an evening
  const sessions = (await dm.get(`/campaigns/${cid}/history`)).data;
  assert.ok(sessions.length >= 1);
  const sid = sessions[0].id;
  // the other campaign has its own chat too
  await zed.post(`/campaigns/${cid2}/break`, { minutes: 5 });
  const before2 = (await zed.get(`/campaigns/${cid2}/history`)).data;
  for (const c of [eve, zed, mel]) {
    assert.equal((await c.get(`/campaigns/${cid}/history`)).status, 404);
    assert.equal((await c.get(`/campaigns/${cid}/history/${sid}`)).status, 404);
    assert.equal((await c.get(`/campaigns/${cid}/history/${sid}/export`)).status, 404);
    assert.equal((await c.delete(`/campaigns/${cid}/history/${sid}`)).status, 404);
  }
  // another campaign's session number can't be used to reach into this one
  const other = before2[0].id;
  assert.equal((await dm.get(`/campaigns/${cid}/history/${other}`)).status === 404 || other === sid, true);
  assert.equal((await zed.delete(`/campaigns/${cid2}/history/${sid}`)).status === 404 || sid === other, true);
  assert.equal((await sam.delete(`/campaigns/${cid}/history/${sid}`)).status, 403);
  assert.equal((await zed.get(`/campaigns/${cid2}/history`)).data.length, before2.length, "the other campaign is untouched");
});

test("portraits: only our own uploads or an https link are accepted, in every way a character can be saved", async () => {
  for (const bad of ["javascript:alert(1)", "http://tracker.example/x.png", "//evil.example/x.png", "/uploads/../secret.png", "data:image/png;base64,AAAA"]) {
    assert.equal((await sam.patch(`/characters/${samChar}/play`, { portraitUrl: bad })).status, 400, bad);
    const saved = await jo.put(`/characters/${joChar}`, { data: { name: "Bram", portraitUrl: bad, fullBodyUrl: bad } });
    assert.equal(saved.status, 200);
    const ch = (await jo.get(`/characters/${joChar}`)).data;
    assert.equal(ch.data.portraitUrl, "", `${bad} dropped from the character`);
    assert.equal(ch.pending?.data.portraitUrl ?? "", "", `${bad} dropped from the waiting version`);
    assert.equal(ch.pending?.data.fullBodyUrl ?? "", "");
  }
  assert.equal((await sam.patch(`/characters/${samChar}/play`, { portraitUrl: "https://example.com/a.png" })).status, 200);
  assert.equal((await jo.put(`/characters/${joChar}`, { data: { name: "Bram", portraitUrl: "/uploads/abc.png" } })).status, 200);
  assert.equal((await jo.get(`/characters/${joChar}`)).data.pending.data.portraitUrl, "/uploads/abc.png");
});

test("the Bard is never told who a hero attacked", async () => {
  const { bardFacts } = await import("../server/bard.ts");
  for (const what of ["Longsword attack → Goblin Boss", "Shortbow attack -> Vampire", "Dagger attack vs Lich", "Stealth check"]) {
    const f = bardFacts({ type: "nat20", hero: "Mirabel", what });
    for (const bad of ["Goblin", "Vampire", "Lich", "Boss"]) assert.equal(f.includes(bad), false, f);
  }
  assert.match(bardFacts({ type: "nat20", hero: "Mirabel", what: "Stealth check" }), /Stealth check/);
});

test("sockets: strangers can't join, and players can't trigger the DM's table moments or fake them", async () => {
  const E = await eve.listen(cid);
  assert.ok(E.of("toast").length >= 1, "told they're not in that campaign");
  assert.equal(E.of("map").length + E.of("chatHistory").length + E.of("suspense").length, 0, "nothing from the table");
  const S = await sam.listen(cid), J = await jo.listen(cid), D = await dm.listen(cid);
  for (const ev of ["scene", "break", "suspense", "spotlight", "night", "mug", "handout", "ambience", "sfx", "changed", "map"]) S.s.emit(ev, { title: "FAKECARD", hero: "FAKE", url: "/uploads/x.mp3" });
  S.s.emit("poi", { op: "revealAll" });
  S.s.emit("fog", { op: "clear" });
  S.s.emit("token:add", { name: "Dragon", x: 1, y: 1 });
  await wait(400);
  for (const w of [J, D]) {
    assert.equal(has(w.got, "FAKECARD") || has(w.got, "FAKE"), false);
    assert.equal(has(w.got, "Dragon"), false);
  }
  assert.equal(has(J.of("map").at(-1), "TRAPDOORSECRET"), true, "only the marker the DM revealed earlier is there");
});

test("whispers, DM rolls and webhook links stay out of other players' sight", async () => {
  await dm.patch(`/campaigns/${cid}`, { discord: { webhook: "https://discord.com/api/webhooks/123/SECRETHOOK", dmWebhook: "", options: {} } });
  const J = await jo.listen(cid), S = await sam.listen(cid);
  const D = await dm.listen(cid);
  D.s.emit("chat", "/w sam WHISPERSECRET");
  D.s.emit("chat", "/r 1d20+99");
  D.s.emit("chat", "/pr 1d4+77");
  S.s.emit("roll", { expr: "1d20+55", secret: true });
  await wait(500);
  assert.equal(has(J.got, "WHISPERSECRET"), false);
  assert.equal(has(J.got, "+99"), false, "a DM roll behind the screen");
  assert.equal(has(J.got, "+55"), false, "a secret roll");
  assert.ok(has(J.got, "1d4+77"), "a roll the DM chose to show");
  assert.ok(has(S.got, "WHISPERSECRET"));
  for (const u of [`/campaigns/${cid}`, "/campaigns"]) assert.equal(has((await sam.get(u)).data, "SECRETHOOK"), false);
  assert.ok(has((await dm.get(`/campaigns/${cid}`)).data, "SECRETHOOK"), "the DM still sees it");
  const exp = (await jo.get(`/campaigns/${cid}/chat/export`)).data as string;
  assert.equal(exp.includes("WHISPERSECRET") || exp.includes("+99") || exp.includes("+55"), false);
  const hist = JSON.stringify(((await jo.get(`/campaigns/${cid}/history`)).data as any[]).length ? (await jo.get(`/campaigns/${cid}/history/${((await jo.get(`/campaigns/${cid}/history`)).data as any[])[0].id}`)).data : {});
  assert.equal(hist.includes("WHISPERSECRET") || hist.includes("+99") || hist.includes("+55"), false);
});

test("handouts shown to chosen players: nobody else gets it, and a late joiner is not replayed it; the music library stays with the DM", async () => {
  const mk = await dm.post(`/campaigns/${cid}/handouts`, { title: "Secret letter", body: "HANDOUTSECRET" });
  assert.equal(mk.status, 200);
  const S = await sam.listen(cid), J = await jo.listen(cid);
  const samUser = ((await dm.get(`/campaigns/${cid}`)).data.members as any[]).find((m) => m.username === "sam").id;
  assert.equal((await dm.post(`/campaigns/${cid}/handouts/${mk.data.id}/show`, { to: [samUser] })).status, 200);
  await wait(300);
  assert.ok(has(S.of("handout"), "HANDOUTSECRET"));
  assert.equal(has(J.got, "HANDOUTSECRET"), false);
  const late = await jo.listen(cid);
  assert.equal(has(late.got, "HANDOUTSECRET"), false);
  assert.equal(has((await jo.get(`/characters/${samChar}/journal`)).data, "HANDOUTSECRET"), false, "not in another player's view of the journal");
  assert.ok(has((await sam.get(`/characters/${samChar}/journal`)).data, "HANDOUTSECRET"));
  // ambience: players get only what is playing; no uploading, playing or reading the library
  const f = new FormData(); f.append("file", new Blob([Buffer.from("ID3 x")], { type: "audio/mpeg" }), "d.mp3"); f.append("name", "LIBRARYSECRET");
  assert.equal((await sam.post(`/campaigns/${cid}/ambience/tracks`, f)).status, 403);
  const f2 = new FormData(); f2.append("file", new Blob([Buffer.from("ID3 x")], { type: "audio/mpeg" }), "d.mp3"); f2.append("name", "LIBRARYSECRET"); f2.append("scene", "dungeon");
  assert.equal((await dm.post(`/campaigns/${cid}/ambience/tracks`, f2)).status, 200);
  assert.equal(has((await sam.get(`/campaigns/${cid}/ambience`)).data, "LIBRARYSECRET"), false);
  assert.equal((await sam.post(`/campaigns/${cid}/ambience/play`, { scene: "dungeon" })).status, 403);
  assert.equal((await eve.get(`/campaigns/${cid}/ambience`)).status, 404);
  assert.equal(has(late.got, "LIBRARYSECRET") || has(late.got, "/uploads/"), false, "no file address before it is played");
});

test("the DM's pages (Tonight, loot ledger, prepared handouts, scene cards) are closed to players and strangers", async () => {
  for (const u of ["dashboard", "loot", "handouts", "scene-cards", "handouts/drafts", "night/preview"]) {
    assert.equal((await sam.get(`/campaigns/${cid}/${u}`)).status, 403, `player ${u}`);
    assert.equal((await eve.get(`/campaigns/${cid}/${u}`)).status, 404, `stranger ${u}`);
    assert.equal((await zed.get(`/campaigns/${cid}/${u}`)).status, 404, `other DM ${u}`);
  }
  assert.equal((await sam.put(`/campaigns/${cid}/plan`, { plan: "x" })).status, 403);
  assert.equal((await sam.get(`/characters/${joChar}/loot`)).status, 404, "another player's treasure");
  assert.equal((await sam.post(`/campaigns/${cid}/night/end`, {})).status, 403);
  // not logged in at all
  const anon = new Client();
  for (const u of [`/campaigns/${cid}/spotlight`, `/campaigns/${cid}/history`, `/campaigns/${cid}/dashboard`, `/characters?campaignId=${cid}`]) assert.equal((await anon.get(u)).status, 401, u);
  const up = await fetch(`${ORIGIN}/uploads/anything.png`);
  assert.equal(up.status, 401);
});

test("journal visibility: a hidden draft and a private entry are invisible to the wrong people, by every route", async () => {
  const mk = async (c: Client, vis: string, title: string) => (await c.post(`/characters/${samChar}/journal`, { title, body: title, visibility: vis })).data.id as number;
  const draft = await mk(dm, "dm", "DMDRAFTSECRET"), mine = await mk(sam, "owner", "OWNERONLYSECRET"), party = await mk(sam, "party", "PARTYSHARED");
  assert.equal((await sam.post(`/characters/${samChar}/journal`, { title: "x", body: "x", visibility: "dm" })).status, 200, "a player's 'dm' choice is kept private to them instead");
  const seen = async (c: Client) => JSON.stringify((await c.get(`/characters/${samChar}/journal`)).data);
  assert.ok((await seen(dm)).includes("DMDRAFTSECRET"));
  assert.equal((await seen(sam)).includes("DMDRAFTSECRET"), false);
  assert.equal((await seen(jo)).includes("OWNERONLYSECRET"), false);
  assert.ok((await seen(jo)).includes("PARTYSHARED"));
  assert.equal((await eve.get(`/characters/${samChar}/journal`)).status, 404);
  assert.equal((await jo.patch(`/journal/${party}`, { title: "hacked" })).status, 403);
  assert.equal((await jo.patch(`/journal/${mine}`, { title: "hacked" })).status, 404);
  assert.equal((await sam.patch(`/journal/${draft}`, { title: "hacked" })).status, 404);
  assert.equal((await jo.delete(`/journal/${mine}`)).status, 404);
  const { journalDigest } = await import("../server/journal.ts");
  assert.equal(journalDigest(samChar, "party").includes("OWNERONLYSECRET"), false);
  assert.equal(journalDigest(samChar, "owner").includes("DMDRAFTSECRET"), false);
});

test("text shown in the client is escaped, and spotlight text sent to players is capped", async () => {
  const { renderMarkdown } = await import("../client/src/components/Markdown.tsx");
  const html = renderMarkdown("<img src=x onerror=alert(1)> **bold** <script>alert(2)</script> [a](javascript:alert(3))");
  assert.equal(/<img|<script/i.test(html), false);
  assert.ok(html.includes("&lt;script&gt;"));
  assert.equal(/<a\b/i.test(html), false, "no links are made");
  const r = await dm.post(`/campaigns/${cid}/spotlight/send`, { characterId: samChar, text: "y".repeat(5000) });
  assert.equal(r.status, 200);
  const hist = (await sam.get(`/campaigns/${cid}/chat/export`)).data as string;
  assert.equal(hist.includes("y".repeat(1001)), false);
});
