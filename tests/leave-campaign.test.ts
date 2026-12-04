// "Remove from campaign": a character leaves a campaign but stays on the site with its whole sheet.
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
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "gnoll-leave-"));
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
}
const dm = new Client(), sam = new Client(), jo = new Client(), lee = new Client();
let campaignId = 0, mirabel = 0, tobin = 0, otherCampaign = 0;
const has = (x: unknown, s: string) => JSON.stringify(x ?? null).includes(s);
const pause = (ms = 250) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn: () => boolean, ms = 10000) {
  const t = Date.now();
  while (!fn()) { if (Date.now() - t > ms) throw new Error("timed out waiting"); await new Promise((r) => setTimeout(r, 20)); }
}
async function live(c: Client) {
  const s: Socket = ioClient(`http://localhost:${PORT}`, { extraHeaders: { cookie: c.cookie }, transports: ["websocket"], forceNew: true });
  const events: { name: string; data: any }[] = [];
  s.onAny((name, data) => events.push({ name, data }));
  await new Promise<void>((ok, fail) => { s.on("connect", () => ok()); s.on("connect_error", (e) => { s.close(); fail(e); }); });
  s.emit("join", campaignId);
  await waitFor(() => events.some((e) => e.name === "chatHistory"));
  const ask = (name: string, payload: unknown) => new Promise<any>((ok) => s.emit(name, payload, ok));
  return { s, events, ask, last: (n: string) => [...events].reverse().find((e) => e.name === n)?.data, all: (n: string) => events.filter((e) => e.name === n).map((e) => e.data) };
}
const sheet = (name: string) => ({ name, hp: { max: 30, current: 30, temp: 0 }, classes: [{ name: "Fighter", subclass: "", level: 3 }], currency: { cp: 0, sp: 0, ep: 0, gp: 12, pp: 0 }, inventory: [{ name: "Lucky Coin", qty: 1, weight: 0, equipped: false, attuned: false, notes: "" }] });

before(async () => {
  server = spawn(process.execPath, ["--import", "tsx", "server/index.ts"], { env: { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, ANTHROPIC_API_KEY: "" }, stdio: "ignore" });
  for (let i = 0; i < 50; i++) {
    try { await fetch(`${B}/status`); break; } catch { await new Promise((r) => setTimeout(r, 200)); }
  }
  await dm.post("/register", { username: "keegan", password: "password1" });
  campaignId = (await dm.post("/campaigns", { name: "Leave Test", rulesVersion: "2014" })).data.id;
  otherCampaign = (await dm.post("/campaigns", { name: "Second Table", rulesVersion: "2014" })).data.id;
  const code = (await dm.post("/invites", { uses: 3, campaignId })).data.code;
  for (const [c, n] of [[sam, "sam"], [jo, "joanna"], [lee, "lee"]] as const) await c.post("/register", { username: n, displayName: n[0].toUpperCase() + n.slice(1), password: "password1", inviteCode: code });
  mirabel = (await sam.post("/characters", { campaignId, data: sheet("Mirabel") })).data.id;
  tobin = (await jo.post("/characters", { campaignId, data: sheet("Tobin") })).data.id;
  for (const a of (await dm.get(`/campaigns/${campaignId}/approvals`)).data) await dm.post(`/changes/${a.id}/approve`, {});
  const mapId = (await dm.post(`/campaigns/${campaignId}/maps/generate`, { cols: 30, rows: 24, seed: 3, rooms: 6, theme: "stone", name: "Arena" })).data.id;
  await dm.post(`/campaigns/${campaignId}/active-map`, { mapId });
});
after(() => { server.kill(); fs.rmSync(dataDir, { recursive: true, force: true }); });

test("who may remove: the campaign's DM or the character's own player, nobody else", async () => {
  assert.notEqual((await jo.post(`/characters/${mirabel}/leave-campaign`)).status, 200, "another player");
  assert.notEqual((await lee.post(`/characters/${mirabel}/leave-campaign`)).status, 200, "another player");
  const stranger = new Client();
  const code = (await dm.post("/invites", { uses: 1 })).data.code;
  await stranger.post("/register", { username: "stranger", password: "password1", inviteCode: code });
  assert.equal((await stranger.post(`/characters/${mirabel}/leave-campaign`)).status, 404, "someone outside the campaign");
  assert.equal((await sam.get(`/characters/${mirabel}`)).data.campaignId, campaignId, "still in the campaign");
  // A DM of a different campaign has no say either
  const otherDM = new Client();
  const c2 = (await dm.post("/invites", { uses: 1 })).data.code;
  await otherDM.post("/register", { username: "otherdm", password: "password1", inviteCode: c2 });
  await otherDM.post("/campaigns", { name: "Elsewhere", rulesVersion: "2014" });
  assert.equal((await otherDM.post(`/characters/${mirabel}/leave-campaign`)).status, 404);
  // A character that isn't in a campaign can't be removed from one
  const solo = (await sam.post("/characters", { data: sheet("Solo") })).data.id;
  assert.equal((await sam.post(`/characters/${solo}/leave-campaign`)).status, 400);
});

test("the DM removes a character: tokens, turn order, party lists and secrets all let go of it", async () => {
  // Set the scene: tokens, turn order, a pending change, secrets, journal, loot, a fight
  const D = await live(dm), S = await live(sam), J = await live(jo);
  S.s.emit("token:add", { name: "Mirabel", x: 200, y: 200, characterId: mirabel });
  J.s.emit("token:add", { name: "Tobin", x: 260, y: 200, characterId: tobin });
  await waitFor(() => D.last("map")?.tokens?.length === 2);
  const tokenOf = (n: string) => D.last("map").tokens.find((t: any) => t.name === n);
  S.s.emit("initiative", { op: "add", name: "Mirabel", init: 18, dex: 2, tokenId: tokenOf("Mirabel").id });
  J.s.emit("initiative", { op: "add", name: "Tobin", init: 10, dex: 1, tokenId: tokenOf("Tobin").id });
  await waitFor(() => D.last("initiative")?.entries?.length === 2);
  await dm.post(`/characters/${mirabel}/dm-notes/items`, { text: "Secret heir to the throne" });
  await dm.post(`/characters/${mirabel}/suggestions`, { text: "Secret DM suggestion about Mirabel" });
  await dm.post(`/characters/${mirabel}/journal`, { title: "Hidden draft", body: "Mirabel's DM-only draft", visibility: "dm", kind: "note" });
  await dm.post(`/characters/${mirabel}/journal`, { title: "Shared tale", body: "Mirabel saved the village", visibility: "party", kind: "note" });
  await dm.post(`/campaigns/${campaignId}/loot`, { recipients: [mirabel, tobin], coins: { gp: 100 }, note: "Dragon hoard" });
  D.s.emit("token:update", { id: tokenOf("Mirabel").id, hp: 20 }); // hand-typed damage counts in the fight stats
  await waitFor(() => has((D.last("map")?.tokens ?? []).find((t: any) => t.name === "Mirabel"), '"hp":20'));
  const fightsBefore = (await dm.get(`/campaigns/${campaignId}/fights`)).data;
  assert.ok(has(fightsBefore.current, "Mirabel"), "the fight in progress lists her");
  const histBefore = (await dm.get(`/campaigns/${campaignId}/history`)).data;
  // Sam edits Mirabel's sheet: it waits for the DM
  const edited = { ...(await sam.get(`/characters/${mirabel}`)).data.data, name: "Mirabel the Bold" };
  assert.equal((await sam.put(`/characters/${mirabel}`, { data: edited })).data.applied, false);
  assert.equal((await dm.get(`/campaigns/${campaignId}/approvals`)).data.length, 1);
  assert.equal((await jo.get(`/characters/${mirabel}`)).status, 200, "Jo sees Mirabel while she is in the party");

  // The DM removes her
  const r = await dm.post(`/characters/${mirabel}/leave-campaign`);
  assert.equal(r.status, 200);
  assert.equal(r.data.withdrawnChanges, 1);
  await waitFor(() => !D.last("map").tokens.some((t: any) => t.name === "Mirabel") && !S.last("map").tokens.some((t: any) => t.name === "Mirabel"));
  await waitFor(() => D.last("initiative")?.entries?.length === 1);
  assert.deepEqual(D.last("initiative").entries.map((e: any) => e.name), ["Tobin"]);
  assert.ok(tokenOf("Tobin"), "other tokens are untouched");

  // Gone for the other players, everywhere
  assert.equal((await jo.get(`/characters/${mirabel}`)).status, 404);
  assert.equal((await jo.get(`/characters/${mirabel}/loot`)).status, 404);
  assert.equal((await jo.get(`/characters/${mirabel}/journal`)).status, 404);
  assert.equal((await jo.get(`/characters/${mirabel}/pdf`)).status, 404);
  assert.equal((await jo.get(`/characters/${mirabel}/history`)).status, 404);
  for (const [who, name] of [[jo, "Jo"], [lee, "Lee"], [dm, "DM"]] as const) {
    const list = (await who.get(`/characters?campaignId=${campaignId}`)).data;
    assert.equal(has(list, "Mirabel"), false, `${name}'s Characters page`);
  }
  assert.equal(has((await dm.get(`/campaigns/${campaignId}/dashboard`)).data.party, "Mirabel"), false, "Party panel");
  assert.equal(has((await dm.get(`/campaigns/${campaignId}/loot`)).data.party, "Mirabel"), false, "loot split list");
  assert.equal(has((await dm.get(`/campaigns/${campaignId}/night/preview`)).data, "Mirabel the Bold"), false, "Tonight page");
  assert.equal((await dm.get(`/campaigns/${campaignId}/approvals`)).data.length, 0, "the waiting change was dropped");
  assert.equal((await dm.get(`/characters/${mirabel}`)).status, 404, "the DM has no say over it any more");

  // Past records stay
  const ledger = (await dm.get(`/campaigns/${campaignId}/loot`)).data.log;
  assert.ok(ledger.some((l: any) => l.characterName === "Mirabel" && l.note === "Dragon hoard"), "loot ledger keeps her award");
  const fightsAfter = (await dm.get(`/campaigns/${campaignId}/fights`)).data;
  assert.ok(has(fightsAfter.current, "Mirabel"), "fight stats keep her");
  assert.equal(fightsAfter.current.combatants.length, fightsBefore.current.combatants.length);
  const histAfter = (await dm.get(`/campaigns/${campaignId}/history`)).data;
  assert.equal(histAfter.length, histBefore.length, "session history stays");
  assert.ok(has((await dm.get(`/campaigns/${campaignId}/history/${histAfter[0].id}`)).data.loot, "Mirabel"), "the evening's loot still names her");
  for (const x of [D, S, J]) x.s.close();
});

test("the player keeps everything, finds it on Home as 'not in a campaign', and DM secrets stay sealed", async () => {
  const mine = (await sam.get("/characters")).data.find((c: any) => c.id === mirabel);
  assert.ok(mine, "on the player's own list");
  assert.equal(mine.campaignId, null);
  assert.equal(mine.campaignName, null);
  assert.equal(mine.status, "approved");
  assert.equal(mine.pending, null);
  assert.equal(mine.data.name, "Mirabel", "the sheet keeps the last approved version, not the dropped edit");
  assert.equal(mine.data.currency.gp, 62, "her share of the hoard (12 + 50) is on the sheet");
  assert.equal(mine.data.inventory[0].name, "Lucky Coin");
  assert.equal((await sam.get(`/characters/${mirabel}/loot`)).data.log.length, 1, "her own treasure record");
  // She can still be edited, and changes apply right away because there is no DM to approve them
  assert.equal((await sam.put(`/characters/${mirabel}`, { data: { ...mine.data, name: "Mirabel Rested" } })).data.applied, true);

  // DM-only things reach nobody
  const everything = [mine, (await sam.get(`/characters/${mirabel}`)).data, (await sam.get(`/characters/${mirabel}/journal`)).data, (await sam.get("/characters")).data];
  for (const secret of ["Secret heir", "Secret DM suggestion", "Hidden draft", "DM-only draft"]) assert.equal(has(everything, secret), false, secret);
  assert.equal(mine.dmNotes, undefined);
  assert.equal((await sam.get(`/characters/${mirabel}/suggestions`)).status, 404, "suggestions stay sealed even from the player");
  assert.equal((await sam.post(`/characters/${mirabel}/suggestions`, { text: "x" })).status, 404);
  assert.equal((await sam.post(`/characters/${mirabel}/dm-notes/items`, { text: "x" })).status, 403);
  assert.equal(has((await sam.get(`/characters/${mirabel}/journal`)).data, "Shared tale"), true, "the party journal entry is still the player's to read");
  assert.equal((await dm.get(`/characters/${mirabel}/suggestions`)).status, 404);
});

test("bringing her back goes to the DM for approval, and starts without the old secrets", async () => {
  const back = await sam.post(`/characters/${mirabel}/import`, { campaignId });
  assert.equal(back.status, 200);
  const copy = back.data.id as number;
  assert.notEqual(copy, mirabel);
  assert.equal((await sam.get(`/characters/${copy}`)).data.status, "pending");
  assert.equal((await jo.get(`/characters/${copy}`)).status, 404, "unapproved: only the player and DM see it");
  const waiting = (await dm.get(`/campaigns/${campaignId}/approvals`)).data;
  assert.equal(waiting.length, 1);
  assert.equal(waiting[0].kind, "import");
  await dm.post(`/changes/${waiting[0].id}/approve`, {});
  const forDM = (await dm.get(`/characters/${copy}`)).data;
  assert.equal(forDM.status, "approved");
  assert.equal(forDM.dmNotes, "", "a fresh start: no old DM notes");
  assert.equal(forDM.dmNoteItems.length, 0);
  assert.equal((await dm.get(`/characters/${copy}/suggestions`)).data.length, 0);
  assert.equal(has((await dm.get(`/characters/${copy}/journal`)).data, "Hidden draft"), false);
  assert.equal(has((await jo.get(`/characters?campaignId=${campaignId}`)).data, "Mirabel"), true, "back in the party");
  // A different DM's campaign works the same way
  assert.equal((await sam.post(`/characters/${mirabel}/import`, { campaignId: otherCampaign })).status, 404, "Sam isn't in the second campaign");
});

test("a player takes their own character out, and a sheet that was never approved becomes theirs", async () => {
  const D = await live(dm);
  assert.equal((await jo.post(`/characters/${tobin}/leave-campaign`)).status, 200);
  await pause();
  assert.equal(has((await lee.get(`/characters?campaignId=${campaignId}`)).data, "Tobin"), false);
  const mine = (await jo.get("/characters")).data.find((c: any) => c.id === tobin);
  assert.equal(mine.campaignId, null);
  D.s.close();
  // A new character still waiting for approval is removed too
  const fresh = (await lee.post("/characters", { campaignId, data: sheet("Newbie") })).data.id;
  assert.equal((await lee.post(`/characters/${fresh}/leave-campaign`)).status, 200);
  const n = (await lee.get("/characters")).data.find((c: any) => c.id === fresh);
  assert.equal(n.campaignId, null);
  assert.equal(n.status, "approved");
  assert.equal(n.pending, null);
  assert.equal((await dm.get(`/campaigns/${campaignId}/approvals`)).data.length, 0);
});

test("sealed rows stay unreachable by id, for the player, the old DM and everyone else, and cannot be re-attached", async () => {
  const hero = (await sam.post("/characters", { campaignId, data: sheet("Sealed Hero") })).data.id;
  for (const a of (await dm.get(`/campaigns/${campaignId}/approvals`)).data) await dm.post(`/changes/${a.id}/approve`, {});
  const note = (await dm.post(`/characters/${hero}/dm-notes/items`, { text: "SEALED-NOTE-9" })).data.id;
  await dm.post(`/characters/${hero}/suggestions`, { text: "SEALED-SUGGESTION-9" });
  const sug = (await dm.get(`/characters/${hero}/suggestions`)).data[0].id;
  const draft = (await dm.post(`/characters/${hero}/journal`, { title: "SEALED-DRAFT-9", body: "x", visibility: "dm" })).data.id;
  assert.equal(has((await dm.get(`/campaigns/${campaignId}/handouts/drafts`)).data, "SEALED-DRAFT-9"), true);
  const samId = (await sam.get("/status")).data.user.id;
  assert.equal((await sam.post(`/characters/${hero}/leave-campaign`)).status, 200);

  // by id: notes, suggestions and the hidden draft answer nobody
  for (const [who, name] of [[sam, "player"], [dm, "old DM"], [jo, "party"]] as const) {
    assert.ok([403, 404].includes((await who.call("PATCH", `/character-dm-notes/${note}`, { text: "x" })).status), `${name}: note patch`);
    assert.ok([403, 404].includes((await who.call("DELETE", `/character-dm-notes/${note}`)).status), `${name}: note delete`);
    assert.equal((await who.call("PATCH", `/character-suggestions/${sug}`, { resolved: true })).status, 404, `${name}: suggestion patch`);
    assert.equal((await who.call("DELETE", `/character-suggestions/${sug}`)).status, 404, `${name}: suggestion delete`);
    assert.equal((await who.post(`/characters/${hero}/suggestions/ai`)).status, 404, `${name}: AI suggestions`);
    assert.ok([403, 404].includes((await who.put(`/characters/${hero}/dm-notes`, { notes: "x" })).status), `${name}: old notes box`);
  }
  assert.equal((await sam.call("PATCH", `/journal/${draft}`, { visibility: "owner" })).status, 404, "the player can't pull the draft out");
  assert.equal((await sam.call("DELETE", `/journal/${draft}`)).status, 404);
  assert.equal((await dm.call("PATCH", `/journal/${draft}`, { visibility: "owner" })).status, 404, "the old DM can't either");
  assert.equal((await dm.post(`/campaigns/${campaignId}/handouts/show-journal`, { journalId: draft, to: "all" })).status, 404, "nor show it");
  assert.equal(has((await dm.get(`/campaigns/${campaignId}/handouts/drafts`)).data, "SEALED-DRAFT-9"), false);

  // everything the player (or the old DM) can read is free of them
  const reachable = [
    (await sam.get(`/characters/${hero}`)).data, (await sam.get("/characters")).data, (await sam.get(`/characters/${hero}/journal`)).data,
    (await sam.get(`/characters/${hero}/history`)).data, (await sam.get(`/characters/${hero}/loot`)).data, (await sam.post(`/characters/${hero}/art-prompt`, {})).data,
    (await dm.get(`/campaigns/${campaignId}/dashboard`)).data, (await dm.get(`/campaigns/${campaignId}/history`)).data, (await dm.get(`/campaigns/${campaignId}/loot`)).data,
    (await dm.get(`/campaigns/${campaignId}/approvals`)).data,
  ];
  for (const s of ["SEALED-NOTE-9", "SEALED-SUGGESTION-9", "SEALED-DRAFT-9"]) assert.equal(has(reachable, s), false, s);
  // the player's own new private journal entry can't be made DM-only, and writing to a sealed character as the old DM fails
  const mine = (await sam.post(`/characters/${hero}/journal`, { title: "Mine", body: "y", visibility: "dm" })).data.id;
  assert.equal(has((await sam.get(`/characters/${hero}/journal`)).data, "Mine"), true);
  assert.equal((await sam.call("PATCH", `/journal/${mine}`, { visibility: "dm" })).status, 200);
  assert.equal((await dm.post(`/characters/${hero}/journal`, { title: "x", body: "y" })).status, 404);

  // nobody can put it back in a campaign with its old rows: not the DM, not the player, not a copy
  assert.ok([403, 404].includes((await dm.post(`/characters/${hero}/owner`, { userId: samId })).status), "DM can't reassign a campaign-less character");
  assert.ok([403, 404].includes((await sam.post(`/characters/${hero}/owner`, { userId: samId })).status));
  assert.equal((await sam.put(`/characters/${hero}`, { data: sheet("Sealed Hero"), campaignId })).status, 200);
  assert.equal((await sam.get(`/characters/${hero}`)).data.campaignId, null, "a PUT can't attach it");
  assert.equal((await dm.post(`/campaigns/${campaignId}/loot`, { recipients: [hero], coins: { gp: 1 } })).status >= 400, true, "can't award loot to it");
  assert.equal((await sam.post(`/characters/${hero}/leave-campaign`)).status, 400, "leaving twice");
  assert.equal(has((await jo.get(`/characters?campaignId=${campaignId}`)).data, "Sealed Hero"), false);
});

test("a suspense roll waiting on a removed hero is called off", async () => {
  const hero = (await lee.post("/characters", { campaignId, data: sheet("Roller") })).data.id;
  for (const a of (await dm.get(`/campaigns/${campaignId}/approvals`)).data) await dm.post(`/changes/${a.id}/approve`, {});
  const D = await live(dm);
  assert.equal((await dm.post(`/campaigns/${campaignId}/suspense`, { characterId: hero, kind: "ability", key: "str" })).status, 200);
  assert.equal((await lee.post(`/characters/${hero}/leave-campaign`)).status, 200);
  await waitFor(() => D.all("suspense").length > 0 && D.last("suspense") == null);
  assert.notEqual((await lee.post(`/campaigns/${campaignId}/suspense/roll`, {})).status, 200);
  D.s.close();
});
