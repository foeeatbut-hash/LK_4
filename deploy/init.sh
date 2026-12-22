#!/usr/bin/env bash
# Первичная настройка: создаёт .env со случайными паролями, если его ещё нет.
# Существующий .env не трогается.
#   ./init.sh                    deploy/.env для Docker
#   ./init.sh /etc/veza/lk.env   файл настроек для установки без Docker
set -euo pipefail
cd "$(dirname "$0")"
TEMPLATE="env.example"
TARGET="${1:-.env}"

if [ -f "$TARGET" ]; then
  echo "$TARGET уже есть — не меняю. Чтобы начать заново, переименуйте его и запустите init.sh ещё раз."
  exit 0
fi
[ -f "$TEMPLATE" ] || { echo "Ошибка: не найден шаблон $TEMPLATE в $(pwd)." >&2; exit 1; }

# Случайная строка из шестнадцатеричных знаков: безопасна внутри адреса базы
random() {
  if command -v openssl >/dev/null 2>&1; then
    openssl rand -hex 24
  else
    head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n'
  fi
}

LKIN_PW="$(random)"
LKOUT_PW="$(random)"
umask 077
TMP="$TARGET.$$"
trap 'rm -f "$TMP"' EXIT
while IFS= read -r line || [ -n "$line" ]; do
  case "$line" in
    # Пароль роли базы и тот же пароль внутри адреса базы обязаны совпасть
    LKIN_PG_PASSWORD=СМЕНИТЬ)  line="LKIN_PG_PASSWORD=$LKIN_PW" ;;
    LKOUT_PG_PASSWORD=СМЕНИТЬ) line="LKOUT_PG_PASSWORD=$LKOUT_PW" ;;
    LKIN_DATABASE_URL=*)  line="${line//СМЕНИТЬ/$LKIN_PW}" ;;
    LKOUT_DATABASE_URL=*) line="${line//СМЕНИТЬ/$LKOUT_PW}" ;;
    *=СМЕНИТЬ) line="${line%%=*}=$(random)" ;;
  esac
  printf '%s\n' "$line"
done < "$TEMPLATE" > "$TMP"
if grep -nE '^[^#]*(СМЕНИТЬ|CHANGE_ME)' "$TMP" >&2; then
  echo "Ошибка: в этих строках остались незаполненные пароли, $TARGET не создан." >&2
  exit 1
fi
mv "$TMP" "$TARGET"
trap - EXIT
mkdir -p certs backups

echo "$TARGET создан из ${TEMPLATE} со случайными паролями (права: только владелец)."
echo "Проверьте в нём LK_PUBLIC_URL (адрес кабинета для писем и ссылок) и почту SMTP_*."
if [ "$TARGET" = ".env" ]; then
  echo "Затем: docker compose up -d --build"
fi
