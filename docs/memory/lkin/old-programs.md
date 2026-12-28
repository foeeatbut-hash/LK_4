---
title: LK-in: старые программы
read_when: думаете, оставить ли, чинить или убрать программу, которой нет в других файлах этой папки
root: apps/lkin
code:
  - apps/lkin/src/screens/Dashboard*
  - apps/lkin/src/screens/FluxGuide*
  - apps/lkin/src/screens/DictionaryEditor*
  - apps/lkin/src/screens/Note*
  - apps/lkin/src/screens/Calendar*
  - apps/lkin/src/screens/Mail*
  - apps/lkin/src/screens/Chat*
  - apps/lkin/src/screens/Procurement*
  - apps/lkin/src/screens/Docflow*
  - apps/lkin/src/screens/Module*
  - apps/lkin/src/screens/Builder*
  - apps/lkin/src/screens/Translate*
  - apps/lkin/src/screens/requests/**
  - apps/lkin/src/screens/selection/**
  - apps/lkin/server/routes/docflow*.ts
  - apps/lkin/server/routes/vdr*.ts
  - apps/lkin/server/routes/builder*.ts
  - apps/lkin/server/routes/calendar*.ts
  - apps/lkin/server/routes/mail*.ts
  - apps/lkin/server/routes/chat*.ts
  - apps/lkin/server/routes/notes*.ts
  - apps/lkin/server/routes/guide*.ts
  - apps/lkin/server/routes/dictionaries*.ts
  - apps/lkin/server/routes/moduleAttach*.ts
  - apps/lkin/server/routes/translate*.ts
updated: 2026-12-28
---

# LK-in: старые программы

## Сейчас

Уборка идёт отдельной работой, запроса на слияние ещё нет. До неё эти программы лежат в `lk-5` и открываются. Чинить и развивать их не нужно.

| Программа | Что с ней |
|---|---|
| «Главная», «Помощник», «Справочник», «Блокнот», «Календарь», «Почта», «Мессенджер», «Менеджмент», «Документооборот», «Модули», «Конструктор» | убираются из кода |
| «Журнал», «Замечания» | убирает PR 35, вместо них «Ошибки» |
| E3Flux | заменяет PR 34, см. [e3.md](e3.md) |
| «Переводчик» | остаётся |
| «Заявки», «Подбор» | пока остаются: сюда приходят запросы из LK-out |

## Решил владелец

- 25.12.2026: старые программы и вся их логика убираются из LK-in целиком, программа делается с чистого листа. Входит только то, что спроектировано заново.
- 28.12.2026: из старых остаются E3 (новая) и «Переводчик».

## Предложения ИИ, не подтверждены

- Убирается только код. Таблицы и данные в базе остаются.
- Список убираемых программ владелец поимённо не подтверждал, поэтому уборка идёт отдельным запросом, чтобы любую было легко вернуть.
- «Заявки» и «Подбор» оставлены до замены: без них запросы проектировщиков никто не увидит.

## Вопросы владельцу

- «Заявки» и «Подбор» он среди остающихся не называл. Согласен ли оставить их до замены?

## Ловушки

- Серверное хранение файлов в базе, `server/portal`, `server/service` и `server/routes/serviceStorage.ts` нужны LK-out. См. [link.md](../link.md).
