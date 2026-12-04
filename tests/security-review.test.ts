// Security review: sign-in safety, sockets (origin, flood, revoked sessions), outsiders and anonymous visitors on every campaign route.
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
const ROOT = `http://localhost:${PORT}`;
const B = `${ROOT}/api`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "gnoll-secrev-"));
let server: ChildProcess;

class Client {
  cookie = "";
  async call(method: string, url: string, body?: unknown) {
    const r = await fetch(B + url, { method, headers: { "content-type": "application/json", cookie: this.cookie }, body: body ? JSON.stringify(body) : undefined });
    const sc = r.headers.get("set-cookie");
    if (sc && !/Max-Age=0|Expires=Thu, 01 Jan 1970/i.test(sc)) this.cookie = sc.split(";")[0];
    const text = await r.text();
    let data: any = text;
    try { data = JSON.parse(text); } catch { /* not JSON */ }
    return { status: r.status, data };
  }
  get = (u: string) => this.call("GET", u);
  post = (u: string, b: unknown = {}) => this.call("POST", u, b);
  patch = (u: string, b: unknown) => this.call("PATCH", u, b);
  delete = (u: string) => this.call("DELETE", u);
}
const dm = new Client(), sam = new Client(), outsider = new Client(), anon = new Client();
let campaignId = 0;
const sockets: Socket[] = [];

function connect(c: Client, extra: Record<string, string> = {}): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const s = ioClient(ROOT, { extraHeaders: { cookie: c.cookie, ...extra }, transports: ["websocket"], reconnection: false });
    sockets.push(s);
    s.on("connect", () => resolve(s));
    s.on("connect_error", reject);
  });
}

before(async () => {
  server = spawn(process.execPath, ["--import", "tsx", "server/index.ts"], { env: { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, ANTHROPIC_API_KEY: "" }, stdio: "ignore" });
  for (let i = 0; i < 50; i++) {
    try { await fetch(`${B}/status`); break; } catch { await new Promise((r) => setTimeout(r, 200)); }
  }
  await dm.post("/register", { username: "keegan", password: "password1" });
  campaignId = (await dm.post("/campaigns", { name: "Camp", rulesVersion: "2014" })).data.id;
  const code = (await dm.post("/invites", { uses: 3, campaignId })).data.code;
  await sam.post("/register", { username: "sam", displayName: "Sam", password: "password1", inviteCode: code });
  const code2 = (await dm.post("/invites", { uses: 1 })).data.code;
  await outsider.post("/register", { username: "olly", displayName: "Olly", password: "password1", inviteCode: code2 });
});
after(() => { for (const s of sockets) s.close(); server.kill(); fs.rmSync(dataDir, { recursive: true, force: true }); });

test("passwords longer than 200 characters are refused", async () => {
  const long = "a".repeat(201);
  assert.equal((await dm.post("/me/password", { current: "password1", next: long })).status, 400);
  assert.equal((await dm.post("/users/2/reset-password", { password: long })).status, 400);
  assert.equal((await new Client().post("/login", { username: "keegan", password: long })).status, 401);
});

test("an expired session is not logged in", async () => {
  const db = new Database(path.join(dataDir, "grumbling-gnoll.db"));
  db.prepare("INSERT INTO sessions (token, user_id, expires_at) VALUES ('old-token', 1, ?)").run(Date.now() - 1000);
  db.close();
  const c = new Client();
  c.cookie = "tt_session=old-token";
  assert.equal((await c.get("/campaigns")).status, 401);
});

test("every campaign route refuses anonymous visitors and outsiders", async () => {
  const paths = ["", "/maps", "/handouts", "/scene-cards", "/spotlight", "/night/preview", "/loot", "/ai/history", "/ambience", "/notices", "/history", "/fights", "/compendium", "/recaps", "/dashboard", "/adventures", "/conversions", "/chat/export", "/approvals", "/encounters"];
  for (const p of paths) {
    const url = `/campaigns/${campaignId}${p}`;
    assert.equal((await anon.get(url)).status, 401, `anonymous ${url}`);
    const r = await outsider.get(url);
    assert.ok(r.status === 404 || r.status === 403, `outsider got ${r.status} on ${url}`);
  }
  // players can't use DM-only routes either
  for (const p of ["/maps", "/handouts", "/scene-cards", "/spotlight", "/night/preview", "/loot", "/ai/history", "/adventures", "/conversions"]) {
    assert.equal((await sam.get(`/campaigns/${campaignId}${p}`)).status, 403, `player ${p}`);
  }
  for (const [p, b] of [["/suspense", { characterId: 1, kind: "skill", key: "stealth" }], ["/break", {}], ["/scene-cards/show", { title: "x" }], ["/toast", { toUserId: 1 }]] as [string, object][]) {
    const r = await outsider.post(`/campaigns/${campaignId}${p}`, b);
    assert.ok(r.status === 404 || r.status === 403, `outsider post ${p} got ${r.status}`);
  }
  assert.equal((await outsider.post(`/campaigns/${campaignId}/suspense/roll`, {})).status, 404);
  assert.equal((await outsider.get("/ai/settings")).status, 403);
  assert.equal((await sam.get("/admin/backup")).status, 403);
  assert.equal((await anon.get("/admin/backup")).status, 401);
});

test("campaign data never carries Discord links or the AI key to players", async () => {
  await dm.patch(`/campaigns/${campaignId}`, { discord: { webhook: "https://discord.com/api/webhooks/123456/secret_token-abc", dmWebhook: "" } });
  const forPlayer = JSON.stringify((await sam.get(`/campaigns/${campaignId}`)).data) + JSON.stringify((await sam.get("/campaigns")).data);
  assert.equal(forPlayer.includes("secret_token"), false);
  assert.equal(forPlayer.includes("webhooks"), false);
});

test("uploads need a login", async () => {
  assert.equal((await fetch(`${ROOT}/uploads/abc.png`)).status, 401);
});

test("a web page on another site can't open the live table", async () => {
  await assert.rejects(connect(sam, { origin: "https://evil.example" }));
  const ok = await connect(sam, { origin: ROOT });
  assert.ok(ok.connected);
});

test("a revoked session loses its live connection (logout, password reset)", async () => {
  const c = new Client();
  await c.post("/login", { username: "sam", password: "password1" });
  const s = await connect(c);
  const closed = new Promise<void>((r) => s.on("disconnect", () => r()));
  await c.post("/logout");
  await Promise.race([closed, new Promise((_, rej) => setTimeout(() => rej(new Error("still connected after logout")), 3000))]);

  const s2 = await connect(sam);
  const closed2 = new Promise<void>((r) => s2.on("disconnect", () => r()));
  const samId = (await sam.get("/status")).data.user.id;
  assert.equal((await dm.post(`/users/${samId}/reset-password`, { password: "newpassword1" })).status, 200);
  await Promise.race([closed2, new Promise((_, rej) => setTimeout(() => rej(new Error("still connected after reset")), 3000))]);
  assert.equal((await sam.get("/campaigns")).status, 401);
  assert.equal((await sam.post("/login", { username: "sam", password: "newpassword1" })).status, 200);
});

test("a flood of chat messages is cut off", async () => {
  const s = await connect(sam);
  s.emit("join", campaignId);
  await new Promise((r) => setTimeout(r, 300));
  for (let i = 0; i < 100; i++) s.emit("chat", `spam ${i}`);
  await new Promise((r) => setTimeout(r, 800));
  const history = (await sam.get(`/campaigns/${campaignId}/chat/export`)).data as string;
  const n = history.split("\n").filter((l) => l.includes("spam")).length;
  assert.ok(n > 0 && n <= 40, `expected at most 40 saved, got ${n}`);
});

test("a player can't pile up unlimited turn-order entries", async () => {
  const db = new Database(path.join(dataDir, "grumbling-gnoll.db"));
  const entries = Array.from({ length: 100 }, (_, i) => ({ id: i + 1, name: `e${i}`, init: 5, dex: 0, hidden: false, ownerId: 1, tokenId: null }));
  db.prepare("UPDATE campaigns SET initiative = ? WHERE id = ?").run(JSON.stringify({ round: 1, turn: 0, entries }), campaignId);
  db.close();
  const s = await connect(sam);
  s.emit("join", campaignId);
  await new Promise((r) => setTimeout(r, 300));
  s.emit("initiative", { op: "add", name: "one more", init: 5 });
  await new Promise((r) => setTimeout(r, 300));
  const db2 = new Database(path.join(dataDir, "grumbling-gnoll.db"), { readonly: true });
  const state = JSON.parse((db2.prepare("SELECT initiative FROM campaigns WHERE id = ?").get(campaignId) as any).initiative);
  db2.close();
  assert.equal(state.entries.length, 100);
});
