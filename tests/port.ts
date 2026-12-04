// A port nobody is using right now, chosen by the operating system. Test files used to pick random ports from small,
// overlapping ranges, so a test could start while the previous file's server was still shutting down on the same port
// and talk to the wrong (dying) server: tests failed at random with "fetch failed".
import { execFileSync } from "node:child_process";

export function freePort(): number {
  const out = execFileSync(process.execPath, ["-e", "const s=require('net').createServer().listen(0,'127.0.0.1',()=>{console.log(s.address().port);s.close()})"]);
  return Number(String(out).trim());
}
