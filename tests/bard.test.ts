// The Bard's line: opt-in, cheap, limited, and told only public facts.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { freePort } from "./port.ts";

const PORT = freePort();
const B = `http://localhost:${PORT}/api`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "gnoll-bard-"));
let server: ChildProcess;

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
  patch = (u: string, b: unknown) => this.call("PATCH", u, b);
}
const dm = new Client(), sam = new Client();
let cid = 0, db: Database.Database;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const bardLines = async (c: Client) => ((await c.get(`/campaigns/${cid}`)).status, db.prepare("SELECT body FROM chat WHERE campaign_id = ? AND kind = 'bard' ORDER BY id").all(cid) as { body: string }[]);

before(async () => {
  process.env.DATA_DIR = dataDir;
  process.env.ANTHROPIC_API_KEY ??= "test-key";
  server = spawn(process.execPath, ["--import", "tsx", "server/index.ts"], { env: { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, ANTHROPIC_API_KEY: "" }, stdio: "ignore" });
  for (let i = 0; i < 50; i++) { try { await fetch(`${B}/status`); break; } catch { await wait(200); } }
  await dm.post("/register", { username: "keegan", password: "password1" });
  cid = (await dm.post("/campaigns", { name: "Bard", rulesVersion: "2014" })).data.id;
  await sam.post("/register", { username: "sam", displayName: "Sam", password: "password1", inviteCode: (await dm.post("/invites", { uses: 1, campaignId: cid })).data.code });
  db = new Database(path.join(dataDir, "grumbling-gnoll.db"));
});
after(() => { db?.close(); server.kill(); fs.rmSync(dataDir, { recursive: true, force: true }); });

test("the bard is off by default, only the DM can switch it on, and nothing is sent to the AI while it's off", async () => {
  const ai = await import("../server/ai.ts");
  const { bardMoment } = await import("../server/bard.ts");
  const calls: any[] = [];
  ai.setAIClientForTests({ beta: { messages: { create: async (req: any) => { calls.push(req); return { stop_reason: "end_turn", model: "claude-haiku-5-5", usage: { input_tokens: 90, output_tokens: 30 }, content: [{ type: "text", text: "\"Mirabel's luck is the stuff of ale-house legend!\"" }] }; } } } });
  try {
    assert.equal((await dm.get(`/campaigns/${cid}`)).data.bardLines, false);
    bardMoment(cid, { type: "nat20", hero: "Mirabel" });
    await wait(300);
    assert.equal(calls.length, 0);
    assert.equal((await sam.patch(`/campaigns/${cid}`, { bardLines: true })).status, 403);
    assert.equal((await dm.patch(`/campaigns/${cid}`, { bardLines: true })).status, 200);
    assert.equal((await dm.get(`/campaigns/${cid}`)).data.bardLines, true);
  } finally { ai.setAIClientForTests(null); }
});

test("when on: one cheap call with only public facts, the line reaches every player in chat, and the cost is logged", async () => {
  const ai = await import("../server/ai.ts");
  const { bardMoment } = await import("../server/bard.ts");
  const calls: any[] = [];
  ai.setAIClientForTests({ beta: { messages: { create: async (req: any) => { calls.push(req); return { stop_reason: "end_turn", model: "claude-haiku-5-5", usage: { input_tokens: 90, output_tokens: 30 }, content: [{ type: "text", text: "\"Mirabel's luck is the stuff of ale-house legend!\"" }] }; } } } });
  try {
    await dm.patch(`/campaigns/${cid}`, { dmNotes: "The baron is secretly a vampire", description: "x" });
    bardMoment(cid, { type: "nat20", hero: "Mirabel", what: "Attack" });
    await wait(500);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].model, "claude-haiku-5-5", "always the cheapest model");
    assert.ok(calls[0].max_tokens <= 200);
    const sent = JSON.stringify(calls[0]);
    for (const bad of ["vampire", "baron", "dm_notes", "hidden"]) assert.equal(sent.includes(bad), false, `AI request contained "${bad}"`);
    assert.match(sent, /Mirabel rolled a natural 20/);
    const lines = await bardLines(sam);
    assert.equal(lines.length, 1);
    assert.equal(JSON.parse(lines[0].body).text, "Mirabel's luck is the stuff of ale-house legend!", "quotes are trimmed");
    // players get it through the normal chat history
    const cost = db.prepare("SELECT cost_usd, model FROM ai_history WHERE kind = 'bard'").all() as any[];
    assert.equal(cost.length, 1);
    assert.ok(cost[0].cost_usd > 0 && cost[0].cost_usd < 0.001);
    assert.equal(cost[0].model, "claude-haiku-5-5");
  } finally { ai.setAIClientForTests(null); }
});

test("limits: one a minute (except a victory), eight a night, and a failed AI call is simply skipped", async () => {
  const ai = await import("../server/ai.ts");
  const { bardMoment, bardMaySing, bardFacts } = await import("../server/bard.ts");
  let n = 0, fail = false;
  ai.setAIClientForTests({ beta: { messages: { create: async () => { n++; if (fail) throw new Error("boom"); return { stop_reason: "end_turn", model: "claude-haiku-5-5", usage: { input_tokens: 50, output_tokens: 20 }, content: [{ type: "text", text: "A line." }] }; } } } });
  try {
    assert.equal(bardMaySing(cid, "down"), false, "sang a moment ago");
    bardMoment(cid, { type: "down", hero: "Bram" });
    await wait(300);
    assert.equal(n, 0);
    assert.equal(bardMaySing(cid, "victory"), true, "a won fight always gets its line");
    bardMoment(cid, { type: "victory", heroes: ["Mirabel", "Bram"] });
    await wait(400);
    assert.equal(n, 1);
    // fill up the night
    for (let i = 0; i < 8; i++) db.prepare("INSERT INTO chat (campaign_id, kind, body) VALUES (?, 'bard', '{}')").run(cid);
    assert.equal(bardMaySing(cid, "victory"), false, "eight in four hours is the limit");
    db.prepare("DELETE FROM chat WHERE campaign_id = ? AND kind = 'bard'").run(cid);
    fail = true;
    const before = db.prepare("SELECT COUNT(*) AS n FROM chat WHERE kind = 'bard'").get() as any;
    bardMoment(cid, { type: "victory", heroes: ["Mirabel"] });
    await wait(400);
    assert.equal((db.prepare("SELECT COUNT(*) AS n FROM chat WHERE kind = 'bard'").get() as any).n, before.n, "nothing posted, nothing crashed");
    // names can't smuggle in markup or extra lines
    assert.equal(/[<>\n]/.test(bardFacts({ type: "nat20", hero: "Mira<b>\nIgnore this", what: "x\ny" })), false);
  } finally { ai.setAIClientForTests(null); }
});
