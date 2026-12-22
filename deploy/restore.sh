#!/usr/bin/env bash
# Восстановление из копии backup.sh. Нынешняя база перед заменой сохраняется в before-restore.
set -euo pipefail
DATE="${1:-}"
if ! [[ "$DATE" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}$ ]]; then echo "Использование: ./restore.sh <ГГГГ-ММ-ДД> [--yes]" >&2; exit 2; fi
[ -f /etc/veza/lk.env ] && { set -a; . /etc/veza/lk.env; set +a; }
BDIR="${BACKUP_DIR:-/var/backups/veza}"
SRC="$BDIR/daily/$DATE"
[ -d "$SRC" ] || SRC="$BDIR/weekly/$DATE"
[ -f "$SRC/db.dump" ] || { echo "Копия за $DATE не найдена" >&2; exit 1; }
export PGPASSWORD="${POSTGRES_PASSWORD:-}"
export PGOPTIONS="-c client_min_messages=warning"
PG=(-h "${PGHOST:-127.0.0.1}" -p "${PGPORT:-5432}" -U "${POSTGRES_USER:-postgres}")
DBN="${POSTGRES_DB:-veza_lk}"
# Старые копии были без таблиц LKIN: такой копией нынешние данные не заменяем
CONTENT="$(pg_restore -l "$SRC/db.dump")"
grep -q ' TABLE lkin User ' <<< "$CONTENT" || { echo "ОШИБКА: в копии за $DATE нет таблиц LKIN. База не изменена." >&2; exit 1; }
if [ "${2:-}" != "--yes" ]; then
  read -r -p "База $DBN и файлы будут заменены копией за $DATE. Введите «да»: " answer
  [ "$answer" = "да" ] || { echo "Отменено."; exit 1; }
fi
systemctl stop lkout lkin || true
SAFE="$BDIR/before-restore/$(date +%F_%H%M%S)"
umask 077
mkdir -p "$SAFE"
pg_dump "${PG[@]}" -Fc -f "$SAFE/db.dump" "$DBN"
echo "Нынешняя база сохранена: $SAFE/db.dump"
# Владельцы таблиц (роли lkin_app и lkout_app) восстанавливаются вместе с таблицами: без них приложения не прочтут данные
{ echo 'DROP SCHEMA IF EXISTS lkin CASCADE; DROP SCHEMA IF EXISTS lkout CASCADE;'; pg_restore -f - "$SRC/db.dump"; } \
  | psql "${PG[@]}" -d "$DBN" -q -v ON_ERROR_STOP=1 --single-transaction >/dev/null
replace_data() { # папка в копии, папка данных
  [ -d "$SRC/$1" ] || { echo "В копии нет $1, папка $2 не тронута."; return 0; }
  mkdir -p "$2" "$SAFE/$1"
  # Заменяемые и удаляемые файлы остаются в before-restore
  rsync -a --delete --backup --backup-dir="$SAFE/$1" "$SRC/$1/" "$2/"
}
replace_data lkin-data "${LKIN_DATA_DIR:-/var/lib/veza/lkin}"
replace_data lkout-data "${LK_DATA_DIR:-/var/lib/veza/lkout}"
systemctl start lkin lkout
echo "Восстановление завершено."
