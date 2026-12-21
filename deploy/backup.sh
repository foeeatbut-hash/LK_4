#!/usr/bin/env bash
set -euo pipefail
[ -f /etc/veza/lk.env ] && { set -a; . /etc/veza/lk.env; set +a; }
DATE="$(date +%F)"
DOW="$(date +%u)"
BDIR="${BACKUP_DIR:-/var/backups/veza}"
DEST="$BDIR/daily/$DATE"
PREV_LINK="$BDIR/latest"
DBN="${POSTGRES_DB:-veza_lk}"
PGU="${POSTGRES_USER:-postgres}"
export PGPASSWORD="${POSTGRES_PASSWORD:-}"
mkdir -p "$DEST" "$BDIR/weekly"
pg_dump -h "${PGHOST:-127.0.0.1}" -p "${PGPORT:-5432}" -U "$PGU" -Fc -n lkout -n lkin -f "$DEST/db.dump" "$DBN"
LINK_OPT=()
[ -d "$PREV_LINK/lkin-data" ] && LINK_OPT=(--link-dest="$PREV_LINK/lkin-data")
rsync -a --delete "${LINK_OPT[@]}" "${LKIN_DATA_DIR:-/var/lib/veza/lkin}/" "$DEST/lkin-data/"
TMP_DB="veza_verify_${DATE//-/}"
dropdb -h "${PGHOST:-127.0.0.1}" -p "${PGPORT:-5432}" -U "$PGU" --if-exists "$TMP_DB"
createdb -h "${PGHOST:-127.0.0.1}" -p "${PGPORT:-5432}" -U "$PGU" "$TMP_DB"
pg_restore -h "${PGHOST:-127.0.0.1}" -p "${PGPORT:-5432}" -U "$PGU" -d "$TMP_DB" --no-owner "$DEST/db.dump"
dropdb -h "${PGHOST:-127.0.0.1}" -p "${PGPORT:-5432}" -U "$PGU" "$TMP_DB"
ln -sfn "$DEST" "$PREV_LINK"
[ "$DOW" = "7" ] && cp -al "$DEST" "$BDIR/weekly/$DATE"
find "$BDIR/daily"  -mindepth 1 -maxdepth 1 -type d -mtime +"${BACKUP_KEEP_DAILY:-14}"  -exec rm -rf {} +
find "$BDIR/weekly" -mindepth 1 -maxdepth 1 -type d -mtime +"$(( ${BACKUP_KEEP_WEEKLY:-8} * 7 ))" -exec rm -rf {} +
if [ -n "${BACKUP_REMOTE:-}" ]; then
  rsync -aH --delete "$BDIR/daily/"  "${BACKUP_REMOTE%/}/daily/"
  rsync -aH --delete "$BDIR/weekly/" "${BACKUP_REMOTE%/}/weekly/"
fi
