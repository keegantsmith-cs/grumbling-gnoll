// Reading an adventure PDF with the AI, against a stand-in Claude server (no real API key or cost):
// the answer form stays small enough for Claude to accept, NPC stat blocks still land on the right NPC,
// and if Claude ever says the form is too large, the reading retries once without it.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";

const requests: any[] = [];
let mode: "ok" | "grammar" = "ok";
let server: http.Server;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "gnoll-adventure-ai-"));

const monster = (name: string) => ({
  name, size: "Medium", type: "humanoid", alignment: "neutral evil", armor_class: 15, armor_note: "chain shirt", hit_points: 44, hit_dice: "8d8+8",
  speed: "30 ft.", str: 14, dex: 14, con: 12, int: 12, wis: 10, cha: 14, saving_throws: "", skills: "", damage_vulnerabilities: "", damage_resistances: "",
  damage_immunities: "", condition_immunities: "", senses: "passive Perception 10", languages: "Common", challenge_rating: "2", proficiency_bonus: 2,
  traits: [], actions: [{ name: "Scimitar", description: "Melee Weapon Attack: +4 to hit, reach 5 ft., one target. Hit: 5 (1d6 + 2) slashing damage." }],
  bonus_actions: [], reactions: [], legendary_actions: [], lore: "", conversion_notes: "", source_page: "",
});
const answer = {
  sections: [{ title: "The Redbrand Hideout", continues_previous: false, page_start: 1, page_end: 2, summary: "A cellar full of ruffians.", dm_notes: "- Glasstaff hides here", read_aloud: "" }],
  npcs: [
    { name: "Iarno Glasstaff", role: "Redbrand leader", description: "A wizard in disguise.", where: "Hideout", stat_reference: "", has_own_stat_block: true },
    { name: "Sildar Hallwinter", role: "Captive", description: "A knight held prisoner.", where: "Cell", stat_reference: "use the Knight statistics", has_own_stat_block: false },
  ],
  monsters: [monster("Iarno Glasstaff"), monster("Nothic")],
  items: [],
  maps: [{ page: 2, title: "Hideout", kind: "dungeon", has_grid: "square", cells_across: 30, description: "Cellar complex" }],
};

/** A streamed Messages API answer carrying one text block. */
function sse(res: http.ServerResponse, text: string) {
  res.writeHead(200, { "content-type": "text/event-stream" });
  const send = (event: string, data: object) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  send("message_start", { type: "message_start", message: { id: "msg_test", type: "message", role: "assistant", model: "claude-opus-5-5", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 100, output_tokens: 1 } } });
  send("content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } });
  send("content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } });
  send("content_block_stop", { type: "content_block_stop", index: 0 });
  send("message_delta", { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 500 } });
  send("message_stop", { type: "message_stop" });
  res.end();
}

before(async () => {
  server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const r = JSON.parse(body || "{}");
      requests.push(r);
      const withForm = !!r.output_config?.format;
      if (mode === "grammar" && withForm) {
        res.writeHead(400, { "content-type": "application/json" });
        return res.end(JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: "The compiled grammar is too large, which would cause performance issues. Simplify your tool schemas or reduce the number of strict tools." } }));
      }
      // without the form, answer the way a model often does: in a code fence with a word in front
      sse(res, withForm ? JSON.stringify(answer) : `Here it is:\n\`\`\`json\n${JSON.stringify(answer)}\n\`\`\``);
    });
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", () => ok()));
  process.env.DATA_DIR = dataDir;
  process.env.ANTHROPIC_API_KEY = "test-key";
  process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => { server.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });

const read = async () => {
  // a DM and a campaign in the practice database (each AI request's cost is logged against them)
  const { run, one } = await import("../server/db.ts");
  if (!one("SELECT id FROM users WHERE id = 1")) {
    run("INSERT INTO users (id, username, display_name, pass_hash, is_admin) VALUES (1, 'dm', 'DM', 'x', 1)");
    run("INSERT INTO campaigns (id, name, dm_user_id) VALUES (1, 'Test', 1)");
  }
  const { readAdventureChunk } = await import("../server/ai.ts");
  return readAdventureChunk({ campaignId: 1, userId: 1, pdfBase64: "JVBERi0=", pageLabel: "pages 1-2", edition: "5e (2014)", targetRules: "2014", title: "Test Mine", previousTitles: [] });
};

test("the answer form holds the stat-block layout once, and an NPC's own stat block ends up on that NPC", async () => {
  mode = "ok";
  requests.length = 0;
  const chunk = await read();
  const schema = JSON.stringify(requests[0].output_config.format.schema);
  assert.equal(schema.split('"challenge_rating":{').length - 1, 1, "the monster layout appears once in the form, not again inside every NPC");
  assert.equal(chunk.npcs[0].name, "Iarno Glasstaff");
  assert.equal(chunk.npcs[0].stats?.name, "Iarno Glasstaff", "Glasstaff's printed stat block is on his NPC entry");
  assert.equal(chunk.npcs[1].stats, null);
  assert.equal(chunk.npcs[1].stat_reference, "use the Knight statistics");
  assert.deepEqual(chunk.monsters.map((m) => m.name), ["Nothic"], "his stat block isn't repeated as a separate monster");
  assert.equal("has_own_stat_block" in chunk.npcs[0], false);
});

test("if Claude says the form is too large, the reading retries once without it and still checks the answer", async () => {
  mode = "grammar";
  requests.length = 0;
  const chunk = await read();
  assert.equal(requests.length, 2, "one refused try, one retry");
  assert.ok(requests[0].output_config.format, "the first try used the form");
  assert.equal(requests[1].output_config.format, undefined, "the retry didn't");
  const prompt = JSON.stringify(requests[1].messages);
  assert.ok(prompt.includes("JSON Schema"), "the retry describes the form in its instructions");
  assert.equal(chunk.sections[0].title, "The Redbrand Hideout");
  assert.equal(chunk.npcs[0].stats?.name, "Iarno Glasstaff");
  assert.equal(chunk.maps[0].cells_across, 30);
});
