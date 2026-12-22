#!/usr/bin/env bash
# Восстановление установки в Docker из копии backup-docker.sh.
#   ./restore-docker.sh backups/ГГГГ-ММ-ДД_ЧЧММСС [--yes]
# Нынешнее состояние перед заменой само сохраняется новой копией. Файлы, которых нет в копии, остаются на месте.
set -euo pipefail
cd "$(dirname "$0")"
SRC="${1:-}"
[ -n "$SRC" ] && [ -f "$SRC/db.dump" ] || { echo "Использование: ./restore-docker.sh backups/<папка копии> [--yes]" >&2; exit 2; }
if [ "${2:-}" != "--yes" ]; then
  read -r -p "База и файлы будут заменены копией $SRC. Введите «да»: " answer
  [ "$answer" = "да" ] || { echo "Отменено."; exit 1; }
fi
docker compose up -d --wait postgres
docker compose cp "$SRC/db.dump" postgres:/tmp/restore.dump
docker compose exec -T postgres sh -c 'pg_restore -l /tmp/restore.dump | grep -q " TABLE lkin User "' || { echo "ОШИБКА: в копии нет таблиц LKIN. База не изменена." >&2; exit 1; }
./backup-docker.sh
docker compose stop lkin lkout
docker compose exec -T postgres bash -c 'set -eo pipefail
  { echo "SET client_min_messages = warning; DROP SCHEMA IF EXISTS lkin CASCADE; DROP SCHEMA IF EXISTS lkout CASCADE;"; pg_restore -f - /tmp/restore.dump; } \
    | psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -q -v ON_ERROR_STOP=1 --single-transaction >/dev/null
  rm -f /tmp/restore.dump'
for app in lkin lkout; do
  [ ! -f "$SRC/$app-data.tar.gz" ] || docker compose run --rm --no-deps -T --entrypoint tar "$app" -C /data -xzf - < "$SRC/$app-data.tar.gz"
done
docker compose up -d
echo "Восстановление завершено."
