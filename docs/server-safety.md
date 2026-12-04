# Server safety: apply to your existing droplet

New servers get all of this automatically from `deploy/setup.sh`. Your existing droplet needs it once.
Do the blocks **in order, one at a time**. Each one says what it does and how to undo it.
Run everything as `root` on the droplet. Do not do this on game day; a quiet afternoon is best.

**Step 0: get the new code (as always)**
```bash
bash /opt/grumbling-gnoll/deploy/update.sh
```
(This first run uses your old update script, so it won't show the new safety checklist yet. That's expected.)

Then see what is already on:
```bash
bash /opt/grumbling-gnoll/deploy/harden.sh status
```

## 1. Automatic security updates
```bash
bash /opt/grumbling-gnoll/deploy/harden.sh updates
```
**What it does:** Ubuntu's own security fixes install themselves every night. It will never restart the server by itself.
Sometimes a fix needs a restart; when you log in and see "System restart required", run `reboot` on a day that isn't game day (the site comes back by itself in about a minute).
**Not covered:** Caddy and Node.js come from their own sources, so occasionally (say monthly) run `apt-get update && apt-get upgrade -y`.
**Undo:** `rm /etc/apt/apt.conf.d/20auto-upgrades /etc/apt/apt.conf.d/52grumbling-gnoll-upgrades`

## 2. Block people who keep guessing SSH passwords
```bash
bash /opt/grumbling-gnoll/deploy/harden.sh fail2ban
```
**What it does:** 5 wrong SSH logins within 10 minutes block that address from SSH for an hour. The website is not affected.
If you ever block yourself: wait an hour, use the DigitalOcean "Console" button, or run `fail2ban-client unban --all` from there.
**Undo:** `systemctl disable --now fail2ban`

## 3. Memory limit and sandbox for the site
```bash
bash /opt/grumbling-gnoll/deploy/harden.sh service
```
**What it does:** the site may only write to its own data folder, can't gain extra powers, and is capped at 750 MB of memory (it restarts itself within seconds if it ever hits that, so one runaway problem can't freeze the whole server and lock you out of SSH). It restarts the site (about 5 seconds of downtime) and checks it came back. **If it doesn't, it removes the new settings by itself** and tells you what went wrong. If that happens, send me the text it printed.
After it says "On", do one real check: open the site, log in, upload a map picture, and (if you use them) upload a PDF page. I couldn't test the sandbox on a real server, only on paper.
**Undo:**
```bash
rm /etc/systemd/system/grumbling-gnoll.service.d/hardening.conf && systemctl daemon-reload && systemctl restart grumbling-gnoll
```
(Future `update.sh` runs will keep re-applying it only while that file exists.)

## 4. Web security headers (HTTPS)
```bash
bash /opt/grumbling-gnoll/deploy/harden.sh caddy
```
**What it does:** adds browser protections: always HTTPS, nobody can embed the site in another page, only the site's own code may run (this stops a stolen-script attack even if a bug were found), and faster compression. It checks the settings with Caddy first and changes nothing if they don't pass. Your old settings are saved as `/etc/caddy/Caddyfile.before-hardening`.
Then open the site, hard-refresh (Ctrl+Shift+R) and click through the table, a character sheet and the dice. If something looks broken, undo.
**Undo:**
```bash
cp /etc/caddy/Caddyfile.before-hardening /etc/caddy/Caddyfile && systemctl reload caddy
```

## 5. Who can read the secrets
```bash
bash /opt/grumbling-gnoll/deploy/harden.sh files
```
**What it does:** your `.env` (API key), the database folder and the backup files can only be read by the site itself and `root`, not by every account on the server. (Backups had been readable by anyone with a login to the server.) Nothing visible changes.
**Undo:** not needed. Backups made from now on are private automatically.

## 6. SSH keys only (optional, do last, carefully)
Turns off password logins to the server, so nobody can guess their way in. **Only do this if you normally log in with an SSH key** (DigitalOcean asked you to pick or paste one when you made the droplet; if you type a password every time, skip this).
1. Keep your current terminal window open the whole time.
2. Run:
```bash
bash /opt/grumbling-gnoll/deploy/harden.sh ssh
```
3. Open a **second** terminal and log in again. If that works, you're done. If it doesn't, in the first window run the undo.
**Undo:**
```bash
rm /etc/ssh/sshd_config.d/00-grumbling-gnoll.conf && systemctl reload ssh
```
(If you're fully locked out, DigitalOcean's web "Console" button lets you in and fix it.)

## Check everything
```bash
bash /opt/grumbling-gnoll/deploy/harden.sh status
```
Every line should say `[on]`.

## Things I could not check
- The sandbox and the Caddy headers were checked on paper and the browser behaviour was tested here against the real site, but not on a real droplet. That's why steps 3 and 4 check themselves and have an undo.
- Settings that only exist on the droplet (what your DigitalOcean firewall allows, who else has a login, your SSH key setup).

## The site only listens on the server's own loopback address

In production the site (Node) listens on `127.0.0.1:3000` only, so nobody can reach it directly from the internet: only Caddy, which runs on the same machine, can. This is a second lock behind the firewall. Without it, someone who reached port 3000 directly could fake the "forwarded IP" header and dodge the login limits.

- You don't need to do anything: it takes effect when `deploy/update.sh` restarts the site.
- Caddy's config, `deploy/healthcheck.sh` and `deploy/harden.sh` now say `127.0.0.1:3000` instead of `localhost:3000` (`localhost` can mean the IPv6 address `::1`, which the site no longer answers on). A Caddy config written earlier with `localhost:3000` keeps working, because Caddy tries the IPv4 address too; re-run the "caddy" step of `harden.sh` if you want it rewritten.
- To undo: `sudo systemctl edit grumbling-gnoll`, add `[Service]` and `Environment=HOST=0.0.0.0`, save, then `sudo systemctl restart grumbling-gnoll`.
