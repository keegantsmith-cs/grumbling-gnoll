// Only the site owner (admin) can start campaigns; a DM only sees their own campaign's AI numbers.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { freePort } from "./port.ts";

const PORT = freePort();
const B = `http://localhost:${PORT}/api`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "gnoll-admincamp-"));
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
}
const admin = new Client(), player = new Client();
let campaignId = 0;

before(async () => {
  server = spawn(process.execPath, ["--import", "tsx", "server/index.ts"], { env: { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, ANTHROPIC_API_KEY: "" }, stdio: "ignore" });
  for (let i = 0; i < 50; i++) {
    try { await fetch(`${B}/status`); break; } catch { await new Promise((r) => setTimeout(r, 200)); }
  }
  await admin.post("/register", { username: "owner", password: "password1" });
  campaignId = (await admin.post("/campaigns", { name: "Camp" })).data.id;
  const code = (await admin.post("/invites", { uses: 1, campaignId })).data.code;
  await player.post("/register", { username: "pat", displayName: "Pat", password: "password1", inviteCode: code });
});
after(() => { server.kill(); fs.rmSync(dataDir, { recursive: true, force: true }); });

test("the admin can start a campaign", async () => {
  const r = await admin.post("/campaigns", { name: "Second" });
  assert.equal(r.status, 200);
  assert.ok(r.data.id);
});

test("an ordinary player can't start a campaign and gets a friendly message", async () => {
  const r = await player.post("/campaigns", { name: "Sneaky" });
  assert.equal(r.status, 403);
  assert.match(r.data.error, /site owner/i);
  const list = (await player.get("/campaigns")).data as any[];
  assert.ok(!list.some((c) => c.name === "Sneaky"));
});

test("a non-admin who already runs a campaign keeps working as its DM", async () => {
  // Existing live databases may have DMs who aren't admins: make one directly.
  const Database = (await import("better-sqlite3")).default;
  const db = new Database(path.join(dataDir, "grumbling-gnoll.db"));
  const uid = (db.prepare("SELECT id FROM users WHERE username = 'pat'").get() as any).id;
  const cid = Number(db.prepare("INSERT INTO campaigns (name, rules_version, dm_user_id) VALUES ('Pat DM', '2014', ?)").run(uid).lastInsertRowid);
  db.prepare("INSERT INTO campaign_members (campaign_id, user_id, role) VALUES (?,?, 'dm')").run(cid, uid);
  db.prepare("INSERT INTO ai_history (campaign_id, kind, prompt, output, cost_usd) VALUES (?, 'assist:x', 'p', 'o', 1.5)").run(cid);
  db.prepare("INSERT INTO ai_history (campaign_id, kind, prompt, output, cost_usd) VALUES (?, 'assist:x', 'p', 'o', 2.5)").run(campaignId);
  db.close();
  const patch = await player.call("PATCH", `/campaigns/${cid}`, { name: "Pat's table" });
  assert.equal(patch.status, 200);
  assert.equal(((await player.get(`/campaigns/${cid}`)).data as any).isDM, true);
});

test("a non-admin DM sees only their own campaign's AI count, never server spend or the limit", async () => {
  const list = (await player.get("/campaigns")).data as any[];
  const cid = list.find((c) => c.isDM).id;
  const u = (await player.get(`/campaigns/${cid}/ai/usage`)).data;
  assert.equal(u.calls, 1);
  assert.equal(u.estimatedUSD, undefined);
  assert.equal(u.capUSD, undefined);
  assert.equal(u.model, undefined);
});

test("the admin still sees the whole server's AI usage", async () => {
  const u = (await admin.get(`/campaigns/${campaignId}/ai/usage`)).data;
  assert.equal(u.calls, 2);
  assert.equal(u.estimatedUSD, 4);
});
