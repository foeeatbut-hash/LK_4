# Репозиторий LK

Два продукта на общем сервере ВЕЗА:

| Папка | Что это | Кто работает |
|---|---|---|
| `apps/lkout` | **LKOUT** — кабинет проектировщика на `veza.ru/cabinet` | проектировщики |
| `apps/lkin` | **LKIN** — рабочее место сотрудников ВЕЗА (бывший Flux, в браузере) | сотрудники ВЕЗА |

Данные общие: что проектировщик делает в LKOUT, сотрудник видит и
обрабатывает в LKIN. Как связаны стороны — [shared/integration.md](shared/integration.md).

## Память проекта

Что решено, что сделано и что дальше: [memory/README.md](memory/README.md).
С неё начинает любая новая сессия и любой ИИ, вход через `AGENTS.md` в корне.
Разошлись планы ниже и память: верна память.

## Документы

| Файл | Что это |
|---|---|
| [lkout/plan.md](lkout/plan.md) | **План LKOUT** по шагам со статусом |
| [lkin/plan.md](lkin/plan.md) | **План LKIN** по шагам со статусом |
| [shared/integration.md](shared/integration.md) | Связь сторон: один сервер, кто чем владеет, общие статусы, события |
| [../local/README.md](../local/README.md) | **Запуск LKOUT и LKIN на своём компьютере** (Windows, ярлыки) |
| [test-profiles.md](test-profiles.md) | **Тестовые профили** для входа без приглашений: логины, пароли, как включить и выключить |
| [lkout/run-local.md](lkout/run-local.md) | Запуск LKOUT на своём компьютере |
| [lkout/messenger.md](lkout/messenger.md) | Мессенджер LKOUT: модель, правила синхронизации, состояния |
| [../deploy/README.md](../deploy/README.md) | Установка обоих серверов на сервере ВЕЗА (Docker, инструкция администратора) |
| [lkin/origin.md](lkin/origin.md) | Откуда взят код LKIN и что из Flux не перенесено |
| [lkout/decisions.md](lkout/decisions.md) | Решения: модель обслуживания, проверка подборов, вход, метрики |
| [lkout/tz/](lkout/tz/) | ТЗ кабинета проектировщика (1–3) |
| [VERSION_CHANGES.md](VERSION_CHANGES.md) | История изменений версии (LK_4 и унаследованное из LK_3) |
| [BUGS_AND_FIXES.md](BUGS_AND_FIXES.md) | Реестр найденных ошибок и исправлений версии |
| [CHANGELOG_AUDIT.md](CHANGELOG_AUDIT.md) | Аудит и журнал внедрений для следующих проверок |

Образец вида кабинета — `lkout/sample/veza-cabinet.html`.

## Как не путаться

| | LKIN | LKOUT | Общее |
|---|---|---|---|
| План | `docs/lkin/plan.md` | `docs/lkout/plan.md` | `docs/shared/` |
| Ветки | `lkin/…` | `lkout/…` | `shared/…` |
| Начало сообщения коммита | `LKIN:` | `LKOUT:` | `Общее:` |

Приложение не импортирует код другого приложения. Пути в планах — от
папки своего приложения.

**Приоритет документов при расхождении:**
1. решения владельца (`lkout/decisions.md`);
2. планы и `shared/integration.md`;
3. ТЗ;
4. образец.
