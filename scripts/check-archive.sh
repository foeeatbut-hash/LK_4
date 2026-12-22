#!/usr/bin/env bash
# Проверка «скачал ZIP с GitHub и запустил»: берёт из git только отслеженные файлы
# (как «Code → Download ZIP»), кладёт их в пустую папку без .git и повторяет шаги
# первого запуска: npm ci, prisma generate, проверка типов, сборка, запуск серверов.
#
#   scripts/check-archive.sh            полная проверка (несколько минут, нужен интернет для npm)
#   KEEP=1 scripts/check-archive.sh     не удалять временную папку
#   REF=<ветка|коммит> ...              проверить не HEAD
#   SKIP_TYPES=1 ...                    пропустить tsc (быстрее)
#
# В архив попадает только то, что закоммичено: незакоммиченные правки не проверяются.
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
REF="${REF:-HEAD}"
PORT_OUT="${PORT_OUT:-3400}"
PORT_IN="${PORT_IN:-3500}"
# Путь с пробелом и кириллицей — как у человека, распаковавшего архив в «Мои документы».
WORK="$(mktemp -d)"
SRC="$WORK/Проверка архива/LK код"
PIDS=()

log() { printf '\n== %s\n' "$*"; }
fail() { printf '\nОШИБКА: %s\n' "$*" >&2; exit 1; }
cleanup() {
  # каждый сервер запущен в своей группе процессов (setsid): гасим группу целиком, с npm и node
  for p in "${PIDS[@]:-}"; do
    if [ -n "$p" ]; then kill -- "-$p" 2>/dev/null || kill "$p" 2>/dev/null || true; fi
  done
  sleep 1
  if [ -z "${KEEP:-}" ]; then rm -rf "$WORK" 2>/dev/null || { sleep 2; rm -rf "$WORK" 2>/dev/null || true; }; else echo "Папка проверки сохранена: $WORK"; fi
}
trap cleanup EXIT

command -v node >/dev/null || fail "не найден node (нужен Node.js 22)"
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
[ "$NODE_MAJOR" -ge 22 ] || fail "нужен Node.js 22 или новее, найден $(node -v)"

log "1. Архив $REF без .git -> $SRC"
mkdir -p "$SRC"
git -C "$REPO" archive --format=tar "$REF" | tar -x -C "$SRC"
[ ! -e "$SRC/.git" ] || fail "в архиве есть .git"
for f in ЗАПУСК.cmd СТОП.cmd README.md local/lk.ps1 packages/selection/data; do
  [ -e "$SRC/$f" ] || fail "в архиве нет $f"
done

log "2. Окончания строк и кодировка запускающих файлов"
for f in "$SRC"/*.cmd "$SRC"/local/*.cmd "$SRC"/local/*.ps1 "$SRC"/apps/lkout/*.cmd; do
  [ -e "$f" ] || continue
  total=$(grep -c '' "$f" || true)
  crlf=$(grep -c $'\r$' "$f" || true)
  [ "$total" = "$crlf" ] || fail "$f: не все строки с CRLF ($crlf из $total) — cmd/PowerShell на Windows могут сломаться"
done
for f in "$SRC"/local/*.ps1; do
  head -c3 "$f" | od -An -tx1 | grep -q 'ef bb bf' || fail "$f: нет UTF-8 BOM, PowerShell 5.1 прочтёт кириллицу неверно"
done

for d in packages/core packages/selection apps/lkout apps/lkin; do
  log "npm ci: $d"
  (cd "$SRC/$d" && npm ci --no-audit --no-fund --loglevel=error)
done

log "3. Сборка (prisma generate входит в сборку LKIN)"
(cd "$SRC/apps/lkout" && npm run build)
(cd "$SRC/apps/lkin" && npm run build)
# Свежая установка: клиенты Prisma должны существовать (их создаёт npm run generate:all, он входит в сборку)
for c in client-sqlite client-pg; do
  [ -f "$SRC/apps/lkin/prisma-clients/$c/index.js" ] || fail "LKIN: после сборки нет prisma-clients/$c (generate:all не отработал)"
done
[ -f "$SRC/apps/lkin/dist/server.cjs" ] || fail "LKIN: нет dist/server.cjs после сборки"
[ -d "$SRC/apps/lkout/dist" ] || fail "LKOUT: нет dist после сборки"

log "4. Проверка типов (после сборки: клиенты prisma создаёт она)"
if [ -z "${SKIP_TYPES:-}" ]; then
  for d in packages/core packages/selection apps/lkout apps/lkin; do
    echo "tsc: $d"
    # LKIN нужно около 2,6 ГБ, а предел Node по умолчанию на машинах с 8 ГБ памяти — 2 ГБ
    (cd "$SRC/$d" && NODE_OPTIONS="--max-old-space-size=4096" npx tsc --noEmit)
  done
else
  echo "пропущено (SKIP_TYPES)"
fi

wait_http() { # url, ожидаемые коды (через |), секунды, имя
  local url="$1" ok="$2" max="$3" name="$4" code=000 i
  for ((i = 0; i < max; i++)); do
    code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 3 "$url" || true)"
    if [[ "|$ok|" == *"|$code|"* ]]; then echo "$name: $url -> $code"; return 0; fi
    sleep 1
  done
  echo "--- журнал $name ---"; tail -n 40 "$WORK/$name.log" || true
  fail "$name не ответил на $url (последний код $code)"
}

log "5. Запуск серверов (как local/lk.ps1: без NODE_ENV=production)"
unset NODE_ENV
for port in "$PORT_OUT" "$PORT_IN"; do
  if curl -s -o /dev/null --max-time 2 "http://127.0.0.1:$port/"; then fail "порт $port уже занят — задайте другие PORT_OUT / PORT_IN"; fi
done
DATA="$WORK/data"; mkdir -p "$DATA/lkout" "$DATA/lkin"
export SERVICE_KEYS_FILE="$DATA/service-keys.json"
export SRC DATA WORK PORT_IN PORT_OUT
setsid bash -c '
  cd "$SRC/apps/lkin"
  PORT="$PORT_IN" LKIN_TEST_PROFILES=1 LKIN_DATA_DIR="$DATA/lkin" LKIN_DB=sqlite FLUX_LISTEN_HOST=127.0.0.1 \
    LKOUT_URL="http://127.0.0.1:$PORT_OUT" exec npm start >"$WORK/lkin.log" 2>&1
' &
PIDS+=($!)
setsid bash -c '
  cd "$SRC/apps/lkout"
  PORT="$PORT_OUT" LKOUT_TEST_PROFILES=1 LK_DATA_DIR="$DATA/lkout" LK_HOST=127.0.0.1 LK_PUBLIC_URL="http://localhost:$PORT_OUT" \
    APP_URL="http://localhost:$PORT_OUT" LKIN_URL="http://127.0.0.1:$PORT_IN" exec npm start >"$WORK/lkout.log" 2>&1
' &
PIDS+=($!)

wait_http "http://127.0.0.1:$PORT_IN/api/health" 200 240 lkin
curl -s "http://127.0.0.1:$PORT_IN/api/health" | grep -q '"dialect"' || fail "LKIN: /api/health без dialect"
wait_http "http://127.0.0.1:$PORT_IN/" 200 10 lkin
wait_http "http://127.0.0.1:$PORT_OUT/" 200 240 lkout
wait_http "http://127.0.0.1:$PORT_OUT/api/local-check" 404 10 lkout

log "ГОТОВО: архив $REF собирается и запускается без .git"
