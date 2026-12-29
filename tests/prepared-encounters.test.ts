// Prepared encounters: the DM saves an encounter with notes ahead of time and starts it in one go (monsters on the map, in
// the turn order); players can't see or start them. Earlier AI answers can be removed from the list without losing the cost record.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { freePort } from "./port.ts";

const PORT = freePort();
const B = `http://localhost:${PORT}/api`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "gnoll-prepared-"));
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
  delete = (u: string) => this.call("DELETE", u);
}

const dm = new Client(), sam = new Client();
let campaignId = 0, encId = 0;

before(async () => {
  server = spawn(process.execPath, ["--import", "tsx", "server/index.ts"], { env: { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, ANTHROPIC_API_KEY: "" }, stdio: "ignore" });
  for (let i = 0; i < 50; i++) {
    try { await fetch(`${B}/status`); break; } catch { await new Promise((r) => setTimeout(r, 200)); }
  }
  await dm.post("/register", { username: "keegan", password: "password1" });
  campaignId = (await dm.post("/campaigns", { name: "Prep Test", rulesVersion: "2014" })).data.id;
  const code = (await dm.post("/invites", { uses: 1, campaignId })).data.code;
  await sam.post("/register", { username: "sam", displayName: "Sam", password: "password1", inviteCode: code });
});
after(() => { server.kill(); fs.rmSync(dataDir, { recursive: true, force: true }); });

test("a prepared encounter keeps its notes, and only the DM can see or start it", async () => {
  const r = await dm.post(`/campaigns/${campaignId}/encounters`, { name: "Goblin ambush", notes: "They hide in the ferns; flee at half HP", monsters: [{ name: "Goblin", cr: "1/4", count: 3, srdName: "Goblin" }, { name: "Wolf", cr: "1/4", count: 1, srdName: "Wolf" }] });
  encId = r.data.id;
  // an older screen that saves without notes doesn't wipe them
  await dm.put(`/campaigns/${campaignId}/encounters/${encId}`, { name: "Goblin ambush", monsters: [{ name: "Goblin", cr: "1/4", count: 4, srdName: "Goblin" }, { name: "Wolf", cr: "1/4", count: 1, srdName: "Wolf" }] });
  const list = (await dm.get(`/campaigns/${campaignId}/encounters`)).data;
  assert.equal(list[0].notes, "They hide in the ferns; flee at half HP");
  assert.equal(list[0].monsters[0].count, 4);
  assert.equal(list[0].lastStartedAt, null);
  assert.equal((await sam.get(`/campaigns/${campaignId}/encounters`)).status, 403);
  assert.equal((await sam.post(`/campaigns/${campaignId}/encounters/${encId}/start`, {})).status, 403);
});

test("starting it needs a map on the table, then puts every monster on it and in the turn order", async () => {
  const noMap = await dm.post(`/campaigns/${campaignId}/encounters/${encId}/start`, {});
  assert.equal(noMap.status, 400);
  assert.match(noMap.data.error, /map/i);
  const mapId = (await dm.post(`/campaigns/${campaignId}/maps/generate`, { cols: 20, rows: 16, seed: 2, rooms: 4, theme: "stone", name: "Woods" })).data.id;
  await dm.post(`/campaigns/${campaignId}/active-map`, { mapId });
  const s = await dm.post(`/campaigns/${campaignId}/encounters/${encId}/start`, { hidden: true, initiative: "each" });
  assert.equal(s.status, 200);
  assert.equal(s.data.added, 5);
  const Database = (await import("better-sqlite3")).default;
  const db = new Database(path.join(dataDir, "grumbling-gnoll.db"), { readonly: true });
  const tokens = db.prepare("SELECT name, hidden FROM tokens WHERE map_id = ?").all(mapId) as any[];
  const init = JSON.parse((db.prepare("SELECT initiative FROM campaigns WHERE id = ?").get(campaignId) as any).initiative);
  db.close();
  assert.equal(tokens.length, 5);
  assert.ok(tokens.every((t) => t.hidden), "started hidden (so players don't see them)");
  assert.equal(init.entries.length, 5, "everyone is in the turn order");
  assert.ok((await dm.get(`/campaigns/${campaignId}/encounters`)).data[0].lastStartedAt, "remembers when it was started");
});

test("an earlier AI answer can be removed from the list; the cost record stays", async () => {
  // write a fake earlier answer straight into this test server's database
  const Database = (await import("better-sqlite3")).default;
  const db = new Database(path.join(dataDir, "grumbling-gnoll.db"));
  const id = Number(db.prepare("INSERT INTO ai_history (campaign_id, user_id, kind, prompt, output, input_tokens, output_tokens, model, cost_usd) VALUES (?, 1, 'assist:npc', 'a fence', 'Old Mags', 10, 10, 'm', 0.05)").run(campaignId).lastInsertRowid);
  assert.equal((await dm.get(`/campaigns/${campaignId}/ai/history`)).data.length, 1);
  assert.equal((await sam.delete(`/campaigns/${campaignId}/ai/history/${id}`)).status, 403);
  assert.equal((await dm.delete(`/campaigns/${campaignId}/ai/history/${id}`)).status, 200);
  assert.equal((await dm.get(`/campaigns/${campaignId}/ai/history`)).data.length, 0);
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM ai_history WHERE id = ?").get(id) as any).n, 1, "the cost record is kept for the monthly limit");
  assert.equal((await dm.delete(`/campaigns/${campaignId}/ai/history/${id}`)).status, 404);
  db.close();
});
