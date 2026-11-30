# Starting a Claude Code session: character portraits on the Characters page

Copy everything in the box below into a new session (with the `keegantsmith-cs/grumbling-gnoll` repository selected).

```
I'm the DM for my D&D group and the owner of The Grumbling Gnoll, a private D&D 5e virtual tabletop in this repository. I'm not a programmer, so please explain things in plain language. Read CLAUDE.md first; it describes how the project is organized and the privacy rules.

The site is live on my DigitalOcean droplet. I update it by running: bash /opt/grumbling-gnoll/deploy/update.sh

What I want: on the Characters page (the 🧝 Characters tab of a campaign, the list of everyone's characters), show each character's portrait next to their name, so it's easy to see who's who at a glance.
- Use the portrait the player already uploaded or made (portraitUrl on the character sheet; it's also used for their map token).
- If a character has no portrait yet, show a neat placeholder instead (for example their initials on a tavern-coloured circle), the same size, so the list lines up.
- Keep it small and round, like an avatar, and make sure it looks right on a laptop, a tablet and a phone. Clicking the portrait should open the character, just like clicking the name.
- Pictures should load quickly: don't make the page wait for them, and don't load huge images where a small one will do.
- Privacy stays the same: characters still waiting for DM approval are only shown to their player and the DM, as today.
- If the same portrait would look good in other lists (the Approvals tab, the Party panel on the Table, the turn order), suggest it, but ask me before changing those.

How I'd like you to work:
- Small, tested steps: run npm run typecheck, npm test and npm run build before committing, and check the page in a browser with Playwright (laptop, tablet and phone sizes), including a character with a portrait and one without.
- Use the website-designer agent in .claude/agents/ to make sure it fits the site's look.
- Commit and push to main when done (pull the latest main first), then give me a short plain-language summary with a screenshot and remind me to run the update script.
```
