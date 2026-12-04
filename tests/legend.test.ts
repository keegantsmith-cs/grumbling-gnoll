// Hero legend: lifetime numbers built only from what the table may already see; gold is private to the hero's player and the DM.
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
const ORIGIN = `http://localhost:${PORT}`;
const B = `${ORIGIN}/api`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "gnoll-legend-"));
let server: ChildProcess;
const sockets: Socket[] = [];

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
    await new Promise((r) => setTimeout(r, 300));
    return { got, of: (e: string) => got.filter((g) => g.event === e).map((g) => g.payload) };
  }
}

const dm = new Client(), sam = new Client(), jo = new Client(), eve = new Client();
let cid = 0, samChar = 0, joChar = 0, samUser = 0, joUser = 0, dmUser = 0, db: Database.Database;
const has = (x: unknown, s: string) => JSON.stringify(x ?? null).includes(s);

function fight(events: Partial<Record<string, any>>[]) {
  const started = db.prepare("SELECT datetime('now', '-1 hour') AS t").get() as { t: string };
  const id = Number(db.prepare("INSERT INTO fights (campaign_id, started_at, ended_at) VALUES (?,?,?)").run(cid, started.t, started.t).lastInsertRowid);
  for (const e of events) {
    db.prepare(`INSERT INTO fight_events (fight_id, round, kind, actor_name, actor_character_id, actor_side, actor_secret, target_name, target_character_id, target_side, target_secret, action, amount, raw, outcome)
      VALUES (@fight_id,@round,@kind,@actor_name,@actor_character_id,@actor_side,@actor_secret,@target_name,@target_character_id,@target_side,@target_secret,@action,@amount,@raw,@outcome)`)
      .run({ fight_id: id, round: 1, kind: "damage", actor_name: null, actor_character_id: null, actor_side: null, actor_secret: 0, target_name: null, target_character_id: null, target_side: null, target_secret: 0, action: null, amount: 0, raw: 0, outcome: null, ...e });
  }
}
const roll = (userId: number, crit: string | null, whisper: number | null = null) =>
  db.prepare("INSERT INTO chat (campaign_id, user_id, kind, body, whisper_to, created_at) VALUES (?,?,?,?,?,datetime('now', '-50 minutes'))").run(cid, userId, "roll", JSON.stringify({ expression: "1d20", total: crit === "success" ? 20 : 1, crit }), whisper);

before(async () => {
  server = spawn(process.execPath, ["--import", "tsx", "server/index.ts"], { env: { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, ANTHROPIC_API_KEY: "" }, stdio: "ignore" });
  for (let i = 0; i < 50; i++) { try { await fetch(`${B}/status`); break; } catch { await new Promise((r) => setTimeout(r, 200)); } }
  await dm.post("/register", { username: "keegan", password: "password1" });
  cid = (await dm.post("/campaigns", { name: "Legend", rulesVersion: "2014" })).data.id;
  const code = (await dm.post("/invites", { uses: 2, campaignId: cid })).data.code;
  await sam.post("/register", { username: "sam", displayName: "Sam", password: "password1", inviteCode: code });
  await jo.post("/register", { username: "joanna", displayName: "Jo", password: "password1", inviteCode: code });
  await eve.post("/register", { username: "eve", displayName: "Eve", password: "password1", inviteCode: (await dm.post("/invites", { uses: 1 })).data.code });
  samChar = (await sam.post("/characters", { campaignId: cid, data: { name: "Mirabel" } })).data.id;
  joChar = (await jo.post("/characters", { campaignId: cid, data: { name: "Bram" } })).data.id;
  for (const a of (await dm.get(`/campaigns/${cid}/approvals`)).data) await dm.post(`/changes/${a.id}/approve`, {});
  const members = (await dm.get(`/campaigns/${cid}`)).data.members as { id: number; username: string }[];
  samUser = members.find((m) => m.username === "sam")!.id; joUser = members.find((m) => m.username === "joanna")!.id; dmUser = members.find((m) => m.username === "keegan")?.id ?? 1;
  db = new Database(path.join(dataDir, "grumbling-gnoll.db"));
  // two fights: Mirabel's best blow is 14 (to a goblin, rolled 14); a hidden ogre hits Bram for 30; Bram is knocked down once
  fight([
    { kind: "damage", actor_name: "Mirabel", actor_character_id: samChar, actor_side: "pc", target_name: "Goblin", target_side: "monster", amount: 14, raw: 14, action: "Mace" },
    { kind: "heal", actor_name: "Bram", actor_character_id: joChar, actor_side: "pc", target_name: "Mirabel", target_side: "pc", amount: 9 },
    { kind: "damage", actor_name: "Hidden Ogre", actor_side: "monster", actor_secret: 1, target_name: "Bram", target_side: "pc", amount: 30, raw: 30, action: "Greatclub" },
    { kind: "kill", actor_name: "Mirabel", actor_character_id: samChar, actor_side: "pc", target_name: "Goblin", target_side: "monster" },
    { kind: "down", actor_name: "Hidden Ogre", actor_side: "monster", actor_secret: 1, target_name: "Bram", target_character_id: joChar, target_side: "pc" },
  ]);
  fight([{ kind: "damage", actor_name: "Mirabel", actor_character_id: samChar, actor_side: "pc", target_name: "Wolf", target_side: "monster", amount: 9, raw: 9, action: "Mace" }]);
  roll(samUser, "success"); roll(samUser, "success"); roll(joUser, "fail");
  roll(dmUser, "success"); roll(dmUser, "success"); roll(dmUser, "success"); // the DM's public rolls don't count
  roll(joUser, "success", dmUser); roll(joUser, "success", dmUser); roll(joUser, "success", dmUser); // secret rolls don't count
});
after(() => { sockets.forEach((s) => s.close()); db?.close(); server.kill(); fs.rmSync(dataDir, { recursive: true, force: true }); });


test("a legend counts public natural 20s, the best hit, falls, toasts and (privately) gold", async () => {
  await dm.post(`/campaigns/${cid}/loot`, { coins: { gp: 50 }, recipients: [samChar] });
  await dm.post(`/campaigns/${cid}/loot`, { coins: { gp: 7 }, recipients: [joChar] });
  await jo.post(`/campaigns/${cid}/toast`, { toUserId: samUser });
  await dm.post(`/campaigns/${cid}/toast`, { toUserId: samUser });
  const mine = (await sam.get(`/characters/${samChar}/legend`)).data;
  assert.equal(mine.nat20, 2, "two public 20s; nothing from the DM's or secret rolls");
  assert.deepEqual(mine.biggestHit, { amount: 14, with: "Mace" });
  assert.equal(mine.knockedDown, 0);
  assert.equal(mine.toasts, 2);
  assert.equal(mine.goldEarned, 50);
  assert.equal(mine.fights, 2);
  const bram = (await jo.get(`/characters/${joChar}/legend`)).data;
  assert.equal(bram.nat20, 0, "Bram's three 20s were secret rolls");
  assert.equal(bram.knockedDown, 1);
  assert.equal(bram.biggestHit, null, "damage from a hidden monster isn't Bram's hit");
  assert.equal(bram.goldEarned, 7);
});

test("the party sees the public numbers but never another hero's gold; the DM sees all; outsiders nothing", async () => {
  const seenBySam = (await sam.get(`/characters/${joChar}/legend`)).data;
  assert.equal(seenBySam.goldEarned, null, "no gold for other players, not even zero");
  assert.equal(seenBySam.knockedDown, 1);
  assert.equal("goldEarned" in seenBySam && seenBySam.goldEarned !== null, false);
  assert.equal((await dm.get(`/characters/${joChar}/legend`)).data.goldEarned, 7);
  assert.equal((await dm.get(`/characters/${samChar}/legend`)).data.goldEarned, 50);
  assert.equal((await eve.get(`/characters/${samChar}/legend`)).status, 404);
  assert.equal((await sam.get(`/characters/999999/legend`)).status, 404);
  for (const who of [sam, jo, dm]) {
    const all = JSON.stringify((await who.get(`/characters/${samChar}/legend`)).data) + JSON.stringify((await who.get(`/characters/${joChar}/legend`)).data);
    for (const secret of ["Ogre", "Goblin", "Wolf", "Greatclub", "keegan"]) assert.equal(all.includes(secret), false, `no ${secret} in a legend`);
  }
});

test("a hero still waiting for approval has no legend", async () => {
  const late = (await sam.post("/characters", { campaignId: cid, data: { name: "Pending Pete" } })).data.id;
  assert.equal((await sam.get(`/characters/${late}/legend`)).status, 404);
  assert.equal((await dm.get(`/characters/${late}/legend`)).status, 404);
  assert.equal((await jo.get(`/characters/${late}/legend`)).status, 404);
});
