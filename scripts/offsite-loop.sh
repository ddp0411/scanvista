#!/bin/sh
# Cloud profile: mirror ./backups to RCLONE_REMOTE after each new backup.
# Configure the remote once (use an rclone "crypt" remote so files are encrypted off-site):
#   docker compose --profile cloud run --rm --entrypoint rclone offsite config
set -u
if [ -z "${RCLONE_REMOTE:-}" ]; then
  echo "RCLONE_REMOTE is not set: off-site copy is disabled."
  while true; do sleep 3600; done
fi
echo "Off-site copy to $RCLONE_REMOTE after each new backup."
last=""
while true; do
  newest=$(ls -1t /backups/daily/scanvista_*.dump 2>/dev/null | head -n 1)
  if [ -n "$newest" ] && [ "$newest" != "$last" ]; then
    if rclone sync /backups "$RCLONE_REMOTE" --exclude "*.part"; then
      echo "$(date '+%d-%m-%Y %H:%M:%S') off-site copy done ($newest)"
      last=$newest
    else
      echo "$(date '+%d-%m-%Y %H:%M:%S') off-site copy FAILED, retry in 10 min"
    fi
  fi
  sleep 600
done
