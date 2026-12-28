---
title: LK-in: «Проводник»
read_when: меняете файлы на диске, корзину, отмену, загрузку или вид «Проводника»
root: apps/lkin
code:
  - apps/lkin/server/disk/**
  - apps/lkin/server/explorer*.ts
  - apps/lkin/server/routes/explorer*.ts
  - apps/lkin/src/components/explorer/**
  - apps/lkin/src/components/files/**
  - apps/lkin/src/lib/windowsFiles.ts
  - apps/lkin/src/lib/explorerOpen.ts
  - apps/lkin/filesystem/**
  - apps/lkin/src/screens/Explorer.tsx
  - apps/lkin/src/screens/Archives.tsx
  - apps/lkin/server/routes/archives.ts
  - apps/lkin/server/routes/file*.ts
updated: 2026-12-28
---

# LK-in: «Проводник»

## Сейчас

«Проводник» показывает настоящие файлы компьютера, вид как в Windows 11. Работает в `lk-5` и `main`.

## Решил владелец

- 24.12.2026: содержимое то же, что в проводнике Windows. Всё новое сразу создаётся в открытой папке или на рабочем столе, без черновиков и временных файлов.
- 25.12.2026: копия проводника Windows по виду и функциям, без задержек и зависаний, но со своими значками.

## Предложения ИИ, не подтверждены

- Папки программы из базы («Проекты», «Мои файлы», «Общие», «Каталог ВЕЗА») стоят отдельной группой ниже.
- Удаление идёт в корзину Windows. В сетевой папке корзины нет: программа спрашивает и удаляет насовсем.
- Одна общая «Корзина» для обоих видов файлов.

## Не проверено

- Сетевая папка на настоящем сервере, два компьютера на одном файле, компьютер владельца.

## Ловушки

- `vite build` стирает `dist/server.cjs`. Берите полную сборку или `--emptyOutDir=false`.
- LK-out пишет в таблицы `Project`, `Folder`, `FileNode`, `FileChunk` напрямую, см. [link.md](../link.md). Менять их нельзя без проверки LK-out.

## Для соседей

Пути от `apps/lkin/`.

**Где лежат файлы.** Решил владелец: «Проводник» показывает то же, что проводник Windows на этом компьютере, файлы остаются на своих местах. В MySQL лежат настройки, общие данные и те файлы программы, что уже там были (места `srv-*`: «Проекты», «Мои файлы», «Общие», «Каталог ВЕЗА»). Они показаны отдельной группой ниже мест Windows (предложение ИИ).

**Адрес файла на компьютере: `{ rootId, relativePath }`.** `rootId`: `desktop`, `publicDesktop`, `documents`, `downloads`, `pictures`, `drive-c`, `net-…`; звенья пути через `/`. Настоящий путь окну не отдаём. На другом компьютере тот же адрес ведёт к другой папке, поэтому **в общую базу его не пишем**. У файла в базе по-прежнему номер `FileNode.id`. Чьё это место: `isDiskRef(ref)` из `server/disk/refs.ts`.

**Одна точка входа:** `POST /api/explorer/rpc`, в окне `windowsFilesRequest(...)` из `src/lib/windowsFiles.ts`. Запрос сам идёт на диск или в базу по `rootId`. Действия: `list`, `children`, `stat`, `read` (до 32 МБ), `write` (с `baseSha256`), `publish` (создать; занятое имя = отказ `EEXIST`), `createDraft` (создать, при занятом имени взять «Имя (2)»), `mkdir`, `rename`, `move`, `copy` (`keepBoth`), `replaceCopy`, `trash`, `permanentDelete`, `recycleBin*`, `undo`/`redo`, `open` (программой Windows), `reveal`, `thumbnail`, `watch`/`unwatch`. `createDraft` тоже создаёт сразу настоящий файл, черновиков нет.

**С сервера:** `resolveDiskRef(ref)` из `server/disk/resolve.ts` даёт `{ absolutePath, name, exists, directory, writable, reason }`; создать: `createDiskFile(parent, name, bytes, 'refuse' | 'free')`, сохранить: `writeDisk(ref, bytes, baseSha256)`, готовый временный файл поставить на место: `placeDisk(...)`, всё из `server/disk/change.ts`. Они не затирают чужое и при сбое оставляют прежний файл. Отказ: `DiskError` с кодом и словами для человека.

**Кто может.** Только окно на этом же компьютере: свои маршруты к диску закрываем `localOnly` (или `mayUseDisk(req)`) из `server/disk/guard.ts`. Права на файл решает Windows. Права программы (`files.upload`, `files.delete`, `disk.write`) действуют на файлы в базе.

**Показать и скачать:** `GET /api/explorer/disk/raw?root=&path=` потоком, с чтением с любого места; `&download=1` вложением; папка архивом: `GET /api/explorer/disk/zip?root=&path=`.

**Изменения.** Папка, изменённая в Windows, приходит событием `explorer:disk` `{ rootId, relativePath, rescan }` только окнам на этом компьютере; подписка `onWindowsFilesChanged` из `src/lib/windowsFiles.ts`, перед ней `watch`, при закрытии `unwatch`. Для файлов в базе по-прежнему `explorer:changed` через `announceFiles(...)`; оно и есть в RELAYED_EVENTS, а `explorer:disk` туда не вносим.

**Скопировать и вставить** (для рабочего стола) `src/components/files/fileOps.ts`: `makeClip(entries, rootId, cut)` сразу возвращает буфер, три аргумента, без запроса; `pasteClip(...)` вставляет.

**Отмена.** Запросы одного действия помечаем одним `group`: тогда `undo` вернёт все сразу. Замену файла тоже можно отменить, кроме сетевой папки.

**Удаление** уходит в корзину Windows. На сетевой папке корзины нет: ответ `NO_RECYCLE_BIN`, спрашиваем человека и только тогда `permanentDelete`. В общей корзине номера `win:…` от Windows, остальные от базы.

**Перенос между компьютером и программой** это копия; исходник уходит в корзину последним.

**Загрузка** (`src/store/uploadStore.ts`, `/api/explorer/upload/*`) работает и для папок компьютера: файл пишется рядом под скрытым именем `.lkin-….part` и получает своё имя готовым. Такие имена в списках не показываем.

**Открыть.** Файл компьютера: сначала `diskHref` GenOffice; вернул `null`: `open`, то есть программой Windows. В «Проводнике» это одно место, `diskFileHref` в `src/lib/explorerOpen.ts`. Адреса окон: файл `/windows-file?root=&path=`, папка `/explorer?root=&path=`. Файл в базе: `openHref({ id, name })`.

**Текущая папка** `src/store/workFolderStore.ts`: `currentWorkFolder()`, `useWorkFolder()`, `newFilePlace(projectId)`. Для папок компьютера в ответе есть `folder: { rootId, relativePath }`, для папок в базе `folderId`. Нет открытой папки или в неё нельзя писать: `desktop`.

**Имена.** На диске правила Windows (`server/disk/names.ts`, до 255 знаков), в базе `server/fileNames.ts` (до 180).

**Файлы в базе** читаем и сохраняем как раньше: `/api/files/:id/raw`, `/api/office/files/:id/content` с `X-Base-Sha256`, корзина 30 дней.

**Архивы и меню.** Действие `extract` в `/api/explorer/rpc` (`ref` архива, `parent` папка) раскрывает архив в новую папку рядом. Общее меню `ContextMenu` принимает пункт с `row`: строка кнопок-значков сверху, как в Windows 11. `ContentsPane` ждёт записи, уже упорядоченные `orderedEntries`.

**Для портабла.** Данные «Проводника» только в `appDataDir()` (`explorer-places.json`: добавленные сетевые папки). PowerShell и `cmd` берём из самой Windows, прав администратора не нужно. Просьба к обновлению: запускать Node с `UV_THREADPOOL_SIZE=32`, чтобы выключенный сетевой диск не задерживал остальные файлы.

**Проверки без Windows:** `LKIN_DESKTOP_DIR`, `LKIN_DOCUMENTS_DIR`, `LKIN_DOWNLOADS_DIR`, `LKIN_TEST_DRIVES="c=/tmp/c;n=/tmp/n"` (N сетевой), `LKIN_TEST_BIN_DIR`; выключить диски: `LKIN_DISK=0`.

## Где смотреть

- Устройство: `docs/methodology/03-programs/explorer.md`, эталон вида: `docs/explorer-windows11.md`.
- Проверки: `scripts/test-explorer-disk.ts` (и на Windows в GitHub), `scripts/test-explorer-disk-ui.ts`, `scripts/test-explorer-speed.ts`, `scripts/test-explorer-functions-ui.ts`, `scripts/test-explorer-rpc.ts`.
