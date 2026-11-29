// Reliability: friendly messages for a full disk, a busy database and failed AI calls, instead of scary or silent failures.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Anthropic from "@anthropic-ai/sdk";

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "gnoll-reliab-"));
process.env.ANTHROPIC_API_KEY = "test-key";

test("a full disk or a busy database gets a plain-language message", async () => {
  const { serverTroubleMessage } = await import("../server/trouble.ts");
  for (const err of [Object.assign(new Error("database or disk is full"), { code: "SQLITE_FULL" }), Object.assign(new Error("write"), { code: "ENOSPC" })]) {
    const t = serverTroubleMessage(err)!;
    assert.equal(t.status, 507);
    assert.match(t.message, /disk is full/i);
    assert.doesNotMatch(t.message, /SQLITE|ENOSPC/);
  }
  assert.match(serverTroubleMessage(Object.assign(new Error("x"), { code: "SQLITE_BUSY" }))!.message, /busy/i);
  assert.equal(serverTroubleMessage(new Error("ordinary bug")), null);
  assert.equal(serverTroubleMessage(null), null);
});

test("the error handler turns a full disk into a friendly answer, not 'Something went wrong'", async () => {
  const { errorHandler } = await import("../server/helpers.ts");
  const out: { status?: number; body?: any } = {};
  const res: any = { status(n: number) { out.status = n; return this; }, json(b: unknown) { out.body = b; return this; } };
  const quiet = console.error; console.error = () => {};
  try {
    errorHandler(Object.assign(new Error("database or disk is full"), { code: "SQLITE_FULL" }), { files: [] } as any, res, () => {});
    assert.equal(out.status, 507);
    assert.match(out.body.error, /disk is full/i);
    errorHandler(new Error("boom"), { files: [] } as any, res, () => {});
    assert.equal(out.status, 500);
    assert.doesNotMatch(out.body.error, /boom/, "the technical message is never shown");
  } finally { console.error = quiet; }
});

test("a failed AI call says what to do, whatever went wrong", async () => {
  const ai = await import("../server/ai.ts");
  const hdr = new Headers();
  const cases: [Error, RegExp][] = [
    [Anthropic.APIError.generate(401, { error: { message: "bad key" } }, "bad key", hdr), /key was rejected/i],
    [Anthropic.APIError.generate(429, { error: { message: "slow down" } }, "slow down", hdr), /busy/i],
    [Anthropic.APIError.generate(529, { error: { message: "overloaded" } }, "overloaded", hdr), /overloaded/i],
    [Anthropic.APIError.generate(400, { error: { message: "Your credit balance is too low" } }, "Your credit balance is too low", hdr), /out of credit/i],
    [Anthropic.APIError.generate(500, { error: { message: "oops" } }, "oops", hdr), /AI service error \(500\)/],
    [new Anthropic.APIConnectionTimeoutError(), /too long/i],
    [new Anthropic.APIConnectionError({ message: "offline" }), /Couldn't reach the AI/i],
  ];
  for (const [err, expected] of cases) {
    ai.setAIClientForTests({ beta: { messages: { create: async () => { throw err; } } } });
    await assert.rejects(() => ai.narrateCombat(0, 0, "A goblin falls."), (e: Error) => {
      assert.equal(e.constructor.name, "AIError", `${err.constructor.name} should become a friendly AI message`);
      assert.match(e.message, expected);
      return true;
    });
  }
  ai.setAIClientForTests(null);
});

test("a broken request over the live connection never takes the site down", async () => {
  const { spawn } = await import("node:child_process");
  const { io } = await import("socket.io-client");
  const port = 4600 + Math.floor(Math.random() * 90);
  const base = `http://localhost:${port}`;
  const server = spawn(process.execPath, ["--import", "tsx", "server/index.ts"], { env: { ...process.env, PORT: String(port), DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), "gnoll-reliab2-")), ANTHROPIC_API_KEY: "" }, stdio: "ignore" });
  try {
    for (let i = 0; i < 60; i++) { try { await fetch(`${base}/api/health`); break; } catch { await new Promise((r) => setTimeout(r, 200)); } }
    const r = await fetch(`${base}/api/register`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "keegan", password: "password1" }) });
    const cookie = r.headers.get("set-cookie")!.split(";")[0];
    const c = await (await fetch(`${base}/api/campaigns`, { method: "POST", headers: { "content-type": "application/json", cookie }, body: JSON.stringify({ name: "T", rulesVersion: "2014" }) })).json();
    const s = io(base, { extraHeaders: { cookie }, transports: ["websocket"], forceNew: true });
    const toasts: string[] = [];
    s.on("toast", (m: string) => toasts.push(m));
    await new Promise<void>((ok) => s.on("connect", () => ok()));
    s.emit("join", c.id);
    // Garbage that makes the handlers fall over
    for (const ev of ["token:update", "token:move", "token:add", "token:delete", "chat", "roll", "initiative:set"]) s.emit(ev, null);
    await new Promise((r) => setTimeout(r, 800));
    assert.equal((await fetch(`${base}/api/health`)).status, 200, "the site is still up");
    assert.ok(toasts.some((m) => /went wrong|try again/i.test(m)) || toasts.length === 0, "any message shown is a friendly one");
    assert.ok(toasts.every((m) => !/TypeError|Cannot read/i.test(m)), "no technical text reaches the person");
    s.close();
  } finally { server.kill(); }
});
