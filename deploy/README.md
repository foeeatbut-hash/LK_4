# Выкладка и эксплуатация LKOUT и LKIN на сервере

Два способа: Docker (проще) или службы systemd. База в обоих случаях PostgreSQL: роль `lkin_app` со схемой `lkin`, роль `lkout_app` со схемой `lkout`. Общая база MySQL/MariaDB и запуск на своём компьютере описаны в «Как запустить.md».

## Docker

Нужны Docker с Compose и доступ в интернет на время сборки.

1. `cd deploy && ./init.sh` создаёт `.env` со случайными паролями. Впишите в нём `LK_PUBLIC_URL` (адрес кабинета для писем и ссылок, например `http://СЕРВЕР:8080`) и, если нужна почта, `SMTP_*`.
2. Для HTTPS положите в `deploy/certs/` файлы `fullchain.pem` и `privkey.pem`. Без них всё работает по HTTP: только для внутренней сети.
3. `docker compose up -d --build`
4. LKIN: порт 80 (с сертификатом 443). Кабинет: 8080 (с сертификатом 8443). Другие порты задают `HTTP_PORT`, `HTTPS_PORT`, `CABINET_HTTP_PORT`, `CABINET_HTTPS_PORT` в `.env`.
5. Код для создания владельца LKIN: `docker compose exec lkin cat /data/owner-setup-code.txt`

Добавили или сменили сертификат: `docker compose restart nginx`. Обновление: сначала копия, затем новые исходники и снова `docker compose up -d --build`. Пароли ролей базы записываются при первом создании тома: после смены пароля в `.env` выполните `docker compose up -d` и `docker compose exec postgres bash /docker-entrypoint-initdb.d/10-init-roles.sh`.

Копия: `./backup-docker.sh` (папка `deploy/backups`, поставьте в cron и переносите на другой диск). Восстановление: `./restore-docker.sh backups/<папка копии>`.

## Службы systemd

1. Пользователи ОС `lkout` и `lkin` без оболочки; папки `/var/lib/veza/lkin` и `/var/lib/veza/lkout`, каждая принадлежит своему пользователю; Node.js 22, PostgreSQL 16+, nginx, rsync.
2. `deploy/init.sh /etc/veza/lk.env` создаёт файл настроек. Проверьте адрес кабинета, почту и `POSTGRES_PASSWORD` (пароль роли `postgres` на вашем сервере).
3. `createdb -U postgres veza_lk`, затем `deploy/postgres/init-roles.sh`: роли, пароли и схемы.
4. Собрать архив: в копии исходников `npm ci` в `packages/core`, `packages/selection`, `apps/lkin`, `apps/lkout`, затем `npm run build` в обоих приложениях (для кабинета по адресу `/cabinet`: `LKOUT_BASE_PATH=/cabinet/ npm run build`). Готовую папку упаковать: `tar -czf veza-<версия>.tar.gz .` и положить в `/opt/veza/releases/`.
5. Unit-файлы `deploy/systemd/*.{service,timer}` в `/etc/systemd/system/`, `systemctl enable lkin lkout lk-backup.timer`.
6. Сертификаты в `/etc/nginx/certs/`, `deploy/nginx/lk.conf` в `/etc/nginx/conf.d/` (имена серверов замените своими). Снаружи `/api/staff` и `/api/service` отвечают 404.
7. `deploy/update.sh <версия>` ставит версию и откатывается, если приложения не ответили за 60 секунд. Проверка: `deploy/check.sh`.

Копия каждую ночь в 02:30 МСК: `deploy/backup.sh` (14 дневных и 8 недельных, проверяется восстановлением во временную базу). Восстановление: `deploy/restore.sh <ГГГГ-ММ-ДД>`; нынешние база и файлы перед заменой сохраняются в `before-restore`.

## Данные LKIN в схеме public

Прежняя версия не читала `?schema=lkin` в адресе базы: её таблицы лежат в `public`, а ночная копия была без данных LKIN. Новая версия в таком случае не запускается на пустой схеме, а пишет об этом в журнал. Что сделать:

1. остановить LKIN и сделать полную копию: `pg_dump -U postgres -Fc -f before.dump veza_lk`;
2. `psql -U postgres -d veza_lk -v ON_ERROR_STOP=1 -f deploy/postgres/public-to-lkin.sql`;
3. запустить LKIN и сразу сделать новую копию `deploy/backup.sh`.

## Тестовые профили

`LKOUT_TEST_PROFILES` и `LKIN_TEST_PROFILES` на сервере выключены: `=0` в `deploy/env.example`, unit-файлах и Dockerfile. Включать только на тестовом стенде, см. `docs/test-profiles.md`.
