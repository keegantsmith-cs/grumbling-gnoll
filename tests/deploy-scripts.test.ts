// The server setup scripts can't be run in a test, but we can catch typos and make sure the safety settings stay in place.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";

const read = (f: string) => fs.readFileSync(`deploy/${f}`, "utf8");

test("every deploy script is valid bash", () => {
  for (const f of ["setup.sh", "update.sh", "backup.sh", "healthcheck.sh", "harden.sh"]) execFileSync("bash", ["-n", `deploy/${f}`]);
});

test("update.sh runs inside a function so a self-update can't garble it", () => {
  const s = read("update.sh");
  assert.match(s, /^main\(\) \{/m);
  assert.match(s, /^main "\$@"\nexit/m);
});

test("web server settings keep the security headers and a working first line", () => {
  const t = read("Caddyfile.template");
  assert.equal(t.split("\n")[0], "__DOMAIN__ {"); // update.sh/harden.sh read the site address from line 1
  for (const h of ["Strict-Transport-Security", "X-Content-Type-Options", "X-Frame-Options", "Content-Security-Policy", "Referrer-Policy", "Permissions-Policy"]) assert.ok(t.includes(h), h);
  assert.match(t, /script-src 'self';/);
  assert.match(t, /frame-ancestors 'none'/);
  assert.doesNotMatch(t, /script-src[^;]*unsafe-inline/);
});

test("service sandbox: memory limit and write protection on, nothing that breaks Node", () => {
  const c = read("grumbling-gnoll-hardening.conf");
  for (const k of ["MemoryMax=", "NoNewPrivileges=true", "ProtectSystem=strict", "PrivateTmp=true", "ReadWritePaths=/opt/grumbling-gnoll/data"]) assert.ok(c.includes(k), k);
  assert.doesNotMatch(c, /^MemoryDenyWriteExecute=true/m); // Node's engine needs to make code at run time
});

test("backups are private and setup runs every safety step", () => {
  assert.match(read("backup.sh"), /umask 077/);
  assert.match(read("setup.sh"), /harden\.sh" all/);
  assert.match(read("harden.sh"), /00-grumbling-gnoll\.conf/); // must sort before cloud-init's 50- file
});
