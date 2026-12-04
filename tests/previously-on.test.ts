// "Previously on...": players get the newest shared recap once, never the DM's notes, never an unshared one.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { freePort } from "./port.ts";

const PORT = freePort();
const B = `http://localhost:${PORT}/api`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "gnoll-prev-"));
let server: ChildProcess;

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
}
const dm = new Client(), sam = new Client(), jo = new Client(), eve = new Client();
let cid = 0, db: Database.Database;
const recap = (title: string, shared = 0) => Number(db.prepare("INSERT INTO session_recaps (campaign_id, title, player_recap, dm_notes, shared) VALUES (?,?,?,?,?)").run(cid, title, `${title}: the party fought the goblins.`, `${title} SECRET: the baron is a vampire`, shared).lastInsertRowid);
const has = (x: unknown, s: string) => JSON.stringify(x ?? null).includes(s);

before(async () => {
  server = spawn(process.execPath, ["--import", "tsx", "server/index.ts"], { env: { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, ANTHROPIC_API_KEY: "" }, stdio: "ignore" });
  for (let i = 0; i < 50; i++) { try { await fetch(`${B}/status`); break; } catch { await new Promise((r) => setTimeout(r, 200)); } }
  await dm.post("/register", { username: "keegan", password: "password1" });
  cid = (await dm.post("/campaigns", { name: "Prev", rulesVersion: "2014" })).data.id;
  const code = (await dm.post("/invites", { uses: 2, campaignId: cid })).data.code;
  await sam.post("/register", { username: "sam", displayName: "Sam", password: "password1", inviteCode: code });
  await jo.post("/register", { username: "joanna", displayName: "Jo", password: "password1", inviteCode: code });
  await eve.post("/register", { username: "eve", displayName: "Eve", password: "password1", inviteCode: (await dm.post("/invites", { uses: 1 })).data.code });
  db = new Database(path.join(dataDir, "grumbling-gnoll.db"));
});
after(() => { db?.close(); server.kill(); fs.rmSync(dataDir, { recursive: true, force: true }); });

test("nothing appears until the DM shares a recap, and the DM's notes never come with it", async () => {
  const draft = recap("Draft night");
  assert.equal((await sam.get(`/campaigns/${cid}/recaps/unseen`)).data, null, "an unshared recap is invisible");
  assert.equal((await sam.post(`/recaps/${draft}/seen`)).status, 404, "can't even mark an unshared recap");
  await dm.post(`/recaps/${draft}/share`);
  const card = (await sam.get(`/campaigns/${cid}/recaps/unseen`)).data;
  assert.equal(card.title, "Draft night");
  assert.match(card.playerRecap, /goblins/);
  assert.equal(has(card, "SECRET"), false);
  assert.equal(has(card, "vampire"), false);
  assert.equal(has(card, "dmNotes"), false);
});

test("each player sees it once, only the newest pops up, and the DM never gets the card", async () => {
  const second = recap("Second night");
  await dm.post(`/recaps/${second}/share`);
  assert.equal((await sam.get(`/campaigns/${cid}/recaps/unseen`)).data.title, "Second night", "the newest one");
  assert.equal((await dm.get(`/campaigns/${cid}/recaps/unseen`)).data, null);
  assert.equal((await sam.post(`/recaps/${second}/seen`)).status, 200);
  assert.equal((await sam.get(`/campaigns/${cid}/recaps/unseen`)).data, null, "Sam read it, and the older one is marked read too");
  assert.equal((await jo.get(`/campaigns/${cid}/recaps/unseen`)).data.title, "Second night", "Jo hasn't read it yet");
  // sharing the same recap again doesn't bring it back
  await dm.post(`/recaps/${second}/share`);
  assert.equal((await sam.get(`/campaigns/${cid}/recaps/unseen`)).data, null);
});

test("outsiders get nothing", async () => {
  assert.equal((await eve.get(`/campaigns/${cid}/recaps/unseen`)).status, 404);
  const some = Number(db.prepare("SELECT MAX(id) AS m FROM session_recaps").get() && (db.prepare("SELECT MAX(id) AS m FROM session_recaps").get() as any).m);
  assert.equal((await eve.post(`/recaps/${some}/seen`)).status, 404);
});
