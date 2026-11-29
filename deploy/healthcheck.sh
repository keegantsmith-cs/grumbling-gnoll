#!/usr/bin/env bash
# Runs every minute (cron). If the site doesn't answer twice in a row, restart it. This catches a frozen site,
# which the automatic restart-after-crash can't notice. Also logs a warning when the disk is nearly full.
LOG=/var/log/grumbling-gnoll-health.log
ok() { curl -fsS -m 10 http://localhost:3000/api/health >/dev/null 2>&1; }
if ! ok; then
  sleep 10
  if ! ok; then
    echo "$(date '+%F %T') site not answering, restarting" >> "$LOG"
    systemctl restart grumbling-gnoll
  fi
fi
USED=$(df --output=pcent / | tail -1 | tr -dc '0-9')
if [ "${USED:-0}" -ge 90 ]; then
  echo "$(date '+%F %T') WARNING: disk is ${USED}% full. Delete old backups or uploads." >> "$LOG"
fi
# Keep the log small
[ -f "$LOG" ] && [ "$(wc -l < "$LOG")" -gt 500 ] && tail -200 "$LOG" > "$LOG.tmp" && mv "$LOG.tmp" "$LOG"
exit 0
