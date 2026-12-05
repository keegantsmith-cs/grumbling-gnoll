# Starting a new Claude Code session for The Grumbling Gnoll

Use this after your practice night (or after working through docs/before-game-night-checklist.md). Fill in the "What I noticed" list first, then copy everything in the box into a new session (with the `keegantsmith-cs/grumbling-gnoll` repository selected).

```
I'm the DM and owner of The Grumbling Gnoll, a private D&D 5e virtual tabletop in this repository. I'm not a programmer, so please explain things in plain language. Read CLAUDE.md and docs/before-game-night-checklist.md first.

The site is live on my DigitalOcean droplet. I update it with: bash /opt/grumbling-gnoll/deploy/update.sh
Our first real session is December 15. Everything is built and tested (308 automated tests); a playtest, privacy review, security review and server hardening are done. This session is only for fixing what I found while testing for real. No new features, no redesigns.

What I noticed (from my practice night / the checklist):
1. [describe what happened, on which device (laptop / iPad / phone), which page, and what you expected]
2. [...]
3. [...]
(Also tell me which checklist items worked fine, so you know what not to touch.)

Small extra fix, only if quick and safe: AI-made NPCs have a "Secret" line. When I tick "Players can see" on an NPC, hide its Secret line from players automatically (it should stay visible to me), with a test.

How I'd like you to work:
- Fix the most serious problem first. If something I describe isn't clear, ask me before changing anything.
- For each fix: add an automated test where possible, run npm run typecheck, npm test and npm run build, and check it in a browser with Playwright at the device size I mentioned.
- Commit and push to main after each fix (pull the latest main first), with a short plain-language summary. At the end, remind me to run the update script and tell me what I should re-check myself.
- Don't run the big helper agents (playtester, privacy-guard) unless a fix touches who can see what.
```

## Tips to keep sessions cheap
- Put all your notes in that first message instead of adding new ones mid-way.
- Start a new session for each new batch of fixes.
- Run one session at a time. Several sessions changing the same files at once can produce conflicting changes.
- For tiny fixes (wording, a color), switch to a cheaper model with `/model`.
- Check for updates yourself on GitHub (the Commits page) and just run the update script; you don't need a session for that.
