#!/bin/bash
# Роли и схемы LKIN и LKOUT в PostgreSQL. Повторный запуск безопасен: роль и схема
# создаются, если их нет, а пароль роли приводится к файлу настроек.
#   Docker: выполняется сам при создании базы (docker-entrypoint-initdb.d).
#   Без Docker: deploy/postgres/init-roles.sh (читает /etc/veza/lk.env), база уже создана.
set -eu
[ -f /etc/veza/lk.env ] && { set -a; . /etc/veza/lk.env; set +a; }
: "${LKIN_PG_PASSWORD:?Нет LKIN_PG_PASSWORD}" "${LKOUT_PG_PASSWORD:?Нет LKOUT_PG_PASSWORD}"
[ -n "${PGPASSWORD:-}" ] || export PGPASSWORD="${POSTGRES_PASSWORD:-}"
DB="${POSTGRES_DB:-veza_lk}"
role() { # имя, пароль, схема
  psql -v ON_ERROR_STOP=1 -q -U "${POSTGRES_USER:-postgres}" -d "$DB" -v r="$1" -v p="$2" -v s="$3" -v d="$DB" <<'SQL'
SELECT format('CREATE ROLE %I LOGIN', :'r') WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :'r') \gexec
ALTER ROLE :"r" LOGIN PASSWORD :'p';
GRANT CONNECT, CREATE ON DATABASE :"d" TO :"r";
CREATE SCHEMA IF NOT EXISTS :"s" AUTHORIZATION :"r";
SQL
}
role "${LKIN_PG_USER:-lkin_app}" "$LKIN_PG_PASSWORD" lkin
role "${LKOUT_PG_USER:-lkout_app}" "$LKOUT_PG_PASSWORD" lkout
echo "Роли и схемы lkin и lkout готовы."
