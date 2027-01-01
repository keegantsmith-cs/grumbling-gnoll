# The Grumbling Gnoll: guide for Claude

A private D&D 5e virtual tabletop for one DM (the owner, non-technical) and ~10 players. Deployed on a DigitalOcean droplet via `deploy/setup.sh`; updates via `deploy/update.sh` (git pull + build + restart). Explain things to the owner in plain language.

## Stack
- **Server:** Node 22 + TypeScript run with `tsx` (no build step), Express 5, Socket.IO, SQLite (better-sqlite3). Entry `server/index.ts`.
- **Client:** React 19 + Vite, Konva (react-konva) for the map canvas. Hash routing (`#/c/<id>/<tab>/<sub>`) in `client/src/hooks.ts`.
- **Shared:** `shared/` is imported by both (dice, character math, map generator, encounter math, dropdown options, creation data).
- **AI:** Claude via `@anthropic-ai/sdk` (beta `messages.parse`/`stream` with zod structured outputs). All prompts live in `server/ai.ts`. Model per feature (`assistant | review | reading | maps`) set by the admin in Account → AI settings (`app_settings` table); every call is logged with cost in `ai_history`; monthly cap enforced in `checkBudget()`.

## Layout
- `server/db.ts`: schema. New columns go through `addColumn()` at the bottom (the live database already exists, so never rely on `CREATE TABLE` changes alone).
- `server/routes/*.ts`: REST routes, mounted under `/api` in `server/index.ts`. `campaignAccess(req, needDM)` in `server/helpers.ts` checks membership/DM.
- `server/realtime.ts`: Socket.IO: table state (map, tokens, fog, rings), chat & dice, initiative, `addMonsterTokens()`. `postChat()` + whispers (`whisper_to`) decide who sees what; DM rolls are whispered to the DM unless public.
- `server/stats.ts` + `server/routes/stats.ts`: encounter stats (tables `fights`, `fight_events`; the older `encounters` table is the encounter builder's saved encounters). `recordStat()` is called from `server/combat.ts` and hand-typed HP in `realtime.ts`; a fight opens on initiative/first attack and closes when the turn order is cleared.
- `server/routes/history.ts` + `client/src/pages/History.tsx`: session history. Evenings are worked out from chat timestamps (4-hour gap = new session); each piece (chat, fights, loot, journal, recap, handouts) is filtered for the viewer exactly as at the table.
- `server/scene.ts` + `server/routes/scene.ts`: suspense rolls (server rolls from the sheet, posted as a public roll) and break time. `server/spotlight.ts` + `server/routes/spotlight.ts`: DM-only quiet-player list, the hero's map area (`areaFor`), free prompts built from public facts only, and the AI idea (DM's eyes only; the AI never writes text players read).
- Arrivals (`announceArrival()` in `server/realtime.ts`: live-only `arrived` event, never saved), notice board (`server/routes/notices.ts`, tables `notices`/`notice_pins`; drafts have `posted = 0` and are never sent to players), hero legend (`server/legend.ts`: player-safe numbers only; gold earned only for the hero's player and the DM).
- Character sheet in play: `shared/rest.ts` (short/long rest rules + undo, plain functions), `server/sheetsync.ts` (sheet conditions/exhaustion <-> token conditions), `POST /characters/:id/rest` and `/rest/undo`, `combat:resource` (Combat tab spends feature uses). In-play values (HP, slots, feature uses `resources[].used`, `conditions`, `exhaustion`, `hitDiceUsed`, coins `currency`, and each existing item's `qty`/`equipped`/`attuned` matched by name via `keepItemPlay()`) save directly via `PATCH /characters/:id/play` and are kept when the DM approves an edit; the feature LIST itself (`resources`) goes through approval. `diffCharacter()` ignores in-play values. UI: `client/src/components/SheetPlay.tsx` (rest bar, conditions, features, PDF options menu) and `PlayView.tsx` (turn-focused Play view; Edit | Play switch in `CharacterSheet.tsx`).
- Printable sheet: `server/sheetpdf.ts` (pdf-lib + fontkit, bundled Liberation fonts in `server/fonts/`, SIL OFL). Options via query: `?printer=1&cards=1&ref=1&large=1&fillable=1`. Text in fillable boxes is capped (`MAX_FIELD_TEXT`) because pdf-lib's text layout is very slow on long text. SRD condition/action/mastery text for the quick reference lives in `shared/srd-reference.ts`.
- `deploy/`: `setup.sh` (new server), `update.sh` (pull + build + restart), `harden.sh` (one safety step at a time: updates, fail2ban, service sandbox drop-in, Caddy headers from `Caddyfile.template`, file permissions, ssh; each undoable, see `docs/server-safety.md`).
- `server/discord.ts`: outgoing webhooks only (rolls, turns, shares, reminders, DM alerts) + session reminder scheduler.
- `server/routes/srd.ts` + `srd/srd-5.1.json`: bundled SRD 5.1 (CC-BY-4.0, see `srd/NOTICE.md`; rebuild with `scripts/build-srd.mjs`). `srd/srd-rules.json` (SRD 5.1 + 5.2 classes, subclasses, species, backgrounds, feats; `findRule()` / `GET /srd/rules/:kind/:name`) feeds the ⓘ `RuleInfo` buttons; anything else (e.g. PHB subclasses) falls back to a campaign Compendium note, never shipped text.
- In-person nights (`server/routes/tonight.ts`, `client/src/tonight.ts`, `client/src/components/TonightMode.tsx`): campaign `play_mode` (online | in_person | mixed: real-dice default, players' phones quiet via `audio.setRoomQuiet`, players land on their sheet, arrivals quiet), `attendance` table (DM checks anyone in, players themselves; History and the quiet-player list use it). TV / table screen `#/tv/<token>` (`client/src/pages/TvScreen.tsx`): `campaigns.tv_token`; `GET /api/tv/:token` sets the `gnoll_tv` cookie, which lets that screen load `/uploads` and open a socket as a read-only viewer (`SocketData.tv`, user id `TV_USER_ID` = -1) that sees exactly what a player with no character sees and can emit nothing but `join`; a new link or switching off hangs up old screens (`dropTvScreens`).
- Tabs are grouped in `client/src/pages/Campaign.tsx` (`groups`: Table, Tonight, Party, Prep, Compendium, AI Assistant, History; Settings/help are icons); each group's tabs show on a second row (`.subtabs`), routes are unchanged.
- `client/src/pages/`: one file per tab (Table, CharacterSheet, Approvals, Maps, Adventures, Compendium, Assistant, Converter, Settings...).
- `client/src/components/`: shared UI (Chat, DiceTray, Rings, EncounterBuilder, MonsterDrop, SrdLookup, Markdown...).

## Rules that matter
- **Privacy is a feature.** DM-only data must never reach players: character `dmNotes` (table `character_dm_notes`) and DM-only item notes (`character_item_dm_notes`, matched by item name, sent only as `itemDmNotes` to the DM; never stored in the sheet data the player reads), suggestions (owner + DM only), NPC `statblock` in the compendium, hidden tokens, secret doors on generated maps, map `dmKey`, unrevealed map markers (`maps.pois`) and marker notes, map `enrichment`, DM rolls, whispers, webhook URLs, character journal entries by visibility (`character_journal.visibility`: `party` everyone, `owner` player + DM, `dm` DM-only draft; AI digests via `journalDigest(id, viewer)` in `server/journal.ts`), AI companions (`server/routes/companions.ts`: only the DM and the bonded hero's player see a companion and its chat; its `persona` is DM-only; the AI is given only the persona + the hero's basic sheet, never campaign DM notes), the TV / table screen (a player-level viewer: never hidden tokens, map key, whispers, DM rolls or personal last-orders lines; handouts only when shown to everyone), unshared fight stats (players get `summarize(fight, true)` from `server/stats.ts`: no monster rows, no hidden creatures, damage to monsters as rolled). Filter on the server, not in the UI. AI text that players read (e.g. character suggestions) must be generated WITHOUT DM-only context.
- Players' character edits go to DM approval (`character_changes`); in-play values (HP, slots, portraits) save directly via `PATCH /characters/:id/play`.
- Copyright: ship only SRD content. Users add other books privately (compendium, PDF conversion).

## Commands
- `npm run dev`: server :3000 + Vite :5173. `npm run typecheck`. `npm test` (node:test via tsx; `tests/api.test.ts` boots a real server on a temp DB). `npm run build`.
- GitHub Actions runs typecheck + tests + build on push.
- Browser checks: Playwright is preinstalled (`require('playwright')`); start the server with `DATA_DIR=<scratch dir> PORT=<port> npx tsx server/index.ts`.

## Helpers
- Agents in `.claude/agents/` (ask for them by name): `website-designer` (UI/UX polish), `playtester` (simulated game night in a browser, fixes bugs), `privacy-guard` (DM-only data never leaks; security; tests), `rules-lawyer` (5e math and rules data; tests), `creative-director` (whole-experience review, tavern feel, ranked feature ideas, design briefs; proposes, the owner chooses).
- `docs-next-session.md`: starter message for new sessions.

## Conventions
- Keep UI text friendly and non-technical. Dark tavern theme tokens in `client/src/styles.css`.
- Commit messages describe the user-visible change.
