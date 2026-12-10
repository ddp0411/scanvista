#!/bin/sh
# Backup scheduler for the "backup" container: once a day at BACKUP_TIME (HH:MM, container TZ).
# If the computer was off at that time, the backup runs as soon as it is back on.
set -u
AT=${BACKUP_TIME:-02:00}
DIR=${BACKUP_DIR:-/backups}
echo "Backup scheduler started: daily at $AT (${TZ:-UTC}), keep ${BACKUP_KEEP_DAILY:-30} daily + ${BACKUP_KEEP_WEEKLY:-8} weekly"
while true; do
  today=$(date +%Y-%m-%d)
  now=$(date +%H:%M)
  if ! ls "$DIR"/daily/scanvista_"$today"_*.dump >/dev/null 2>&1 && [ "$now" \> "$AT" -o "$now" = "$AT" ]; then
    if ! sh /scripts/backup.sh; then
      echo "$(date '+%d-%m-%Y %H:%M:%S') backup FAILED, will retry in 10 min"
      sleep 600
    fi
  fi
  sleep 30
done
