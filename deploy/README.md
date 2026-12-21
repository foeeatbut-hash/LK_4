# Выкладка и эксплуатация LKOUT и LKIN

1. Создать пользователей ОС `lkout` и `lkin` без оболочки, базу PostgreSQL `veza_lk` и роли для схем `lkout`/`lkin`, заполнить `/etc/veza/lk.env` по `deploy/env.example`.
2. Установить сертификаты в `/etc/nginx/certs/` и подключить `deploy/nginx/lk.conf` (снаружи `/api/staff` и `/api/service` возвращают 404).
3. Установить unit-файлы `deploy/systemd/*.{service,timer}`, включить `lkin`, `lkout`, `lk-backup.timer`, проверить через `deploy/check.sh`.
4. Обновление: `deploy/update.sh <версия>` (автооткат при отсутствии health за 60 с). Резервные копии: `deploy/backup.sh` (02:30 МСК, 14д/8нед, проверка во временной БД) и `deploy/restore.sh <дата>`.
5. Тестовые профили (`LKOUT_TEST_PROFILES`, `LKIN_TEST_PROFILES`) на сервере выключены: `=0` в `deploy/env.example`, unit-файлах и Dockerfile. Включать только на тестовом стенде, см. `docs/test-profiles.md`.
