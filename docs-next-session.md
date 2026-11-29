# Starting a new Claude Code session for The Grumbling Gnoll

Copy everything in the box below into a new session (with the `keegantsmith-cs/grumbling-gnoll` repository selected).

```
I'm the DM for my D&D group and the owner of The Grumbling Gnoll, a private D&D 5e virtual tabletop in this repository. I'm not a programmer, so please explain things in plain language. Read CLAUDE.md first; it describes how the project is organized and the privacy rules (DM-only information must never reach players). Also read docs/before-game-night-checklist.md.

Where things stand:
- The site is live on my DigitalOcean droplet ($6 plan). I update it by running: bash /opt/grumbling-gnoll/deploy/update.sh
- Everything planned so far is built: live table (maps, fog, tokens, rings, line of sight, right-click / long-press menu), a full Combat tab (attacks, roll buttons or typed-in real dice, health, conditions, death saves, AI narration), encounter stats (📊 Stats tab, sharing, campaign totals), players told what monsters' attacks did without seeing my dice, character sheets with DM approval, character makers, compendium with a form editor, PDF edition conversion, adventures, AI assistant, recaps, Discord, backups.
- Earlier sessions already did design passes on every screen (docs/screenshots/ux-review), game-night playtests, privacy reviews and rules checks. Please build on them, don't redo them. Check the git log if unsure.
- Our first real session is around December 15, so favor reliability and ease of use over big new features.

How I'd like you to work:
- Small, tested steps: run npm run typecheck, npm test and npm run build before each commit, and check changes in a browser with Playwright (laptop, tablet and phone sizes).
- Commit and push to main when a step is done (pull the latest main first), then give me a short plain-language summary and remind me to run the update script.
- Tell me honestly what you tested and what still needs my real API key or a real device to try.

What I want in this session (in this order, using the agents in .claude/agents/):
1. playtester: a fresh full game night in a browser (DM + 3 players, one on a tablet, one on a phone) that uses the newest features: a fight with typed-in dice and site rolls, monster attack announcements, the 📊 Stats tab (end, share, campaign totals), the compendium form editor, and a session recap with fight highlights. Fix what it finds.
2. privacy-guard: re-check the newest features (encounter stats, monster attack announcements, compendium form, monsters handed to players) and lock anything new in with tests.
3. Reliability on a small server: check memory use with 10 people connected, make sure the site restarts by itself if it crashes, and that a full disk or a failed AI call shows a friendly message instead of breaking the page. One test failed once at random recently; find and fix any flaky tests.
4. Help for first-timers: a short "How to play here" page or pop-up for players (logging in, their sheet, rolling, whispers, the Combat tab on a tablet), and a one-page DM quick-start for running a session on the site.
5. website-designer: a final pass on the phone layout of the Table and Combat tab, since some players may join from phones.
6. Update docs/before-game-night-checklist.md with anything new I should try or set up.
After each step, give me a short plain-language summary of what changed.
```

## Tips to keep sessions cheap
- Put all your requests in that first message instead of adding new ones mid-way.
- Start a new session for each new batch of features.
- Run one session at a time. Several sessions changing the same files at once can produce conflicting changes.
- For tiny fixes (wording, a color), switch to a cheaper model with `/model`.
