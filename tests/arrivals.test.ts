// "Pull up a chair": who hears about an arrival, that it is never saved, and that the DM can switch it off.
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
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "gnoll-arrivals-"));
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
  patch = (u: string, b: unknown = {}) => this.call("PATCH", u, b);
  async listen(cid: number) {
    const s: Socket = ioClient(ORIGIN, { extraHeaders: { cookie: this.cookie }, transports: ["websocket"] });
    sockets.push(s);
    const got: { event: string; payload: any }[] = [];
    s.onAny((event, payload) => got.push({ event, payload }));
    await new Promise<void>((res) => s.on("connect", () => res()));
    s.emit("join", cid);
    await wait(300);
    return { s, of: (e: string) => got.filter((g) => g.event === e).map((g) => g.payload) };
  }
}
const dm = new Client(), sam = new Client(), jo = new Client(), eve = new Client();
let cid = 0;

before(async () => {
  server = spawn(process.execPath, ["--import", "tsx", "server/index.ts"], { env: { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, ANTHROPIC_API_KEY: "" }, stdio: "ignore" });
  for (let i = 0; i < 50; i++) { try { await fetch(`${B}/status`); break; } catch { await wait(200); } }
  await dm.post("/register", { username: "keegan", password: "password1" });
  cid = (await dm.post("/campaigns", { name: "Arrivals", rulesVersion: "2014" })).data.id;
  const code = (await dm.post("/invites", { uses: 2, campaignId: cid })).data.code;
  await sam.post("/register", { username: "sam", displayName: "Sam", password: "password1", inviteCode: code });
  await jo.post("/register", { username: "joanna", displayName: "Jo", password: "password1", inviteCode: code });
  await eve.post("/register", { username: "eve", displayName: "Eve", password: "password1", inviteCode: (await dm.post("/invites", { uses: 1 })).data.code });
});
after(() => { sockets.forEach((s) => s.close()); server.kill(); fs.rmSync(dataDir, { recursive: true, force: true }); });

test("an arrival is announced to the others at the table, never to the person arriving, and is not saved in the chat", async () => {
  const j = await jo.listen(cid);
  const D = await dm.listen(cid);
  const S = await sam.listen(cid);
  await wait(200);
  assert.deepEqual(j.of("arrived").map((a) => a.name), ["The DM", "Sam"], "Jo hears the DM and Sam arrive");
  assert.deepEqual(D.of("arrived").map((a) => a.name), ["Sam"], "the DM hears that Sam arrived");
  assert.equal(S.of("arrived").length, 0, "Sam isn't told about himself");
  // never written to the saved chat or the chat history sent to anyone
  const hist = S.of("chatHistory").flat();
  assert.equal(hist.filter((m: any) => m.kind === "arrival").length, 0);
  assert.equal(JSON.stringify(D.of("chatHistory")).includes("has arrived"), false);
  const row = (await import("better-sqlite3")).default(path.join(dataDir, "grumbling-gnoll.db"), { readonly: true });
  try { assert.equal((row.prepare("SELECT COUNT(*) AS n FROM chat WHERE body LIKE '%arrived%'").get() as { n: number }).n, 0); } finally { row.close(); }
});

test("the DM arrives as 'The DM'; a second tab or a quick reconnect is not announced twice", async () => {
  // the DM joined first in the test above, so Sam (already at the table) heard "The DM has arrived" back then
  const D = await dm.listen(cid);
  const before = 0;
  const S = await sam.listen(cid);
  await sam.listen(cid); // Sam opens a second tab: not an arrival
  await wait(200);
  assert.equal(S.of("arrived").length, 0);
  await dm.listen(cid); // second tab
  await wait(200);
  assert.equal(S.of("arrived").length, before, "a second tab isn't a new arrival");
  D.s.close();
  const again = await dm.listen(cid); // bounced connection within two minutes
  await wait(200);
  assert.equal(S.of("arrived").length, before, "a quick reconnect stays quiet");
  assert.equal(again.of("arrived").length, 0);
});

test("outsiders get nothing; only the DM can switch announcements off, and then nobody is announced", async () => {
  const E = await eve.listen(cid);
  assert.equal(E.of("arrived").length, 0);
  assert.equal((await sam.patch(`/campaigns/${cid}`, { announceArrivals: false })).status, 403);
  assert.equal((await dm.get(`/campaigns/${cid}`)).data.announceArrivals, true, "on by default");
  assert.equal((await dm.patch(`/campaigns/${cid}`, { announceArrivals: false })).status, 200);
  assert.equal((await dm.get(`/campaigns/${cid}`)).data.announceArrivals, false);
  const D = await dm.listen(cid);
  const fresh = new Client();
  await fresh.post("/register", { username: "newbie", displayName: "Newbie", password: "password1", inviteCode: (await dm.post("/invites", { uses: 1, campaignId: cid })).data.code });
  await fresh.listen(cid);
  await wait(200);
  assert.equal(D.of("arrived").length, 0, "switched off: no announcement");
});
