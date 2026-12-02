# Starting a Claude Code session: security and speed review

Copy everything in the box below into a new session (with the `keegantsmith-cs/grumbling-gnoll` repository selected).

```
I'm the DM and owner of The Grumbling Gnoll, a private D&D 5e virtual tabletop in this repository, running on a $6 DigitalOcean droplet (1 GB memory) for about 10 players. I'm not a programmer, so please explain things in plain language. Read CLAUDE.md first. The code on the droplet is the same as this repository (deploy/update.sh pulls it from GitHub), so reviewing the repository covers the server's code. You can't log into the droplet; anything that must be run there, give me as copy-paste commands with a plain explanation.

Our first real session is December 15: fix real problems, don't rewrite working features.

1. Security review of the code (use the privacy-guard agent in .claude/agents/):
   - Logins, sessions and cookies, password reset, invite links, rate limits.
   - Every API route: does it check the person is logged in, in the campaign, and the DM where needed? Look especially at the newest routes (scene cards, suspense rolls, break time, spotlight, toasts, awards, history, journal, ambience, handouts, loot, rules lookups).
   - Uploads (images, PDFs, audio): file types, sizes, names, and that nothing uploaded can run as a web page.
   - Anything that could crash the server or fill the disk or memory if someone sends bad or huge input (chat, sockets, uploads).
   - Secrets: the API key and webhook URLs never reach the browser or the logs.
   - Run npm audit; fix anything found without risky upgrades.
   Fix what you find, with an automated test for each fix.
2. Server setup review (deploy/setup.sh, deploy/update.sh, the systemd service and Caddy config):
   - Automatic security updates for the server's operating system (unattended-upgrades).
   - Blocking repeated SSH login attempts (fail2ban), and whether SSH should be key-only.
   - Safety limits on the site's service (run as its own user, restart if it crashes, memory limit, sensible systemd sandboxing).
   - Caddy security headers and HTTPS settings; backups' permissions.
   Update the scripts so new servers get these automatically, and give me the exact commands to apply them to my existing droplet, one block at a time, with what each does and how to undo it.
3. Speed and efficiency on a small server:
   - Use scripts/load-test.mjs (it pretends ten people are at the table) to measure before and after.
   - Look for slow database queries (missing indexes), work done on every message or map update that could be done once, large files sent to browsers, and pictures that could be smaller. Keep the 3D dice loading only when needed.
   - Only change things that measurably help; tell me the before/after numbers.
4. Update the before-game-night checklist if anything new needs my attention.

How I'd like you to work:
- Small, tested steps: run npm run typecheck, npm test and npm run build before each commit.
- Commit and push to main after each step (pull the latest main first), with a short plain-language summary of what you found and fixed, ranked by how serious it was. Remind me to run the update script.
- Be honest about anything you couldn't check (for example, settings that only exist on the droplet).
```
