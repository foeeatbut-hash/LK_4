---
title: LK-in: «Проекты»
read_when: берёте данные проекта в свою программу или меняете карточку и параметры
root: apps/lkin
code:
  - apps/lkin/shared/projectCard.ts
  - apps/lkin/server/projectCard.ts
  - apps/lkin/server/routes/projectCard.ts
  - apps/lkin/server/routes/projects.ts
  - apps/lkin/src/components/projects/**
  - apps/lkin/src/screens/ProjectsManagement.tsx
  - apps/lkin/server/routes/members.ts
updated: 2026-12-28
---

# LK-in: «Проекты»

## Сейчас

Карточка проекта, параметры и выбор проекта справа внизу работают в `lk-5` и `main`.

## Решил владелец

- 25.12.2026: проект выбирается справа внизу, его данные питают остальные программы.
- 25.12.2026: администратор задаёт, какие параметры есть у проекта: название и значение.
- 25.12.2026: у каждого проекта свои параметры и значения, данные проектов полностью раздельные. «Каталога» это не касается.
- Позже: перенос параметров и настроек между проектами.

## Предложения ИИ, не подтверждены

- Набор готовых полей карточки (объект, договор, участники, ответственные, условия площадки).
- Параметр уходит в архив, а не удаляется.
- Значения правит тот, у кого есть «Управление проектами».

## Не проверено

- Настоящая общая база, настоящий Windows.

## Ловушки

- `Project.version` сторожит всю карточку. Кто пишет `ProjectValue`, обязан её поднять (`saveProjectCard` делает это сам).
- Раздел с параметрами в адресе открывайте через `navigate(href)`: у уже открытого окна `windowStore.open` вернёт прежний адрес.
- Таблицу `ProjectFieldDef` не используйте, её заменила `ProjectParam`.

## Для соседей

Пути от `apps/lkin/`.

**Имена полей.** Весь перечень в `shared/projectCard.ts` (`PROJECT_CARD`). Ключ значения: `project.<код>`, единица числа отдельно: `project.<код>.unit`. Код никогда не меняется и не удаляется, подпись может меняться.
- Карточка: name, shortName, code, status, stage, docLanguage, description, info.
- Объект: siteName, siteTitle, siteCity, siteAddress. Договор: contractNo, contractDate, orderNo, deliveryDate.
- Участники: customer, contractor, designer, supplier (организация) и у каждого `…Address`, `…Contact`, `…Phone`, `…Email`, например `project.customerPhone`.
- Ответственные (сотрудник или имя текстом): gip, prepared, checked, approved.
- Условия площадки: tempMin, tempMax, climate, seismic, explosionZone, powerSupply.
- Параметры проекта, которые завёл админ: `own.<код>`, ключ `project.own.<код>`. У каждого проекта свои (решил владелец 25.12.2026). Одинаковое название даёт одинаковый код. Переименование код не меняет, код убранного параметра новому не достаётся.
- Параметра в проекте нет: ключа нет в ответе `resolveKeys` и поля нет в карточке. Параметр есть, но пуст: `resolveKeys` даёт прочерк, в карточке `value === ''`.

**Прочитать.** Окно: `GET /api/projects/:id/card` даёт `fields`: `key, title, section, type, unit, value` (как хранится), `text` (как печатать), `changed` (кто и когда). Сервер: `projectCard(db, projectId)` из `server/projectCard.ts`; для документов как раньше `resolveKeys(['project.contractNo'], { projectId })`. Перечень параметров админа в проекте: `GET /api/projects/:id/params`. Готовые поля без проекта: `PROJECT_CARD` из `shared/projectCard.ts`.

**Пусто и ноль.** Не заполнено: `value === ''`. Ноль это `'0'`. Прочерк ставит только `resolveKeys` для текста документа.

**Записать.** Только `PUT /api/projects/:id/card { changes: { код: { was, value } } }`, право `project.manage`. Правки разных полей двумя людьми складываются, одного поля: 409 с `conflicts`. В таблицы `ProjectValue`, `ProjectParam`, `ProjectFieldChange` мимо этого не пишем: сторожит версия `Project`.

**Событие** `project:changed` `{ projectId }` (в окне `socket:project:changed`): карточка, состав параметров или сам проект изменились, перечитайте.

**Активный проект**: `useStore((s) => s.activeProject)`, выбирают его справа снизу. Открыть карточку: `navigate('/projects?id=<id>')`.

## Где смотреть

- Устройство: `docs/methodology/03-programs/projects.md`.
- Проверка: `scripts/test-project-card.ts`.
