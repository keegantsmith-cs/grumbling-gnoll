// Tavern notice board: drafts stay hidden from players, posting announces once, pinning copies into the hero's own journal.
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
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "gnoll-notices-"));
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
  del = (u: string) => this.call("DELETE", u);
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
let cid = 0, samChar = 0;

before(async () => {
  server = spawn(process.execPath, ["--import", "tsx", "server/index.ts"], { env: { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, ANTHROPIC_API_KEY: "" }, stdio: "ignore" });
  for (let i = 0; i < 50; i++) { try { await fetch(`${B}/status`); break; } catch { await wait(200); } }
  await dm.post("/register", { username: "keegan", password: "password1" });
  cid = (await dm.post("/campaigns", { name: "Notices", rulesVersion: "2014" })).data.id;
  const code = (await dm.post("/invites", { uses: 2, campaignId: cid })).data.code;
  await sam.post("/register", { username: "sam", displayName: "Sam", password: "password1", inviteCode: code });
  await jo.post("/register", { username: "joanna", displayName: "Jo", password: "password1", inviteCode: code });
  samChar = (await sam.post("/characters", { campaignId: cid, data: { name: "Mirabel" } })).data.id;
  for (const a of (await dm.get(`/campaigns/${cid}/approvals`)).data) await dm.post(`/changes/${a.id}/approve`, {});
  await eve.post("/register", { username: "eve", displayName: "Eve", password: "password1", inviteCode: (await dm.post("/invites", { uses: 1 })).data.code });
});
after(() => { sockets.forEach((s) => s.close()); server.kill(); fs.rmSync(dataDir, { recursive: true, force: true }); });


test("hidden drafts are invisible to players until the DM posts them; only the DM can write or change notices", async () => {
  const N = `/campaigns/${cid}/notices`;
  const draft = (await dm.post(N, { kind: "rumour", title: "The mayor is a doppelganger", body: "Secret: it's true." })).data.id;
  const open = (await dm.post(N, { kind: "quest", title: "Rats in the cellar", body: "50 gp reward", post: true })).data.id;
  const dmList = (await dm.get(N)).data as any[];
  assert.equal(dmList.length, 2);
  assert.equal(dmList.find((n) => n.id === draft).posted, false);
  const samList = (await sam.get(N)).data as any[];
  assert.deepEqual(samList.map((n) => n.id), [open], "players only get posted notices");
  assert.equal(JSON.stringify(samList).includes("doppelganger"), false);
  assert.equal(samList[0].posted, undefined, "players don't even get the draft flag");
  assert.equal(samList[0].createdAt, undefined);
  assert.equal((await sam.post(N, { title: "I am the DM now" })).status, 403);
  assert.equal((await sam.patch(`${N}/${open}`, { title: "hacked" })).status, 403);
  assert.equal((await sam.post(`${N}/${draft}/post`)).status, 403);
  assert.equal((await sam.del(`${N}/${open}`)).status, 403);
  assert.equal((await eve.get(N)).status, 404, "outsiders see nothing");
  assert.equal((await dm.post(N, { title: "  " })).status, 400);
  // a player cannot pin (or even find) a draft
  assert.equal((await sam.post(`${N}/${draft}/pin`)).status, 404);
  // posting announces once, to everybody at the table, with only the title
  const S = await sam.listen(cid), D = await dm.listen(cid);
  assert.equal((await dm.post(`${N}/${draft}/post`)).status, 200);
  await wait(300);
  assert.deepEqual(S.of("notice").map((n) => n.title), ["The mayor is a doppelganger"]);
  assert.equal(JSON.stringify(S.of("notice")).includes("Secret"), false, "the announcement carries the title only");
  assert.equal(D.of("notice").length, 1);
  await dm.post(`${N}/${draft}/post`);
  await wait(200);
  assert.equal(S.of("notice").length, 1, "re-posting something already up is quiet");
  // taking it down hides it again
  assert.equal((await dm.post(`${N}/${draft}/hide`)).status, 200);
  assert.deepEqual(((await sam.get(N)).data as any[]).map((n) => n.id), [open]);
  assert.equal((await sam.post(`${N}/${draft}/pin`)).status, 404);
});

test("pinning copies a posted notice into the hero's own private journal, once", async () => {
  const N = `/campaigns/${cid}/notices`;
  const id = ((await sam.get(N)).data as any[])[0].id;
  assert.equal((await dm.post(`${N}/${id}/pin`)).status, 400, "the DM has no hero to pin to");
  assert.equal((await eve.post(`${N}/${id}/pin`)).status, 404);
  const r = await sam.post(`${N}/${id}/pin`);
  assert.equal(r.status, 200); assert.equal(r.data.already, false); assert.equal(r.data.characterName, "Mirabel");
  assert.equal((await sam.post(`${N}/${id}/pin`)).data.already, true, "no duplicates");
  assert.equal(((await sam.get(N)).data as any[])[0].pinned, true);
  const j = (await sam.get(`/characters/${samChar}/journal`)).data.entries as any[];
  const e = j.filter((x) => x.title.includes("Rats in the cellar"));
  assert.equal(e.length, 1);
  assert.equal(e[0].visibility, "owner", "private to Mirabel's player and the DM");
  // someone else's hero can't be named
  assert.equal((await sam.post(`${N}/${id}/pin`, { characterId: 999999 })).status, 400);
  // if the player deletes the journal entry, they can pin again
  await sam.del(`/journal/${e[0].id}`);
  assert.equal((await sam.post(`${N}/${id}/pin`)).data.already, false);
  // edits and "done" show for everyone; delete removes it
  assert.equal((await dm.patch(`${N}/${id}`, { done: true, body: "Paid in full" })).status, 200);
  const after = ((await sam.get(N)).data as any[])[0];
  assert.equal(after.done, true); assert.equal(after.body, "Paid in full");
  assert.equal((await dm.del(`${N}/${id}`)).status, 200);
  assert.equal(((await sam.get(N)).data as any[]).length, 0);
});
