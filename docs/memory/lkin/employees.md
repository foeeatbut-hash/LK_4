---
title: LK-in: «Сотрудники» и права
read_when: меняете профили, роли, временные пароли или проверку прав
root: apps/lkin
code:
  - apps/lkin/server/routes/users.ts
  - apps/lkin/server/routes/employeeAccess.ts
  - apps/lkin/server/permRoutes.ts
  - apps/lkin/server/accessPolicy.ts
  - apps/lkin/src/lib/permissions.ts
  - apps/lkin/src/components/users/**
  - apps/lkin/shared/positions.ts
  - apps/lkin/src/screens/UsersManagement.tsx
  - apps/lkin/server/routes/departments.ts
updated: 2026-12-28
---

# LK-in: «Сотрудники» и права

## Сейчас

Администратор заводит и ведёт профили. Работает в `lk-5`.

## Решил владелец

- 24.12.2026: профили сотрудников создаёт администратор.

## Предложения ИИ, не подтверждены

- Временный пароль живёт 7 дней.
- Каждый администратор ведёт сотрудников, пока владелец это не выключит. Администраторов назначает только владелец.
- Профиль со следами работы можно только уволить, удалить нельзя.
- Новый сотрудник получает обычные рабочие права.

## Для соседей

Пути от `apps/lkin/`.

**Кто есть кто.** Уровень лежит в `User.role`: OWNER владелец, ADMIN администратор, иначе сотрудник (там код его должности). Должность не уровень: для неё `shared/positions.ts` (`primaryPositionCode`, `hasPosition`). Администратора назначает только владелец; профили сотрудников заводит и ведёт администратор.

**Право на сервере (решает всегда сервер)**
1. Право по функции описано один раз в `src/lib/permissions.ts` (FEATURES). Новое право добавляйте туда, а не проверкой роли в маршруте.
2. Любой маршрут записи впишите в `server/permRoutes.ts`: правило с правом либо явное исключение с причиной. Невписанный маршрут сотруднику отвечает 403.
3. Внутри обработчика человек лежит в `req.authUser`. Полномочия администратора: `administratorPermission(req.authUser, 'admin.…')` из `server/accessPolicy.ts`.
4. Проект: `canSeeProject(userId, projectId, isAdmin)` и `hiddenProjectsOf` из `server/routes/members.ts`. Проект без участников открыт всем, с участниками только им; владелец и администратор видят всё.

**Право на экране.** `can(user, 'право')` и `canAdmin(user, 'admin.…')` из `src/lib/permissions.ts`; программы в «Пуске» скрывает `visibleSections` из `src/lib/appPolicy.ts`. Своих проверок роли не пишем.

**Права поменяли у работающего.** Действуют со следующего запроса, из программы не выбрасывает. Окну приходит событие `capabilities:changed`, оно само перечитывает права. Ответ 403 показываем словами сервера, несохранённое не теряем.

**Отключён и уволен.** `isActive=false`; у уволенного ещё `dismissedAt`. Вход и сеанс закрываются сразу, записи остаются с автором. В списках выбора («кому», «исполнитель») показываем только `isActive !== false`; в уже сделанных записях имя показываем всегда.

**Профиль меняют только через** `server/routes/users.ts` и `server/routes/employeeAccess.ts`. Правило `where { id, version }`, расхождение 409 `VERSION_CONFLICT`. Кто пишет в User сам: служебные поля (`lastLoginAt`) версию не двигают, поля карточки двигают `version: { increment: 1 }`.

**Временный пароль.** Создание и сброс: сервер придумывает пароль, показывает один раз, ставит `mustChangePassword` и `tempPasswordUntil` (7 дней, предложение). Проверяет и снимает их «Вход».

## Где смотреть

- Устройство: `docs/methodology/03-programs/users.md`.
- Проверки: `scripts/test-employees-live.ts`, `scripts/test-employees-ui.ts`.
