// AI companions: only the hero's player and the DM see a companion and its chat; the AI is told only the companion's
// personality and the hero's basic sheet (never the DM's campaign notes); the DM can answer as the companion.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { freePort } from "./port.ts";

const PORT = freePort();
const B = `http://localhost:${PORT}/api`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "gnoll-companions-"));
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

import http from "node:http";
import type { AddressInfo } from "node:net";

const dm = new Client(), sam = new Client(), jo = new Client(), outsider = new Client();
let campaignId = 0, samChar = 0;
const claudeSaw: any[] = [];
let claude: http.Server;
const has = (x: unknown, s: string) => JSON.stringify(x ?? null).includes(s);

before(async () => {
  // a stand-in for Claude that answers every request with one line and remembers what it was sent
  claude = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      claudeSaw.push(JSON.parse(body || "{}"));
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ id: "msg_t", type: "message", role: "assistant", model: "claude-opus-5-5", content: [{ type: "text", text: "Smash first, ask later, lad!" }], stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 50, output_tokens: 10 } }));
    });
  });
  await new Promise<void>((ok) => claude.listen(0, "127.0.0.1", () => ok()));
  server = spawn(process.execPath, ["--import", "tsx", "server/index.ts"], { env: { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, ANTHROPIC_API_KEY: "test-key", ANTHROPIC_BASE_URL: `http://127.0.0.1:${(claude.address() as AddressInfo).port}` }, stdio: "ignore" });
  for (let i = 0; i < 50; i++) {
    try { await fetch(`${B}/status`); break; } catch { await new Promise((r) => setTimeout(r, 200)); }
  }
  await dm.post("/register", { username: "keegan", password: "password1" });
  campaignId = (await dm.post("/campaigns", { name: "Companion Test", rulesVersion: "2014" })).data.id;
  const code = (await dm.post("/invites", { uses: 2, campaignId })).data.code;
  await sam.post("/register", { username: "sam", displayName: "Sam", password: "password1", inviteCode: code });
  await jo.post("/register", { username: "joanna", displayName: "Jo", password: "password1", inviteCode: code });
  const code2 = (await dm.post("/invites", { uses: 1 })).data.code;
  await outsider.post("/register", { username: "outsider", password: "password1", inviteCode: code2 });
  samChar = (await sam.post("/characters", { campaignId, data: { name: "Baeron", backstory: "Raised by dwarves." } })).data.id;
  for (const a of (await dm.get(`/campaigns/${campaignId}/approvals`)).data) await dm.post(`/changes/${a.id}/approve`, {});
  await dm.patch(`/campaigns/${campaignId}`, { dmNotes: "SECRET: the innkeeper is a lich" });
});
after(() => { server.kill(); claude.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });

let cid = 0;

test("the DM creates a companion; only its hero's player sees it, and never its personality text", async () => {
  assert.equal((await sam.post(`/campaigns/${campaignId}/companions`, { characterId: samChar, name: "Hack" })).status, 403, "players can't make companions");
  const r = await dm.post(`/campaigns/${campaignId}/companions`, { characterId: samChar, name: "Pulverizer", icon: "🔨", intro: "The hammer hums.", persona: "PERSONA: a gruff dwarven warhammer who calls Baeron 'lad'" });
  assert.equal(r.status, 200);
  cid = r.data.id;
  const forSam = (await sam.get(`/campaigns/${campaignId}/companions`)).data;
  assert.equal(forSam.length, 1);
  assert.equal(forSam[0].name, "Pulverizer");
  assert.equal(has(forSam, "PERSONA"), false, "the player never sees the personality text");
  assert.equal((await jo.get(`/campaigns/${campaignId}/companions`)).data.length, 0, "other players don't even know it exists");
  assert.equal((await outsider.get(`/campaigns/${campaignId}/companions`)).status, 404);
  assert.ok(has((await dm.get(`/campaigns/${campaignId}/companions`)).data, "PERSONA"), "the DM sees it");
  for (const c of [jo, outsider]) {
    assert.equal((await c.get(`/companions/${cid}/messages`)).status, 404);
    assert.equal((await c.post(`/companions/${cid}/messages`, { text: "hi" })).status, 404);
  }
  assert.equal((await sam.patch(`/companions/${cid}`, { persona: "x" })).status, 403);
  assert.equal((await sam.delete(`/companions/${cid}`)).status, 403);
});

test("the player chats with it; the AI gets the personality and Baeron's sheet, never the DM's notes", async () => {
  claudeSaw.length = 0;
  assert.equal((await sam.post(`/companions/${cid}/messages`, { text: "Who should we smash?" })).status, 200);
  const sent = JSON.stringify(claudeSaw[0]);
  assert.ok(sent.includes("PERSONA: a gruff dwarven warhammer"), "the AI is told who it is");
  assert.ok(sent.includes("Baeron") && sent.includes("Raised by dwarves"), "and about its hero");
  assert.equal(sent.includes("innkeeper is a lich"), false, "never the DM's campaign notes");
  const log = (await sam.get(`/companions/${cid}/messages`)).data;
  assert.deepEqual(log.map((m: any) => [m.role, m.text]), [["player", "Who should we smash?"], ["companion", "Smash first, ask later, lad!"]]);
});

test("the DM reads along and can answer as the companion (the player just sees the companion talking)", async () => {
  assert.equal((await dm.post(`/companions/${cid}/messages`, { text: "plain" })).status, 400, "the DM speaks only as the companion");
  assert.equal((await dm.post(`/companions/${cid}/messages`, { text: "Goblins. Always goblins.", asCompanion: true })).status, 200);
  const forDM = (await dm.get(`/companions/${cid}/messages`)).data;
  assert.equal(forDM.at(-1).role, "dm");
  const forSam = (await sam.get(`/companions/${cid}/messages`)).data;
  assert.equal(forSam.at(-1).role, "companion");
  assert.equal(forSam.at(-1).text, "Goblins. Always goblins.");
});

test("the DM adds more context over time; only the DM sees it, and the AI reads it", async () => {
  const n = await dm.post(`/companions/${cid}/notes`, { text: "NOTE: learned the forge-hall burned" });
  assert.equal(n.status, 200);
  for (const c of [sam, jo, outsider]) {
    assert.equal((await c.get(`/companions/${cid}/notes`)).status, 404, "players never see the notes");
    assert.equal((await c.post(`/companions/${cid}/notes`, { text: "x" })).status, 404);
    assert.equal((await c.patch(`/companion-notes/${n.data.id}`, { text: "x" })).status, 404);
    assert.equal((await c.delete(`/companion-notes/${n.data.id}`)).status, 404);
  }
  assert.equal(has((await sam.get(`/campaigns/${campaignId}/companions`)).data, "NOTE:"), false);
  assert.equal((await dm.patch(`/companion-notes/${n.data.id}`, { text: "NOTE: learned the forge-hall burned; wants revenge" })).status, 200);
  claudeSaw.length = 0;
  await sam.post(`/companions/${cid}/messages`, { text: "What's wrong?" });
  assert.ok(JSON.stringify(claudeSaw[0]).includes("wants revenge"), "the AI gets the edited note");
  await dm.delete(`/companion-notes/${n.data.id}`);
  assert.equal((await dm.get(`/companions/${cid}/notes`)).data.length, 0);
});

test("switched off, the companion disappears for the player; removed, it's gone", async () => {
  await dm.patch(`/companions/${cid}`, { enabled: false });
  assert.equal((await sam.get(`/campaigns/${campaignId}/companions`)).data.length, 0);
  assert.equal((await sam.post(`/companions/${cid}/messages`, { text: "hello?" })).status, 404);
  assert.equal((await dm.get(`/companions/${cid}/messages`)).status, 200, "the DM can still read it");
  assert.equal((await dm.delete(`/companions/${cid}`)).status, 200);
  assert.equal((await dm.get(`/companions/${cid}/messages`)).status, 404);
});
