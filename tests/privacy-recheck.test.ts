// Privacy re-check: DM-only character notes and suggestions against outsiders and other campaigns' DMs,
// and the turn order after the DM switches to another map.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { io as ioClient, type Socket } from "socket.io-client";
import { freePort } from "./port.ts";

const PORT = freePort();
const B = `http://localhost:${PORT}/api`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "gnoll-recheck-"));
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
  patch = (u: string, b: unknown) => this.call("PATCH", u, b);
  put = (u: string, b: unknown) => this.call("PUT", u, b);
  delete = (u: string) => this.call("DELETE", u);
}
const dm = new Client(), sam = new Client(), jo = new Client(), otherDm = new Client();
let campaignId = 0, otherCampaignId = 0, charId = 0, noteId = 0, suggestionId = 0;

async function live(c: Client, campaign = campaignId) {
  const s: Socket = ioClient(`http://localhost:${PORT}`, { extraHeaders: { cookie: c.cookie }, transports: ["websocket"], forceNew: true });
  const events: { name: string; data: any }[] = [];
  s.onAny((name, data) => events.push({ name, data }));
  await new Promise<void>((ok, fail) => { s.on("connect", () => ok()); s.on("connect_error", (e) => { s.close(); fail(e); }); });
  s.emit("join", campaign);
  await waitFor(() => events.some((e) => e.name === "chatHistory" || e.name === "toast"));
  return { s, events, last: (n: string) => [...events].reverse().find((e) => e.name === n)?.data, all: (n: string) => events.filter((e) => e.name === n).map((e) => e.data) };
}
async function waitFor(fn: () => boolean, ms = 10000) {
  const t = Date.now();
  while (!fn()) { if (Date.now() - t > ms) throw new Error("timed out waiting"); await new Promise((r) => setTimeout(r, 20)); }
}
const has = (x: unknown, s: string) => JSON.stringify(x ?? null).includes(s);

before(async () => {
  server = spawn(process.execPath, ["--import", "tsx", "server/index.ts"], { env: { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, ANTHROPIC_API_KEY: "" }, stdio: "ignore" });
  for (let i = 0; i < 50; i++) {
    try { await fetch(`${B}/status`); break; } catch { await new Promise((r) => setTimeout(r, 200)); }
  }
  await dm.post("/register", { username: "keegan", password: "password1" });
  campaignId = (await dm.post("/campaigns", { name: "Main", rulesVersion: "2014" })).data.id;
  const code = (await dm.post("/invites", { uses: 2, campaignId })).data.code;
  await sam.post("/register", { username: "sam", displayName: "Sam", password: "password1", inviteCode: code });
  await jo.post("/register", { username: "joanna", displayName: "Jo", password: "password1", inviteCode: code });
  // Someone who runs a completely different campaign (and is only a player in the first, if at all)
  await otherDm.post("/register", { username: "olga", displayName: "Olga", password: "password1", inviteCode: (await dm.post("/invites", { uses: 1 })).data.code });
  otherCampaignId = (await otherDm.post("/campaigns", { name: "Olga's game", rulesVersion: "2014" })).data.id;
  charId = (await sam.post("/characters", { campaignId, data: { name: "Mirabel", hp: { max: 20, current: 20, temp: 0 }, classes: [{ name: "Fighter", subclass: "", level: 1 }] } })).data.id;
  for (const a of (await dm.get(`/campaigns/${campaignId}/approvals`)).data) await dm.post(`/changes/${a.id}/approve`, {});
  noteId = (await dm.post(`/characters/${charId}/dm-notes/items`, { text: "SECRET-NOTE-ONE" })).data.id;
  await dm.post(`/characters/${charId}/suggestions`, { text: "PRIVATE-SUGGESTION-ONE" });
  suggestionId = (await sam.get(`/characters/${charId}/suggestions`)).data[0].id;
});
after(() => { server.kill(); fs.rmSync(dataDir, { recursive: true, force: true }); });

test("character notes and suggestions: outsiders, other players and other campaigns' DMs get nothing and change nothing", async () => {
  // Jo (another player in the same campaign): can read the sheet, but not notes, suggestions, history or edit anything
  assert.equal(has((await jo.get(`/characters/${charId}`)).data, "SECRET-NOTE-ONE"), false);
  assert.equal(has((await jo.get(`/characters?campaignId=${campaignId}`)).data, "SECRET-NOTE-ONE"), false);
  assert.equal(has((await jo.get(`/characters?campaignId=${campaignId}`)).data, "PRIVATE-SUGGESTION"), false);
  assert.equal((await jo.get(`/characters/${charId}/suggestions`)).status, 404);
  assert.equal((await jo.patch(`/character-suggestions/${suggestionId}`, { resolved: true, text: "x" })).status, 404);
  assert.equal((await jo.delete(`/character-suggestions/${suggestionId}`)).status, 404);
  assert.equal((await jo.post(`/characters/${charId}/suggestions/ai`, {})).status, 404);
  for (const r of [await jo.get(`/characters/${charId}/history`)]) assert.equal(r.status, 403);
  // Olga runs another campaign: by guessing ids she gets 404 for everything of this campaign
  for (const r of [
    await otherDm.get(`/characters/${charId}`), await otherDm.get(`/characters/${charId}/suggestions`), await otherDm.get(`/characters/${charId}/history`),
    await otherDm.get(`/characters/${charId}/pdf`), await otherDm.put(`/characters/${charId}/dm-notes`, { notes: "mine now" }),
    await otherDm.post(`/characters/${charId}/dm-notes/items`, { text: "x" }), await otherDm.patch(`/character-dm-notes/${noteId}`, { text: "x" }),
    await otherDm.delete(`/character-dm-notes/${noteId}`), await otherDm.patch(`/character-suggestions/${suggestionId}`, { text: "x" }),
    await otherDm.delete(`/character-suggestions/${suggestionId}`), await otherDm.post(`/characters/${charId}/suggestions/ai`, {}),
    await otherDm.post(`/characters/${charId}/owner`, { userId: 1 }), await otherDm.patch(`/characters/${charId}/play`, { hp: { current: 1 } }),
    await otherDm.get(`/campaigns/${campaignId}/approvals`),
  ]) assert.ok(r.status === 404 || r.status === 403, `expected a refusal, got ${r.status}`);
  assert.equal((await otherDm.get(`/characters?campaignId=${campaignId}`)).status, 404);
  // Nothing was changed by any of that
  const notes = (await dm.get(`/characters/${charId}`)).data.dmNoteItems;
  assert.deepEqual(notes.map((n: any) => n.text), ["SECRET-NOTE-ONE"]);
  assert.equal((await dm.get(`/characters/${charId}/suggestions`)).data.length, 1);
  // The owner never gets the notes, and a player's edit of their own sheet waits for the DM instead of applying
  const mine = (await sam.get(`/characters/${charId}`)).data;
  assert.equal(has(mine, "SECRET-NOTE-ONE"), false);
  const edit = await sam.put(`/characters/${charId}`, { data: { ...mine.data, name: "Mirabel the Mighty" } });
  assert.equal(edit.data.applied, false);
  assert.equal((await dm.get(`/characters/${charId}`)).data.name, "Mirabel");
  // A player can't approve their own change, and can't reach the DM's approvals list
  assert.equal((await sam.post(`/changes/${edit.data.changeId}/approve`, {})).status, 404);
  assert.equal((await sam.get(`/campaigns/${campaignId}/approvals`)).status, 403);
  assert.equal((await dm.get(`/characters/${charId}`)).data.name, "Mirabel");
});

test("a DM of another campaign who plays here is only a player here: no notes, no approvals", async () => {
  await dm.post(`/campaigns/${campaignId}/members`, { username: "olga" });
  assert.equal((await otherDm.get(`/campaigns/${campaignId}`)).status, 200);
  const sheet = await otherDm.get(`/characters/${charId}`);
  assert.equal(sheet.status, 200);
  assert.equal(has(sheet.data, "SECRET-NOTE-ONE"), false);
  assert.equal((await otherDm.patch(`/character-dm-notes/${noteId}`, { text: "x" })).status, 403);
  assert.equal((await otherDm.get(`/characters/${charId}/suggestions`)).status, 404);
  assert.equal((await otherDm.get(`/campaigns/${campaignId}/approvals`)).status, 403);
});

test("turn order: a monster left on a map that is no longer showing is not named to players", async () => {
  const m1 = (await dm.post(`/campaigns/${campaignId}/maps/generate`, { cols: 30, rows: 24, seed: 5, rooms: 6, theme: "stone", name: "First" })).data.id;
  const m2 = (await dm.post(`/campaigns/${campaignId}/maps/generate`, { cols: 30, rows: 24, seed: 6, rooms: 6, theme: "stone", name: "Second" })).data.id;
  for (const m of [m1, m2]) await dm.patch(`/maps/${m}`, { fogEnabled: false });
  await dm.post(`/campaigns/${campaignId}/active-map`, { mapId: m1 });
  const D = await live(dm), S = await live(sam);
  S.s.emit("token:add", { name: "Mirabel", x: 100, y: 100, characterId: charId });
  await dm.post(`/campaigns/${campaignId}/table/monsters`, { monster: (await dm.get("/srd/monster/Goblin")).data, count: 1, initiative: "each", x: 300, y: 300 });
  await waitFor(() => (S.last("initiative")?.entries ?? []).some((e: any) => e.name === "Goblin"));
  const mirabel = D.last("map").tokens.find((t: any) => t.name === "Mirabel").id;
  D.s.emit("initiative", { op: "add", name: "Mirabel", init: 3, tokenId: mirabel });
  await waitFor(() => (S.last("initiative")?.entries ?? []).some((e: any) => e.name === "Mirabel"));
  // The DM moves the table to another map and leaves the old turn order running
  await dm.post(`/campaigns/${campaignId}/active-map`, { mapId: m2 });
  await waitFor(() => !(S.last("initiative").entries as any[]).some((e) => e.name === "Goblin"));
  const entries = S.last("initiative").entries as any[];
  assert.ok(entries.some((e) => e.name === "???"), "the goblin shows as ???");
  assert.ok(entries.some((e) => e.name === "Mirabel"), "a player's own character keeps its name");
  assert.equal(has(S.last("initiative"), "Goblin"), false);
  // A player joining fresh gets the same
  const J = await live(jo);
  assert.equal(has(J.last("initiative"), "Goblin"), false);
  assert.ok(has(D.last("initiative"), "Goblin"), "the DM still sees it");
  D.s.emit("initiative", { op: "clear" });
  for (const l of [D, S, J]) l.s.close();
});

test("compendium: the DM's 'conversion notes' on a shared monster or item never reach players (list, lookup or search)", async () => {
  await dm.post(`/campaigns/${campaignId}/compendium`, { kind: "monster", name: "Crypt Warden", playerVisible: true, data: { name: "Crypt Warden", armor_class: 15, hit_points: 45, actions: [], conversion_notes: "NOTE-FOR-DM-ONLY weak to fire" } });
  await dm.post(`/campaigns/${campaignId}/compendium`, { kind: "item", name: "Ember Flask", playerVisible: true, data: { name: "Ember Flask", description: "A warm flask.", conversion_notes: "NOTE-FOR-DM-ONLY cursed" } });
  for (const url of [`/campaigns/${campaignId}/compendium`, `/campaigns/${campaignId}/compendium/lookup?kind=monster&name=Crypt%20Warden`, `/campaigns/${campaignId}/compendium/lookup?kind=item&name=Ember%20Flask`, `/campaigns/${campaignId}/compendium/search?kind=monster,item&q=ember`]) {
    const r = await sam.get(url);
    assert.equal(r.status, 200);
    assert.equal(has(r.data, "NOTE-FOR-DM-ONLY"), false, `${url} leaked the notes`);
    assert.ok(has(r.data, "Warden") || has(r.data, "Ember"), `${url} still returns the entry`);
  }
  assert.ok(has((await dm.get(`/campaigns/${campaignId}/compendium`)).data, "NOTE-FOR-DM-ONLY"), "the DM still sees their own notes");
});
