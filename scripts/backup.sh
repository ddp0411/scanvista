#!/bin/sh
# Database backup (pg_dump custom format). Runs nightly from backup-loop.sh.
# Run one now:  docker compose --profile local exec backup sh /scripts/backup.sh
# Keeps BACKUP_KEEP_DAILY daily files and BACKUP_KEEP_WEEKLY Sunday copies.
set -eu
DIR=${BACKUP_DIR:-/backups}
KEEP_DAILY=${BACKUP_KEEP_DAILY:-30}
KEEP_WEEKLY=${BACKUP_KEEP_WEEKLY:-8}
mkdir -p "$DIR/daily" "$DIR/weekly"
FILE="$DIR/daily/scanvista_$(date +%Y-%m-%d_%H%M).dump"

# TimescaleDB prints harmless "circular foreign-key" notes for hypertables; hide them.
pg_dump -Fc -Z 6 -f "$FILE.part" 2>&1 | grep -v -i -E "circular foreign-key|^pg_dump: detail: |^pg_dump: hint: " || true
[ -s "$FILE.part" ] || { echo "Backup FAILED: empty dump"; rm -f "$FILE.part"; exit 1; }
mv "$FILE.part" "$FILE"
[ "$(date +%u)" = 7 ] && cp "$FILE" "$DIR/weekly/"

# Prune old files
ls -1t "$DIR"/daily/scanvista_*.dump 2>/dev/null | tail -n +$((KEEP_DAILY + 1)) | xargs -r rm -f
ls -1t "$DIR"/weekly/scanvista_*.dump 2>/dev/null | tail -n +$((KEEP_WEEKLY + 1)) | xargs -r rm -f
echo "$(date '+%d-%m-%Y %H:%M:%S') backup written: $FILE ($(du -h "$FILE" | cut -f1))"
