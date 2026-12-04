// Toasts: who can raise a mug to whom, what everyone sees, the limits, and the end-of-night awards.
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
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "gnoll-toasts-"));
let server: ChildProcess;
const sockets: Socket[] = [];
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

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
  async listen(cid: number) {
    const s: Socket = ioClient(ORIGIN, { extraHeaders: { cookie: this.cookie }, transports: ["websocket"] });
    sockets.push(s);
    const got: { event: string; payload: any }[] = [];
    s.onAny((event, payload) => got.push({ event, payload }));
    await new Promise<void>((res) => s.on("connect", () => res()));
    s.emit("join", cid);
    await wait(300);
    return { got, of: (e: string) => got.filter((g) => g.event === e).map((g) => g.payload) };
  }
}
const dm = new Client(), sam = new Client(), jo = new Client(), eve = new Client();
let cid = 0, samChar = 0, joChar = 0, samUser = 0, joUser = 0, dmUser = 0;

before(async () => {
  server = spawn(process.execPath, ["--import", "tsx", "server/index.ts"], { env: { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, ANTHROPIC_API_KEY: "" }, stdio: "ignore" });
  for (let i = 0; i < 50; i++) { try { await fetch(`${B}/status`); break; } catch { await wait(200); } }
  await dm.post("/register", { username: "keegan", password: "password1" });
  cid = (await dm.post("/campaigns", { name: "Toasts", rulesVersion: "2014" })).data.id;
  const code = (await dm.post("/invites", { uses: 2, campaignId: cid })).data.code;
  await sam.post("/register", { username: "sam", displayName: "Sam", password: "password1", inviteCode: code });
  await jo.post("/register", { username: "joanna", displayName: "Jo", password: "password1", inviteCode: code });
  await eve.post("/register", { username: "eve", displayName: "Eve", password: "password1", inviteCode: (await dm.post("/invites", { uses: 1 })).data.code });
  samChar = (await sam.post("/characters", { campaignId: cid, data: { name: "Mirabel" } })).data.id;
  joChar = (await jo.post("/characters", { campaignId: cid, data: { name: "Bram" } })).data.id;
  for (const a of (await dm.get(`/campaigns/${cid}/approvals`)).data) await dm.post(`/changes/${a.id}/approve`, {});
  const members = (await dm.get(`/campaigns/${cid}`)).data.members as { id: number; username: string }[];
  samUser = members.find((m) => m.username === "sam")!.id; joUser = members.find((m) => m.username === "joanna")!.id; dmUser = members.find((m) => m.username === "keegan")?.id ?? 1;
});
after(() => { sockets.forEach((s) => s.close()); server.kill(); fs.rmSync(dataDir, { recursive: true, force: true }); });

test("raising a mug: everyone at the table sees it, named by hero; outsiders and self-toasts are refused", async () => {
  const S = await sam.listen(cid), J = await jo.listen(cid);
  assert.equal((await eve.post(`/campaigns/${cid}/toast`, { toUserId: samUser })).status, 404, "outsiders can't");
  assert.equal((await sam.post(`/campaigns/${cid}/toast`, { toUserId: samUser })).status, 400, "not yourself");
  assert.equal((await sam.post(`/campaigns/${cid}/toast`, { toUserId: 99999 })).status, 404);
  assert.equal((await sam.post(`/campaigns/${cid}/toast`, { toUserId: (await eve.get("/me")).data?.id ?? 12345 })).status, 404, "someone who isn't at this table");
  assert.equal((await sam.post(`/campaigns/${cid}/toast`, { toUserId: joUser })).status, 200);
  await wait(300);
  for (const w of [S, J]) {
    const m = w.of("mug").at(-1);
    assert.equal(m.fromName, "Mirabel");
    assert.equal(m.toName, "Bram");
    assert.equal(m.toId, joUser);
  }
  assert.equal((await sam.post(`/campaigns/${cid}/toast`, { toUserId: joUser })).status, 429, "the same person again straight away");
  // a hero can be the target, and the DM can be toasted and can toast
  assert.equal((await jo.post(`/campaigns/${cid}/toast`, { toCharacterId: samChar })).status, 200);
  assert.equal((await sam.post(`/campaigns/${cid}/toast`, { toUserId: dmUser })).status, 200);
  await wait(300);
  assert.equal(J.of("mug").at(-1).toName, "the DM");
  assert.equal((await dm.post(`/campaigns/${cid}/toast`, { toCharacterId: joChar })).status, 200);
});

test("a few a minute at most", async () => {
  const j = new Client();
  await j.post("/register", { username: "tess", displayName: "Tess", password: "password1", inviteCode: (await dm.post("/invites", { uses: 1, campaignId: cid })).data.code });
  const members = (await dm.get(`/campaigns/${cid}`)).data.members as { id: number; username: string }[];
  const tess = members.find((m) => m.username === "tess")!.id;
  // Tess toasts everyone else once, then runs into the per-minute limit
  const targets = [dmUser, samUser, joUser];
  let ok = 0, limited = 0;
  for (let round = 0; round < 3; round++) for (const t of targets) {
    const r = await j.post(`/campaigns/${cid}/toast`, { toUserId: t });
    if (r.status === 200) ok++; else if (r.status === 429) limited++;
  }
  assert.equal(ok, 3, "one each is fine (the same person twice within 15 seconds isn't)");
  assert.ok(limited >= 1);
});

test("the night's awards count toasts: toast of the table and biggest cheerleader (never the DM)", async () => {
  const card = (await dm.get(`/campaigns/${cid}/night/preview`)).data;
  const by = (k: string) => card.awards.find((a: any) => a.key === k);
  assert.ok(by("toasted"), "someone was toasted");
  assert.ok(by("cheer"));
  assert.equal(by("toasted").names.includes("the DM"), false);
  assert.equal(by("cheer").names.includes("the DM"), false);
  for (const a of [by("toasted"), by("cheer")]) assert.match(a.detail, /mug/);
});

test("the per-minute limit stops a flood of toasts to different people", async () => {
  const code = (await dm.post("/invites", { uses: 5, campaignId: cid })).data.code;
  const f = new Client();
  await f.post("/register", { username: "flood", displayName: "Flood", password: "password1", inviteCode: code });
  const ids: number[] = [dmUser, samUser, joUser];
  for (let i = 0; i < 5; i++) {
    const p = new Client();
    await p.post("/register", { username: `extra${i}`, displayName: `Extra${i}`, password: "password1", inviteCode: code });
  }
  const members = (await dm.get(`/campaigns/${cid}`)).data.members as { id: number; username: string }[];
  for (const m of members) if (m.username.startsWith("extra")) ids.push(m.id);
  const results: number[] = [];
  for (const id of ids.slice(0, 8)) results.push((await f.post(`/campaigns/${cid}/toast`, { toUserId: id })).status);
  assert.equal(results.filter((s) => s === 200).length, 6, "six get through");
  assert.ok(results.slice(6).every((s) => s === 429), "then it asks them to slow down");
});
