// In production Node only listens on 127.0.0.1 (so only Caddy can reach it); everywhere else it still works as before.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import { listenHost } from "../server/host.ts";

test("listenHost: production is local-only, HOST overrides, dev keeps every address", () => {
  assert.equal(listenHost({ NODE_ENV: "production" }), "127.0.0.1");
  assert.equal(listenHost({ NODE_ENV: "production", HOST: "0.0.0.0" }), "0.0.0.0");
  assert.equal(listenHost({ HOST: "127.0.0.1" }), "127.0.0.1");
  assert.equal(listenHost({}), undefined);
  assert.equal(listenHost({ NODE_ENV: "production", HOST: "  " }), "127.0.0.1");
});

test("deploy scripts and Caddy talk to 127.0.0.1:3000, not 'localhost' (which can mean IPv6)", () => {
  for (const f of ["setup.sh", "Caddyfile.template", "harden.sh", "healthcheck.sh"]) {
    const s = fs.readFileSync(`deploy/${f}`, "utf8");
    assert.doesNotMatch(s, /localhost:3000/, f);
    assert.match(s, /127\.0\.0\.1:3000/, f);
  }
});

function canConnect(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const s = net.connect({ host, port, timeout: 1500 });
    s.on("connect", () => { s.destroy(); resolve(true); });
    s.on("timeout", () => { s.destroy(); resolve(false); });
    s.on("error", () => resolve(false));
  });
}

test("a production server answers on 127.0.0.1 but not on the machine's other addresses", async () => {
  const port = 4600 + Math.floor(Math.random() * 90);
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "gnoll-host-"));
  const child = spawn(process.execPath, ["--import", "tsx", "server/index.ts"], {
    env: { ...process.env, NODE_ENV: "production", PORT: String(port), DATA_DIR: dataDir, ANTHROPIC_API_KEY: "" }, stdio: "ignore",
  });
  try {
    let up = false;
    for (let i = 0; i < 60 && !up; i++) { up = await canConnect("127.0.0.1", port); if (!up) await new Promise((r) => setTimeout(r, 200)); }
    assert.ok(up, "server should answer on 127.0.0.1");
    assert.equal((await fetch(`http://127.0.0.1:${port}/api/health`)).status, 200);
    const other = Object.values(os.networkInterfaces()).flat().find((i) => i && i.family === "IPv4" && !i.internal);
    if (other) assert.equal(await canConnect(other.address, port), false, `must not answer on ${other.address}`);
    assert.equal(await canConnect("::1", port), false, "must not answer on IPv6 loopback");
  } finally {
    child.kill();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test("without NODE_ENV=production (dev, tests, load test) the server still answers on localhost", async () => {
  const port = 4700 + Math.floor(Math.random() * 90);
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "gnoll-host2-"));
  const child = spawn(process.execPath, ["--import", "tsx", "server/index.ts"], { env: { ...process.env, NODE_ENV: "", PORT: String(port), DATA_DIR: dataDir, ANTHROPIC_API_KEY: "" }, stdio: "ignore" });
  try {
    let ok = false;
    for (let i = 0; i < 60 && !ok; i++) { try { ok = (await fetch(`http://localhost:${port}/api/health`)).status === 200; } catch { await new Promise((r) => setTimeout(r, 200)); } }
    assert.ok(ok);
  } finally {
    child.kill();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
