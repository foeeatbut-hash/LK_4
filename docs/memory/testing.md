---
title: Проверочный стенд и ловушки проверок
read_when: запускаете LK_4 в облаке или на Linux, гоняете проверки
root: apps/lkin
code:
  - e2e/**
  - scripts/**
  - .github/workflows/archive.yml
  - apps/lkin/scripts/run-checks.ts
updated: 2026-12-28
---

# Проверочный стенд и ловушки проверок

## Как поднять на Linux

Проверено в облаке на Node 22. Только временная база, никогда не общая.

1. Работайте в копии: `cp -r LK_4 /tmp/lk`.
2. `npm ci` в `packages/core`, `packages/selection`, `apps/lkin`, `apps/lkout`.
3. LK-in: `npm run build --ignore-scripts` (без редакторов Офиса). LK-out: `npm run build`.
4. MariaDB из apt. Запускайте со своими `--socket`, `--port` и `--pid-file`: с путём по умолчанию она не стартует.
5. В пустую базу `Flux` загрузите `deploy/mariadb/lk4-new.sql`. Дальше LK-in дополнит её сам.
6. LK-in: `LKIN_DB=mysql`, `DATABASE_URL`, `PORT=3100`, `LKIN_DATA_DIR`, `FLUX_LISTEN_HOST=127.0.0.1`, `SERVICE_KEYS_FILE`, `LKOUT_URL`, `LKIN_TEST_PROFILES=1`, затем `npm start`.
7. LK-out вторым: `PORT=3000`, `LK_DATA_DIR`, `LK_HOST=127.0.0.1`, `LK_PUBLIC_URL`, `LKIN_URL`, тот же `SERVICE_KEYS_FILE`, `LKOUT_TEST_PROFILES=1`.

Тестовые входы: `docs/test-profiles.md`.

## Отдельный запуск LK-in в облаке

На Linux с Node 24 проверен отдельный запуск из `apps/lkin` после сборки. Для временной SQLite задайте `LKIN_DB=sqlite`, пустой каталог `LKIN_DATA_DIR`, `FLUX_LISTEN_HOST=127.0.0.1`, `PORT=3500` и запустите `npm start`. Убедитесь, что `/api/health` возвращает `ok: true` и `dialect: sqlite`. Без LK-out недоступен обмен заявками.

## Какие проверки запускать

- Своей части: `npx tsx scripts/test-<имя>.ts`. Типы: `npx tsc --noEmit`.
- Все сразу: `npm run check`. Часть наборов падает и без ваших правок: им нужны собранные редакторы, PostgreSQL или поднятый сервер. Сравните с чистой `lk-5`, прежде чем искать причину у себя.
- Память: `node scripts/memory.mjs check` из корня.

## Ловушки

- `npm ci --ignore-scripts` убирает собранный `better-sqlite3`. Перед проверками на SQLite: `npm rebuild better-sqlite3`.
- `npm run build` меняет `prisma-clients`, проверки экрана меняют снимки в `verification-shots`. Не коммитьте это.
- После смены ветки перезапустите Vite, иначе проверяется старый код.
- Чтобы открыть каждую программу, загружайте адрес заново (`?x=случайное#/раздел`): смена одной решётки ничего не открывает.
- `test-verification-coverage` падает и на чистой `lk-5`: у «Бланков», «Заявок» и «Подбора» нет паспортов.
- `test-mysql-schema` может упасть на облачной MariaDB из-за прав временного пользователя.

## Не проверено

- Запуск `ЗАПУСК.cmd` в облаке не проверить, только на Windows.
- Проверки LK-out в GitHub не запускаются.
