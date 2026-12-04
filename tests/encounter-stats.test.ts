// Encounter stats, end to end: who did what to whom, the DM's full view and the players' safe view.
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
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "gnoll-stats-"));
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
const dm = new Client(), sam = new Client(), jo = new Client();
let campaignId = 0, charId = 0, samTokenId = 0, joTokenId = 0, joCharId = 0, goblinId = 0, hiddenId = 0, dragonId = 0;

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
type Live = Awaited<ReturnType<typeof live>>;
async function waitFor(fn: () => boolean, ms = 10000) {
  const t = Date.now();
  while (!fn()) { if (Date.now() - t > ms) throw new Error("timed out waiting"); await new Promise((r) => setTimeout(r, 20)); }
}
const pause = (ms = 200) => new Promise((r) => setTimeout(r, ms));
const has = (x: unknown, s: string) => JSON.stringify(x ?? null).includes(s);
const tokenByName = (L: Live, name: string) => L.last("map")?.tokens?.find((t: any) => t.name === name);

before(async () => {
  server = spawn(process.execPath, ["--import", "tsx", "server/index.ts"], { env: { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, ANTHROPIC_API_KEY: "" }, stdio: "ignore" });
  for (let i = 0; i < 50; i++) {
    try { await fetch(`${B}/status`); break; } catch { await new Promise((r) => setTimeout(r, 200)); }
  }
  await dm.post("/register", { username: "keegan", password: "password1" });
  campaignId = (await dm.post("/campaigns", { name: "Stats Test", rulesVersion: "2014" })).data.id;
  const code = (await dm.post("/invites", { uses: 2, campaignId })).data.code;
  await sam.post("/register", { username: "sam", displayName: "Sam", password: "password1", inviteCode: code });
  await jo.post("/register", { username: "joanna", displayName: "Jo", password: "password1", inviteCode: code });
  const data = {
    name: "Mirabel", hp: { max: 44, current: 44, temp: 0 }, classes: [{ name: "Fighter", subclass: "", level: 3 }], abilities: { str: 16, dex: 12, con: 14, int: 10, wis: 10, cha: 8 }, saveProficiencies: ["str", "con"],
    attacks: [{ name: "Longsword", bonus: "", damage: "", notes: "" }, { name: "Handaxe", bonus: "+5", damage: "1d6+3 slashing", notes: "" }],
    inventory: [{ name: "Chain Mail", qty: 1, weight: 55, equipped: true, attuned: false, notes: "" }],
  };
  charId = (await sam.post("/characters", { campaignId, data })).data.id;
  joCharId = (await jo.post("/characters", { campaignId, data: { ...data, name: "Tobin", hp: { max: 30, current: 30, temp: 0 } } })).data.id;
  for (const a of (await dm.get(`/campaigns/${campaignId}/approvals`)).data) await dm.post(`/changes/${a.id}/approve`, {});
  const mapId = (await dm.post(`/campaigns/${campaignId}/maps/generate`, { cols: 30, rows: 24, seed: 3, rooms: 6, theme: "stone", name: "Arena" })).data.id;
  await dm.post(`/campaigns/${campaignId}/active-map`, { mapId });
  await dm.patch(`/maps/${mapId}`, { fogEnabled: false });
  const D = await live(dm), S = await live(sam), J = await live(jo);
  S.s.emit("token:add", { name: "Mirabel", x: 200, y: 200, characterId: charId });
  J.s.emit("token:add", { name: "Tobin", x: 260, y: 200, characterId: joCharId });
  const goblin = (await dm.get("/srd/monster/Goblin")).data;
  await dm.post(`/campaigns/${campaignId}/table/monsters`, { monster: goblin, count: 1, initiative: "none", x: 400, y: 200 });
  await dm.post(`/campaigns/${campaignId}/table/monsters`, { monster: (await dm.get("/srd/monster/Orc")).data, count: 1, initiative: "none", hidden: true, x: 500, y: 200 });
  await dm.post(`/campaigns/${campaignId}/table/monsters`, { monster: (await dm.get("/srd/monster/Adult%20Red%20Dragon")).data, count: 1, initiative: "none", x: 600, y: 300 });
  await waitFor(() => D.last("map")?.tokens?.length === 5);
  samTokenId = tokenByName(D, "Mirabel").id; joTokenId = tokenByName(D, "Tobin").id;
  goblinId = tokenByName(D, "Goblin").id; dragonId = tokenByName(D, "Adult Red Dragon").id; hiddenId = tokenByName(D, "Orc").id;
  for (const x of [D, S, J]) x.s.close();
});
after(() => { server.kill(); fs.rmSync(dataDir, { recursive: true, force: true }); });


const pc = (s: any, name: string) => s.combatants.find((c: any) => c.name === name);

test("a fight is recorded and summed up, with a full view for the DM and a safe one for players", async () => {
  const D = await live(dm), S = await live(sam), J = await live(jo);
  await waitFor(() => D.last("map") && S.last("map") && J.last("map"));
  const sword = (await S.ask("combat:actor", { tokenId: samTokenId })).actor.actions.find((a: any) => a.name === "Longsword").id;

  // Mirabel hits the goblin (typed-in die), the DM applies 9 damage: the goblin (7 HP) falls
  assert.equal((await S.ask("combat:roll", { tokenId: samTokenId, kind: "attack", actionId: sword, targetId: goblinId, manual: 15 })).outcome, "hit");
  assert.ok((await D.ask("combat:apply", { targets: [{ tokenId: goblinId, parts: [{ amount: 9, type: "slashing" }], attackerId: samTokenId, action: "Longsword" }] })).ok);
  // ...misses the dragon, then burns it for 10 fire it is immune to
  assert.equal((await S.ask("combat:roll", { tokenId: samTokenId, kind: "attack", actionId: sword, targetId: dragonId, manual: 2 })).outcome, "miss");
  await D.ask("combat:apply", { targets: [{ tokenId: dragonId, parts: [{ amount: 10, type: "fire" }], attackerId: samTokenId, action: "Flame Tongue" }] });
  // The hidden orc hits Mirabel for 5: players must not learn who did it
  const before = S.all("chat").length;
  await D.ask("combat:apply", { targets: [{ tokenId: samTokenId, parts: [{ amount: 5, type: "slashing" }], attackerId: hiddenId, source: "Orc's Greataxe", action: "Greataxe" }] });
  await waitFor(() => S.all("chat").length > before);
  assert.equal(has(S.all("chat").slice(before), "Orc"), false, "the hidden attacker isn't named in the damage message");
  // Jo heals Mirabel for 3; Sam types 2 more damage on her own token by hand
  assert.ok((await J.ask("combat:heal", { tokenId: samTokenId, amount: 3, byTokenId: joTokenId })).ok);
  S.s.emit("token:update", { id: samTokenId, hp: 40 }); // 44 - 5 + 3 = 42 → 40
  await pause(300);

  // The DM sees it live, in full
  let list = (await dm.get(`/campaigns/${campaignId}/fights`)).data;
  assert.ok(list.current, "a fight is in progress");
  const cur = list.current;
  const m = pc(cur, "Mirabel");
  assert.equal(m.attacks, 2); assert.equal(m.hits, 1); assert.equal(m.misses, 1);
  assert.equal(m.dealt, 9, "the DM sees damage after immunity (fire on a red dragon counts 0)");
  assert.equal(m.kills, 1);
  assert.equal(m.taken, 7, "5 from the orc + 2 typed in by hand");
  assert.equal(m.healingReceived, 3);
  assert.equal(pc(cur, "Tobin").healed, 3);
  assert.ok(pc(cur, "Orc"), "the DM sees the hidden orc");
  assert.equal(pc(cur, "Orc").dealt, 5);
  assert.deepEqual(cur.defeated.map((d: any) => [d.name, d.by]), [["Goblin", "Mirabel"]]);

  // Players see nothing until it's shared (and never a fight in progress)
  assert.equal((await sam.get(`/campaigns/${campaignId}/fights`)).data.encounters.length, 0);
  assert.equal((await sam.get(`/campaigns/${campaignId}/fights`)).data.current, null);
  assert.equal((await sam.get(`/fights/${cur.id}`)).status, 404);
  assert.equal((await sam.post(`/campaigns/${campaignId}/fights/end`)).status, 403);
  assert.equal((await dm.post(`/fights/${cur.id}/share`)).status, 400, "can't share a fight that's still going");

  // The DM ends it and shares it
  assert.equal((await dm.post(`/campaigns/${campaignId}/fights/end`)).data.id, cur.id);
  assert.equal((await jo.post(`/fights/${cur.id}/share`)).status, 403);
  assert.equal((await jo.del(`/fights/${cur.id}`)).status, 403);
  const chatBefore = S.all("chat").length;
  assert.equal((await dm.post(`/fights/${cur.id}/share`)).status, 200);
  await waitFor(() => S.all("chat").length > chatBefore);
  const posted = S.all("chat").slice(chatBefore);
  assert.ok(has(posted, "Most damage"), "the summary is posted to chat");
  assert.equal(has(posted, "Orc"), false);

  const forSam = (await sam.get(`/campaigns/${campaignId}/fights`)).data;
  assert.equal(forSam.encounters.length, 1);
  const safe = forSam.encounters[0];
  assert.equal(has(forSam, "Orc"), false, "hidden creatures never appear in the players' version");
  assert.equal(safe.combatants.some((c: any) => c.side === "monster"), false, "no monster rows (and so no monster HP)");
  assert.equal(pc(safe, "Mirabel").dealt, 19, "damage to monsters counts as rolled, so the dragon's immunity isn't given away");
  assert.equal(pc(safe, "Mirabel").taken, 7);
  assert.deepEqual(safe.defeated.map((d: any) => d.name), ["Goblin"]);
  assert.equal(forSam.totals.find((t: any) => t.name === "Mirabel").dealt, 19);
  assert.equal((await jo.get(`/fights/${cur.id}`)).status, 200);

  // Healing after the fight (no turn order) doesn't start a new one
  await J.ask("combat:heal", { tokenId: samTokenId, amount: 2, byTokenId: joTokenId });
  await pause(200);
  assert.equal((await dm.get(`/campaigns/${campaignId}/fights`)).data.current, null);

  // Rename, hide again, delete
  assert.equal((await dm.patch(`/fights/${cur.id}`, { name: "Goblin ambush" })).status, 200);
  assert.equal((await dm.get(`/fights/${cur.id}`)).data.name, "Goblin ambush");
  await dm.post(`/fights/${cur.id}/unshare`);
  assert.equal((await sam.get(`/fights/${cur.id}`)).status, 404);
  assert.equal((await dm.del(`/fights/${cur.id}`)).status, 200);
  assert.equal((await dm.get(`/campaigns/${campaignId}/fights`)).data.encounters.length, 0);
  for (const x of [D, S, J]) x.s.close();
});

test("rolling initiative starts a fight and clearing the turn order ends it; knockouts and death saves are counted", async () => {
  const D = await live(dm), S = await live(sam);
  await waitFor(() => D.last("map"));
  S.s.emit("initiative", { op: "roll", name: "Mirabel", bonus: 1, tokenId: samTokenId });
  await pause(300);
  let cur = (await dm.get(`/campaigns/${campaignId}/fights`)).data.current;
  assert.ok(cur, "rolling initiative opens a fight");
  // The dragon drops Mirabel, she fails a death save
  await D.ask("combat:apply", { targets: [{ tokenId: samTokenId, parts: [{ amount: 60, type: "fire" }], attackerId: dragonId, action: "Fire Breath" }] });
  await S.ask("combat:death", { tokenId: samTokenId, manual: 5 });
  cur = (await dm.get(`/campaigns/${campaignId}/fights`)).data.current;
  assert.equal(pc(cur, "Mirabel").downed, 1);
  assert.equal(pc(cur, "Mirabel").deathSaves.failures, 1);
  assert.equal(pc(cur, "Adult Red Dragon").knockdowns, 1);
  D.s.emit("initiative", { op: "clear" });
  await pause(300);
  const after = (await dm.get(`/campaigns/${campaignId}/fights`)).data;
  assert.equal(after.current, null);
  assert.equal(after.encounters.length, 1);
  assert.ok(after.encounters[0].endedAt);
  for (const x of [D, S]) x.s.close();
});

test("players hear what the DM's monsters did (hit, miss, damage) but never the DM's dice; the DM can turn this off", async () => {
  const D = await live(dm), S = await live(sam);
  await waitFor(() => D.last("map") && S.last("map"));
  const dragonAct = (await D.ask("combat:actor", { tokenId: dragonId })).actor.actions.find((a: any) => a.kind === "attack");
  const told = async (fn: () => Promise<unknown>) => {
    const n = S.all("chat").length;
    await fn();
    await pause(300);
    return S.all("chat").slice(n);
  };
  // Mirabel is at 0 HP from the last test; heal her so the line is about a living target (healing isn't a roll)
  await D.ask("combat:heal", { tokenId: samTokenId, amount: 30 });
  const seen = await told(() => D.ask("combat:roll", { tokenId: dragonId, kind: "attack", actionId: dragonAct.id, targetId: samTokenId, manual: 15, withDamage: true, manualDamage: 12 }));
  const line = seen.find((m: any) => m.kind === "text" && /Adult Red Dragon attacks Mirabel/.test(m.body.text));
  assert.ok(line, "players are told about the attack");
  assert.match(line.body.text, /hits! 12 \w+ damage\./);
  assert.equal(seen.some((m: any) => m.kind === "roll"), false, "the DM's dice roll itself stays hidden");
  assert.equal(has(seen, "d20") || has(seen, "+14") || has(seen, "AC"), false, "no dice, bonus or AC in what players get");
  // A hidden attacker is never announced
  const orcAct = (await D.ask("combat:actor", { tokenId: hiddenId })).actor.actions.find((a: any) => a.kind === "attack");
  assert.equal(has(await told(() => D.ask("combat:roll", { tokenId: hiddenId, kind: "attack", actionId: orcAct.id, targetId: samTokenId, manual: 15 })), "Orc"), false);
  // The DM turns it off in Settings
  assert.equal((await dm.patch(`/campaigns/${campaignId}`, { showMonsterResults: false })).status, 200);
  assert.equal((await dm.get(`/campaigns/${campaignId}`)).data.showMonsterResults, false);
  assert.equal((await sam.patch(`/campaigns/${campaignId}`, { showMonsterResults: true })).status, 403);
  assert.equal(has(await told(() => D.ask("combat:roll", { tokenId: dragonId, kind: "attack", actionId: dragonAct.id, targetId: samTokenId, manual: 15 })), "attacks Mirabel"), false);
  await dm.patch(`/campaigns/${campaignId}`, { showMonsterResults: true });
  for (const x of [D, S]) x.s.close();
});

test("a monster handed to a player keeps its AC hidden from players (the controller still gets its attacks)", async () => {
  const D = await live(dm), S = await live(sam), J = await live(jo);
  await waitFor(() => D.last("map") && S.last("map") && J.last("map"));
  const samUser = (await sam.get("/status")).data.user.id;
  D.s.emit("token:update", { id: goblinId, controlledBy: samUser, hp: 7 });
  await waitFor(() => tokenByName(S, "Goblin")?.controlledBy === samUser);
  assert.equal(tokenByName(D, "Goblin").ac, 15, "the DM still sees it");
  assert.equal(tokenByName(S, "Goblin").ac ?? null, null, "the player running it doesn't");
  assert.equal(tokenByName(J, "Goblin").ac ?? null, null, "nor does anyone else");
  const a = (await S.ask("combat:actor", { tokenId: goblinId })).actor;
  assert.ok(a.actions.length > 0, "the controller can still use its attacks");
  assert.equal(a.ac, null);
  for (const x of [D, S, J]) x.s.close();
});

test("a monster handed to a player: only that player sees its exact HP, other players see healthy / bloodied / near death", async () => {
  const D = await live(dm), S = await live(sam), J = await live(jo);
  await waitFor(() => D.last("map") && S.last("map") && J.last("map"));
  const samUser = (await sam.get("/status")).data.user.id;
  D.s.emit("token:update", { id: goblinId, controlledBy: samUser, hp: 3, maxHp: 20 });
  await waitFor(() => tokenByName(J, "Goblin")?.health === "near death");
  const mine = tokenByName(S, "Goblin"), other = tokenByName(J, "Goblin");
  assert.equal(mine.hp, 3, "the player running it sees its exact HP");
  assert.equal(mine.maxHp, 20);
  assert.equal(other.hp ?? null, null, "other players don't get the number");
  assert.equal(other.maxHp ?? null, null);
  assert.equal(other.health, "near death");
  assert.equal(JSON.stringify(other).includes('"hp":3'), false);
  assert.deepEqual(other.meta ?? {}, {}, "nor its attack names");
  D.s.emit("token:update", { id: goblinId, controlledBy: null });
  for (const x of [D, S, J]) x.s.close();
});
