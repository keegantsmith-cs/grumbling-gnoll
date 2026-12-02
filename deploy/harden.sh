#!/usr/bin/env bash
# Server safety settings. Safe to run again at any time. Run as root:
#   bash /opt/grumbling-gnoll/deploy/harden.sh <step>
# Steps (each one is separate and has an undo, see docs/server-safety.md):
#   updates   automatic Ubuntu security updates
#   fail2ban  block people who keep guessing SSH passwords
#   service   memory limit + sandbox for the site's service (reverts itself if the site won't start)
#   caddy     HTTPS security headers in the web server's settings
#   files     lock down who can read .env, the database and the backups
#   ssh       turn off SSH passwords (keys only). NOT part of "all": check your key login first!
#   status    show which of these are switched on
#   all       updates + fail2ban + service + caddy + files
set -euo pipefail

APP_DIR=/opt/grumbling-gnoll
DEPLOY="$APP_DIR/deploy"
DROPIN_DIR=/etc/systemd/system/grumbling-gnoll.service.d
DROPIN="$DROPIN_DIR/hardening.conf"

need_root() { [ "$(id -u)" -eq 0 ] || { echo "Please run this as root (you are the 'root' user on the droplet)."; exit 1; }; }

site_ok() { curl -fsS -m 5 http://localhost:3000/api/health >/dev/null 2>&1; }

wait_for_site() {
  for _ in $(seq 1 30); do site_ok && return 0; sleep 1; done
  return 1
}

step_updates() {
  echo "==> Automatic security updates"
  apt-get install -y unattended-upgrades
  cat > /etc/apt/apt.conf.d/20auto-upgrades <<'CONF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
APT::Periodic::AutocleanInterval "7";
CONF
  # Never restart the whole server by itself (that could happen mid-game). You reboot it yourself when it asks.
  cat > /etc/apt/apt.conf.d/52grumbling-gnoll-upgrades <<'CONF'
Unattended-Upgrade::Automatic-Reboot "false";
Unattended-Upgrade::Remove-Unused-Dependencies "true";
CONF
  systemctl enable --now unattended-upgrades >/dev/null 2>&1 || true
  echo "    On. Ubuntu's own security fixes now install every night."
}

step_fail2ban() {
  echo "==> Blocking repeated SSH password guessing (fail2ban)"
  apt-get install -y fail2ban
  cat > /etc/fail2ban/jail.d/grumbling-gnoll.local <<'CONF'
# 5 wrong tries within 10 minutes = that address is blocked from SSH for 1 hour
[DEFAULT]
bantime = 1h
findtime = 10m
maxretry = 5

[sshd]
enabled = true
backend = systemd
CONF
  systemctl enable fail2ban >/dev/null 2>&1 || true
  systemctl restart fail2ban
  echo "    On. If you ever lock yourself out by typing a wrong password: wait an hour or use the DigitalOcean web console."
}

step_service() {
  echo "==> Memory limit and sandbox for the site's service"
  mkdir -p "$DROPIN_DIR" "$APP_DIR/data"
  local backup=""
  if [ -f "$DROPIN" ]; then backup=$(mktemp); cp "$DROPIN" "$backup"; fi
  install -m 644 "$DEPLOY/grumbling-gnoll-hardening.conf" "$DROPIN"
  systemctl daemon-reload
  systemctl restart grumbling-gnoll || true
  if wait_for_site; then
    echo "    On. The site restarted fine with the new limits."
    [ -n "$backup" ] && rm -f "$backup"
    return 0
  fi
  echo "    !! The site did not come back with the new limits. Putting things back the way they were."
  systemctl status grumbling-gnoll --no-pager -l 2>&1 | tail -15 || true
  journalctl -u grumbling-gnoll -n 20 --no-pager 2>&1 | tail -20 || true
  if [ -n "$backup" ]; then mv "$backup" "$DROPIN"; else rm -f "$DROPIN"; fi
  systemctl daemon-reload
  systemctl restart grumbling-gnoll || true
  wait_for_site && echo "    The site is back up WITHOUT the new limits. Please tell Claude what the lines above said." || echo "    !! The site is still not answering. Run: journalctl -u grumbling-gnoll -n 50"
  return 1
}

step_caddy() {
  echo "==> HTTPS security headers (Caddy)"
  local conf=/etc/caddy/Caddyfile
  [ -f "$conf" ] || { echo "    No $conf found, skipping."; return 0; }
  local domain
  domain=$(head -1 "$conf" | awk '{print $1}')
  case "$domain" in ""|"{"|"#"*) echo "    Could not read the site address from $conf, skipping."; return 1;; esac
  [ -f "$conf.before-hardening" ] || cp "$conf" "$conf.before-hardening"
  sed "s|__DOMAIN__|$domain|g" "$DEPLOY/Caddyfile.template" > "$conf.new"
  if caddy validate --config "$conf.new" --adapter caddyfile >/dev/null 2>&1; then
    mv "$conf.new" "$conf"
    systemctl reload caddy || systemctl restart caddy
    echo "    On for $domain. (Your old settings are saved as $conf.before-hardening)"
  else
    rm -f "$conf.new"
    echo "    !! The new web-server settings didn't pass Caddy's check, so nothing was changed."
    return 1
  fi
}

step_files() {
  echo "==> Who can read the secrets (API key, database, backups)"
  [ -f "$APP_DIR/.env" ] && chmod 600 "$APP_DIR/.env"
  [ -d "$APP_DIR/data" ] && chmod 700 "$APP_DIR/data"
  if [ -d /var/backups/grumbling-gnoll ]; then
    chmod 700 /var/backups/grumbling-gnoll
    find /var/backups/grumbling-gnoll -name 'backup-*.tar.gz' -exec chmod 600 {} +
  fi
  [ -f /var/log/grumbling-gnoll-backup.log ] && chmod 600 /var/log/grumbling-gnoll-backup.log
  echo "    Done. Only the site's own user and root can read them now."
}

step_ssh() {
  echo "==> SSH keys only (no passwords)"
  if ! grep -qsE '^(ssh-|ecdsa-|sk-)' /root/.ssh/authorized_keys; then
    echo "    There is no SSH key set up for root, so turning passwords off would lock you out. Skipping."
    return 1
  fi
  cat > /etc/ssh/sshd_config.d/00-grumbling-gnoll.conf <<'CONF'
# Named 00- so it wins over Ubuntu's 50-cloud-init.conf (the first setting found is the one used)
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin prohibit-password
CONF
  if sshd -t; then
    systemctl reload ssh 2>/dev/null || systemctl reload sshd
    echo "    On. Keep your current window open and test a NEW login before closing it."
  else
    rm -f /etc/ssh/sshd_config.d/00-grumbling-gnoll.conf
    echo "    !! SSH didn't accept the new settings; nothing was changed."
    return 1
  fi
}

step_status() {
  echo "==> Server safety checklist"
  local f=0
  chk() { if eval "$2" >/dev/null 2>&1; then echo "  [on]  $1"; else echo "  [OFF] $1  ->  bash $DEPLOY/harden.sh $3"; f=1; fi; }
  chk "Automatic security updates" "[ -f /etc/apt/apt.conf.d/20auto-upgrades ] && grep -q 'Unattended-Upgrade \"1\"' /etc/apt/apt.conf.d/20auto-upgrades" updates
  chk "Blocking repeated SSH guesses (fail2ban)" "systemctl is-active --quiet fail2ban" fail2ban
  chk "Service memory limit and sandbox" "[ -f $DROPIN ]" service
  chk "HTTPS security headers" "grep -q Strict-Transport-Security /etc/caddy/Caddyfile" caddy
  chk "SSH keys only" "sshd -T 2>/dev/null | grep -qi '^passwordauthentication no'" ssh
  chk ".env readable only by the site" "[ \"\$(stat -c %a $APP_DIR/.env)\" = 600 ]" files
  if [ -f /var/run/reboot-required ]; then echo "  [!]   The server wants a restart to finish a security update. On a day that isn't game day, run: reboot"; fi
  return 0
}

need_root
case "${1:-}" in
  updates)  step_updates ;;
  fail2ban) step_fail2ban ;;
  service)  step_service ;;
  caddy)    step_caddy ;;
  files)    step_files ;;
  ssh)      step_ssh ;;
  status)   step_status ;;
  all)      step_updates; step_fail2ban; step_files; step_caddy || true; step_service || true; step_status ;;
  *) sed -n '2,13p' "$0"; exit 1 ;;
esac
