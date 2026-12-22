#!/usr/bin/env bash
set -euo pipefail
VER="${1:?Использование: ./update.sh <версия> [архив.tar.gz]}"
ARC="${2:-/opt/veza/releases/veza-${VER}.tar.gz}"
[ -f /etc/veza/lk.env ] && { set -a; . /etc/veza/lk.env; set +a; }
ROOT="${APP_ROOT:-/opt/veza}"
TARGET="$ROOT/releases/$VER"
PREV="$(readlink -f "$ROOT/current" 2>/dev/null || true)"
wait_health() {
  for _ in $(seq 1 30); do
    curl -sf "http://127.0.0.1:${LKOUT_INTERNAL_PORT:-3001}/api/service/health" >/dev/null \
      && curl -sf "http://127.0.0.1:${LKIN_PORT:-3100}/api/service/health" >/dev/null && return 0
    sleep 2
  done
  return 1
}
rollback() {
  echo "ОШИБКА: health не ответил за 60 с, откат на $PREV" >&2
  [ -n "$PREV" ] && ln -sfn "$PREV" "$ROOT/current"
  systemctl restart lkin lkout
  exit 1
}
if [ ! -d "$TARGET" ]; then
  [ -f "$ARC" ] || { echo "Нет архива $ARC" >&2; exit 1; }
  mkdir -p "$TARGET"
  tar -xzf "$ARC" -C "$TARGET"
fi
for f in apps/lkin/dist/server.cjs apps/lkin/node_modules apps/lkout/dist apps/lkout/node_modules; do
  [ -e "$TARGET/$f" ] || { echo "В $TARGET нет $f: архив не собран (deploy/README.md, «Собрать архив»)" >&2; exit 1; }
done
systemctl stop lkout lkin || true
ln -sfn "$TARGET" "$ROOT/current"
# Структуру базы PostgreSQL LKIN дополняет сам при запуске (server/schema-sync.ts)
systemctl start lkin lkout
wait_health || rollback
echo "Обновление до $VER завершено успешно."
