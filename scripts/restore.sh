#!/bin/sh
# Restore a backup made by backup.sh.
#
# Restore test (safe, into a separate database "scanvista_restoretest"):
#   docker compose --profile local exec -e RESTORE_DB=scanvista_restoretest backup sh /scripts/restore.sh /backups/daily/<file>.dump
#
# Real restore (replaces the live database):
#   docker compose --profile local stop app
#   docker compose --profile local exec -e FORCE=yes backup sh /scripts/restore.sh /backups/daily/<file>.dump
#   docker compose --profile local start app
set -eu
FILE=${1:?usage: restore.sh <backup.dump>}
LIVE=${PGDATABASE:-scanvista}
DB=${RESTORE_DB:-$LIVE}
[ -f "$FILE" ] || { echo "No such file: $FILE"; exit 1; }
if [ "$DB" = "$LIVE" ] && [ "${FORCE:-}" != "yes" ]; then
  echo "This REPLACES the live database '$DB' with $FILE."
  echo "Stop the app first, then run again with -e FORCE=yes (see the top of this script)."
  exit 2
fi
echo "Restoring $FILE into database '$DB' ..."
psql -v ON_ERROR_STOP=1 -d postgres -qAt -c "select pg_terminate_backend(pid) from pg_stat_activity where datname = '$DB' and pid <> pg_backend_pid()" >/dev/null
dropdb --if-exists "$DB"
createdb "$DB"
psql -v ON_ERROR_STOP=1 -d "$DB" -qAt -c "CREATE EXTENSION IF NOT EXISTS timescaledb" -c "SELECT timescaledb_pre_restore()" >/dev/null
pg_restore -d "$DB" --no-owner "$FILE" || echo "(pg_restore reported problems above - check them)"
psql -v ON_ERROR_STOP=1 -d "$DB" -qAt -c "SELECT timescaledb_post_restore()" >/dev/null
psql -d "$DB" -At -c "select 'readings: ' || count(*) || ', devices: ' || (select count(*) from devices) || ', users: ' || (select count(*) from \"user\") from readings"
echo "Restore finished into '$DB'."
