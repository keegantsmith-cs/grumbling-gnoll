// The Characters list shows each hero's portrait (or initials). Pending heroes stay private to their player and the DM.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { initialsOf } from "../shared/initials.ts";
import { freePort } from "./port.ts";

const PORT = freePort();
const B = `http://localhost:${PORT}/api`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "gnoll-portraits-"));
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
}
const dm = new Client(), sam = new Client(), jo = new Client();

before(async () => {
  server = spawn(process.execPath, ["--import", "tsx", "server/index.ts"], { env: { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, ANTHROPIC_API_KEY: "" }, stdio: "ignore" });
  for (let i = 0; i < 50; i++) {
    try { await fetch(`${B}/status`); return; } catch { await new Promise((r) => setTimeout(r, 200)); }
  }
  throw new Error("server didn't start");
});
after(() => { server.kill(); fs.rmSync(dataDir, { recursive: true, force: true }); });

test("initials are neat for every kind of name", () => {
  assert.equal(initialsOf("Mirabel Thornwood"), "MT");
  assert.equal(initialsOf("Bram"), "BR");
  assert.equal(initialsOf("  grog   the   mighty "), "GM");
  assert.equal(initialsOf(""), "?");
  assert.equal(initialsOf("   "), "?");
});

test("a waiting hero's portrait is only in the list for its player and the DM", async () => {
  await dm.post("/register", { username: "keegan", password: "password1" });
  const campaignId = (await dm.post("/campaigns", { name: "C", rulesVersion: "2014" })).data.id;
  const code = (await dm.post("/invites", { uses: 2, campaignId })).data.code;
  await sam.post("/register", { username: "sam", displayName: "Sam", password: "password1", inviteCode: code });
  await jo.post("/register", { username: "joanna", displayName: "Jo", password: "password1", inviteCode: code });
  const id = (await sam.post("/characters", { campaignId, data: { name: "Mirabel Thornwood" } })).data.id;
  assert.equal((await sam.patch(`/characters/${id}/play`, { portraitUrl: "/uploads/mira.jpg" })).status, 200);

  const names = async (c: Client) => (await c.get(`/characters?campaignId=${campaignId}`)).data.map((x: any) => x.name);
  assert.deepEqual(await names(sam), ["Mirabel Thornwood"]);
  assert.deepEqual(await names(dm), ["Mirabel Thornwood"]);
  assert.deepEqual(await names(jo), []);
  assert.equal((await jo.get(`/characters/${id}`)).status, 404);

  // Once the DM approves, everyone sees the hero, picture included
  const approvals = (await dm.get(`/campaigns/${campaignId}/approvals`)).data;
  assert.equal((await dm.post(`/changes/${approvals[0].id}/approve`, {})).status, 200);
  const seen = (await jo.get(`/characters?campaignId=${campaignId}`)).data;
  assert.equal(seen[0].data.portraitUrl, "/uploads/mira.jpg");
});
