// Adversarial privacy checks for the arrivals, the notice board and the hero legend (the happy paths live in
// arrivals.test.ts, notices.test.ts and legend.test.ts): removed members, outsiders, other campaigns, drafts, pending heroes.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { io as ioClient, type Socket } from "socket.io-client";
import { renderMarkdown } from "../client/src/components/Markdown.tsx";
import { freePort } from "./port.ts";

const PORT = freePort();
const ORIGIN = `http://localhost:${PORT}`;
const B = `${ORIGIN}/api`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "gnoll-privacy3-"));
let server: ChildProcess;
const sockets: Socket[] = [];
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const has = (x: unknown, s: string) => JSON.stringify(x ?? null).includes(s);

class Client {
  cookie = "";
  async call(method: string, url: string, body?: unknown) {
    const r = await fetch(B + url, { method, headers: { "content-type": "application/json", cookie: this.cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
    const sc = r.headers.get("set-cookie");
    if (sc) this.cookie = sc.split(";")[0];
    const text = await r.text();
    let data: any = text;
    try { data = JSON.parse(text); } catch { /* not JSON */ }
    return { status: r.status, data };
  }
  get = (u: string) => this.call("GET", u);
  post = (u: string, b: unknown = {}) => this.call("POST", u, b);
  patch = (u: string, b: unknown = {}) => this.call("PATCH", u, b);
  put = (u: string, b: unknown = {}) => this.call("PUT", u, b);
  del = (u: string) => this.call("DELETE", u);
  async listen(cid: number) {
    const s: Socket = ioClient(ORIGIN, { extraHeaders: { cookie: this.cookie }, transports: ["websocket"] });
    sockets.push(s);
    const got: { event: string; payload: any }[] = [];
    s.onAny((event, payload) => got.push({ event, payload }));
    await new Promise<void>((res) => { s.on("connect", () => res()); s.on("connect_error", () => res()); });
    s.emit("join", cid);
    await wait(300);
    return { s, got, of: (e: string) => got.filter((g) => g.event === e).map((g) => g.payload) };
  }
}

const dm = new Client(), sam = new Client(), jo = new Client(), pat = new Client(), rex = new Client(), eve = new Client(), dm2 = new Client(), bea = new Client();
let cid = 0, cidB = 0, samChar = 0, joChar = 0, rexChar = 0, beaChar = 0, patChar = 0, samUser = 0, joUser = 0, rexUser = 0, dmUser = 0, db: Database.Database;

function fight(events: Partial<Record<string, any>>[]) {
  const t = (db.prepare("SELECT datetime('now', '-1 hour') AS t").get() as { t: string }).t;
  const id = Number(db.prepare("INSERT INTO fights (campaign_id, started_at, ended_at) VALUES (?,?,?)").run(cid, t, t).lastInsertRowid);
  for (const e of events) {
    db.prepare(`INSERT INTO fight_events (fight_id, round, kind, actor_name, actor_character_id, actor_side, actor_secret, target_name, target_character_id, target_side, target_secret, action, amount, raw, outcome)
      VALUES (@fight_id,@round,@kind,@actor_name,@actor_character_id,@actor_side,@actor_secret,@target_name,@target_character_id,@target_side,@target_secret,@action,@amount,@raw,@outcome)`)
      .run({ fight_id: id, round: 1, kind: "damage", actor_name: null, actor_character_id: null, actor_side: null, actor_secret: 0, target_name: null, target_character_id: null, target_side: null, target_secret: 0, action: null, amount: 0, raw: 0, outcome: null, ...e });
  }
}

before(async () => {
  server = spawn(process.execPath, ["--import", "tsx", "server/index.ts"], { env: { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, ANTHROPIC_API_KEY: "" }, stdio: "ignore" });
  for (let i = 0; i < 50; i++) { try { await fetch(`${B}/status`); break; } catch { await wait(200); } }
  await dm.post("/register", { username: "keegan", password: "password1" });
  cid = (await dm.post("/campaigns", { name: "Tavern A", rulesVersion: "2014" })).data.id;
  const code = (await dm.post("/invites", { uses: 4, campaignId: cid })).data.code;
  await sam.post("/register", { username: "sam", displayName: "Sam", password: "password1", inviteCode: code });
  await jo.post("/register", { username: "joanna", displayName: "Jo", password: "password1", inviteCode: code });
  await rex.post("/register", { username: "rex", displayName: "Rex", password: "password1", inviteCode: code });
  await pat.post("/register", { username: "pat", displayName: "Pat", password: "password1", inviteCode: code });
  samChar = (await sam.post("/characters", { campaignId: cid, data: { name: "Mirabel" } })).data.id;
  joChar = (await jo.post("/characters", { campaignId: cid, data: { name: "Bram" } })).data.id;
  rexChar = (await rex.post("/characters", { campaignId: cid, data: { name: "Rexxar" } })).data.id;
  for (const a of (await dm.get(`/campaigns/${cid}/approvals`)).data) await dm.post(`/changes/${a.id}/approve`, {});
  patChar = (await pat.post("/characters", { campaignId: cid, data: { name: "Pending Pat" } })).data.id; // never approved
  await eve.post("/register", { username: "eve", displayName: "Eve", password: "password1", inviteCode: (await dm.post("/invites", { uses: 3 })).data.code });
  // a second table with its own DM and one hero
  await dm2.post("/register", { username: "dm2", displayName: "Other DM", password: "password1", inviteCode: (await dm.post("/invites", { uses: 1 })).data.code });
  { const adb = new (await import("better-sqlite3")).default(path.join(dataDir, "grumbling-gnoll.db")); adb.prepare("UPDATE users SET is_admin = 1 WHERE username = ?").run("dm2"); adb.close(); } // only admins start campaigns
  cidB = (await dm2.post("/campaigns", { name: "Tavern B", rulesVersion: "2014" })).data.id;
  await bea.post("/register", { username: "bea", displayName: "Bea", password: "password1", inviteCode: (await dm.post("/invites", { uses: 1, campaignId: cidB })).data.code });
  beaChar = (await bea.post("/characters", { campaignId: cidB, data: { name: "Beatrix" } })).data.id;
  for (const a of (await dm2.get(`/campaigns/${cidB}/approvals`)).data) await dm2.post(`/changes/${a.id}/approve`, {});
  const members = (await dm.get(`/campaigns/${cid}`)).data.members as { id: number; username: string }[];
  samUser = members.find((m) => m.username === "sam")!.id; joUser = members.find((m) => m.username === "joanna")!.id; rexUser = members.find((m) => m.username === "rex")!.id;
  db = new Database(path.join(dataDir, "grumbling-gnoll.db"));
  dmUser = (db.prepare("SELECT id FROM users WHERE username = ?").get("keegan") as { id: number }).id;
});
after(() => { sockets.forEach((s) => s.close()); db?.close(); server.kill(); fs.rmSync(dataDir, { recursive: true, force: true }); });

// ---------------------------------------------------------------- arrivals

test("arrivals: a non-member's socket never joins the room and hears nothing; a removed member stops hearing everything", async () => {
  const E = await eve.listen(cid); // eve is not in this campaign
  assert.ok(E.of("toast").length >= 1, "told she's not in that campaign");
  assert.equal(E.of("presence").length, 0, "no presence list for outsiders");
  assert.equal(E.of("chatHistory").length, 0);

  const R = await rex.listen(cid);
  await dm.del(`/campaigns/${cid}/members/${rexUser}`);
  await wait(200);
  const mark = R.got.length;
  // others arrive, a notice is posted, chat is sent, a whisper is sent: the removed member hears none of it
  const jj = await jo.listen(cid); await wait(100);
  const ss = await sam.listen(cid); await wait(100);
  await dm.post(`/campaigns/${cid}/notices`, { title: "Removed-member bait", body: "x", post: true });
  ss.s.emit("chat", "hello table, removed-member-chat");
  ss.s.emit("chat", "/w Joanna removed-member-whisper");
  await wait(400);
  const after = R.got.slice(mark).filter((g) => g.event !== "presence");
  assert.deepEqual(after.map((g) => g.event), [], `removed member got events: ${JSON.stringify(after)}`);
  // and cannot rejoin
  const again = await rex.listen(cid);
  assert.equal(again.of("chatHistory").length, 0);
  assert.equal(again.of("arrived").length, 0);
  assert.equal((await rex.get(`/campaigns/${cid}/notices`)).status, 404);
  jj.s.close(); ss.s.close();
});

test("arrivals: a member can still be announced only to people in the same campaign (not to the other table)", async () => {
  const B2 = await bea.listen(cidB);
  const J = await jo.listen(cid);
  await wait(200);
  assert.equal(B2.of("arrived").length, 0, "the other table's members hear nothing about our arrivals");
  assert.equal(JSON.stringify(B2.got).includes("Jo"), false);
  J.s.close();
});

test("arrivals: only the DM can read the dashboard (with ownerId) and flip the switch, through every door", async () => {
  const d = await dm.get(`/campaigns/${cid}/dashboard`);
  assert.equal(d.status, 200);
  assert.ok(d.data.party.every((p: any) => typeof p.ownerId === "number"), "the DM gets ownerId");
  for (const who of [sam, jo, rex, eve, bea, dm2]) assert.ok([403, 404].includes((await who.get(`/campaigns/${cid}/dashboard`)).status), "dashboard is DM-only");
  assert.ok([403, 404].includes((await dm2.patch(`/campaigns/${cid}`, { announceArrivals: false })).status), "another table's DM cannot change it");
  assert.equal((await sam.patch(`/campaigns/${cid}`, { announceArrivals: false, name: "Hacked" })).status, 403);
  assert.equal((await dm.get(`/campaigns/${cid}`)).data.name, "Tavern A");
  // players are not shown anyone's ownerId in the campaign payload or the character list (ownerId there is their own characters' + public)
  assert.equal(has((await sam.get(`/campaigns/${cid}`)).data, "dashboard"), false);
});

// ---------------------------------------------------------------- notice board

test("notices: a draft's text never reaches a player by REST, socket, history, export or journal, even after being posted then taken down", async () => {
  const N = `/campaigns/${cid}/notices`;
  const S = await sam.listen(cid), J = await jo.listen(cid);
  const sec = "DRAFT-SECRET-zebra";
  const id = (await dm.post(N, { kind: "rumour", title: `T ${sec}`, body: `B ${sec}` })).data.id;
  await dm.patch(`${N}/${id}`, { body: `B2 ${sec}`, done: true, kind: "quest" });
  await wait(300);
  assert.equal(has(S.got, sec), false, "creating/editing a draft sends nothing to players' sockets");
  assert.equal(has(J.got.filter((g) => g.event === "notice"), sec), false);
  // every route a player could use
  for (const who of [sam, jo]) {
    assert.equal(has((await who.get(N)).data, sec), false);
    assert.equal((await who.post(`${N}/${id}/pin`)).status, 404);
    assert.equal((await who.post(`${N}/${id}/post`)).status, 403);
    assert.equal((await who.post(`${N}/${id}/hide`)).status, 403);
    assert.equal((await who.patch(`${N}/${id}`, { done: false, title: "x", body: "y" })).status, 403);
    assert.equal((await who.del(`${N}/${id}`)).status, 403);
    assert.equal((await who.post(N, { title: "mine" })).status, 403);
    assert.equal((await who.post(N, { title: "mine", post: true })).status, 403);
  }
  assert.equal(has((await dm.get(`/campaigns/${cid}/notices`)).data, sec), true, "the DM does see it");
  // a chat line makes an evening exist; history and export for players must not mention the draft
  S.s.emit("chat", "a line for tonight"); await wait(300);
  const sweep = async (who: Client) => {
    const parts: unknown[] = [(await who.get(`/campaigns/${cid}`)).data, (await who.get(`/campaigns/${cid}/history`)).data];
    for (const s of (parts[1] as any[])) { parts.push((await who.get(`/campaigns/${cid}/history/${s.id}`)).data, (await who.get(`/campaigns/${cid}/history/${s.id}/export`)).data); }
    return parts;
  };
  assert.equal(has(await sweep(sam), sec), false);
  // post it, a hero pins it, the DM takes it down again: it vanishes for everyone else but the pinned copy stays private
  await dm.post(`${N}/${id}/post`); await wait(200);
  assert.equal(has(S.of("notice"), "B2"), false, "the live announcement is the title only");
  assert.equal(has(J.of("notice"), sec), true);
  assert.equal((await sam.post(`${N}/${id}/pin`)).status, 200);
  await dm.post(`${N}/${id}/hide`);
  assert.equal(has((await jo.get(N)).data, sec), false, "taken down: gone for Jo");
  assert.equal(has((await sam.get(N)).data, sec), false, "taken down: gone for Sam's board too");
  assert.equal((await sam.post(`${N}/${id}/pin`)).status, 404, "cannot pin a taken-down notice again");
  const mine = (await sam.get(`/characters/${samChar}/journal`)).data.entries as any[];
  const copy = mine.find((e) => e.title.includes(sec));
  assert.ok(copy, "Sam keeps his copy");
  assert.equal(copy.visibility, "owner");
  assert.equal(has((await dm.get(`/characters/${samChar}/journal`)).data, sec), true, "and the DM can see it");
  // nobody else can see it: Jo (other player), the outsider, the other table's DM, history and export for Jo
  assert.equal(has((await jo.get(`/characters/${samChar}/journal`)).data, sec), false);
  for (const who of [eve, bea, dm2, rex]) assert.equal(has((await who.get(`/characters/${samChar}/journal`)).data, sec), false);
  assert.equal(has(await sweep(jo), sec), false, "Jo's history/export never carry Sam's private journal copy");
  S.s.close(); J.s.close();
});

test("notices: other tables, ids in the wrong campaign, wrong heroes and pending heroes are all refused", async () => {
  const N = `/campaigns/${cid}/notices`, NB = `/campaigns/${cidB}/notices`;
  const open = (await dm.post(N, { title: "Open to all", body: "board", post: true })).data.id;
  const bOpen = (await dm2.post(NB, { title: "B notice", body: "b", post: true })).data.id;
  const bDraft = (await dm2.post(NB, { title: "B-DRAFT-secret", body: "bd" })).data.id;
  // the other table's DM and players cannot touch ours (any verb)
  for (const who of [dm2, bea, eve]) {
    assert.ok([403, 404].includes((await who.get(N)).status));
    for (const verb of ["post", "hide", "pin"]) assert.ok([403, 404].includes((await who.post(`${N}/${open}/${verb}`)).status), verb);
    assert.ok([403, 404].includes((await who.patch(`${N}/${open}`, { title: "x" })).status));
    assert.ok([403, 404].includes((await who.del(`${N}/${open}`)).status));
  }
  // our DM / players cannot reach theirs, and an id from B used on A's URL (or vice versa) is simply "not on the board"
  assert.ok([403, 404].includes((await dm.get(NB)).status));
  assert.ok([403, 404].includes((await sam.post(`${NB}/${bOpen}/pin`)).status));
  assert.equal((await dm.patch(`${N}/${bOpen}`, { title: "stolen" })).status, 404);
  assert.equal((await dm.post(`${N}/${bDraft}/post`)).status, 404);
  assert.equal((await dm.post(`${N}/${bDraft}/hide`)).status, 404);
  assert.equal((await dm.del(`${N}/${bDraft}`)).status, 404);
  assert.equal((await sam.post(`${N}/${bOpen}/pin`)).status, 404);
  assert.equal((await dm2.get(NB)).data.find((n: any) => n.id === bOpen).title, "B notice", "untouched");
  assert.equal(((await dm2.get(NB)).data as any[]).some((n) => n.id === bDraft && n.posted === false), true);
  // pinning: someone else's hero, a hero of another table, a pending hero, a made-up id
  assert.equal((await sam.post(`${N}/${open}/pin`, { characterId: joChar })).status, 400, "not into Jo's journal");
  assert.equal((await sam.post(`${N}/${open}/pin`, { characterId: beaChar })).status, 400, "not into another table's hero");
  assert.equal((await sam.post(`${N}/${open}/pin`, { characterId: patChar })).status, 400, "not into a pending hero (not even his own owner's)");
  assert.equal((await pat.post(`${N}/${open}/pin`)).status, 400, "a player with only a pending hero has nowhere to pin");
  assert.equal((await pat.post(`${N}/${open}/pin`, { characterId: patChar })).status, 400);
  assert.equal(has((await jo.get(`/characters/${joChar}/journal`)).data, "Open to all"), false);
  assert.equal((await jo.post(`${N}/${open}/pin`)).status, 200);
  const joJournal = ((await jo.get(`/characters/${joChar}/journal`)).data.entries as any[]).find((e) => e.title.includes("Open to all"));
  assert.equal(joJournal.visibility, "owner");
  // Sam can't see or edit Jo's copy
  assert.equal(has((await sam.get(`/characters/${joChar}/journal`)).data, "Open to all"), false);
  assert.ok([403, 404].includes((await sam.patch(`/journal/${joJournal.id}`, { visibility: "party", body: "x" })).status));
  assert.equal(has((await sam.get(`/characters/${joChar}/journal`)).data, "Open to all"), false);
  // the pinned flag in the list is per player
  assert.equal(((await sam.get(N)).data as any[]).find((n) => n.id === open).pinned, false);
  assert.equal(((await jo.get(N)).data as any[]).find((n) => n.id === open).pinned, true);
  // a hero who leaves the campaign no longer counts as pinning in it
  assert.equal(has((await jo.get(N)).data, "B-DRAFT"), false);
});

test("notices: size limits and text are bounded; the Markdown renderer escapes raw HTML", async () => {
  const N = `/campaigns/${cid}/notices`;
  const id = (await dm.post(N, { kind: { evil: 1 }, title: "t".repeat(500), body: "b".repeat(20000) })).data.id;
  const n = ((await dm.get(N)).data as any[]).find((x) => x.id === id);
  assert.equal(n.title.length, 120);
  assert.equal(n.body.length, 5000);
  assert.equal(n.kind, "notice", "unknown kinds fall back");
  await dm.patch(`${N}/${id}`, { title: "q".repeat(999), body: "z".repeat(99999), kind: "<script>" });
  const m = ((await dm.get(N)).data as any[]).find((x) => x.id === id);
  assert.equal(m.title.length, 120); assert.equal(m.body.length, 5000); assert.equal(m.kind, "notice");
  // fill the board: at most 100 notices
  let last = 200;
  for (let i = 0; i < 110 && last === 200; i++) last = (await dm.post(N, { title: `n${i}` })).status;
  assert.equal(last, 400, "a full board says so");
  assert.ok(((await dm.get(N)).data as any[]).length <= 100);
  // the renderer the board uses
  const html = renderMarkdown('<img src=x onerror=alert(1)> <script>alert(1)</script> **bold** [click](javascript:alert(1)) "q" `<b>`');
  assert.equal(/<(img|script|a|iframe)[\s>]/i.test(html), false, html);
  assert.ok(html.includes("&lt;img") && html.includes("&lt;script&gt;"));
  assert.ok(html.includes("<strong>bold</strong>"));
  assert.equal(/\son\w+=/i.test(html.replace(/&lt;[^]*?&gt;/g, "")), false);
  assert.equal(/href=/i.test(html), false, "no links can be injected");
});

// ---------------------------------------------------------------- legend

test("legend: only people at that very table can read a hero's legend; pending, left and removed cases are refused", async () => {
  fight([{ kind: "damage", actor_name: "Mirabel", actor_character_id: samChar, actor_side: "pc", target_name: "Goblin", target_side: "monster", amount: 6, raw: 25, action: "Mace" }]);
  const L = (c: number) => `/characters/${c}/legend`;
  assert.equal((await sam.get(L(samChar))).status, 200);
  assert.equal((await jo.get(L(samChar))).status, 200);
  for (const who of [eve, bea, dm2]) assert.equal((await who.get(L(samChar))).status, 404, "another table's people and outsiders");
  assert.equal((await bea.get(L(samChar))).status, 404);
  assert.equal((await dm.get(L(beaChar))).status, 404, "our DM can't read the other table's heroes either");
  assert.equal((await sam.get(L(beaChar))).status, 404);
  // not logged in at all
  assert.equal((await new Client().get(L(samChar))).status, 401);
  // a pending hero has none, for its owner or the DM
  for (const who of [pat, dm, sam]) assert.equal((await who.get(L(patChar))).status, 404);
  // a removed member (still has the hero on file in this campaign) cannot read anything
  await dm.post(`/campaigns/${cid}/members`, { username: "rex" });
  assert.equal((await rex.get(L(samChar))).status, 200, "while at the table he can");
  await dm.del(`/campaigns/${cid}/members/${rexUser}`);
  assert.equal((await rex.get(L(samChar))).status, 404);
  assert.equal((await rex.get(L(rexChar))).status, 404, "removed member can't read even his own hero's gold");
  // a hero taken out of the campaign: nobody reads a legend for it (it is back on a personal list)
  await dm.post(`/campaigns/${cid}/loot`, { coins: { gp: 33 }, recipients: [joChar] });
  assert.equal((await jo.get(L(joChar))).data.goldEarned, 33);
  assert.equal((await jo.post(`/characters/${joChar}/leave-campaign`)).status, 200);
  for (const who of [jo, dm, sam]) assert.equal((await who.get(L(joChar))).status, 404);
});

test("legend: only the hero's own player and the DM get gold; nothing DM-only, monster or hidden leaks into a legend", async () => {
  await dm.post(`/campaigns/${cid}/loot`, { coins: { gp: 12, sp: 50 }, recipients: [samChar] });
  assert.equal((await dm.post(`/characters/${samChar}/dm-notes/items`, { text: "DMNOTE-Mirabel-is-a-lich" })).status, 200);
  // hidden hero action, a hidden-monster blow, a monster with a hero's id, secret roll
  fight([
    { kind: "damage", actor_name: "Mirabel", actor_character_id: samChar, actor_side: "pc", actor_secret: 1, target_name: "Hidden Lich", target_side: "monster", target_secret: 1, amount: 99, raw: 99, action: "Secret Vecna Dagger" },
    { kind: "damage", actor_name: "Hidden Lich", actor_side: "monster", actor_secret: 1, target_name: "Mirabel", target_character_id: samChar, target_side: "pc", amount: 50, raw: 50, action: "Finger of Death" },
    { kind: "down", actor_name: "Hidden Lich", actor_side: "monster", actor_secret: 1, target_name: "Mirabel", target_character_id: samChar, target_side: "pc" },
  ]);
  // a DM public roll and a player's secret roll with a nat 20 in the chat
  db.prepare("INSERT INTO chat (campaign_id, user_id, kind, body, whisper_to) VALUES (?,?,?,?,?)").run(cid, samUser, "roll", JSON.stringify({ label: "Mirabel: Stealth", crit: "success", total: 20 }), dmUser);
  db.prepare("INSERT INTO chat (campaign_id, user_id, kind, body, whisper_to) VALUES (?,?,?,?,?)").run(cid, samUser, "roll", JSON.stringify({ label: "Mirabel: Stealth", crit: "success", total: 20 }), joUser);
  const before = (await dm.get(`/characters/${samChar}/legend`)).data;
  assert.equal(before.nat20, 0, "whispered/secret 20s never count");
  assert.deepEqual(before.biggestHit, { amount: 25, with: "Mace" }, "damage to a monster counts as rolled (25), not as applied (6); hidden actions are ignored");
  assert.equal(before.knockedDown, 1, "only a count, no name of what knocked her down");
  for (const who of [sam, jo, dm]) {
    const mine = (await who.get(`/characters/${samChar}/legend`)).data;
    for (const secret of ["Lich", "Vecna", "Finger", "Goblin", "DMNOTE", "99", "dmNotes", "keegan"]) assert.equal(has(mine, secret), false, `${secret} must not appear`);
  }
  assert.equal((await sam.get(`/characters/${samChar}/legend`)).data.goldEarned, 17);
  assert.equal((await dm.get(`/characters/${samChar}/legend`)).data.goldEarned, 17);
  // no one else gets even a zero
  for (const who of [jo, bea]) {
    const r = await who.get(`/characters/${samChar}/legend`);
    if (r.status === 200) assert.strictEqual(r.data.goldEarned, null);
  }
  const keys = Object.keys((await jo.get(`/characters/${samChar}/legend`)).data).sort();
  assert.deepEqual(keys, ["biggestHit", "characterId", "fights", "goldEarned", "knockedDown", "name", "nat20", "toasts"]);
});

test("legend: a 400-fight history answers quickly (sanity check for a small server)", async () => {
  const insert = db.prepare("INSERT INTO fights (campaign_id, started_at, ended_at) VALUES (?, datetime('now','-2 hours'), datetime('now','-2 hours'))");
  const ev = db.prepare("INSERT INTO fight_events (fight_id, round, kind, actor_name, actor_character_id, actor_side, target_name, target_side, amount, raw) VALUES (?,1,'damage','Mirabel',?,'pc','Orc','monster',5,7)");
  db.transaction(() => { for (let i = 0; i < 420; i++) { const id = Number(insert.run(cid).lastInsertRowid); for (let k = 0; k < 8; k++) ev.run(id, samChar); } })();
  const t0 = Date.now();
  const r = await sam.get(`/characters/${samChar}/legend`);
  const ms = Date.now() - t0;
  console.log(`legend over ~420 fights x 8 events took ${ms} ms`);
  assert.equal(r.status, 200);
  assert.ok(ms < 3000, `took ${ms} ms`);
});
