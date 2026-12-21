# Сервер компании: PostgreSQL

LKIN — веб-программа: один сервер, сотрудники открывают его адрес в браузере.
Для пробного запуска хватает SQLite в папке данных; для сервера компании —
PostgreSQL.

```bash
LKIN_DB=postgres \
DATABASE_URL='postgresql://lkin:ПАРОЛЬ@db.example.local:5432/lkin' \
LKIN_DATA_DIR=/var/lib/lkin \
PORT=3000 npm start
```

- Таблицы сервер создаёт и достраивает сам по `prisma/schema.postgresql.prisma`
  при старте; готовый скрипт для ручного развёртывания —
  `db-setup/flux-postgres-init.sql`, порядок — `db-setup/УСТАНОВКА-POSTGRESQL.md`.
- Папка данных нужна и при PostgreSQL: там файлы, вложения чата и почты, ключ
  паролей почты, секрет сессий и журналы. Копируйте её вместе с базой.
- База выбирается только переменными окружения и во время работы не
  переключается. MariaDB/MySQL в LKIN не поддерживается.
