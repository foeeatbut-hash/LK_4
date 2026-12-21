#!/bin/sh
# Выбор конфигурации при запуске nginx: есть файлы сертификата — HTTPS
# (443 и 8443), нет — HTTP (80 и 8080). Править конфигурацию вручную не нужно.
set -e
T=/etc/nginx/lk-templates
# Стандартную конфигурацию образа заменяем пустой
echo "# заменено select-config.sh" > /etc/nginx/conf.d/default.conf
if [ -s /etc/nginx/certs/fullchain.pem ] && [ -s /etc/nginx/certs/privkey.pem ]; then
  echo "[lk] Сертификат найден: работаем по HTTPS (443 - LKIN, 8443 - кабинет)."
  cp "$T/https.conf.template" /etc/nginx/conf.d/lk.conf
else
  echo "[lk] Сертификата нет: работаем по HTTP (80 - LKIN, 8080 - кабинет). Для HTTPS положите fullchain.pem и privkey.pem в deploy/certs/."
  cp "$T/http.conf.template" /etc/nginx/conf.d/lk.conf
fi
