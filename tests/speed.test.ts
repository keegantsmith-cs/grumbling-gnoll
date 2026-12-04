// Built page files carry a fingerprint, so browsers may keep them; the page itself must always be re-checked.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { freePort } from "./port.ts";

const PORT = freePort();
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "gnoll-speed-"));
const asset = fs.existsSync("dist/assets") ? fs.readdirSync("dist/assets").find((f) => f.endsWith(".js")) : undefined;
let server: ChildProcess;

before(async () => {
  server = spawn(process.execPath, ["--import", "tsx", "server/index.ts"], { env: { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, ANTHROPIC_API_KEY: "" }, stdio: "ignore" });
  for (let i = 0; i < 50; i++) { try { await fetch(`http://localhost:${PORT}/api/health`); return; } catch { await new Promise((r) => setTimeout(r, 200)); } }
});
after(() => { server.kill(); fs.rmSync(dataDir, { recursive: true, force: true }); });

test("fingerprinted files are cached for a year, the page itself is not", { skip: asset ? false : "run npm run build first" }, async () => {
  const a = await fetch(`http://localhost:${PORT}/assets/${asset}`);
  assert.match(a.headers.get("cache-control") ?? "", /immutable/);
  const page = await fetch(`http://localhost:${PORT}/`);
  assert.doesNotMatch(page.headers.get("cache-control") ?? "", /immutable|max-age=[1-9]/);
});
