#!/usr/bin/env bash
set -euo pipefail
[ -f /etc/veza/lk.env ] && { set -a; . /etc/veza/lk.env; set +a; }
EXT_URL="${LK_PUBLIC_URL:-https://veza.ru/cabinet}"
LKOUT_EXT="http://127.0.0.1:${LKOUT_PORT:-3000}"
LKOUT_INT="http://127.0.0.1:${LKOUT_INTERNAL_PORT:-3001}"
LKIN_INT="http://127.0.0.1:${LKIN_PORT:-3100}"
CURL_OPTS="${CHECK_CURL_OPTS:--sk}"
FAIL=0
check_code() {
  local label="$1" url="$2" want="$3" got
  got="$(curl $CURL_OPTS -o /dev/null -w '%{http_code}' "$url" || echo 000)"
  if [ "$got" = "$want" ]; then echo "OK   $label ($got)"; else echo "FAIL $label: ожидалось $want, получено $got" >&2; FAIL=1; fi
}
check_code "LKOUT internal health" "$LKOUT_INT/api/service/health" 200
check_code "LKIN health"           "$LKIN_INT/api/service/health"  200
check_code "LKOUT :3000 /api/staff 404"   "$LKOUT_EXT/api/staff/queue"    404
check_code "External /api/staff 404"      "$EXT_URL/api/staff/queue"      404
check_code "External /api/service 404"    "$EXT_URL/api/service/health"   404
check_code "Cabinet entry"                "$EXT_URL/"                     200
exit "$FAIL"
