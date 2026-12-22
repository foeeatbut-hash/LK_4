#!/usr/bin/env bash
# Ежедневная копия: база (схемы lkin и lkout) и папки данных обоих приложений.
# Для установки без Docker; для Docker — backup-docker.sh.
set -euo pipefail
[ -f /etc/veza/lk.env ] && { set -a; . /etc/veza/lk.env; set +a; }
DATE="$(date +%F)"
DOW="$(date +%u)"
BDIR="${BACKUP_DIR:-/var/backups/veza}"
DEST="$BDIR/daily/$DATE"
PREV_LINK="$BDIR/latest"
DBN="${POSTGRES_DB:-veza_lk}"
export PGPASSWORD="${POSTGRES_PASSWORD:-}"
export PGOPTIONS="-c client_min_messages=warning"
PG=(-h "${PGHOST:-127.0.0.1}" -p "${PGPORT:-5432}" -U "${POSTGRES_USER:-postgres}")
umask 077
mkdir -p "$DEST" "$BDIR/weekly"

# Сколько таблиц в схеме: копия без таблиц LKIN — не копия, об этом надо узнать сегодня, а не при восстановлении
tables() { psql "${PG[@]}" -d "$1" -Atc "SELECT count(*) FROM pg_tables WHERE schemaname = '$2'"; }
for schema in lkin lkout; do
  if [ "$(tables "$DBN" "$schema")" = 0 ]; then
    echo "ОШИБКА: в схеме $schema базы $DBN нет таблиц, копия не сделана." >&2
    echo "Для lkin проверьте LKIN_DATABASE_URL (…?schema=lkin) и раздел «Данные LKIN в схеме public» в deploy/README.md." >&2
    exit 1
  fi
done
pg_dump "${PG[@]}" -Fc --strict-names -n lkout -n lkin -f "$DEST/db.dump.part" "$DBN"

copy_data() { # папка данных, имя в копии
  [ -d "$1" ] || { echo "ОШИБКА: нет папки данных $1" >&2; exit 1; }
  local link=()
  # Одинаковые файлы не копируются второй раз; копия за тот же день сама себе не образец
  if [ -d "$PREV_LINK/$2" ] && [ "$(readlink -f "$PREV_LINK")" != "$(readlink -f "$DEST")" ]; then link=(--link-dest="$(readlink -f "$PREV_LINK")/$2"); fi
  rsync -a --delete "${link[@]}" "$1/" "$DEST/$2/"
}
copy_data "${LKIN_DATA_DIR:-/var/lib/veza/lkin}" lkin-data
copy_data "${LK_DATA_DIR:-/var/lib/veza/lkout}" lkout-data

# Проверка: копия разворачивается во временную базу, и таблиц в ней столько же
TMP_DB="veza_verify_${DATE//-/}"
trap 'dropdb "${PG[@]}" --if-exists "$TMP_DB" >/dev/null 2>&1 || true' EXIT
dropdb "${PG[@]}" --if-exists "$TMP_DB"
createdb "${PG[@]}" "$TMP_DB"
pg_restore "${PG[@]}" -d "$TMP_DB" --exit-on-error --no-owner --no-privileges "$DEST/db.dump.part"
for schema in lkin lkout; do
  [ "$(tables "$TMP_DB" "$schema")" = "$(tables "$DBN" "$schema")" ] || { echo "ОШИБКА: в копии не все таблицы схемы $schema" >&2; exit 1; }
done
mv "$DEST/db.dump.part" "$DEST/db.dump"
ln -sfn "$DEST" "$PREV_LINK"

if [ "$DOW" = "7" ] && [ ! -d "$BDIR/weekly/$DATE" ]; then cp -al "$DEST" "$BDIR/weekly/$DATE"; fi
# Срок считается по дате в имени папки: rsync переносит на папку копии время исходной
prune() { # папка, сколько дней хранить
  local limit d name
  limit="$(date -d "-$2 days" +%F)"
  for d in "$1"/????-??-??; do
    [ -d "$d" ] || continue
    name="$(basename "$d")"
    if [[ "$name" < "$limit" && "$name" != "$DATE" ]]; then rm -rf "$d"; fi
  done
}
prune "$BDIR/daily" "${BACKUP_KEEP_DAILY:-14}"
prune "$BDIR/weekly" "$(( ${BACKUP_KEEP_WEEKLY:-8} * 7 ))"
if [ -n "${BACKUP_REMOTE:-}" ]; then
  rsync -aH --delete "$BDIR/daily/"  "${BACKUP_REMOTE%/}/daily/"
  rsync -aH --delete "$BDIR/weekly/" "${BACKUP_REMOTE%/}/weekly/"
fi
echo "Копия готова и проверена: $DEST"
