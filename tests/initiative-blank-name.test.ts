// A player who leaves the name blank when joining the turn order joins as their own character.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { io as ioClient } from "socket.io-client";
import { freePort } from "./port.ts";

const PORT = freePort();
const B = `http://localhost:${PORT}/api`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "gnoll-initname-"));
let server: ChildProcess;
class Client {
  cookie = "";
  async call(method: string, url: string, body?: unknown) {
    const r = await fetch(B + url, { method, headers: { "content-type": "application/json", cookie: this.cookie }, body: body ? JSON.stringify(body) : undefined });
    const sc = r.headers.get("set-cookie");
    if (sc) this.cookie = sc.split(";")[0];
    const t = await r.text();
    try { return { status: r.status, data: JSON.parse(t) }; } catch { return { status: r.status, data: t }; }
  }
}
before(async () => {
  server = spawn(process.execPath, ["--import", "tsx", "server/index.ts"], { env: { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, ANTHROPIC_API_KEY: "" }, stdio: "ignore" });
  for (let i = 0; i < 50; i++) { try { await fetch(`${B}/status`); return; } catch { await new Promise((r) => setTimeout(r, 200)); } }
  throw new Error("server didn't start");
});
after(() => { server.kill(); fs.rmSync(dataDir, { recursive: true, force: true }); });

test("blank name in 'Join the turn order' uses the player's own character", async () => {
  const dm = new Client(), sam = new Client();
  await dm.call("POST", "/register", { username: "keegan", password: "password1" });
  const cid = (await dm.call("POST", "/campaigns", { name: "N", rulesVersion: "2014" })).data.id;
  const code = (await dm.call("POST", "/invites", { uses: 1, campaignId: cid })).data.code;
  await sam.call("POST", "/register", { username: "sam", displayName: "Sam", password: "password1", inviteCode: code });
  const charId = (await sam.call("POST", "/characters", { campaignId: cid, data: { name: "Mirabel" } })).data.id;
  const changes = (await dm.call("GET", `/campaigns/${cid}/approvals`)).data;
  await dm.call("POST", `/changes/${changes[0].id}/approve`, {});
  assert.equal((await sam.call("GET", `/characters/${charId}`)).data.status, "approved");
  const s = ioClient(`http://localhost:${PORT}`, { extraHeaders: { cookie: sam.cookie }, transports: ["websocket"], forceNew: true });
  let init: any;
  s.on("initiative", (i) => { init = i; });
  await new Promise<void>((ok) => s.on("connect", () => ok()));
  s.emit("join", cid);
  await new Promise((r) => setTimeout(r, 300));
  s.emit("initiative", { op: "roll", name: "", bonus: 2 });
  for (let i = 0; i < 100 && !init?.entries?.length; i++) await new Promise((r) => setTimeout(r, 50));
  s.close();
  assert.equal(init.entries[0].name, "Mirabel");
});
