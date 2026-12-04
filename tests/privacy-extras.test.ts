// Privacy and safety checks for ambience, handouts, the DM dashboard and loot (extends table-extras.test.ts).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { io as ioClient, type Socket } from "socket.io-client";
import { freePort } from "./port.ts";

const PORT = freePort();
const ORIGIN = `http://localhost:${PORT}`;
const B = `${ORIGIN}/api`;
const sockets: Socket[] = [];
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "gnoll-privx-"));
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
  patch = (u: string, b: unknown) => this.call("PATCH", u, b);
  delete = (u: string) => this.call("DELETE", u);
  async raw(url: string, anon = false) { return fetch(ORIGIN + url, { headers: anon ? {} : { cookie: this.cookie } }); }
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

const dm = new Client(), sam = new Client(), jo = new Client(), eve = new Client();
let cid = 0, samChar = 0, joChar = 0, samUser = 0, joUser = 0, eveCid = 0, eveChar = 0;
const has = (x: unknown, s: string) => JSON.stringify(x ?? null).includes(s);
const wait = (ms = 300) => new Promise((r) => setTimeout(r, ms));
const form = (blob: Blob, name: string, extra: Record<string, string> = {}) => { const f = new FormData(); f.append("file", blob, name); for (const [k, v] of Object.entries(extra)) f.append(k, v); return f; };

before(async () => {
  server = spawn(process.execPath, ["--import", "tsx", "server/index.ts"], { env: { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, ANTHROPIC_API_KEY: "" }, stdio: "ignore" });
  for (let i = 0; i < 50; i++) { try { await fetch(`${B}/status`); break; } catch { await wait(200); } }
  await dm.post("/register", { username: "keegan", password: "password1" });
  cid = (await dm.post("/campaigns", { name: "Main", rulesVersion: "2014" })).data.id;
  const code = (await dm.post("/invites", { uses: 2, campaignId: cid })).data.code;
  await sam.post("/register", { username: "sam", displayName: "Sam", password: "password1", inviteCode: code });
  await jo.post("/register", { username: "joanna", displayName: "Jo", password: "password1", inviteCode: code });
  const ec = (await dm.post("/invites", { uses: 1 })).data.code;
  await eve.post("/register", { username: "eve", displayName: "Eve", password: "password1", inviteCode: ec });
  { const adb = new (await import("better-sqlite3")).default(path.join(dataDir, "grumbling-gnoll.db")); adb.prepare("UPDATE users SET is_admin = 1 WHERE username = ?").run("eve"); adb.close(); } // only admins start campaigns
  eveCid = (await eve.post("/campaigns", { name: "Eve's table", rulesVersion: "2014" })).data.id;
  samChar = (await sam.post("/characters", { campaignId: cid, data: { name: "Mirabel" } })).data.id;
  joChar = (await jo.post("/characters", { campaignId: cid, data: { name: "Bram" } })).data.id;
  eveChar = (await eve.post("/characters", { campaignId: eveCid, data: { name: "Evil Eve" } })).data.id;
  for (const a of (await dm.get(`/campaigns/${cid}/approvals`)).data) await dm.post(`/changes/${a.id}/approve`, {});
  for (const a of (await eve.get(`/campaigns/${eveCid}/approvals`)).data) await eve.post(`/changes/${a.id}/approve`, {});
  const members = (await dm.get(`/campaigns/${cid}`)).data.members as { id: number; username: string }[];
  samUser = members.find((m) => m.username === "sam")!.id;
  joUser = members.find((m) => m.username === "joanna")!.id;
});
after(() => { sockets.forEach((x) => x.close()); server.kill(); fs.rmSync(dataDir, { recursive: true, force: true }); });

test("other campaigns: ids from campaign A can't be used through campaign B (tracks, handouts, journal drafts, characters)", async () => {
  const track = (await dm.post(`/campaigns/${cid}/ambience/tracks`, form(new Blob(["x"], { type: "audio/mpeg" }), "a.mp3", { name: "Mine" }))).data.id;
  const handout = (await dm.post(`/campaigns/${cid}/handouts`, (() => { const f = new FormData(); f.append("title", "Secret"); f.append("body", "vault code 1234"); return f; })())).data.id;
  const draft = (await dm.post(`/characters/${joChar}/journal`, { kind: "note", title: "Hidden", body: "dm only text", visibility: "dm" })).data.id;
  // Eve is the DM of her own campaign
  assert.equal((await eve.post(`/campaigns/${eveCid}/ambience/sfx`, { trackId: track })).status, 404);
  assert.equal((await eve.post(`/campaigns/${eveCid}/ambience/play`, { trackId: track })).status, 404);
  assert.equal((await eve.patch(`/campaigns/${eveCid}/ambience/tracks/${track}`, { name: "x" })).status, 404);
  assert.equal((await eve.delete(`/campaigns/${eveCid}/ambience/tracks/${track}`)).status, 404);
  assert.equal((await eve.post(`/campaigns/${eveCid}/handouts/${handout}/show`, { to: "all" })).status, 404);
  assert.equal((await eve.patch(`/campaigns/${eveCid}/handouts/${handout}`, { title: "pwn" })).status, 404);
  assert.equal((await eve.delete(`/campaigns/${eveCid}/handouts/${handout}`)).status, 404);
  assert.equal((await eve.post(`/campaigns/${eveCid}/handouts/show-journal`, { journalId: draft, to: "all" })).status, 404);
  assert.equal((await eve.post(`/campaigns/${eveCid}/loot`, { coins: { gp: 5 }, recipients: [samChar] })).status, 400, "another campaign's character");
  assert.equal((await eve.post(`/campaigns/${eveCid}/loot`, { items: [{ name: "Gem", to: samChar }] })).status, 400);
  assert.equal((await eve.get(`/characters/${samChar}/loot`)).status, 404);
  assert.equal((await eve.post(`/characters/${samChar}/spend`, { coins: { gp: 1 } })).status, 404);
  // and the DM of campaign A can't hand out loot to Eve's character
  assert.equal((await dm.post(`/campaigns/${cid}/loot`, { coins: { gp: 5 }, recipients: [eveChar] })).status, 400);
  // nothing changed
  assert.equal((await dm.get(`/campaigns/${cid}/handouts`)).data.find((h: any) => h.id === handout).title, "Secret");
  // outsiders can't use any of the new routes on campaign A
  for (const [m, u] of [["get", `/campaigns/${cid}/dashboard`], ["get", `/campaigns/${cid}/loot`], ["get", `/campaigns/${cid}/handouts`], ["get", `/campaigns/${cid}/handouts/drafts`], ["get", `/campaigns/${cid}/ambience`]] as const) {
    assert.equal((await (eve as any)[m](u)).status, 404, u);
  }
  assert.equal((await eve.post(`/campaigns/${cid}/loot`, { coins: { gp: 5 }, recipients: [samChar] })).status, 404);
  assert.equal((await eve.post(`/campaigns/${cid}/handouts/${handout}/show`, {})).status, 404);
});

test("sockets: a hidden handout is never sent, a stranger gets nothing, and a removed player stops hearing the table", async () => {
  const stranger = await eve.listen(cid); // not a member: join is refused
  const s = await sam.listen(cid), j = await jo.listen(cid);
  await dm.post(`/campaigns/${cid}/handouts`, (() => { const f = new FormData(); f.append("title", "Unshown"); f.append("body", "NEVERSHOWN"); return f; })());
  await dm.post(`/campaigns/${cid}/ambience/stop`);
  await wait();
  assert.equal(has(s.got, "NEVERSHOWN") || has(j.got, "NEVERSHOWN"), false, "preparing a handout tells nobody");
  assert.equal(stranger.got.filter((g) => ["ambience", "chat", "handout", "map"].includes(g.event)).length, 0, "a stranger's socket gets no table events");
  const h = (await dm.get(`/campaigns/${cid}/handouts`)).data.find((x: any) => x.title === "Unshown");
  await dm.post(`/campaigns/${cid}/handouts/${h.id}/show`, { to: [joUser] });
  await wait();
  assert.equal(j.of("handout").length, 1);
  assert.equal(s.of("handout").length, 0);
  assert.equal(stranger.of("handout").length, 0);
  // a player who joins afterwards (Sam's second tab) doesn't get old handouts replayed, and Jo's private chat line isn't in his history
  const late = await sam.listen(cid);
  assert.equal(late.of("handout").length, 0);
  assert.equal(has(late.of("chatHistory"), "Unshown"), false, "Jo's private handout line isn't in Sam's chat history");
  const exp = await sam.raw(`/api/campaigns/${cid}/chat/export`);
  assert.equal((await exp.text()).includes("Unshown"), false);
  assert.ok((await (await jo.raw(`/api/campaigns/${cid}/chat/export`)).text()).includes("Unshown"));
  // the chosen player's journal copy is not readable by Sam
  assert.equal(has((await sam.get(`/characters/${joChar}/journal`)).data, "NEVERSHOWN"), false);

  // remove Jo: she stops receiving everything
  assert.equal((await dm.delete(`/campaigns/${cid}/members/${joUser}`)).status, 200);
  const before = j.got.length;
  await dm.post(`/campaigns/${cid}/handouts/${h.id}/show`, { to: "all" });
  const tr = (await dm.get(`/campaigns/${cid}/ambience`)).data;
  await dm.post(`/campaigns/${cid}/loot`, { coins: { gp: 2 }, recipients: [samChar] });
  await wait();
  assert.equal(j.got.slice(before).filter((g) => ["handout", "ambience", "sfx", "chat"].includes(g.event)).length, 0, "a removed player hears nothing more");
  assert.ok(s.of("handout").length >= 1, "Sam still gets it");
  assert.equal((await jo.get(`/campaigns/${cid}/ambience`)).status, 404);
  assert.equal((await jo.get(`/campaigns/${cid}/handouts`)).status, 404);
  assert.ok(tr);
  // rejoining is refused
  const again = await jo.listen(cid);
  assert.equal(again.of("chatHistory").length, 0);
  assert.equal(again.of("ambience").length, 0);
  // put Jo back for the remaining tests
  await dm.post(`/campaigns/${cid}/members`, { userId: joUser });
  for (const x of [stranger, s, j, late, again]) x.s.close();
});

test("uploads: audio and picture uploads can't smuggle in pages, odd names or paths", async () => {
  // a web page pretending to be an mp3 is stored under a safe name, served as a plain file with protective headers
  const sneaky = await dm.post(`/campaigns/${cid}/ambience/tracks`, form(new Blob(["<script>alert(1)</script>"], { type: "audio/mpeg" }), "../../../evil.html.mp3", { name: "<img src=x onerror=alert(1)>" }));
  assert.equal(sneaky.status, 200);
  const t = (await dm.get(`/campaigns/${cid}/ambience`)).data.tracks.find((x: any) => x.id === sneaky.data.id);
  assert.match(t.url, /^\/uploads\/[0-9a-f]{24}\.mp3$/);
  const r = await dm.raw(t.url);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("x-content-type-options"), "nosniff");
  assert.ok(!(r.headers.get("content-type") ?? "").includes("html"));
  assert.match(r.headers.get("content-security-policy") ?? "", /sandbox/);
  // an unknown ending with an audio type becomes .mp3; a wrong type with an audio-looking name is refused only if neither fits
  const odd = await dm.post(`/campaigns/${cid}/ambience/tracks`, form(new Blob(["x"], { type: "audio/mpeg" }), "song.exe"));
  assert.match((await dm.get(`/campaigns/${cid}/ambience`)).data.tracks.find((x: any) => x.id === odd.data.id).url, /\.mp3$/);
  for (const [type, name] of [["text/html", "a.html"], ["image/svg+xml", "a.svg"], ["application/x-msdownload", "a.exe"], ["application/pdf", "a.pdf"]] as const) {
    assert.equal((await dm.post(`/campaigns/${cid}/ambience/tracks`, form(new Blob(["x"], { type }), name))).status, 400, `${type} refused as audio`);
  }
  assert.equal((await dm.post(`/campaigns/${cid}/handouts`, form(new Blob(["<svg onload=alert(1)>"], { type: "image/svg+xml" }), "a.svg"))).status, 400);
  assert.equal((await dm.post(`/campaigns/${cid}/handouts`, form(new Blob(["x"], { type: "audio/mpeg" }), "a.mp3"))).status, 400);
  // too big
  const big = await dm.post(`/campaigns/${cid}/handouts`, form(new Blob([Buffer.alloc(16 * 1024 * 1024)], { type: "image/png" }), "big.png"));
  assert.equal(big.status, 400);
  // players can't upload
  assert.equal((await sam.post(`/campaigns/${cid}/handouts`, form(new Blob(["x"], { type: "image/png" }), "a.png"))).status, 403);
  // the file handler: logged-in only, no traversal, no web-page endings
  assert.equal((await dm.raw(t.url, true)).status, 401);
  assert.equal((await eve.raw(t.url)).status, 200, "any signed-in member of the site can fetch a file whose unguessable name they know");
  for (const bad of ["/uploads/../package.json", "/uploads/%2e%2e/package.json", "/uploads/..%2fpackage.json", "/uploads/%2e%2e%2fserver%2findex.ts", "/uploads/x.html", "/uploads/x.svg"]) {
    // sent exactly as written (fetch would tidy the ".." away before it reached the server)
    const x = await new Promise<{ status: number; body: string }>((res, rej) => {
      const rq = http.request({ host: "localhost", port: PORT, path: bad, headers: { cookie: dm.cookie } }, (r) => { let b = ""; r.on("data", (c) => (b += c)); r.on("end", () => res({ status: r.statusCode ?? 0, body: b })); });
      rq.on("error", rej); rq.end();
    });
    assert.ok([400, 403, 404].includes(x.status), `${bad} -> ${x.status}`);
    assert.equal(x.body.includes("grumbling"), false);
  }
  // no stray non-hex file names or sub paths were created in the upload folder
  for (const f of fs.readdirSync(path.join(dataDir, "uploads"))) assert.match(f, /^[0-9a-f]{24}\.(mp3|png|jpg|webp|gif|pdf|bin)$/, f);
});

test("handouts and text: markup in titles, bodies, item names and notes is stored as plain text for the Markdown renderer to escape", async () => {
  const { renderMarkdown } = await import("../client/src/components/Markdown.tsx");
  const evil = `<img src=x onerror=alert(1)> <script>alert(2)</script> [x](javascript:alert(3))`;
  const out = renderMarkdown(evil);
  assert.equal(/<(img|script)/i.test(out), false);
  assert.equal(/<a /i.test(out), false);
  const loot = await dm.post(`/campaigns/${cid}/loot`, { items: [{ name: "<b onmouseover=x>Ring</b>", to: samChar }], note: "<script>x</script>" });
  assert.equal(loot.status, 200);
  assert.equal(renderMarkdown(loot.data.shares[0].items[0].name).includes("<b"), false);
});

test("loot: odd numbers, duplicates and nonsense are cleaned or refused, never trusted", async () => {
  const cur = async () => (await sam.get(`/characters/${samChar}`)).data.data.currency;
  const before = await cur();
  // negative / NaN / text coins give nothing at all
  for (const coins of [{ gp: -50 }, { gp: "abc" }, { gp: null, sp: NaN }, { gp: [] }, {}, null, "lots"]) {
    assert.equal((await dm.post(`/campaigns/${cid}/loot`, { coins, recipients: [samChar] })).status, 400, JSON.stringify(coins));
  }
  assert.deepEqual(await cur(), before, "sheet untouched");
  // fractions round down, huge values are capped
  const frac = await dm.post(`/campaigns/${cid}/loot`, { coins: { gp: 2.9 }, recipients: [samChar] });
  assert.equal(frac.data.shares[0].coins.gp, 2);
  const huge = await dm.post(`/campaigns/${cid}/loot`, { coins: { gp: 1e300 }, recipients: [samChar] });
  assert.equal(huge.status, 200);
  assert.ok(huge.data.shares[0].coins.gp <= 1_000_000);
  assert.ok(Number.isFinite((await cur()).gp));
  // the same recipient listed twice gets one share
  const dup = await dm.post(`/campaigns/${cid}/loot`, { coins: { gp: 10 }, recipients: [samChar, samChar, String(samChar)] });
  assert.equal(dup.data.shares.length, 1);
  assert.equal(dup.data.shares[0].coins.gp, 10);
  // bad recipients and bad item counts
  for (const recipients of [[0], [-1], [NaN], ["x"], [null], [samChar, 99999]]) assert.equal((await dm.post(`/campaigns/${cid}/loot`, { coins: { gp: 1 }, recipients })).status, 400, JSON.stringify(recipients));
  const items = await dm.post(`/campaigns/${cid}/loot`, { items: [{ name: "Gem", qty: -5, to: samChar }, { name: "Pearl", qty: 1e12, to: samChar }, { name: "  ", to: samChar }, { name: "x".repeat(500), qty: 2.7, to: samChar }] });
  assert.equal(items.status, 200);
  const shares = items.data.shares[0].items;
  assert.deepEqual(shares.map((i: any) => i.qty), [1, 999, 2]);
  assert.ok(shares[2].name.length <= 120);
  assert.equal((await dm.post(`/campaigns/${cid}/loot`, { items: Array.from({ length: 100 }, () => ({ name: "Coin", to: samChar })) })).status, 200, "extra items beyond the limit are dropped, not crashes");
  // spending nonsense
  for (const coins of [{ gp: -5 }, { gp: NaN }, { gp: "1; DROP TABLE" }, {}, null]) assert.equal((await sam.post(`/characters/${samChar}/spend`, { coins })).status, 400, JSON.stringify(coins));
  const sp = await sam.post(`/characters/${samChar}/spend`, { coins: { cp: 1.9 } });
  assert.equal(sp.status, 200);
  assert.equal((await sam.post(`/characters/${samChar}/spend`, { coins: { pp: 1e300 } })).status, 400);
  // a character that isn't approved can't spend or be paid
  const fresh = (await sam.post("/characters", { campaignId: cid, data: { name: "Unapproved" } })).data.id;
  assert.equal((await dm.post(`/campaigns/${cid}/loot`, { coins: { gp: 1 }, recipients: [fresh] })).status, 400);
  assert.equal((await sam.post(`/characters/${fresh}/spend`, { coins: { gp: 1 } })).status, 400);
});

test("loot stays private: not in other players' chat, history, export, the party's AI text, or the players' view of anything", async () => {
  const s = await sam.listen(cid), j = await jo.listen(cid);
  await dm.post(`/campaigns/${cid}/loot`, { coins: { gp: 7 }, recipients: [joChar], items: [{ name: "Vorpal Marker Blade", to: joChar }], note: "Taken from the baron's safe" });
  await wait();
  assert.equal(has(s.got, "Vorpal Marker Blade"), false, "Sam never hears of Jo's loot");
  assert.ok(has(j.got, "Vorpal Marker Blade"));
  // a player joining late (Sam's new tab) and the export
  const late = await sam.listen(cid);
  assert.equal(has(late.got, "Vorpal"), false);
  assert.equal((await (await sam.raw(`/api/campaigns/${cid}/chat/export`)).text()).includes("Vorpal"), false);
  assert.ok((await (await dm.raw(`/api/campaigns/${cid}/chat/export`)).text()).includes("Vorpal"));
  // nothing about it in what players can fetch
  for (const u of [`/campaigns/${cid}`, `/campaigns/${cid}/characters`, `/characters/${joChar}/journal`, `/campaigns/${cid}/recaps`]) {
    assert.equal(has((await sam.get(u)).data, "Vorpal") || has((await sam.get(u)).data, "baron's safe"), false, u);
  }
  assert.equal((await sam.get(`/campaigns/${cid}/dashboard`)).status, 403);
  s.s.close(); j.s.close(); late.s.close();
});

test("AI text players read never contains the plan, the loot ledger, track names or unshown handouts", async () => {
  process.env.DATA_DIR = dataDir;
  const { publicCampaignContext } = await import("../server/helpers.ts");
  const { chatLog } = await import("../server/routes/recaps.ts");
  await dm.call("PUT", `/campaigns/${cid}/plan`, { plan: "SECRETPLAN: the baron is the lich" });
  await dm.post(`/campaigns/${cid}/loot`, { items: [{ name: "Ledger Gem 77", to: joChar }], note: "LEDGERNOTE" });
  await dm.post(`/characters/${joChar}/journal`, { kind: "note", title: "Draft", body: "DRAFTSECRET", visibility: "dm" });
  const pub = publicCampaignContext(cid);
  const text = JSON.stringify(pub);
  for (const secret of ["SECRETPLAN", "Ledger Gem 77", "LEDGERNOTE", "DRAFTSECRET", "NEVERSHOWN", "vault code"]) assert.equal(text.includes(secret), false, secret);
  const log = chatLog(cid, 0, null);
  assert.ok(log.text.includes("Ledger Gem 77"), "the DM's own log has it");
  assert.equal(log.publicText.includes("Ledger Gem 77"), false, "the players' recap never sees whispered loot lines");
  assert.equal(log.publicText.includes("Vorpal"), false);
});
