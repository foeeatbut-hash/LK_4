# Связь серверов

<a id="r01"></a>
## R01. Ключи службы и события между серверами

### Что
Серверы LKOUT и LKIN надёжно обращаются друг к другу во внутренней сети:
- ключ службы для каждого направления;
- действие всегда от имени конкретного человека;
- события доходят даже после обрыва связи.

### Где
- **LKOUT:** `apps/lkout/server/service/` — новая папка: `keys.ts`, `client.ts`, `outbox.ts`, `inbox.ts`; подключение в `server/index.ts`.
- **LKIN:** `apps/lkin/server/service/` — то же самое; подключение в `server.ts`.

### Опирается на
- `packages/core/src/events.ts` — `DomainEvent`, `EVENT_TYPES`;
- `packages/core/src/contracts.ts` — `StorageRequest`, `StorageResponse`.

### Новое в ядре
`packages/core/src/service.ts` (+ экспорт в `index.ts`, + проверки):

```ts
export type ActorRef =
  | { kind: 'designer'; userId: string; orgId: string }
  | { kind: 'staff'; staffId: string; name: string; role: 'engineer' | 'coordinator' | 'representative' | 'admin' }
  | { kind: 'system' };
export interface ServiceHeaders {
  'x-service-key': string;      // ключ направления
  'x-act-as': string;           // JSON ActorRef, base64url
  'x-request-id': string;       // для идемпотентности
}
export function encodeActor(a: ActorRef): string;
export function decodeActor(s: string): ActorRef | null; // null — битый или неизвестный вид
export interface EventEnvelope { id: string; source: 'lkout' | 'lkin'; event: DomainEvent; }
```

### Логика

**Ключи**
- Два независимых ключа:
  - `LKOUT_TO_LKIN_KEY` — LKOUT вызывает LKIN;
  - `LKIN_TO_LKOUT_KEY` — LKIN вызывает LKOUT.
- Где хранятся: переменная окружения или файл `data/service-keys.json`; файл создаётся при первом запуске, 32 случайных байта в base64url.
- Сравнение ключа — постоянного времени (`timingSafeEqual`).
- Замена без простоя: принимаются ключ `current` и `previous`; `previous` действует до даты `previousUntil`.
- Адрес вызывающего сверяется со списком `SERVICE_PEERS` (IP или подсети, через запятую). Пусто — только `127.0.0.1` и `::1`.

**Вызов (`client.ts`)**
- `serviceCall(path, body, actor)`. Заголовки — из `ServiceHeaders`.
- Таймаут 10 с.
- Повтор: 3 раза с паузой 0,5 / 1 / 2 с — только на сетевую ошибку и на 502/503/504.
- `X-Request-Id` одинаковый во всех повторах.

**Приём**
- Прослойка `requireService(direction)`:
  - нет ключа или он не тот → `401 SERVICE_KEY`;
  - адрес вызывающего не из списка → `403 SERVICE_PEER`;
  - битый `x-act-as` → `400 ACTOR`.
- Ответ на повтор того же `x-request-id` берётся из таблицы последних ответов: хранить 24 ч, не больше 10 000 записей.

**События (`outbox.ts`, `inbox.ts`)**
- Каждое событие, которое нужно другой стороне, пишется в исходящую очередь в той же операции, что и изменение данных.
- Таблица очереди: `id`, `event`, `attempts`, `nextAt`, `deliveredAt`.
- Доставка — `POST /api/service/events`. Отправитель шлёт пачками до 50 событий в порядке создания.
- Повторы: 5 с, 30 с, 2 мин, 10 мин, потом раз в 30 мин, до 24 ч. Через 24 ч событие переходит в «не доставлено», в журнале ошибка.
- Получатель:
  - запоминает `id` обработанных событий и повтор не обрабатывает;
  - отвечает списком принятых `id`.
- Порядок: события одного проекта обрабатываются по порядку. Если пришло событие, а предыдущее того же проекта ещё не дошло, оно ждёт до 60 с, дальше обрабатывается как есть.
- Какие события уходит на другую сторону:
  - LKOUT → LKIN: `project.*`, `request.*`, `position.*`, `result.*`, `access.*`, `message.sent` (тема `all`), `sla.*`;
  - LKIN → LKOUT: `file.*` по проектам проектировщиков, `message.sent` в темы `all`, `catalog.published`, `settings.changed`.

**Состояние связи**
- `GET /api/service/health` — без ключа, ответ `{ ok, version }`.
- Каждая сторона раз в минуту проверяет другую и держит флаг `peerOnline`.
- Флаг виден администратору:
  - LKIN — «Настройки → Кабинет проектировщика»;
  - LKOUT — журнал.

### Готово, когда
- [x] Без ключа, с чужим ключом или с чужого адреса — отказ с правильным кодом.
- [x] Ключ `previous` работает до `previousUntil` и не работает после.
- [x] Повтор запроса с тем же `X-Request-Id` возвращает тот же ответ и не меняет данные второй раз.
- [x] Событие, созданное при выключенной второй стороне, доходит после её включения ровно один раз.
- [x] События одного проекта применяются по порядку.
- [x] Ключи не попадают в журналы и ответы.

### Как проверить
- Проверки `packages/core` на `encodeActor` и `decodeActor`.
- Новый `apps/lkout/server/service.test.ts` и `apps/lkin/scripts/test-service-link.ts`: оба сервера поднимаются в одном процессе проверки на разных портах. Проверяются отказ, повтор, доставка после остановки и запуска получателя, порядок.

### Статус
сделана

### Сделано
- Добавлен `packages/core/src/service.ts` (`ActorRef`, `ServiceHeaders`, `encodeActor`, `decodeActor`, `EventEnvelope`, правила маршрутизации и расписание повторов) с экспортом в `packages/core/src/index.ts` и тестами `packages/core/src/service.test.ts`.
- Реализованы модули `server/service/{keys,client,outbox,inbox}.ts` в `apps/lkout` и `apps/lkin` (плюс `apps/lkin/server/service/routes.ts`), подключены в `apps/lkout/server/index.ts` и `apps/lkin/server.ts`, добавлен алиас `@veza/core` в `apps/lkin/tsconfig.json`; очереди outbox/inbox хранятся в файлах JSON в папке данных сервера, чтобы работать одинаково с SQLite и PostgreSQL до R02.
- Обновлён `local/lk.ps1`: передаётся общий `SERVICE_KEYS_FILE` и адреса серверов, а команда `open lkout` поднимает также LKIN.
- Проверено: `Invoke-Lk test lkout` (core 68/68, selection 23/23, lkout 73/73 включая `apps/lkout/server/service.test.ts`), `Invoke-Lk test lkin`, `Invoke-Lk build` и `npx tsx scripts/test-service-link.ts`.

Коммит: Общее: ключи службы и доставка событий между LKOUT и LKIN (R01)

### Вопрос
Пусто.
