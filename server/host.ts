// Which network address the site listens on.
// In production only Caddy (on the same machine) should reach Node, so it listens on 127.0.0.1 only.
// Set HOST to change that (for example HOST=0.0.0.0). Without NODE_ENV=production (local dev, tests, load test) it keeps listening on every address.
export function listenHost(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const h = env.HOST?.trim();
  if (h) return h;
  return env.NODE_ENV === "production" ? "127.0.0.1" : undefined;
}
