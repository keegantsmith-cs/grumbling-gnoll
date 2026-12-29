// Equipment at the table: coins and each item's count / worn / attuned save straight away (like HP), only for items already
// on the approved sheet, only by the hero's player or the DM, and they're kept when the DM approves other edits.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { freePort } from "./port.ts";

const PORT = freePort();
const B = `http://localhost:${PORT}/api`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "gnoll-equip-"));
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

import { diffCharacter, normalizeCharacter } from "../shared/character.ts";

const dm = new Client(), sam = new Client(), jo = new Client();
let campaignId = 0, charId = 0;
const inv = [
  { name: "Potion of Healing", qty: 3, weight: 0.5, equipped: false, attuned: false, notes: "" },
  { name: "Chain mail", qty: 1, weight: 55, equipped: false, attuned: false, notes: "" },
];

before(async () => {
  server = spawn(process.execPath, ["--import", "tsx", "server/index.ts"], { env: { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, ANTHROPIC_API_KEY: "" }, stdio: "ignore" });
  for (let i = 0; i < 50; i++) {
    try { await fetch(`${B}/status`); break; } catch { await new Promise((r) => setTimeout(r, 200)); }
  }
  await dm.post("/register", { username: "keegan", password: "password1" });
  campaignId = (await dm.post("/campaigns", { name: "Equipment", rulesVersion: "2014" })).data.id;
  const code = (await dm.post("/invites", { uses: 2, campaignId })).data.code;
  await sam.post("/register", { username: "sam", displayName: "Sam", password: "password1", inviteCode: code });
  await jo.post("/register", { username: "joanna", displayName: "Jo", password: "password1", inviteCode: code });
  charId = (await sam.post("/characters", { campaignId, data: { name: "Baeron", inventory: inv, currency: { cp: 0, sp: 0, ep: 0, gp: 50, pp: 0 } } })).data.id;
  for (const a of (await dm.get(`/campaigns/${campaignId}/approvals`)).data) await dm.post(`/changes/${a.id}/approve`, {});
});
after(() => { server.kill(); fs.rmSync(dataDir, { recursive: true, force: true }); });

const sheet = async () => (await sam.get(`/characters/${charId}`)).data.data;

test("the player drinks a potion, puts on armor and pays the innkeeper: saved straight away, no approval", async () => {
  assert.equal((await sam.patch(`/characters/${charId}/play`, { items: [{ index: 0, name: "Potion of Healing", qty: 2 }, { name: "chain  MAIL", equipped: true }], currency: { gp: 45 } })).status, 200);
  const d = await sheet();
  assert.equal(d.inventory[0].qty, 2);
  assert.equal(d.inventory[1].equipped, true, "names match whatever the capitals and spaces");
  assert.equal(d.currency.gp, 45);
  assert.equal((await dm.get(`/campaigns/${campaignId}/approvals`)).data.length, 0, "nothing waits for the DM");
});

test("items that aren't on the sheet can't be made this way, and odd numbers are tidied", async () => {
  await sam.patch(`/characters/${charId}/play`, { items: [{ name: "Vorpal Sword", qty: 1 }, { index: 0, name: "Potion of Healing", qty: -4 }], currency: { pp: 1e12 } });
  const d = await sheet();
  assert.equal(d.inventory.length, 2, "no new item appeared");
  assert.equal(d.inventory[0].qty, 0, "never below zero");
  assert.equal(d.currency.pp, 10_000_000, "capped");
});

test("another player can't change someone else's equipment", async () => {
  const r = await jo.patch(`/characters/${charId}/play`, { currency: { gp: 0 } });
  assert.ok(r.status === 403 || r.status === 404);
  assert.equal((await sheet()).currency.gp, 45);
});

test("counts and coins changed at the table are kept when the DM approves another edit", async () => {
  const d = await sheet();
  // the player sends an edit (a new item) from an older copy of the sheet...
  const proposed = { ...d, inventory: [...inv, { name: "Rope", qty: 1, weight: 10, equipped: false, attuned: false, notes: "" }], currency: { cp: 0, sp: 0, ep: 0, gp: 50, pp: 0 } };
  await sam.put(`/characters/${charId}`, { data: proposed, note: "bought rope" });
  // ...then uses another potion while it waits
  await sam.patch(`/characters/${charId}/play`, { items: [{ index: 0, name: "Potion of Healing", qty: 5 }] });
  const waiting = (await dm.get(`/campaigns/${campaignId}/approvals`)).data;
  assert.equal(waiting.length, 1);
  await dm.post(`/changes/${waiting[0].id}/approve`, {});
  const after = await sheet();
  assert.deepEqual(after.inventory.map((x: any) => x.name), ["Potion of Healing", "Chain mail", "Rope"], "the new item arrived");
  assert.equal(after.inventory[0].qty, 5, "the count from the table was kept");
  assert.equal(after.inventory[1].equipped, true);
  assert.equal(after.currency.gp, 45, "the coins from the table were kept");
});

test("the approval list doesn't show counts, worn or coins as edits", () => {
  const a = normalizeCharacter({ name: "B", inventory: inv, currency: { gp: 50 } });
  const b = normalizeCharacter({ name: "B", inventory: inv.map((x) => ({ ...x, qty: x.qty + 1, equipped: true })), currency: { gp: 10 } });
  assert.deepEqual(diffCharacter(a, b), []);
  const c = normalizeCharacter({ name: "B", inventory: [...inv, { name: "Rope", qty: 1, weight: 10, equipped: false, attuned: false, notes: "" }] });
  assert.equal(diffCharacter(a, c).length, 1, "a new item still counts as an edit");
});
