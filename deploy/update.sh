#!/usr/bin/env bash
# Pull the newest code from GitHub and restart. Run as root on the server: bash /opt/grumbling-gnoll/deploy/update.sh
set -euo pipefail
# Everything is inside main() so bash reads the whole script before running it: the git pull below may replace this very file.
main() {
  cd /opt/grumbling-gnoll
  # Tools newer features need
  command -v pdftoppm >/dev/null || (apt-get update -y && apt-get install -y poppler-utils)
  command -v rclone >/dev/null || apt-get install -y rclone
  # Nightly backups now run deploy/backup.sh (adds the optional off-server copy)
  cat > /etc/cron.daily/grumbling-gnoll-backup <<'CRON'
#!/bin/sh
/bin/bash /opt/grumbling-gnoll/deploy/backup.sh >> /var/log/grumbling-gnoll-backup.log 2>&1
CRON
  chmod +x /etc/cron.daily/grumbling-gnoll-backup
  # Older installs: add the site address for Discord links if it's missing
  if ! grep -q '^PUBLIC_URL=.\+' .env && [ -f /etc/caddy/Caddyfile ]; then
    DOMAIN=$(head -1 /etc/caddy/Caddyfile | awk '{print $1}')
    sed -i '/^PUBLIC_URL=/d' .env
    echo "PUBLIC_URL=https://$DOMAIN" >> .env
  fi
  sudo -u gnoll git pull --ff-only
  # Restart-by-itself settings and the once-a-minute "is the site alive?" check (older installs get them here)
  sed "s|__APP_DIR__|/opt/grumbling-gnoll|" deploy/grumbling-gnoll.service > /etc/systemd/system/grumbling-gnoll.service
  echo '* * * * * root /bin/bash /opt/grumbling-gnoll/deploy/healthcheck.sh' > /etc/cron.d/grumbling-gnoll-health
  systemctl daemon-reload
  sudo -u gnoll bash -c "npm ci && npm run build"
  if [ -f /etc/systemd/system/grumbling-gnoll.service.d/hardening.conf ]; then
    # Already sandboxed: refresh the limits from the new code. This restarts the site, and puts the old limits back if it won't start.
    bash deploy/harden.sh service || echo "The new service limits were rolled back (see above); the site itself was updated."
  else
    systemctl restart grumbling-gnoll
  fi
  bash deploy/harden.sh files
  echo "Updated and restarted."
  bash deploy/harden.sh status
}
main "$@"
exit
