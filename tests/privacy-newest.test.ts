// Privacy re-check of the newest features: encounter stats (REST), monsters handed to players, compendium entries.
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
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "gnoll-newest-"));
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
  del = (u: string) => this.call("DELETE", u);
}
const dm = new Client(), sam = new Client(), jo = new Client(), eve = new Client(), nobody = new Client();
let campaignId = 0, otherCampaign = 0, samTokenId = 0, goblinId = 0, hiddenId = 0, dragonId = 0, charId = 0, samUser = 0;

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
async function waitFor(fn: () => boolean, ms = 10000) {
  const t = Date.now();
  while (!fn()) { if (Date.now() - t > ms) throw new Error("timed out waiting"); await new Promise((r) => setTimeout(r, 20)); }
}
const pause = (ms = 250) => new Promise((r) => setTimeout(r, ms));
const has = (x: unknown, s: string) => JSON.stringify(x ?? null).includes(s);

before(async () => {
  server = spawn(process.execPath, ["--import", "tsx", "server/index.ts"], { env: { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, ANTHROPIC_API_KEY: "" }, stdio: "ignore" });
  for (let i = 0; i < 50; i++) {
    try { await fetch(`${B}/status`); break; } catch { await new Promise((r) => setTimeout(r, 200)); }
  }
  await dm.post("/register", { username: "keegan", password: "password1" });
  campaignId = (await dm.post("/campaigns", { name: "Newest", rulesVersion: "2014" })).data.id;
  const code = (await dm.post("/invites", { uses: 2, campaignId })).data.code;
  await sam.post("/register", { username: "sam", displayName: "Sam", password: "password1", inviteCode: code });
  await jo.post("/register", { username: "joanna", displayName: "Jo", password: "password1", inviteCode: code });
  // a stranger who runs their own campaign
  await eve.post("/register", { username: "eve", password: "password1", inviteCode: (await dm.post("/invites", { uses: 1 })).data.code });
  otherCampaign = (await eve.post("/campaigns", { name: "Elsewhere", rulesVersion: "2014" })).data.id;
  await nobody.post("/register", { username: "lurker", password: "password1", inviteCode: (await dm.post("/invites", { uses: 1 })).data.code });
  samUser = (await sam.get("/status")).data.user.id;
  const data = {
    name: "Mirabel", hp: { max: 44, current: 44, temp: 0 }, classes: [{ name: "Fighter", subclass: "", level: 3 }], abilities: { str: 16, dex: 12, con: 14, int: 10, wis: 10, cha: 8 }, saveProficiencies: ["str", "con"],
    attacks: [{ name: "Handaxe", bonus: "+5", damage: "1d6+3 slashing", notes: "" }],
  };
  charId = (await sam.post("/characters", { campaignId, data })).data.id;
  for (const a of (await dm.get(`/campaigns/${campaignId}/approvals`)).data) await dm.post(`/changes/${a.id}/approve`, {});
  const mapId = (await dm.post(`/campaigns/${campaignId}/maps/generate`, { cols: 30, rows: 24, seed: 3, rooms: 6, theme: "stone", name: "Arena" })).data.id;
  await dm.post(`/campaigns/${campaignId}/active-map`, { mapId });
  await dm.patch(`/maps/${mapId}`, { fogEnabled: false });
  const D = await live(dm), S = await live(sam);
  S.s.emit("token:add", { name: "Mirabel", x: 200, y: 200, characterId: charId });
  await dm.post(`/campaigns/${campaignId}/table/monsters`, { monster: (await dm.get("/srd/monster/Goblin")).data, count: 1, initiative: "none", x: 400, y: 200 });
  await dm.post(`/campaigns/${campaignId}/table/monsters`, { monster: (await dm.get("/srd/monster/Orc")).data, count: 1, initiative: "none", hidden: true, x: 500, y: 200 });
  await dm.post(`/campaigns/${campaignId}/table/monsters`, { monster: (await dm.get("/srd/monster/Adult%20Red%20Dragon")).data, count: 1, initiative: "none", x: 600, y: 300 });
  await waitFor(() => D.last("map")?.tokens?.length === 4);
  const tok = (n: string) => D.last("map").tokens.find((t: any) => t.name === n).id;
  samTokenId = tok("Mirabel"); goblinId = tok("Goblin"); dragonId = tok("Adult Red Dragon"); hiddenId = tok("Orc");
  for (const x of [D, S]) x.s.close();
});
after(() => { server.kill(); fs.rmSync(dataDir, { recursive: true, force: true }); });

test("encounter stats over REST: strangers, other campaigns and players can't read unshared fights or change any", async () => {
  const D = await live(dm), S = await live(sam);
  await D.ask("combat:apply", { targets: [{ tokenId: goblinId, parts: [{ amount: 3, type: "slashing" }], attackerId: samTokenId, action: "Handaxe" }] });
  await D.ask("combat:apply", { targets: [{ tokenId: samTokenId, parts: [{ amount: 4, type: "slashing" }], attackerId: hiddenId, action: "Greataxe" }] });
  const fights = (await dm.get(`/campaigns/${campaignId}/fights`)).data;
  const fid = fights.current.id;
  await dm.post(`/campaigns/${campaignId}/fights/end`);
  // before sharing: players, outsiders and logged-out visitors get nothing
  for (const who of [sam, eve, nobody]) {
    assert.equal((await who.get(`/fights/${fid}`)).status, 404);
  }
  assert.equal((await nobody.get(`/campaigns/${campaignId}/fights`)).status, 404);
  assert.equal((await eve.get(`/campaigns/${campaignId}/fights`)).status, 404);
  assert.equal((await new Client().get(`/campaigns/${campaignId}/fights`)).status, 401);
  assert.equal((await new Client().get(`/fights/${fid}`)).status, 401);
  assert.equal(has((await sam.get(`/campaigns/${campaignId}/fights`)).data, "Mirabel"), false, "unshared fights add nothing to a player's totals");
  // nobody but the DM can share, rename, delete, unshare or end
  for (const who of [sam, eve, nobody]) {
    assert.ok([403, 404].includes((await who.post(`/fights/${fid}/share`)).status));
    assert.ok([403, 404].includes((await who.patch(`/fights/${fid}`, { name: "x" })).status));
    assert.ok([403, 404].includes((await who.del(`/fights/${fid}`)).status));
    assert.ok([403, 404].includes((await who.post(`/fights/${fid}/unshare`)).status));
    assert.ok([403, 404].includes((await who.post(`/campaigns/${campaignId}/fights/end`)).status));
  }
  assert.equal((await dm.get(`/fights/${fid}`)).status, 200, "nothing was changed or deleted");
  // shared: players see the safe version, strangers still nothing; chat and the REST copy never name the hidden orc
  const n = S.all("chat").length;
  await dm.post(`/fights/${fid}/share`);
  await waitFor(() => S.all("chat").length > n);
  assert.equal(has(S.all("chat").slice(n), "Orc"), false);
  assert.equal(has(S.all("chat").slice(n), "Greataxe"), false);
  const safe = (await sam.get(`/campaigns/${campaignId}/fights`)).data;
  assert.equal(has(safe, "Orc"), false);
  assert.equal(has(safe, "Greataxe"), false);
  assert.equal(has((await sam.get(`/fights/${fid}`)).data, "Orc"), false);
  assert.equal((await eve.get(`/fights/${fid}`)).status, 404);
  assert.equal((await nobody.get(`/fights/${fid}`)).status, 404);
  // chat history on a fresh join agrees
  const S2 = await live(sam);
  assert.equal(has(S2.last("chatHistory"), "Orc"), false);
  for (const x of [D, S, S2]) x.s.close();
});

test("a monster handed to a player: healing, temp HP and saves never tell other players its HP, temp HP or save bonus; shared stats don't show its HP lost", async () => {
  const D = await live(dm), S = await live(sam), J = await live(jo);
  await waitFor(() => J.last("map"));
  D.s.emit("token:update", { id: dragonId, controlledBy: samUser, hp: 100, maxHp: 256 });
  await waitFor(() => J.last("map").tokens.find((t: any) => t.name === "Adult Red Dragon")?.health);
  const jBefore = J.all("chat").length, sBefore = S.all("chat").length;
  await D.ask("combat:apply", { targets: [{ tokenId: dragonId, parts: [{ amount: 7, type: "cold" }], attackerId: samTokenId, action: "Handaxe" }] });
  await D.ask("combat:heal", { tokenId: dragonId, amount: 5 });
  await D.ask("combat:heal", { tokenId: dragonId, amount: 9, temp: true });
  await S.ask("combat:heal", { tokenId: dragonId, amount: 4 });
  await pause(400);
  for (const L of [J]) {
    const seen = L.all("chat").slice(jBefore);
    assert.equal(has(seen, "/256"), false, "no max HP");
    assert.equal(/\bHP\b/.test(JSON.stringify(seen)), false, "no HP numbers in chat for other players");
    assert.equal(has(seen, "temporary"), false);
    assert.equal(has(seen, "regains"), false);
  }
  assert.equal(has(S.all("chat").slice(sBefore), "/256"), false);
  // fight stats: Jo's shared view has no HP lost for the handed-over dragon
  await dm.post(`/campaigns/${campaignId}/fights/end`);
  const list = (await dm.get(`/campaigns/${campaignId}/fights`)).data;
  const enc = list.encounters[0];
  assert.ok(enc);
  assert.ok((enc.combatants.find((c: any) => c.name === "Adult Red Dragon")?.taken ?? 0) >= 7, "the DM sees it");
  await dm.post(`/fights/${enc.id}/share`);
  const forJo = (await jo.get(`/fights/${enc.id}`)).data;
  const dragon = forJo.combatants.find((c: any) => c.name === "Adult Red Dragon");
  assert.equal(dragon?.taken ?? 0, 0);
  assert.equal(dragon?.healingReceived ?? 0, 0);
  D.s.emit("token:update", { id: dragonId, controlledBy: null });
  for (const x of [D, S, J]) x.s.close();
});

test("a monster handed to a player: its save result is shown to the table only as saved / failed, not as numbers", async () => {
  const D = await live(dm), S = await live(sam), J = await live(jo);
  await waitFor(() => J.last("map"));
  D.s.emit("token:update", { id: dragonId, controlledBy: samUser });
  await pause(300);
  const breath = (await D.ask("combat:actor", { tokenId: dragonId })).actor.actions.find((a: any) => a.kind === "save");
  assert.ok(breath, "the dragon has a breath weapon");
  const n = J.all("chat").length;
  // the DM turns the roll public for the table; the handed-over goblin as target
  D.s.emit("token:update", { id: goblinId, controlledBy: samUser });
  await pause(300);
  await D.ask("combat:roll", { tokenId: dragonId, kind: "saveall", actionId: breath.id, targetIds: [goblinId], show: true });
  await pause(400);
  const rolls = J.all("chat").slice(n).filter((m: any) => m.kind === "roll");
  assert.ok(rolls.length);
  for (const r of rolls) {
    const row = r.body.combat?.rows?.find((x: any) => x.id === goblinId);
    assert.equal(row?.total ?? null, null);
    assert.equal(row?.natural ?? null, null);
    assert.equal(/Goblin: \d/.test(r.body.detail), false);
  }
  D.s.emit("token:update", { id: goblinId, controlledBy: null });
  D.s.emit("token:update", { id: dragonId, controlledBy: null });
  await pause(200);
  for (const x of [D, S, J]) x.s.close();
});

test("compendium: NPC stat blocks, unshared entries and other players' drafts stay private; other campaigns and strangers get nothing", async () => {
  const c = `/campaigns/${campaignId}/compendium`;
  await dm.post(c, { kind: "npc", name: "Lady Vex", playerVisible: true, data: { name: "Lady Vex", markdown: "A noble.", statblock: { name: "Lady Vex", armor_class: 18, hit_points: 99 }, statReference: "Use Assassin NPC-SECRET" } });
  await dm.post(c, { kind: "monster", name: "Hush Beast", playerVisible: false, data: { name: "Hush Beast", hit_points: 77 } });
  await dm.post(c, { kind: "monster", name: "Draft Beast", playerVisible: true, status: "draft", data: { name: "Draft Beast", hit_points: 66 } });
  await dm.post(c, { kind: "monster", name: "Shown Beast", playerVisible: true, data: { name: "Shown Beast", hit_points: 55 } });
  // a player's own draft (items and spells only)
  const mine = (await sam.post(`${c}/custom`, { kind: "item", name: "Sams Trinket", data: { description: "SAM-DRAFT" } })).data;
  assert.equal(mine.status, "draft");
  const urls = [c, `${c}/lookup?kind=npc,monster,item&name=Lady%20Vex`, `${c}/search?kind=npc,monster,item,spell,note&q=vex&loose=1`, `${c}/search?kind=monster&q=beast&loose=1`, `${c}/lookup?kind=monster&name=Hush%20Beast`, `${c}/lookup?kind=monster&name=Draft%20Beast`];
  for (const u of urls) {
    const r = await jo.get(u);
    assert.equal(r.status, 200, u);
    for (const secret of ["armor_class", "NPC-SECRET", "Hush Beast", "Draft Beast", "SAM-DRAFT", "\"hit_points\":99"]) assert.equal(has(r.data, secret), false, `${u} leaked ${secret}`);
  }
  assert.ok(has((await jo.get(c)).data, "Lady Vex"), "the shared NPC is still listed (without its stats)");
  assert.ok(has((await jo.get(c)).data, "Shown Beast"));
  assert.ok(has((await sam.get(c)).data, "SAM-DRAFT"), "the author sees their own draft");
  assert.equal(has((await dm.get(c)).data, "NPC-SECRET"), true, "the DM sees everything");
  // players can't edit, add monsters, approve or delete
  const entry = (await dm.get(c)).data.find((e: any) => e.name === "Draft Beast");
  assert.equal((await sam.patch(`/compendium/${entry.id}`, { status: "approved" })).status, 403);
  assert.equal((await sam.del(`/compendium/${entry.id}`)).status, 403);
  assert.equal((await sam.post(c, { kind: "monster", name: "x", data: {} })).status, 403);
  assert.equal((await sam.get(`${c}/duplicates`)).status, 403);
  // outsiders and other campaigns' members
  for (const who of [eve, nobody]) {
    for (const u of [c, `${c}/lookup?kind=npc,monster&name=Shown%20Beast`, `${c}/search?kind=monster&q=beast`, `/campaigns/${campaignId}/conversions`]) assert.equal((await who.get(u)).status, 404, u);
    assert.equal((await who.patch(`/compendium/${entry.id}`, { status: "approved" })).status, 404);
    assert.equal((await who.del(`/compendium/${entry.id}`)).status, 404);
  }
  // her own campaign's compendium never holds ours
  assert.equal(has((await eve.get(`/campaigns/${otherCampaign}/compendium`)).data, "Beast"), false);
  assert.equal(has((await eve.get(`/campaigns/${otherCampaign}/compendium/search?kind=monster,npc&q=beast&loose=1`)).data, "Beast"), false);
  // the SRD is for logged-in people only
  assert.equal((await new Client().get("/srd/monster/Goblin")).status, 401);
  assert.equal((await new Client().get("/srd/search?type=monster&q=gob")).status, 401);
  assert.equal((await new Client().get(c)).status, 401);
});
