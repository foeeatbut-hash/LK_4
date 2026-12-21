#!/usr/bin/env bash
# Первичная настройка: создаёт .env со случайными паролями, если его ещё нет.
# Существующий .env не трогается.
set -euo pipefail
cd "$(dirname "$0")"

if [ -f .env ]; then
  echo ".env уже есть — не меняю. Чтобы начать заново, переименуйте его и запустите init.sh ещё раз."
  exit 0
fi

if [ -f .env.example ]; then
  TEMPLATE=".env.example"
elif [ -f env.example ]; then
  TEMPLATE="env.example"
else
  echo "Ошибка: не найден шаблон .env.example (или env.example) в $(pwd)." >&2
  exit 1
fi

# Случайная строка из шестнадцатеричных знаков: безопасна внутри адреса базы
random() {
  if command -v openssl >/dev/null 2>&1; then
    openssl rand -hex 24
  else
    head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n'
  fi
}

# Каждое «СМЕНИТЬ» (включая :СМЕНИТЬ@ в DSN баз данных) получает своё значение
: > .env
while IFS= read -r line || [ -n "$line" ]; do
  case "$line" in
    *=СМЕНИТЬ)
      printf '%s=%s\n' "${line%%=*}" "$(random)" >> .env
      ;;
    DATABASE_URL=*:СМЕНИТЬ@*|LKOUT_DATABASE_URL=*:СМЕНИТЬ@*|LKIN_DATABASE_URL=*:СМЕНИТЬ@*)
      printf '%s\n' "${line//:СМЕНИТЬ@/:$(random)@}" >> .env
      ;;
    *)
      printf '%s\n' "$line" >> .env
      ;;
  esac
done < "$TEMPLATE"
chmod 600 .env
mkdir -p certs backups

echo ".env создан из ${TEMPLATE} со случайными паролями (права: только владелец)."
echo "Проверьте в нём LKOUT_PUBLIC_URL (адрес кабинета) и порты, затем:"
echo "  docker compose up -d --build"
