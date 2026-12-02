# Starting a Claude Code session: remove a character from a campaign (without deleting it)

Copy everything in the box below into a new session (with the `keegantsmith-cs/grumbling-gnoll` repository selected).

```
I'm the DM and owner of The Grumbling Gnoll, a private D&D 5e virtual tabletop in this repository. I'm not a programmer, so please explain things in plain language. Read CLAUDE.md first (especially the privacy rules).

The site is live on my DigitalOcean droplet. I update it with: bash /opt/grumbling-gnoll/deploy/update.sh

What I want: a way to take a character out of a campaign without deleting it from the site. Today the only option is deleting, which removes the character completely.

Please add a "Remove from campaign" button on the character sheet:
- I (the campaign's DM) and the character's own player can use it. Nobody else. It asks to confirm first, in plain words.
- The character stays on the site with everything on its sheet (stats, portrait, inventory, gold, journal). It moves to its player's "Your characters" list on the Home page as "not in a campaign" (characters without a campaign already exist; reuse that).
- It leaves the campaign cleanly: its tokens come off that campaign's maps, it drops out of the turn order, and other players in the campaign no longer see it anywhere (Characters page, Party panel, Tonight page, loot split, handout recipients...).
- Privacy: my DM-only notes about the character and the private suggestions must not become visible to anyone once it has left (not to the player, not to a future DM if it's later brought into another campaign). Hidden DM journal drafts on it stay hidden.
- Past records stay as they were: fight stats, Session history, the loot ledger and recaps still show what happened while it was in the campaign.
- It can come back later with the existing "Bring over a character" option, which sends it to the DM for approval as usual.
- If there are pending changes waiting for my approval when it's removed, handle them sensibly and tell me what you chose.

How I'd like you to work:
- Small, tested steps: add automated tests (who may remove, that it vanishes for other players, that DM notes stay hidden, that it shows on the player's Home page, that it can be brought back), run npm run typecheck, npm test and npm run build, and check it in a browser with Playwright.
- Use the privacy-guard agent in .claude/agents/ to review it before committing.
- Commit and push to main when done (pull the latest main first), then give me a short plain-language summary and remind me to run the update script.
```
