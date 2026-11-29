# Starting a new Claude Code session for The Grumbling Gnoll

Copy everything in the box below into a new session (with the `keegantsmith-cs/grumbling-gnoll` repository selected).

```
I'm the DM for my D&D group and the owner of The Grumbling Gnoll, a private D&D 5e virtual tabletop in this repository. I'm not a programmer, so please explain things in plain language. Read CLAUDE.md first; it describes how the project is organized and the privacy rules (DM-only information must never reach players). Also read docs/before-game-night-checklist.md.

Where things stand:
- The site is live on my DigitalOcean droplet ($6 plan). I update it by running: bash /opt/grumbling-gnoll/deploy/update.sh
- Built so far: live table (maps, fog, tokens, rings, line of sight, long-press menu, phone layout), full Combat tab (attacks, roll buttons or typed-in real dice, health, conditions, death saves, AI narration), players told what monsters did without seeing my dice, encounter stats (📊 Stats tab), real 3D dice with physics plus natural 20 (flames, sparks) and natural 1 effects, character sheets with DM approval, character makers, a character journal (📖 private / party / hidden DM drafts, readable by the AI), compendium with a form editor, PDF edition conversion, adventures, AI assistant, recaps, Discord, backups, How to play help.
- Earlier sessions did design passes, playtests, privacy reviews and rules checks. Build on them; check the git log if unsure.
- Our first real session is around December 15. Favor things that make game night fun and smooth over big risky changes.

How I'd like you to work:
- Small, tested steps: run npm run typecheck, npm test and npm run build before each commit, and check changes in a browser with Playwright (laptop, tablet and phone sizes).
- Commit and push to main when a step is done (pull the latest main first), then give me a short plain-language summary and remind me to run the update script.
- Tell me honestly what you tested and what still needs my real API key or a real device to try.
- Keep AI costs low (short prompts, my chosen models, logged costs) and ship only SRD content.

What I want in this session (in this order):
1. Create a new agent, .claude/agents/creative-director.md, in the same style as the others. Its job: look at the whole experience (a player's first login, a full session, the recap afterwards) and make game night more fun and memorable; keep the tavern feel consistent across screens (wording, icons, sounds, animations, special moments like the flaming natural 20); suggest new features ranked by fun vs. effort vs. cost and let me choose; write short design briefs the other agents can build from; never copy a specific existing game's look or content, and respect the privacy and SRD-only rules. Add it to the Helpers list in CLAUDE.md.
2. creative-director: do a first review of the site and give me a short ranked list of ideas (10 at most) with what each would cost in effort and AI money. Wait for me to pick before building any of them.
3. Then build these, which I already want:
   a. Ambience: background music and sound effects I control per scene (tavern, dungeon, battle...) that everyone at the table hears, with my own uploaded audio files, a volume control and mute for each player, and nothing playing until a player has clicked the page.
   b. Handouts and reveals: show a picture or a journal entry/letter full-screen to everyone (or chosen players) at once, then it's saved in their journals.
   c. A DM session dashboard: one screen with tonight's notes, the party's HP and conditions, upcoming encounters, recent journal entries and quick NPC names.
   d. Loot and gold: split treasure among the party and track gold and items across sessions on the character sheets (players see their own, the DM sees all).
4. privacy-guard: check everything new in this session (hidden handouts, who hears what, loot privacy) and add tests.
5. playtester: a short game night using the new features, then fix what it finds.
6. Update docs/before-game-night-checklist.md with anything new I should try.
After each step, give me a short plain-language summary of what changed.
```

## Tips to keep sessions cheap
- Put all your requests in that first message instead of adding new ones mid-way.
- Start a new session for each new batch of features.
- Run one session at a time. Several sessions changing the same files at once can produce conflicting changes.
- For tiny fixes (wording, a color), switch to a cheaper model with `/model`.
