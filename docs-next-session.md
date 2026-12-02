# Starting a new Claude Code session for The Grumbling Gnoll

Copy everything in the box below into a new session (with the `keegantsmith-cs/grumbling-gnoll` repository selected).

```
I'm the DM for my D&D group and the owner of The Grumbling Gnoll, a private D&D 5e virtual tabletop in this repository. I'm not a programmer, so please explain things in plain language. Read CLAUDE.md, docs/creative-review.md and docs/before-game-night-checklist.md first.

Where things stand:
- The site is live on my DigitalOcean droplet ($6 plan). I update it with: bash /opt/grumbling-gnoll/deploy/update.sh
- Everything planned so far is built and tested (257 automated tests): the live table, combat and stats, 3D dice, journals, handouts, ambience, loot, Tonight page, Session history, end-of-night awards, toasts, scene cards, suspense rolls, break time, the spotlight, ⓘ rules lookups, portraits on the Characters page. A playtest, a privacy re-check and small-server hardening were just done; build on them, don't redo them.
- Our first real session is December 15. Anything built now must be small, safe and easy to switch off. Nothing should change how existing features behave.

What I want in this session, in this order:
1. The three remaining ideas from the creative director's list in docs/creative-review.md:
   a. "Pull up a chair": a soft door chime and "Sam has arrived" in chat when someone joins the table, and a clear "who's here / who's missing" list for me on the Tonight page before I start.
   b. Tavern notice board: a board of rumours, quests and notices I post (shared with the party, or as hidden drafts I reveal later). Players can pin one to their character's journal.
   c. Hero legend page: each character gets a "legend" with lifetime natural 20s, biggest hit, times knocked down, gold earned and toasts received, built only from things the player is already allowed to see.
2. privacy-guard: check the three new features (hidden notices, who sees arrivals, the legend only showing player-safe numbers) and add tests.
3. playtester: a short game night using the three new features alongside the existing ones, on laptop, tablet and phone sizes. Fix what it finds.
4. Add anything new I should try to docs/before-game-night-checklist.md, keeping it short.

How I'd like you to work:
- Small, tested steps: run npm run typecheck, npm test and npm run build before each commit, and check changes in a browser with Playwright.
- Commit and push to main after each step (pull the latest main first), then give me a short plain-language summary and remind me to run the update script.
- Keep AI costs at zero for these features (none of them need AI).
- Tell me honestly what you tested and what still needs a real device to try.
```

## Tips to keep sessions cheap
- Put all your requests in that first message instead of adding new ones mid-way.
- Start a new session for each new batch of features.
- Run one session at a time. Several sessions changing the same files at once can produce conflicting changes.
- For tiny fixes (wording, a color), switch to a cheaper model with `/model`.
