// DM-only item notes: the DM can keep a secret on any item on a hero's sheet; the player never gets it (not in the sheet,
// not by asking), and only the DM's AI reads it.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { freePort } from "./port.ts";

const PORT = freePort();
const B = `http://localhost:${PORT}/api`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "gnoll-itemnotes-"));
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

const dm = new Client(), sam = new Client(), jo = new Client();
let campaignId = 0, charId = 0;

before(async () => {
  server = spawn(process.execPath, ["--import", "tsx", "server/index.ts"], { env: { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, ANTHROPIC_API_KEY: "" }, stdio: "ignore" });
  for (let i = 0; i < 50; i++) {
    try { await fetch(`${B}/status`); break; } catch { await new Promise((r) => setTimeout(r, 200)); }
  }
  await dm.post("/register", { username: "keegan", password: "password1" });
  campaignId = (await dm.post("/campaigns", { name: "Item Notes", rulesVersion: "2014" })).data.id;
  const code = (await dm.post("/invites", { uses: 2, campaignId })).data.code;
  await sam.post("/register", { username: "sam", displayName: "Sam", password: "password1", inviteCode: code });
  await jo.post("/register", { username: "joanna", displayName: "Jo", password: "password1", inviteCode: code });
  charId = (await sam.post("/characters", { campaignId, data: { name: "Baeron", inventory: [{ name: "Pulverizer", qty: 1, weight: 10, equipped: true, attuned: true, notes: "+1 warhammer", description: "It hums near goblins." }] } })).data.id;
  for (const a of (await dm.get(`/campaigns/${campaignId}/approvals`)).data) await dm.post(`/changes/${a.id}/approve`, {});
});
after(() => { server.kill(); fs.rmSync(dataDir, { recursive: true, force: true }); });

test("the DM saves a secret on an item; the player and the party never get it", async () => {
  assert.equal((await dm.put(`/characters/${charId}/item-dm-notes`, { item: "Pulverizer", text: "SECRET: it is cursed and whispers to the Xanathar" })).status, 200);
  const forDM = (await dm.get(`/characters/${charId}`)).data;
  assert.equal(forDM.itemDmNotes.pulverizer.text, "SECRET: it is cursed and whispers to the Xanathar");
  for (const c of [sam, jo]) {
    const r = await c.get(`/characters/${charId}`);
    assert.equal(JSON.stringify(r.data ?? null).includes("SECRET"), false, "never in what a player gets");
    assert.equal((await c.put(`/characters/${charId}/item-dm-notes`, { item: "Pulverizer", text: "x" })).status, 403);
  }
  const list = await sam.get(`/characters?campaignId=${campaignId}`);
  assert.equal(JSON.stringify(list.data).includes("SECRET"), false);
  assert.equal(forDM.data.inventory[0].description, "It hums near goblins.", "the item's own description is untouched");
});

test("the DM's AI reads it", async () => {
  process.env.DATA_DIR = dataDir; // read this test server's database
  const { campaignContext } = await import("../server/helpers.ts");
  const ctx = campaignContext(campaignId);
  assert.ok(ctx.party.includes("Pulverizer") && ctx.party.includes("cursed"), "the DM's AI sees the secret");
});

test("matching ignores capitals and spaces; an empty note removes it", async () => {
  await dm.put(`/characters/${charId}/item-dm-notes`, { item: "  pulverizer ", text: "Updated secret" });
  assert.equal((await dm.get(`/characters/${charId}`)).data.itemDmNotes.pulverizer.text, "Updated secret");
  await dm.put(`/characters/${charId}/item-dm-notes`, { item: "Pulverizer", text: "" });
  assert.deepEqual((await dm.get(`/characters/${charId}`)).data.itemDmNotes, {});
  assert.equal((await dm.put(`/characters/${charId}/item-dm-notes`, { item: "", text: "x" })).status, 400);
});
