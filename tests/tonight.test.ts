// In-person nights: the TV / table screen sees exactly what a player sees (never hidden tokens, the map key, whispers or DM
// rolls), can't do anything, and stops when its link is replaced; tonight's mode is the DM's to set; attendance check-in.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { freePort } from "./port.ts";

const PORT = freePort();
const B = `http://localhost:${PORT}/api`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "gnoll-tonight-"));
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

import { io as ioClient, type Socket } from "socket.io-client";

const dm = new Client(), sam = new Client(), jo = new Client();
let campaignId = 0, otherCampaign = 0, mapId = 0, token = "";

async function waitFor(fn: () => boolean, ms = 10000) {
  const t = Date.now();
  while (!fn()) { if (Date.now() - t > ms) throw new Error("timed out waiting"); await new Promise((r) => setTimeout(r, 20)); }
}
const pause = (ms = 300) => new Promise((r) => setTimeout(r, ms));
const has = (x: unknown, s: string) => JSON.stringify(x ?? null).includes(s);
/** a live connection with just a cookie string (a person's login, or the TV's pass) */
async function live(cookie: string, cid = campaignId) {
  const s: Socket = ioClient(`http://localhost:${PORT}`, { extraHeaders: { cookie }, transports: ["websocket"], forceNew: true, reconnection: false });
  const events: { name: string; data: any }[] = [];
  s.onAny((name, data) => events.push({ name, data }));
  await new Promise<void>((ok, fail) => { s.on("connect", () => ok()); s.on("connect_error", (e) => { s.close(); fail(e); }); });
  s.emit("join", cid);
  await waitFor(() => events.some((e) => e.name === "chatHistory" || e.name === "toast"));
  const last = (name: string) => [...events].reverse().find((e) => e.name === name)?.data;
  return { s, events, last };
}

before(async () => {
  server = spawn(process.execPath, ["--import", "tsx", "server/index.ts"], { env: { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, ANTHROPIC_API_KEY: "" }, stdio: "ignore" });
  for (let i = 0; i < 50; i++) {
    try { await fetch(`${B}/status`); break; } catch { await new Promise((r) => setTimeout(r, 200)); }
  }
  await dm.post("/register", { username: "keegan", password: "password1" });
  campaignId = (await dm.post("/campaigns", { name: "Tonight", rulesVersion: "2014" })).data.id;
  otherCampaign = (await dm.post("/campaigns", { name: "Other", rulesVersion: "2014" })).data.id;
  const code = (await dm.post("/invites", { uses: 2, campaignId })).data.code;
  await sam.post("/register", { username: "sam", displayName: "Sam", password: "password1", inviteCode: code });
  await jo.post("/register", { username: "joanna", displayName: "Jo", password: "password1", inviteCode: code });
  mapId = (await dm.post(`/campaigns/${campaignId}/maps/generate`, { cols: 20, rows: 16, seed: 2, rooms: 4, theme: "stone", name: "Cellar" })).data.id;
  await dm.patch(`/maps/${mapId}`, { dmKey: "SECRETKEY: the lich's phylactery" });
  await dm.post(`/campaigns/${campaignId}/active-map`, { mapId });
});
after(() => { server.kill(); fs.rmSync(dataDir, { recursive: true, force: true }); });

test("only the DM can make the table screen link; a wrong link is refused", async () => {
  assert.equal((await sam.post(`/campaigns/${campaignId}/tv`, {})).status, 403);
  const r = await dm.post(`/campaigns/${campaignId}/tv`, {});
  assert.equal(r.status, 200);
  token = r.data.token;
  assert.ok(token.length >= 30);
  assert.equal((await dm.get(`/campaigns/${campaignId}`)).data.tvToken, token);
  assert.equal((await sam.get(`/campaigns/${campaignId}`)).data.tvToken, undefined, "players never get the link");
  assert.equal((await fetch(`${B}/tv/not-a-real-link-at-all-xxxxxxxx`)).status, 404);
});

test("the TV sees what a player sees and nothing more, and can't do anything", async () => {
  const tv = new Client();
  const r = await tv.get(`/tv/${token}`);
  assert.equal(r.status, 200);
  assert.equal(r.data.campaignId, campaignId);
  assert.match(tv.cookie, /^gnoll_tv=/);
  assert.equal((await tv.get("/status")).data.user, null, "the TV is not logged in as anyone");
  assert.equal((await tv.get(`/campaigns/${campaignId}`)).status, 401, "and can't use the rest of the site");

  const D = await live(dm.cookie), T = await live(tv.cookie), S = await live(sam.cookie);
  // reveal the whole map, so a player really can see the visible token
  D.s.emit("fog", { op: "clear" });
  D.s.emit("token:add", { name: "Lurking Ghoul", x: 100, y: 100, hidden: true });
  D.s.emit("token:add", { name: "Town Guard", x: 200, y: 200 });
  D.s.emit("chat", "/r 1d6 DMSECRETROLL");
  D.s.emit("chat", "/pr 1d20 PUBLICROLL");
  await waitFor(() => (D.last("map")?.tokens.length ?? 0) === 2);
  await pause(400);
  const map = T.last("map");
  assert.deepEqual(map.tokens.map((t: any) => t.name), ["Town Guard"], "the visible token shows; the hidden one doesn't");
  assert.deepEqual(map.tokens.map((t: any) => t.name), S.last("map").tokens.map((t: any) => t.name), "the same tokens a player sees");
  assert.deepEqual(map.fog, S.last("map").fog, "the same fog");
  assert.equal(has(map, "SECRETKEY"), false, "no map key");
  assert.equal(has(map, "Lurking Ghoul"), false);
  const chat = T.events.filter((e) => e.name === "chat").map((e) => e.data);
  assert.ok(chat.some((m) => has(m, "PUBLICROLL")), "public rolls show");
  assert.equal(chat.some((m) => has(m, "DMSECRETROLL")), false, "the DM's own rolls don't");
  assert.equal(has(D.last("presence"), "Table screen"), false, "it doesn't count as someone online");

  // it can't chat, roll, move tokens or look at another campaign
  T.s.emit("chat", "hello from the TV");
  T.s.emit("token:add", { name: "TV token", x: 1, y: 1 });
  await pause(400);
  assert.equal(D.events.some((e) => e.name === "chat" && has(e.data, "hello from the TV")), false);
  assert.equal(has(D.last("map"), "TV token"), false);
  T.s.emit("join", otherCampaign);
  await pause(300);
  assert.equal(T.last("toast"), "You're not in that campaign");
  D.s.close(); T.s.close(); S.s.close();
});

test("the TV can load pictures (maps, portraits) but nothing needs a login otherwise", async () => {
  const tv = new Client();
  await tv.get(`/tv/${token}`);
  const anon = await fetch(`http://localhost:${PORT}/uploads/nothing-here.png`);
  assert.equal(anon.status, 401, "no pass, no pictures");
  const withPass = await fetch(`http://localhost:${PORT}/uploads/nothing-here.png`, { headers: { cookie: tv.cookie } });
  assert.notEqual(withPass.status, 401, "with the TV pass it isn't turned away");
});

test("a new link hangs up screens using the old one, and the old link stops working", async () => {
  const tv = new Client();
  await tv.get(`/tv/${token}`);
  const T = await live(tv.cookie);
  let dropped = false;
  T.s.on("disconnect", () => { dropped = true; });
  const fresh = (await dm.post(`/campaigns/${campaignId}/tv`, {})).data.token;
  await waitFor(() => dropped);
  assert.equal((await fetch(`${B}/tv/${token}`)).status, 404);
  await assert.rejects(live(tv.cookie), "the old pass can't connect");
  token = fresh;
  await dm.delete(`/campaigns/${campaignId}/tv`);
  assert.equal((await fetch(`${B}/tv/${token}`)).status, 404, "switched off");
});

test("tonight's mode is the DM's to set", async () => {
  assert.equal((await dm.get(`/campaigns/${campaignId}`)).data.playMode, "online");
  assert.equal((await sam.patch(`/campaigns/${campaignId}/play-mode`, { mode: "in_person" })).status, 403);
  assert.equal((await dm.patch(`/campaigns/${campaignId}/play-mode`, { mode: "pub" })).status, 400);
  assert.equal((await dm.patch(`/campaigns/${campaignId}/play-mode`, { mode: "mixed" })).status, 200);
  assert.equal((await sam.get(`/campaigns/${campaignId}`)).data.playMode, "mixed");
});

test("attendance: the DM checks anyone in, a player only themself, and players only see their own", async () => {
  const samId = (await sam.get("/status")).data.user.id, joId = (await jo.get("/status")).data.user.id;
  assert.equal((await dm.put(`/campaigns/${campaignId}/attendance`, { userId: samId, how: "in_person" })).status, 200);
  assert.equal((await sam.put(`/campaigns/${campaignId}/attendance`, { userId: joId, how: "away" })).status, 403);
  assert.equal((await jo.put(`/campaigns/${campaignId}/attendance`, { how: "online" })).status, 200);
  assert.equal((await jo.put(`/campaigns/${campaignId}/attendance`, { how: "dancing" })).status, 400);
  const list = (await dm.get(`/campaigns/${campaignId}/attendance`)).data.players;
  assert.deepEqual(list.map((p: any) => [p.name, p.how]), [["Jo", "online"], ["Sam", "in_person"]]);
  assert.deepEqual((await sam.get(`/campaigns/${campaignId}/attendance`)).data, { me: "in_person" });
  // changing it tonight replaces tonight's mark
  await dm.put(`/campaigns/${campaignId}/attendance`, { userId: samId, how: "online" });
  assert.deepEqual((await sam.get(`/campaigns/${campaignId}/attendance`)).data, { me: "online" });
  await dm.put(`/campaigns/${campaignId}/attendance`, { userId: samId, how: "in_person" });
});

test("session history counts people who were at the table, even if they never typed", async () => {
  const D = await live(dm.cookie);
  D.s.emit("chat", "/pr 1d20 Goblins attack");
  await pause(400);
  D.s.close();
  const sessions = (await dm.get(`/campaigns/${campaignId}/history`)).data;
  const s = sessions[sessions.length - 1] ?? sessions[0];
  const detail = (await dm.get(`/campaigns/${campaignId}/history/${s.id}`)).data;
  assert.ok(detail.highlights.players.includes("Sam (in person)"), JSON.stringify(detail.highlights.players));
  assert.ok(detail.highlights.players.includes("Jo"));
  // Sam never typed anything but was there, so can open that evening
  assert.equal((await sam.get(`/campaigns/${campaignId}/history/${s.id}`)).status, 200);
});
