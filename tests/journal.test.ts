// Character journal: who can see, add and change entries, files, saving chat messages, and what the AI is given.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { freePort } from "./port.ts";

const PORT = freePort();
const B = `http://localhost:${PORT}/api`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "gnoll-journal-"));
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
const has = (x: unknown, s: string) => JSON.stringify(x ?? null).includes(s);
const entries = async (c: Client) => (await c.get(`/characters/${charId}/journal`)).data.entries as any[];

before(async () => {
  server = spawn(process.execPath, ["--import", "tsx", "server/index.ts"], { env: { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, ANTHROPIC_API_KEY: "" }, stdio: "ignore" });
  for (let i = 0; i < 50; i++) {
    try { await fetch(`${B}/status`); break; } catch { await new Promise((r) => setTimeout(r, 200)); }
  }
  await dm.post("/register", { username: "keegan", password: "password1" });
  campaignId = (await dm.post("/campaigns", { name: "Journal Test", rulesVersion: "2014" })).data.id;
  const code = (await dm.post("/invites", { uses: 2, campaignId })).data.code;
  await sam.post("/register", { username: "sam", displayName: "Sam", password: "password1", inviteCode: code });
  await jo.post("/register", { username: "joanna", displayName: "Jo", password: "password1", inviteCode: code });
  charId = (await sam.post("/characters", { campaignId, data: { name: "Mirabel" } })).data.id;
  for (const a of (await dm.get(`/campaigns/${campaignId}/approvals`)).data) await dm.post(`/changes/${a.id}/approve`, {});
});
after(() => { server.kill(); fs.rmSync(dataDir, { recursive: true, force: true }); });

test("the player keeps private entries; other players see only what's shared with the party", async () => {
  const priv = await sam.post(`/characters/${charId}/journal`, { kind: "conversation", title: "Talk with Sister Garaele", body: "She asked me to find the banshee Agatha.", visibility: "owner" });
  assert.equal(priv.status, 200);
  const shared = await sam.post(`/characters/${charId}/journal`, { kind: "artifact", title: "The torn map", body: "Half a map to Wave Echo Cave.", visibility: "party" });
  assert.equal(shared.status, 200);
  // a player can't make a hidden DM draft: it becomes private instead
  const sneaky = await sam.post(`/characters/${charId}/journal`, { title: "x", visibility: "dm" });
  assert.equal((await entries(sam)).find((e) => e.id === sneaky.data.id).visibility, "owner");
  await sam.delete(`/journal/${sneaky.data.id}`);

  assert.deepEqual((await entries(sam)).map((e) => e.title).sort(), ["Talk with Sister Garaele", "The torn map"]);
  assert.deepEqual((await entries(dm)).map((e) => e.title).sort(), ["Talk with Sister Garaele", "The torn map"]);
  const forJo = await jo.get(`/characters/${charId}/journal`);
  assert.deepEqual(forJo.data.entries.map((e: any) => e.title), ["The torn map"]);
  assert.equal(has(forJo.data, "Garaele"), false);
  assert.equal(forJo.data.canWrite, false);
  // Jo can't add to, change, or delete Mirabel's journal
  assert.equal((await jo.post(`/characters/${charId}/journal`, { title: "graffiti" })).status, 403);
  assert.equal((await jo.patch(`/journal/${priv.data.id}`, { title: "hacked" })).status, 404, "a private entry doesn't exist for Jo");
  assert.equal((await jo.patch(`/journal/${shared.data.id}`, { title: "hacked" })).status, 403);
  assert.equal((await jo.delete(`/journal/${shared.data.id}`)).status, 403);
  // and nobody outside the campaign sees anything
  const outsider = new Client();
  const code = (await dm.post("/invites", { uses: 1 })).data.code;
  await outsider.post("/register", { username: "outsider", password: "password1", inviteCode: code });
  assert.equal((await outsider.get(`/characters/${charId}/journal`)).status, 404);
});

test("the DM can prepare a hidden entry and reveal it later; the player can't touch the DM's entries", async () => {
  const draft = await dm.post(`/characters/${charId}/journal`, { kind: "letter", title: "Letter from Iarno", body: "The Redbrands answer to the Black Spider.", visibility: "dm" });
  assert.equal(draft.status, 200);
  assert.equal(has(await entries(sam), "Black Spider"), false, "the player can't see the draft");
  assert.equal((await sam.get(`/characters/${charId}/journal`)).status, 200);
  assert.equal((await sam.patch(`/journal/${draft.data.id}`, { visibility: "party" })).status, 404);
  assert.equal((await dm.patch(`/journal/${draft.data.id}`, { visibility: "owner" })).status, 200);
  const revealed = (await entries(sam)).find((e) => e.id === draft.data.id);
  assert.equal(revealed.title, "Letter from Iarno");
  assert.equal(revealed.canEdit, false, "the player can read the DM's letter but not rewrite it");
  assert.equal((await sam.patch(`/journal/${draft.data.id}`, { body: "changed" })).status, 403);
  assert.equal((await sam.delete(`/journal/${draft.data.id}`)).status, 403);
  // the player was told privately
  const { default: Database } = await import("better-sqlite3");
  const db = new Database(path.join(dataDir, "grumbling-gnoll.db"), { readonly: true });
  const note = db.prepare("SELECT body, whisper_to FROM chat WHERE body LIKE '%Letter from Iarno%'").get() as any;
  const samId = (await sam.get("/status")).data.user.id;
  db.close();
  assert.ok(note, "a message tells the player");
  assert.equal(note.whisper_to, samId, "only the player gets it");
});

test("pictures and PDFs can be attached; other file types are refused", async () => {
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
  const fd = new FormData();
  fd.append("title", "Sketch of the amulet"); fd.append("kind", "artifact"); fd.append("visibility", "owner");
  fd.append("file", new Blob([png], { type: "image/png" }), "amulet.png");
  const r = await fetch(`${B}/characters/${charId}/journal`, { method: "POST", headers: { cookie: sam.cookie }, body: fd });
  assert.equal(r.status, 200);
  const e = (await entries(sam)).find((x) => x.title === "Sketch of the amulet");
  assert.match(e.fileUrl, /^\/uploads\/[0-9a-f]{24}\.png$/, "the server names the file, not the uploader");
  assert.equal(e.fileName, "amulet.png");
  assert.equal((await fetch(`http://localhost:${PORT}${e.fileUrl}`, { headers: { cookie: sam.cookie } })).status, 200);
  assert.equal(has(await jo.get(`/characters/${charId}/journal`), e.fileUrl), false, "a private picture's link isn't given to other players");
  const bad = new FormData();
  bad.append("title", "page"); bad.append("file", new Blob(["<script>alert(1)</script>"], { type: "text/html" }), "page.html");
  const r2 = await fetch(`${B}/characters/${charId}/journal`, { method: "POST", headers: { cookie: sam.cookie }, body: bad });
  assert.equal(r2.status, 200);
  const saved = (await entries(sam)).find((x) => x.title === "page");
  assert.equal(saved.fileUrl, null, "the HTML file was dropped, only the title kept");
  await sam.delete(`/journal/${saved.id}`);
});

test("a chat message can be saved to your character's journal", async () => {
  await dm.post(`/campaigns/${campaignId}/share`, { title: "Rumours at the Stonehill Inn", text: "Old Mere says the Redbrands meet under Tresendar Manor." });
  const { default: Database } = await import("better-sqlite3");
  const db = new Database(path.join(dataDir, "grumbling-gnoll.db"), { readonly: true });
  const msg = db.prepare("SELECT id FROM chat WHERE kind = 'share' ORDER BY id DESC LIMIT 1").get() as any;
  db.close();
  const r = await sam.post(`/campaigns/${campaignId}/journal-from-chat`, { messageId: msg.id });
  assert.equal(r.status, 200);
  assert.equal(r.data.characterName, "Mirabel");
  const e = (await entries(sam)).find((x) => x.title === "Rumours at the Stonehill Inn");
  assert.equal(e.kind, "handout");
  assert.match(e.body, /Tresendar Manor/);
  assert.equal(e.visibility, "owner");
  // Jo has no character, and nobody can save a message that doesn't exist (or that they couldn't see)
  assert.equal((await jo.post(`/campaigns/${campaignId}/journal-from-chat`, { messageId: msg.id })).status, 400);
  assert.equal((await sam.post(`/campaigns/${campaignId}/journal-from-chat`, { messageId: 999999 })).status, 404);
  assert.equal((await jo.post(`/campaigns/${campaignId}/journal-from-chat`, { messageId: msg.id, characterId: charId })).status, 403);
});

test("the AI assistant reads the journal: everything for the DM, only what the player may see for text players read", async () => {
  process.env.DATA_DIR = dataDir;
  await dm.post(`/characters/${charId}/journal`, { kind: "note", title: "Secret: Mirabel's sister leads the cult", visibility: "dm" });
  const { publicCampaignContext, campaignContext } = await import("../server/helpers.ts");
  const { journalDigest } = await import("../server/journal.ts");
  const full = campaignContext(campaignId), pub = publicCampaignContext(campaignId);
  assert.ok(full.party.includes("Talk with Sister Garaele"), "the DM's AI sees private entries");
  assert.ok(full.party.includes("sister leads the cult") && full.party.includes("not revealed to the player yet"), "and drafts, marked as not revealed");
  assert.ok(pub.party.includes("The torn map"), "AI text players read can use what's shared with the party");
  assert.equal(pub.party.includes("Garaele") || pub.party.includes("sister leads the cult"), false);
  const forPlayer = journalDigest(charId, "owner");
  assert.ok(forPlayer.includes("Garaele") && forPlayer.includes("Letter from Iarno"), "the player's own suggestions can use their private entries");
  assert.equal(forPlayer.includes("sister leads the cult"), false, "but never the DM's hidden draft");
});
