// Session history: evenings are found from the chat, and each person sees only what they could see at the table.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { freePort } from "./port.ts";

const PORT = freePort();
const B = `http://localhost:${PORT}/api`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "gnoll-history-"));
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
let campaignId = 0, samChar = 0, joChar = 0, dmId = 0, samId = 0, joId = 0;
const has = (x: unknown, s: string) => JSON.stringify(x ?? null).includes(s);

async function db() {
  const { default: Database } = await import("better-sqlite3");
  return new Database(path.join(dataDir, "grumbling-gnoll.db"));
}

before(async () => {
  server = spawn(process.execPath, ["--import", "tsx", "server/index.ts"], { env: { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, ANTHROPIC_API_KEY: "" }, stdio: "ignore" });
  for (let i = 0; i < 50; i++) {
    try { await fetch(`${B}/status`); break; } catch { await new Promise((r) => setTimeout(r, 200)); }
  }
  await dm.post("/register", { username: "keegan", password: "password1" });
  campaignId = (await dm.post("/campaigns", { name: "History Test", rulesVersion: "2014" })).data.id;
  const code = (await dm.post("/invites", { uses: 2, campaignId })).data.code;
  await sam.post("/register", { username: "sam", displayName: "Sam", password: "password1", inviteCode: code });
  await jo.post("/register", { username: "joanna", displayName: "Jo", password: "password1", inviteCode: code });
  samChar = (await sam.post("/characters", { campaignId, data: { name: "Mirabel" } })).data.id;
  joChar = (await jo.post("/characters", { campaignId, data: { name: "Tobin" } })).data.id;
  for (const a of (await dm.get(`/campaigns/${campaignId}/approvals`)).data) await dm.post(`/changes/${a.id}/approve`, {});
  [dmId, samId, joId] = await Promise.all([dm, sam, jo].map(async (c) => (await c.get("/status")).data.user.id));

  // Three evenings, written straight into the database with their real times
  const d = await db();
  d.prepare("DELETE FROM chat WHERE campaign_id = ?").run(campaignId);
  const say = (at: string, userId: number | null, kind: string, body: object, whisper: number | null = null) =>
    Number(d.prepare("INSERT INTO chat (campaign_id, user_id, kind, body, whisper_to, created_at) VALUES (?,?,?,?,?,?)").run(campaignId, userId, kind, JSON.stringify(body), whisper, at).lastInsertRowid);
  // the DM testing things alone a week before: only whispers to themself
  say("2026-10-25 18:00:00", dmId, "roll", { expression: "1d20", total: 7, label: "DM practice roll" }, dmId);
  // game night, running past midnight (UTC)
  say("2026-11-01 23:10:00", null, "text", { text: "We enter the crypt of the Lich King" });
  say("2026-11-01 23:20:00", dmId, "roll", { expression: "1d20+4", total: 19, label: "Secret goblin ambush roll" }, dmId);
  say("2026-11-01 23:30:00", dmId, "text", { text: "Psst Sam, you notice a hidden lever" }, samId);
  say("2026-11-01 23:40:00", dmId, "text", { text: "Psst Jo, the idol whispers to you" }, joId);
  say("2026-11-02 00:15:00", samId, "roll", { expression: "1d20+5", total: 25, label: "Mirabel: Longsword attack", crit: "success" });
  const lastOfNight = say("2026-11-02 01:30:00", null, "text", { text: "The party rests in the crypt" });
  // the next week
  say("2026-11-08 23:00:00", null, "text", { text: "Back on the road to Phandalin" });

  // fights that night: one shared with the players, one the DM kept to themself
  const fight = (name: string, shared: number) => {
    const fid = Number(d.prepare("INSERT INTO fights (campaign_id, name, started_at, ended_at, shared) VALUES (?,?,?,?,?)").run(campaignId, name, "2026-11-01 23:50:00", "2026-11-02 00:40:00", shared).lastInsertRowid);
    d.prepare(`INSERT INTO fight_events (fight_id, round, kind, actor_name, actor_character_id, actor_side, target_name, target_side, action, amount, raw, outcome)
               VALUES (?, 1, 'attack', 'Mirabel', ?, 'pc', 'Goblin', 'monster', 'Longsword', 0, 0, 'crit')`).run(fid, samChar);
    d.prepare(`INSERT INTO fight_events (fight_id, round, kind, actor_name, actor_character_id, actor_side, target_name, target_side, action, amount, raw)
               VALUES (?, 1, 'damage', 'Mirabel', ?, 'pc', 'Goblin', 'monster', 'Longsword', 12, 12)`).run(fid, samChar);
  };
  fight("Crypt brawl", 1);
  fight("Secret wraith ambush", 0);
  // treasure for each player
  d.prepare("INSERT INTO loot_log (campaign_id, character_id, kind, gp, items, note, created_at) VALUES (?,?,?,?,?,?,?)").run(campaignId, samChar, "award", 50, JSON.stringify([{ name: "Silver dagger", qty: 1 }]), "", "2026-11-02 00:50:00");
  d.prepare("INSERT INTO loot_log (campaign_id, character_id, kind, gp, items, note, created_at) VALUES (?,?,?,?,?,?,?)").run(campaignId, joChar, "award", 30, JSON.stringify([{ name: "Cursed idol", qty: 1 }]), "", "2026-11-02 00:55:00");
  // journal entries from that night
  const entry = (char: number, author: number, title: string, vis: string) => d.prepare("INSERT INTO character_journal (character_id, author_id, kind, title, body, visibility, created_at) VALUES (?,?,?,?,?,?,?)").run(char, author, "note", title, "", vis, "2026-11-02 00:20:00");
  entry(samChar, samId, "Mirabel's notes on the lever", "owner");
  entry(samChar, dmId, "DM draft: the lever opens the vault", "dm");
  entry(joChar, joId, "Tobin's sketch of the crypt", "party");
  entry(joChar, joId, "Tobin's private fears", "owner");
  // a recap of that night, not shared yet
  d.prepare("INSERT INTO session_recaps (campaign_id, title, player_recap, dm_notes, last_chat_id, shared) VALUES (?,?,?,?,?,0)").run(campaignId, "Into the Lich King's crypt", "The party entered the crypt.", "The lich is watching them.", lastOfNight);
  d.close();
});
after(() => { server.kill(); fs.rmSync(dataDir, { recursive: true, force: true }); });

test("evenings are found from the chat; a game past midnight stays one session; players don't see the DM's solo evenings", async () => {
  const forDM = (await dm.get(`/campaigns/${campaignId}/history`)).data;
  assert.equal(forDM.length, 3, "the DM sees all three evenings");
  assert.equal(forDM[1].messages, 6, "11pm to 1:30am is one session");
  assert.equal(forDM[1].title, "Into the Lich King's crypt", "the recap names the evening");
  assert.equal(forDM[1].fights, 2);
  const forSam = (await sam.get(`/campaigns/${campaignId}/history`)).data;
  assert.equal(forSam.length, 2, "the DM's practice evening isn't there for players");
  assert.equal(forSam[0].start.slice(0, 10), "2026-11-08", "newest first");
  assert.equal(forSam[1].title, null, "the recap isn't shared yet");
  assert.equal(forSam[1].fights, 1, "only the shared fight counts");
  assert.equal(forSam[1].nat20s, 1);
  const practice = forDM[2].id;
  assert.equal((await sam.get(`/campaigns/${campaignId}/history/${practice}`)).status, 404);
  assert.equal((await sam.get(`/campaigns/${campaignId}/history/${practice}/export`)).status, 404);
});

test("one evening shows what each person could see, and nothing else", async () => {
  const night = (await dm.get(`/campaigns/${campaignId}/history`)).data[1].id;
  const full = (await dm.get(`/campaigns/${campaignId}/history/${night}`)).data;
  for (const s of ["Secret goblin ambush roll", "Psst Sam", "Psst Jo", "Secret wraith ambush", "Cursed idol", "Silver dagger", "DM draft: the lever", "Tobin's private fears", "The lich is watching"]) assert.ok(has(full, s), `the DM sees "${s}"`);
  assert.equal(full.highlights.nat20s, 1);

  const forSam = (await sam.get(`/campaigns/${campaignId}/history/${night}`)).data;
  for (const s of ["We enter the crypt", "Psst Sam", "Crypt brawl", "Silver dagger", "Mirabel's notes on the lever", "Tobin's sketch of the crypt"]) assert.ok(has(forSam, s), `Sam sees "${s}"`);
  for (const s of ["Secret goblin ambush roll", "Psst Jo", "Secret wraith ambush", "Cursed idol", "DM draft", "Tobin's private fears", "lich is watching", "Into the Lich King"]) assert.equal(has(forSam, s), false, `Sam never sees "${s}"`);
  assert.equal(forSam.handouts, undefined, "the DM's handout list isn't sent to players");
  assert.equal(forSam.fights[0].combatants.some((c: any) => c.side === "monster"), false, "fights are the player-safe version");

  const forJo = (await jo.get(`/campaigns/${campaignId}/history/${night}`)).data;
  assert.ok(has(forJo, "Psst Jo") && has(forJo, "Cursed idol") && has(forJo, "Tobin's private fears"));
  assert.equal(has(forJo, "Psst Sam") || has(forJo, "Silver dagger") || has(forJo, "Mirabel's notes"), false);

  // once the DM shares the recap, players get it (without the DM's notes)
  const d = await db();
  d.prepare("UPDATE session_recaps SET shared = 1 WHERE campaign_id = ?").run(campaignId);
  d.close();
  const shared = (await sam.get(`/campaigns/${campaignId}/history/${night}`)).data;
  assert.equal(shared.recap.title, "Into the Lich King's crypt");
  assert.equal(shared.recap.dmNotes, undefined);
  assert.equal(has(shared, "lich is watching"), false);
});

test("the download has the same privacy as the page, and outsiders get nothing", async () => {
  const night = (await dm.get(`/campaigns/${campaignId}/history`)).data[1].id;
  const mine = await fetch(`${B}/campaigns/${campaignId}/history/${night}/export`, { headers: { cookie: sam.cookie } });
  assert.equal(mine.status, 200);
  assert.match(mine.headers.get("content-disposition") ?? "", /session-2026-11-01\.txt/);
  const text = await mine.text();
  assert.ok(text.includes("We enter the crypt") && text.includes("Psst Sam") && text.includes("Crypt brawl"));
  for (const s of ["Psst Jo", "goblin ambush", "wraith", "Cursed idol", "lich is watching"]) assert.equal(text.includes(s), false, `not "${s}"`);
  const dmText = await (await fetch(`${B}/campaigns/${campaignId}/history/${night}/export`, { headers: { cookie: dm.cookie } })).text();
  assert.ok(dmText.includes("Psst Jo") && dmText.includes("Secret wraith ambush") && dmText.includes("lich is watching"));
  const outsider = new Client();
  const code = (await dm.post("/invites", { uses: 1 })).data.code;
  await outsider.post("/register", { username: "outsider", password: "password1", inviteCode: code });
  assert.equal((await outsider.get(`/campaigns/${campaignId}/history`)).status, 404);
  assert.equal((await outsider.get(`/campaigns/${campaignId}/history/${night}`)).status, 404);
});

test("the DM can delete a session (chat always; fights and recap if ticked); treasure and journals are kept; players can't delete", async () => {
  const before = (await dm.get(`/campaigns/${campaignId}/history`)).data;
  const night = before[1].id;
  assert.equal((await sam.delete(`/campaigns/${campaignId}/history/${night}`)).status, 403, "a player can't delete a session");
  // keep the recap, delete the fights
  const r = await dm.delete(`/campaigns/${campaignId}/history/${night}?fights=1&recap=0`);
  assert.equal(r.status, 200);
  assert.equal(r.data.messages, 6);
  assert.equal(r.data.fights, 2);
  assert.equal(r.data.recaps, 0);
  const after = (await dm.get(`/campaigns/${campaignId}/history`)).data;
  assert.equal(after.length, before.length - 1, "the evening is gone from the list");
  assert.equal(has(after, "Into the Lich King"), false);
  assert.equal((await dm.get(`/campaigns/${campaignId}/history/${night}`)).status, 404);
  const d = await db();
  assert.equal((d.prepare("SELECT COUNT(*) AS n FROM chat WHERE body LIKE '%Lich King%'").get() as any).n, 0, "its chat is deleted");
  assert.equal((d.prepare("SELECT COUNT(*) AS n FROM fights WHERE campaign_id = ?").get(campaignId) as any).n, 0, "its fights are deleted");
  assert.equal((d.prepare("SELECT COUNT(*) AS n FROM session_recaps WHERE campaign_id = ?").get(campaignId) as any).n, 1, "the recap was kept, as asked");
  assert.equal((d.prepare("SELECT COUNT(*) AS n FROM loot_log WHERE campaign_id = ?").get(campaignId) as any).n, 2, "treasure is kept");
  assert.ok((d.prepare("SELECT COUNT(*) AS n FROM character_journal").get() as any).n >= 4, "journal entries are kept");
  assert.ok((d.prepare("SELECT COUNT(*) AS n FROM chat WHERE body LIKE '%Phandalin%'").get() as any).n === 1, "other evenings are untouched");
  d.close();
});
