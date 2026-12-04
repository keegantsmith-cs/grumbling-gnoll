// ⓘ lookups for classes, subclasses, species, backgrounds and feats: the free rules, and descriptions a campaign adds itself.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const PORT = freePort();
const B = `http://localhost:${PORT}/api`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "gnoll-rules-"));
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

import { findRule } from "../server/routes/srd.ts";
import { freePort } from "./port.ts";

const dm = new Client(), sam = new Client(), jo = new Client();
let campaignId = 0;

before(async () => {
  server = spawn(process.execPath, ["--import", "tsx", "server/index.ts"], { env: { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, ANTHROPIC_API_KEY: "" }, stdio: "ignore" });
  for (let i = 0; i < 50; i++) {
    try { await fetch(`${B}/status`); break; } catch { await new Promise((r) => setTimeout(r, 200)); }
  }
  await dm.post("/register", { username: "keegan", password: "password1" });
  campaignId = (await dm.post("/campaigns", { name: "Rules Test", rulesVersion: "2014" })).data.id;
  const code = (await dm.post("/invites", { uses: 2, campaignId })).data.code;
  await sam.post("/register", { username: "sam", displayName: "Sam", password: "password1", inviteCode: code });
  await jo.post("/register", { username: "joanna", displayName: "Jo", password: "password1", inviteCode: code });
});
after(() => { server.kill(); fs.rmSync(dataDir, { recursive: true, force: true }); });

test("names from the sheet's dropdowns find the right free-rules entry", () => {
  const find = (k: any, n: string, r = "2014", p?: string) => findRule(k, n, r, p);
  assert.equal(find("subclass", "School of Evocation", "2014", "Wizard")?.name, "Evocation");
  assert.equal(find("subclass", "Path of the Berserker", "2014", "Barbarian")?.name, "Berserker");
  assert.equal(find("subclass", "Thief", "2014", "Rogue")?.rules, "2014");
  assert.equal(find("subclass", "Thief", "2024", "Rogue")?.rules, "2024", "a 2024 campaign gets the 2024 text");
  assert.equal(find("subclass", "Path of the Berserker", "2024")?.name, "Path of the Berserker");
  assert.equal(find("subclass", "Arcane Trickster", "2014", "Rogue"), null, "not in the free rules");
  assert.equal(find("species", "Hill Dwarf")?.parent, "Dwarf");
  assert.equal(find("species", "Elf (High Elf)", "2024")?.name, "Elven Lineage: High Elf");
  assert.equal(find("species", "Gnome (Rock)", "2024")?.name, "Gnomish Lineage: Rock Gnome");
  assert.equal(find("species", "Goliath", "2024")?.rules, "2024");
  assert.equal(find("class", "Rogue", "2024")?.rules, "2024");
  assert.match(find("class", "Rogue")!.text, /Sneak Attack/);
  assert.equal(find("background", "Acolyte")?.rules, "2014");
  assert.equal(find("background", "Soldier", "2024")?.name, "Soldier");
  assert.equal(find("background", "Folk Hero"), null);
  assert.equal(find("feat", "Alert", "2024")?.name, "Alert");
});

test("the lookup answers over the web, with the license line", async () => {
  const r = await sam.get(`/srd/rules/subclass/${encodeURIComponent("School of Evocation")}?rules=2014&parent=Wizard`);
  assert.equal(r.status, 200);
  assert.equal(r.data.name, "Evocation");
  assert.match(r.data.text, /Sculpt Spells/);
  assert.match(r.data.license, /System Reference Document 5\.1/);
  assert.equal((await sam.get("/srd/rules/subclass/Arcane%20Trickster?rules=2014&parent=Rogue")).status, 404);
  assert.equal((await sam.get("/srd/rules/potion/Thing")).status, 404);
  assert.equal((await new Client().get("/srd/rules/class/Rogue")).status, 401, "only for people with an account");
});

test("a description a player adds for a subclass from another book is a draft until the DM approves it", async () => {
  const add = await sam.post(`/campaigns/${campaignId}/compendium/custom`, { kind: "note", name: "Arcane Trickster (Rogue subclass)", data: { markdown: "**Spellcasting** (level 3). Illusion and enchantment spells.", about: "subclass", parent: "Rogue", source_page: "PHB" } });
  assert.equal(add.status, 200);
  assert.equal(add.data.status, "draft");
  const lookup = (c: Client) => c.get(`/campaigns/${campaignId}/compendium/lookup?kind=note&name=${encodeURIComponent("Arcane Trickster")}`);
  assert.equal((await lookup(sam)).data?.data?.markdown?.includes("Spellcasting"), true, "the player who wrote it sees it straight away");
  assert.equal((await lookup(jo)).data, null, "other players don't until the DM approves it");
  assert.ok((await lookup(dm)).data, "the DM sees it to review");
  assert.equal((await sam.post(`/campaigns/${campaignId}/compendium/custom`, { kind: "note", name: "Empty", data: { markdown: "  " } })).status, 400);
  // the AI summary needs AI to be set up (it isn't on this test server)
  assert.equal((await sam.post(`/campaigns/${campaignId}/compendium/ai-describe`, { kind: "subclass", name: "Arcane Trickster", parent: "Rogue" })).status, 400);
});
