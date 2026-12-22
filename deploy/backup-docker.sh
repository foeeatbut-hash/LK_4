#!/usr/bin/env bash
# Копия установки в Docker: база (схемы lkin и lkout) и тома данных обоих приложений.
#   ./backup-docker.sh            в deploy/backups/ГГГГ-ММ-ДД_ЧЧММСС
# Восстановление описано в README.md. Старые копии сценарий не удаляет.
set -euo pipefail
cd "$(dirname "$0")"
DEST="backups/$(date +%F_%H%M%S)"
umask 077
mkdir -p "$DEST"
in_pg() { docker compose exec -T postgres sh -c "$1"; }
for schema in lkin lkout; do
  n="$(in_pg "psql -U \"\$POSTGRES_USER\" -d \"\$POSTGRES_DB\" -Atc \"SELECT count(*) FROM pg_tables WHERE schemaname = '$schema'\"")"
  [ "$n" != 0 ] || { echo "ОШИБКА: в схеме $schema нет таблиц, копия не сделана." >&2; exit 1; }
done
in_pg 'pg_dump -U "$POSTGRES_USER" -Fc --strict-names -n lkin -n lkout "$POSTGRES_DB"' > "$DEST/db.dump.part"
in_pg 'cat > /tmp/check.dump && pg_restore -l /tmp/check.dump; rm -f /tmp/check.dump' < "$DEST/db.dump.part" > "$DEST/content.txt"
grep -q ' TABLE lkin User ' "$DEST/content.txt" || { echo "ОШИБКА: в копии нет таблиц LKIN" >&2; exit 1; }
mv "$DEST/db.dump.part" "$DEST/db.dump"
for app in lkin lkout; do
  # Код 1 у tar: файл изменился во время чтения (журналы работающего сервера), копия при этом цела
  docker compose exec -T "$app" tar -C /data -czf - . > "$DEST/$app-data.tar.gz" || [ $? -eq 1 ]
  tar -tzf "$DEST/$app-data.tar.gz" >/dev/null
done
echo "Копия готова: deploy/$DEST"
