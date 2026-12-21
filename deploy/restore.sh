#!/usr/bin/env bash
set -euo pipefail
DATE="${1:?Использование: ./restore.sh <YYYY-MM-DD> [--yes]}"
[ -f /etc/veza/lk.env ] && { set -a; . /etc/veza/lk.env; set +a; }
BDIR="${BACKUP_DIR:-/var/backups/veza}"
SRC="$BDIR/daily/$DATE"
[ -d "$SRC" ] || SRC="$BDIR/weekly/$DATE"
[ -f "$SRC/db.dump" ] || { echo "Копия за $DATE не найдена" >&2; exit 1; }
export PGPASSWORD="${POSTGRES_PASSWORD:-}"
PGARGS=(-h "${PGHOST:-127.0.0.1}" -p "${PGPORT:-5432}" -U "${POSTGRES_USER:-postgres}")
DBN="${POSTGRES_DB:-veza_lk}"
systemctl stop lkout lkin || true
psql "${PGARGS[@]}" -d "$DBN" -c "DROP SCHEMA IF EXISTS lkout, lkin CASCADE;"
pg_restore "${PGARGS[@]}" -d "$DBN" --no-owner "$SRC/db.dump"
rsync -a --delete "$SRC/lkin-data/" "${LKIN_DATA_DIR:-/var/lib/veza/lkin}/"
systemctl start lkin lkout
echo "Восстановление завершено."
