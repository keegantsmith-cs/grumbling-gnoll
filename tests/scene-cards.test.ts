// Scene cards: DM-only preparation, everyone sees a card only when it is shown, and the music can switch with it.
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
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "gnoll-cards-"));
let server: ChildProcess;
const sockets: Socket[] = [];
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const has = (x: unknown, s: string) => JSON.stringify(x ?? null).includes(s);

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
  delete = (u: string) => this.call("DELETE", u);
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
const dm = new Client(), sam = new Client(), eve = new Client();
let cid = 0;

before(async () => {
  server = spawn(process.execPath, ["--import", "tsx", "server/index.ts"], { env: { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, ANTHROPIC_API_KEY: "" }, stdio: "ignore" });
  for (let i = 0; i < 50; i++) { try { await fetch(`${B}/status`); break; } catch { await wait(200); } }
  await dm.post("/register", { username: "keegan", password: "password1" });
  cid = (await dm.post("/campaigns", { name: "Cards", rulesVersion: "2014" })).data.id;
  await sam.post("/register", { username: "sam", displayName: "Sam", password: "password1", inviteCode: (await dm.post("/invites", { uses: 1, campaignId: cid })).data.code });
  await eve.post("/register", { username: "eve", displayName: "Eve", password: "password1", inviteCode: (await dm.post("/invites", { uses: 1 })).data.code });
  const f = new FormData(); f.append("file", new Blob([Buffer.from("ID3 x")], { type: "audio/mpeg" }), "d.mp3"); f.append("scene", "dungeon"); f.append("name", "Drips");
  await dm.post(`/campaigns/${cid}/ambience/tracks`, f);
});
after(() => { sockets.forEach((s) => s.close()); server.kill(); fs.rmSync(dataDir, { recursive: true, force: true }); });

test("prepared scene cards are the DM's: players and outsiders can't list, make or show them", async () => {
  assert.equal((await dm.post(`/campaigns/${cid}/scene-cards`, { title: "  " })).status, 400);
  const made = await dm.post(`/campaigns/${cid}/scene-cards`, { title: "The Sunken Crypt", subtitle: "Three days later…", music: "dungeon" });
  assert.equal(made.status, 200);
  assert.equal((await sam.get(`/campaigns/${cid}/scene-cards`)).status, 403);
  assert.equal((await eve.get(`/campaigns/${cid}/scene-cards`)).status, 404);
  assert.equal((await sam.post(`/campaigns/${cid}/scene-cards`, { title: "x" })).status, 403);
  assert.equal((await sam.post(`/campaigns/${cid}/scene-cards/${made.data.id}/show`)).status, 403);
  assert.equal((await sam.post(`/campaigns/${cid}/scene-cards/show`, { title: "x" })).status, 403);
  assert.equal((await eve.post(`/campaigns/${cid}/scene-cards/${made.data.id}/show`)).status, 404);
  assert.equal((await dm.get(`/campaigns/${cid}/scene-cards`)).data[0].title, "The Sunken Crypt");
});

test("showing a card: everyone gets it once, the music switches, and a line goes in chat; an unshown card leaks nothing", async () => {
  const S = await sam.listen(cid), D = await dm.listen(cid);
  await wait(200);
  assert.equal(has(S.got, "Sunken Crypt"), false, "nothing before it is shown");
  const id = (await dm.get(`/campaigns/${cid}/scene-cards`)).data[0].id;
  const r = await dm.post(`/campaigns/${cid}/scene-cards/${id}/show`);
  assert.equal(r.data.music, true);
  await wait(400);
  for (const w of [S, D]) {
    assert.equal(w.of("scene").length, 1);
    assert.equal(w.of("scene")[0].title, "The Sunken Crypt");
    assert.equal(w.of("scene")[0].subtitle, "Three days later…");
  }
  assert.equal(S.of("ambience").at(-1).scene, "dungeon");
  assert.ok(has(S.of("chat").at(-1), "The Sunken Crypt"));
  assert.equal(has(S.got, "music"), false, "the card event says nothing about music settings");
  // a late joiner doesn't get an old card replayed
  const late = await sam.listen(cid);
  assert.equal(late.of("scene").length, 0);
  assert.ok((await dm.get(`/campaigns/${cid}/scene-cards`)).data[0].lastShownAt);
});

test("quick cards: keep, stop and unknown music, and a missing scene still shows the card", async () => {
  const S = await sam.listen(cid);
  const keep = await dm.post(`/campaigns/${cid}/scene-cards/show`, { title: "Morning", music: "keep" });
  assert.equal(keep.data.music, null);
  await wait(300);
  assert.equal(S.of("ambience").length <= 1, true, "keeping the music sends no music change");
  const unknown = await dm.post(`/campaigns/${cid}/scene-cards/show`, { title: "The Throne Room", subtitle: "x".repeat(500), music: "boss" });
  assert.equal(unknown.data.music, false, "no Boss songs uploaded: the card still shows, the music stays");
  await wait(300);
  assert.equal(S.of("scene").at(-1).subtitle.length, 160, "subtitle is capped");
  const stop = await dm.post(`/campaigns/${cid}/scene-cards/show`, { title: "Silence", music: "stop" });
  assert.equal(stop.data.music, false);
  await wait(300);
  assert.equal(S.of("ambience").at(-1).playing, false);
});

test("deleting, and other campaigns' cards can't be touched", async () => {
  const other = (await dm.post("/campaigns", { name: "Other" })).data.id;
  const foreign = (await dm.post(`/campaigns/${other}/scene-cards`, { title: "Secret place" })).data.id;
  assert.equal((await dm.post(`/campaigns/${cid}/scene-cards/${foreign}/show`)).status, 404, "a card from another campaign");
  const list = (await dm.get(`/campaigns/${cid}/scene-cards`)).data;
  assert.equal(has(list, "Secret place"), false);
  const id = list[0].id;
  assert.equal((await sam.delete(`/campaigns/${cid}/scene-cards/${id}`)).status, 403);
  await dm.delete(`/campaigns/${cid}/scene-cards/${id}`);
  assert.equal((await dm.get(`/campaigns/${cid}/scene-cards`)).data.some((c: any) => c.id === id), false);
});
