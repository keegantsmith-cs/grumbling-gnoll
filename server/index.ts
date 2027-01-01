import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { listenHost } from "./host.ts";

// Load .env (simple KEY=value lines) before anything reads process.env
const envFile = path.resolve(".env");
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

// One unexpected mistake must not take the table down for everybody: write it to the log and keep running.
// (If the whole process ever does die, the service restarts it within seconds.)
process.on("uncaughtException", (err) => console.error("Unexpected error (the site kept running):", err));
process.on("unhandledRejection", (err) => console.error("Unexpected error (the site kept running):", err));

const express = (await import("express")).default;
const cookieParser = (await import("cookie-parser")).default;
const { UPLOAD_DIR, tvCampaign, TV_COOKIE } = await import("./db.ts");
const { attachUser } = await import("./auth.ts");
const { errorHandler, HttpError } = await import("./helpers.ts");
const { checkLimit, hit } = await import("./ratelimit.ts");
const { initRealtime } = await import("./realtime.ts");
const { startDiscordScheduler } = await import("./discord.ts");
const { authRoutes } = await import("./routes/auth.ts");
const { campaignRoutes } = await import("./routes/campaigns.ts");
const { characterRoutes } = await import("./routes/characters.ts");
const { mapRoutes } = await import("./routes/maps.ts");
const { compendiumRoutes } = await import("./routes/compendium.ts");
const { aiRoutes } = await import("./routes/ai.ts");
const { adventureRoutes } = await import("./routes/adventures.ts");
const { srdRoutes } = await import("./routes/srd.ts");
const { recapRoutes } = await import("./routes/recaps.ts");
const { statsRoutes } = await import("./routes/stats.ts");
const { journalRoutes } = await import("./routes/journal.ts");
const { historyRoutes } = await import("./routes/history.ts");
const { companionRoutes } = await import("./routes/companions.ts");
const { tvRoutes, tonightRoutes } = await import("./routes/tonight.ts");
const { ambienceRoutes } = await import("./routes/ambience.ts");
const { handoutRoutes } = await import("./routes/handouts.ts");
const { dashboardRoutes } = await import("./routes/dashboard.ts");
const { lootRoutes } = await import("./routes/loot.ts");
const { nightRoutes } = await import("./routes/night.ts");
const { sceneRoutes } = await import("./routes/scene.ts");
const { toastRoutes } = await import("./routes/toasts.ts");
const { noticeRoutes } = await import("./routes/notices.ts");
const { legendRoutes } = await import("./routes/legend.ts");
const { spotlightRoutes } = await import("./routes/spotlight.ts");

const app = express();
app.set("trust proxy", 1);
app.use(express.json({ limit: "2mb" }));
app.use(cookieParser());
app.use(attachUser);
const { rememberOrigin } = await import("./discord.ts");
app.use((req, _res, next) => { if (req.user) rememberOrigin(`${req.protocol}://${req.get("host")}`); next(); });

// Uploads fill the disk: each person may send a limited number of files per hour
app.use("/api", (req, _res, next) => {
  if (req.method === "POST" && req.user && /^multipart\/form-data/i.test(req.get("content-type") ?? "")) {
    try { checkLimit(`upload:${req.user.id}`, 80, 3600e3); }
    catch { return next(new HttpError(429, "That's a lot of uploads in one hour, so the site paused them to protect its disk. Please wait a little while and try again.")); }
    hit(`upload:${req.user.id}`);
  }
  next();
});

app.get("/api/health", (_req, res) => res.json({ ok: true }));
app.use("/api", tvRoutes, authRoutes, campaignRoutes, characterRoutes, mapRoutes, compendiumRoutes, aiRoutes, adventureRoutes, srdRoutes, recapRoutes, statsRoutes, journalRoutes, ambienceRoutes, handoutRoutes, dashboardRoutes, lootRoutes, historyRoutes, nightRoutes, sceneRoutes, spotlightRoutes, toastRoutes, noticeRoutes, legendRoutes, companionRoutes, tonightRoutes);
app.use("/api", (_req, res) => res.status(404).json({ error: "Not found" }));

// Uploaded maps and images. Only logged-in users can see them.
// Browsers must treat them as the picture/PDF they claim to be, never as a web page that could run scripts.
app.use(
  "/uploads",
  // logged in, or the campaign's TV / table screen (it only ever learns picture links a player would see)
  (req, res, next) => (req.user || tvCampaign(req.cookies?.[TV_COOKIE]) ? next() : res.status(401).end()),
  // Files uploaded before this fix kept their original extension, so only refuse types that could run code
  (req, res, next) => (/^\/[\w.-]+$/.test(req.path) && !/\.(html?|xhtml|svgz?|xml|js|mjs|css)$/i.test(req.path) ? next() : res.status(404).end()),
  express.static(UPLOAD_DIR, { maxAge: "7d", index: false, dotfiles: "deny", setHeaders: (res, file) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    if (!file.toLowerCase().endsWith(".pdf")) res.setHeader("Content-Security-Policy", "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox");
  } }),
);

// The built website (npm run build) is served in production
const dist = path.resolve("dist");
if (fs.existsSync(dist)) {
  // Built files have a fingerprint in their name (a new build = a new name), so browsers can keep them for good
  // instead of asking the server "has this changed?" for every file on every visit.
  app.use(express.static(dist, { index: false, setHeaders: (res, file) => {
    if (file.includes(`${path.sep}assets${path.sep}`)) res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
  } }));
  app.get("/{*path}", (_req, res) => res.sendFile(path.join(dist, "index.html")));
}

app.use(errorHandler);

const server = http.createServer(app);
initRealtime(server);
startDiscordScheduler();
const port = Number(process.env.PORT) || 3000;
const host = listenHost();
server.listen(port, host, () => console.log(`The Grumbling Gnoll is open on http://${host ?? "localhost"}:${port}`));
