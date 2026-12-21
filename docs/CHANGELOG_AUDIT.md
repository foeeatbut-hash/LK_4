# LK (LKOUT + LKIN) — Аудит, история изменений и чек-лист для GitHub

> **Назначение документа:** единый контекст и журнал внедрений для следующей ИИ-сессии (и разработчиков), которая будет проверять изменения и заливать репозиторий **LK** на GitHub.
>
> **Дата обновления:** 2026-12-20 (ревизия `LK_4`, beta 2.1.0; ранее — 2026-12-09, Поставка G в `GF\PROG\LK_1`)
>
> **Область:** `GF\PROG\LK_1` (актуальная ревизия v2; `GF\PROG\LK` — архив v1) — `apps/lkout`, `apps/lkin`, `packages/core`, `packages/selection`

## 1. Карта состояния репозитория (`GF\PROG\LK_1` — актуальная ревизия v2)

* **`DATA/`** — базовый снимок монорепозитория (03.12.2026).

* **`LK-gemini-2026-12-04-A.zip` … `E.zip`** — накопительные поставки от 04.12.2026.

* **`LK-gemini-2026-12-09-F.zip`** — актуальная накопительная поставка (`A + B + C + D + E + F`, 84 файла), включает исправления безопасности, `taggingDocImpact.ts`, обновлённый `test-security.ts` и этот `CHANGELOG_AUDIT.md`.

* **`GF\PROG\LK_1/` (актуальная база v2)** — развёрнутый монорепозиторий (создан 04.12.2026 из базы + Поставки A–E, плюс восстановление `packages/selection/data` и `apps/lkout/src/data` задачей `030_fix_lk1_and_deploy_agent`). Все новые файлы Поставки G добавлены напрямую в папки `LK_1`, а полный оверлей `LK-gemini-2026-12-09-G.zip` (включая 6 изменённых существующих файлов) лежит в корне `GF\PROG\LK_1`. Папка `GF\PROG\LK` сохранена как первая версия (v1).

* **Граница коммита:** все правки разделяются по префиксам коммитов `LKOUT:`, `LKIN:`, `Общее:` (`docs/README.md`). Приложения `apps/lkout` и `apps/lkin` не импортируют код друг друга напрямую — общий код лежит только в `packages/core` (`@veza/core`) и `packages/selection` (`@veza/selection`).

### Ограничения, которые нельзя нарушить при заливке (из отчёта Поставки E)

1. `LKIN_TAGGING_REGISTRY_APPLY` должен оставаться **выключенным** до отдельной задачи интеграции с боевым реестром «Теги».

2. Не ломать и не перезаписывать без явной задачи: `apps/lkin/server/routes/tags.ts`, `apps/lkout/src/data/sp131Climate.ts` (до официальной сверки с СП 131.13330.2020), `deploy/`.

3. Не коммитить локальные секреты и живые данные: `data/state.json`, `data/staff.key`, `data/почта.txt`, `.env`, `C:\LK_Cache`.

4. Тестовые профили (`LKIN_TEST_PROFILES`, `LKOUT_TEST_PROFILES`) по умолчанию должны быть **выключены** на сервере (включаются только в `local/lk.ps1`).

## 2. Таблица истории изменений и внедрений (ОБЯЗАТЕЛЬНЫЙ ЖУРНАЛ)

> **Правило для каждой ИИ-сессии:** перед `git push` добавить новую строку в эту таблицу с датой, списком изменённых файлов, целью («Зачем») и корневой причиной («Почему»). Старые строки не удалять — только обновлять статус.

### 2.1. Уже внедрено (26.11.2026 — 09.12.2026)

| Дата / Этап | Что внедрено | Зачем (цель) | Почему (причина / риск) | Ключевые файлы | Статус | 
| ----- | ----- | ----- | ----- | ----- | ----- | 
| 26–27.11.2026 (База) | Вынесено общее ядро `@veza/core` (статусы, SLA, лимиты `designer`/`organization`, права, события, `stripInternal`, `freezeSettingsForRequest`) | Единые бизнес-правила для LKOUT и LKIN без расхождений | Дублирование логики на клиенте и двух серверах вело к несовпадению статусов и утечке внутренних полей | `packages/core/src/*`, `docs/shared/core.md` | Внедрено (74/74 pass) | 
| 27.11.2026 (База) | Создан пакет подбора `@veza/selection` (`osa-axial`, `air-valve`, `fire-valve`, `check-valve`, `hemah-heater`) и `resultHash` | Один код подбора в LKOUT и LKIN по реальным снимкам каталогов ВЕЗА | Прежние 22 модели были выдуманными; при смене каталога не отслеживалось устаревание (`stale`) | `packages/selection/*`, `docs/shared/selection.md` | Внедрено (25/25 pass) | 
| 30.11.2026 (Аудит LKOUT) | Физика: вода по Келлу/IAPWS, вязкость по Сазерленду, обмерзание рекуператора, выбор базиса расхода воздуха (`densityBasis`) | Свести тепловые и психрометрические расчёты к эталону ВЕЗА | Нагреватель и i-d расходились на 7 % (60,0 против 55,9 кВт); полином воды врал на 1,4 % при 120 °C | `apps/lkout/src/utils/hvacCalculations.ts`, `calcCore.ts`, `docs/lkout/audit.md` | Внедрено + проверено (55.97 кВт, IAPWS 998.2/983.2/965.3) | 
| 30.11.2026 (Аудит LKOUT) | Безопасность входа: `scrypt` с холостым хешем, SHA-256 хеш токена сессии (`sessionKey`), TTL 10 мин и 5 попыток для кодов, rate-limit 429, проверка `Origin`, связь сессий с cookie | Защитить внешний кабинет от перебора, user enumeration и кражи сессий | Коды не истекали, ответ «почта не найдена» раскрывал пользователей, смена пароля не закрывала чужие сессии | `apps/lkout/server/index.ts`, `server/authGuard.ts` | Внедрено + тесты | 
| 03–04.12.2026 (Аудит Заявок) | Закрыты 26/28 проблем цикла заявок: `DesignerRequestFlow`, защита серверных полей в `updateRequest`, проверка лимитов до записи, серверный SLA (`syncDueAt`), изоляция `rep-links`, пагинация событий | Сделать сквозной цикл «заявка → проверка → публикация → приёмка» безопасным и непротиворечивым | Браузер мог перезаписать `coreStatus`/`resultVersions`; просроченные заявки падали в конец очереди; любой сотрудник видел чужие ссылки | `apps/lkout/server/staff/*`, `RequestsSection.tsx`, `apps/lkin/src/screens/requests/*`, `docs/tasks/release/audit-requests.md` | Внедрено (26/28) | 
| 04.12.2026 (Поставки A–D) | PWA-установка для LKOUT и LKIN (`manifest.webmanifest`, `sw.js`, иконки, `PwaUpdateToast`), синхронизация мессенджера, отказ от тихой подстановки Москвы для неизвестного города | Установка как отдельное приложение; надёжный чат; честный климат для регионов | Неизвестный город молча получал климат Москвы (`SP131_CITIES[0]`) и искажал тепловые расчёты | `apps/*/public/*`, `apps/lkout/src/utils/projectData.ts`, `projectJsonImport.ts`, `deliveryD.test.ts` | Внедрено + тесты | 
| 04.12.2026 (Поставка E) | Тегирование LKIN: `extractOverlay`/`planBaseUpgrade` (3.1), резервы `CounterReserve` и `DELETE .../reserve/:id` (3.2), правило четырёх глаз `settings`/`submit`/`reject` (3.3), read-only `doc-impact` (3.4) | Управляемое наследование схем тегов, резервирование номеров, рецензирование версий и оценка влияния на документы | Обновление корпоративной схемы ломало проектные оверлеи; не было контроля конфликтов и влияния на выпущенные документы | `apps/lkin/prisma/schema*.prisma`, `src/tagging/engine/{scheme,counter}.ts`, `server/routes/taggingExtra.ts`, `server/taggingDocImpact.ts`, `scripts/test-tagging-engine.ts` | Внедрено (132 модели синхронны, без `REGISTRY_APPLY`) | 
| 09.12.2026 (Поставка F) | Изоляция `/api/staff/invite` на внутренний порт (`LKOUT_INTERNAL_PORT`) + права `0600` на `staff.key`; ужесточение `PWA_APP_CSP` в LKIN (убран `connect-src http: https:`, добавлены `base-uri 'self'`, `object-src 'none'`, `frame-ancestors 'self'`) + 2 новых теста в `test-security.ts`; умное логирование ошибок БД в `taggingDocImpact.ts` вместо молчаливого `catch {}` | Закрыть остаточные дыры периметра безопасности и перестать скрывать реальные ошибки БД при оценке влияния тегов | `/api/staff/invite` торчал на внешнем порту; широкий `connect-src` ослаблял защиту от утечки данных при XSS; пустой `catch` в `taggingDocImpact.ts` маскировал сбои БД под `docs: []` | `apps/lkout/server/index.ts`, `apps/lkin/server/security.ts`, `apps/lkin/scripts/test-security.ts`, `apps/lkin/server/taggingDocImpact.ts` | Внедрено + проверено (TS transform + runtime unit tests pass; требуется полный прогон на Node 22) | 
| 09.12.2026 (Поставка G) | Внесена дизайн-система Stitch (`docs/lkout/DESIGN.md`) и полный 13-экранный дизайн-стенд (`docs/lkout/design/index.html` — 9 экранов Stitch + 4 новых: сайт ВЕЗА `0a_portal`, вход `0b_login`, полноэкранный подраздел «Новая заявка» `7a_new_request`, виртуальный диск «Файлы / Мои файлы» `10_files`, обновлён чат `8_messages`); добавлены типы и модули в код LKOUT (`hvac.ts`, `workspaceLayout.ts`, `projectFiles.ts` + тест, `FilesSection.tsx`, `NewRequestComposer.tsx`) | Закрепить единый визуальный контракт Flux/VEZA, перевести составление заявки из тесной модалки в полноэкранный подраздел (3 режима: из систем / быстрая заявка файлом / вручную) и добавить виртуальный диск проекта + «Мои файлы» со всеми ревизиями | Модалка заявки перекрывала экран и не позволяла отправлять ХОВС/ТЗ файлом без заполнения таблиц помещений; файлы расчётов, бланков и чата не имели единого хранилища с историей ревизий | `docs/lkout/DESIGN.md`, `docs/lkout/design/**`, `apps/lkout/src/types/hvac.ts`, `apps/lkout/src/utils/workspaceLayout.ts`, `apps/lkout/src/utils/projectFiles.ts`, `apps/lkout/src/utils/projectFiles.test.ts`, `apps/lkout/src/components/sections/FilesSection.tsx`, `apps/lkout/src/components/sections/NewRequestComposer.tsx` | Внедрено в Поставку G (`LK-gemini-2026-12-09-G.zip`) + `projectFiles.test.ts` PASS (Node 22); требуется подключение `FilesSection` и `NewRequestComposer` в роутинг `VezaCabinetApp.tsx` / `RequestsSection.tsx` при сборке |
| 20.12.2026 (`LK_4`, beta 2.1.0) | Новая ревизия `LK_4` из `LK_3`: исправления по отчёту о проверке `LK_3` (права LKIN закрыты по умолчанию, Проводник, почта, оборудование, E3, каталог, теги); документооборот (история статуса, лист замечаний, архив ревизий, привязка документа к объекту, панель «Офис»); внутренний реестр тегов и переход тег ↔ позиция; статьи Помощника; подключение LKOUT к своей MySQL/MariaDB из окна входа; согласованный `package-lock.json` LKOUT; CRLF у запускающих файлов; «Как запустить.md» | Закрыть найденные проверкой ошибки и дать владельцу рабочую папку, которая запускается по `ЗАПУСК.cmd` | В `LK_3` были открытые на запись маршруты, устаревшие статьи, `npm ci` LKOUT падал (нет `mariadb` в замке), часть строк `local\*.ps1` была с окончаниями Linux | `apps/lkin/**`, `apps/lkout/**`, `local/*`, `VERSION_CHANGES.md`, `BUGS_AND_FIXES.md`, `Как запустить.md` | Внедрено; браузерные наборы `*-ui.ts` и шаг схемы MariaDB — у владельца |


### 2.2. План внедрений (что нужно сделать и контролировать дальше)

| Этап | Что внедряем | Зачем (цель) | Почему (причина / риск) | Целевые файлы | Статус | 
| ----- | ----- | ----- | ----- | ----- | ----- | 
| П1 (До пилота) | Перевести LKOUT с монолитного `MockDbState`/`state.json` на нормализованную схему PostgreSQL; хешировать коды подтверждения (`emailCodesByToken`/`resetCodesByEmail`); подключить боевой SMTP ВЕЗА | Безопасная многопользовательская запись и реальная доставка кодов/уведомлений | Полная перезапись снимка `PersistedSnapshot` создаёт гонки при параллельной работе; письма сейчас пишутся в `data/почта.txt` | `apps/lkout/server/storage/*`, `server/mail/*` | Запланировано | 
| П1 (До пилота) | Локализовать шрифты (убрать Google Fonts из HTML/CSP) и выставить HSTS в `deploy/nginx/` | Убрать внешние запросы в закрытой сети ВЕЗА и принудить HTTPS | Google Fonts недоступны без интернета | `apps/lkout/index.html`, `apps/lkin/index.html`, `deploy/nginx/*` | Запланировано | 
| П1 (До пилота) | Сверить `sp131Climate.ts` с СП 131.13330.2020; сделать UI ручного ввода города; унифицировать $c_p$ (`1.005` vs `1.006`); передать $t$ воздуха в UI «Аэродинамики»; скрыть/заменить `hemah-heater` | Исключить ошибки в проектных расчётах и выдачу оценочных «заглушек» за реальный подбор | Мурманск А не сверен; `hemah-heater` целиком оценочный (нет каталога нагревателей); в «Аэродинамике» всегда 20 °C | `apps/lkout/src/data/sp131Climate.ts`, `utils/hvacCalculations.ts`, `CalculationsSection.tsx`, `packages/selection/*` | Запланировано | 
| П1 (До пилота) | Встроить тему заявки Мессенджера в карточку заявки LKIN; добавить часовой пояс в профиль проектировщика; убрать костыль `onUpdateRequest` в `VezaCabinetApp.tsx` | Закрыть оставшиеся 2 открытых пункта аудита заявок (п. 25, 27) и п. 24 | Инженер вынужден переключаться в отдельный чат; часовой пояс берётся только из браузера; нет чистого рефетча после приёмки | `apps/lkin/src/screens/requests/RequestCard.tsx`, `apps/lkout/src/components/cabinet/VezaCabinetApp.tsx` | Запланировано | 
| П2 (Пилот) | Включить и протестировать `LKIN_TAGGING_REGISTRY_APPLY` (транзакционная запись + `TagAlias`); автоматизировать генерацию `schema.postgresql.prisma`; довести этапы LKIN 1.4 и 1.6 | Подключить тегирование к боевому реестру «Теги» и исключить рассинхронизацию двух схем по 132 модели | Ручное ведение двух Prisma-схем по \~2800 строк ведёт к поломке миграций | `apps/lkin/prisma/*`, `server/routes/tags.ts`, `apps/lkin/scripts/*` | Запланировано | 
| П2 (Пост-пилот) | Унифицировать тулинг (`lkout`: TS 7/Vite 8/ESM vs `lkin`: TS 5.8/Vite 6/CJS); декомпозировать God-files (`VezaCabinetApp` 2628, `CalculationsSection` 2391, `ProjectSettingsSection` 2061, `server/index.ts` 1382, `server.ts` 1295) | Ускорить CI, упростить ревью и снизить риск регрессий | Файлы по 2000+ строк и разные поколения компиляторов тормозят доработку | `apps/lkout/*`, `apps/lkin/*` | Запланировано |
| 2026-12-09 | **Перенос Поставок F+G в `GF\PROG\LK_1` (ревизия v2)** | Соблюсти правило проекта: новая ревизия в новой папке (`LK` = v1, `LK_1` = v2), без потери восстановленных в `LK_1` данных (`packages/selection/data`, `apps/lkout/src/data`). | Сверены даты и размеры всех 6 модифицированных файлов в `LK_1` — расхождений с базой Поставки E нет. 5 новых файлов (`DESIGN.md`, `projectFiles.ts`, `projectFiles.test.ts`, `FilesSection.tsx`, `NewRequestComposer.tsx`) и стенд макетов загружены напрямую в `LK_1`; оверлей `LK-gemini-2026-12-09-G.zip` и `CHANGELOG_AUDIT.md` размещены в корне `LK_1`. | `GF\PROG\LK_1/LK-gemini-2026-12-09-G.zip`, `GF\PROG\LK_1/CHANGELOG_AUDIT.md`, `docs/lkout/DESIGN.md`, `apps/lkout/src/utils/projectFiles*.ts`, `apps/lkout/src/components/sections/{FilesSection,NewRequestComposer}.tsx` | Перенесено в `LK_1`, конфликтов с существующими правками `LK_1` нет |

## 3. Ключевые инварианты для проверки другой ИИ-сессией

### Безопасность

* На профиле `LKOUT_INTERNAL_PORT > 0` маршруты `/api/service/*`, `/api/staff/*` (включая `/api/staff/invite` после Поставки F) на внешнем порту обязаны возвращать `404`.

* `data/staff.key` создаётся с правами `0600`; сессии в хранилище лежат под SHA-256 (`sessionKey`).

* В LKIN `PWA_APP_CSP` не содержит `connect-src http:`/`https:`, задаёт `object-src 'none'`, `base-uri 'self'`, `frame-ancestors 'self'`.

* Ни один ответ `/api/out/*` или `/api/rpc/*` не содержит внутренних полей (`veza_only`, цены, заметки, нагрузка, баллы, уверенность ИИ) и паролей/кодов.

* Папка `ВЕЗА (внутреннее)` в Проводнике LKIN недоступна проектировщику ни в листинге, ни по прямому ID/пути.

### Расчётная математика LKOUT

* Эталон ВЕЗА: нагрев $-19 \to +18\,^\circ\text{C}$ при $4500\,\text{м}^3/\text{ч}$ и `densityBasis: 'standard'` ($20\,^\circ\text{C}$) даёт $55.97\,\text{кВт}$ (проверено 09.12.2026).

* Свойства воды (`waterProperties`): $20\,^\circ\text{C} \to 998.2$, $60\,^\circ\text{C} \to 983.2$, $90\,^\circ\text{C} \to 965.3\,\text{кг/м}^3$ (проверено 09.12.2026).

* Неизвестный город получает `climate.source = 'не задан'`, а не Москву (`deliveryD.test.ts`).

### Модуль Тегирования LKIN (Поставки E + F)

* `apps/lkin/prisma/schema.prisma` и `apps/lkin/prisma/schema.postgresql.prisma` содержат идентичный набор из 132 моделей (проверено 09.12.2026).

* `getTagDocImpact` строго read-only; при `P2021` (отсутствие таблицы в тестовой БД) тихо возвращает `docs: []`, при прочих ошибках БД пишет предупреждение в `console.warn` (проверено 09.12.2026).

## 4. Обязательный чек-лист проверок перед `git push` (Node.js 22 LTS)

Перед публикацией на GitHub следующая ИИ-сессия на машине с полным репозиторием и Node.js 22 должна распаковать `LK-gemini-2026-12-09-G.zip` поверх `GF\PROG\LK_1` (не затрагивая `packages/selection/data`, `apps/lkout/src/data` и `deploy/`) и прогнать все команды с `EXIT=0`:

```
# 1. Общее ядро (ожидается 74/74 pass)
cd packages/core && npm test && npm run lint

# 2. Программы подбора (ожидается 25/25 pass)
cd ../../packages/selection && npm test && npm run lint

# 3. LKOUT (типы, сборка, все юнит- и серверные тесты)
cd ../../apps/lkout && npm run lint && npm run build && npm test

# 4. LKIN (генерация обеих Prisma-схем, типы, безопасность, тегирование, сборка, программы)
cd ../lkin && npm run generate:all && npm run lint \
  && npx tsx scripts/test-architecture.ts \
  && npx tsx scripts/test-security.ts \
  && npx tsx scripts/test-tagging-engine.ts \
  && npm run build && npm run check:programs

```

### Финальный контроль `git status` / `git diff`

* \[ \] В репозитории нет `node_modules/`, `dist/`, `data/state.json`, `data/staff.key`, `data/почта.txt`, `.env`.

* \[ \] Обе схемы Prisma (`schema.prisma` и `schema.postgresql.prisma`) синхронны (132 модели).

* \[ \] Все новые изменения занесены в таблицу раздела **2** этого файла (с колонками «Когда / Что / Зачем / Почему / Файлы / Статус»).

* \[ \] При сборке архива `scripts/check-archive.sh` проходит чисто.
