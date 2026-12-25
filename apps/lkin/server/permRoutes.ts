/**
 * Какое право нужно для записи по какому маршруту.
 *
 * Вынесено из server.ts: таблица проверяется без поднятого сервера
 * (scripts/test-review-auth.ts, scripts/test-perm-gate.ts).
 *
 * Запись (POST, PUT, PATCH, DELETE) закрыта по умолчанию: маршрут должен быть
 * либо в PERM_ROUTES (нужно право), либо в WRITE_EXEMPTIONS (право не нужно,
 * и сказано почему). Раньше маршрут, не попавший в таблицу, был открыт любому
 * вошедшему — так без прав удалялись установки, позиции оборудования и
 * корзины проектов (находки E1, E2, R2S-1 и др.). Новый маршрут записи, не
 * внесённый сюда, теперь получает 403 у всех, кроме администратора, и это
 * видно сразу, а не через полгода.
 */
import { VDR_PERM_RULES } from './vdrPermissions.js';
import { involvesServer, isDiskRoot } from './disk/refs.js';
import { TAGGING_PERM_RULES } from './taggingPermissions.js';

export type PermRequirement = { perm: string; title: string };
export type PermRule = PermRequirement & {
  method: RegExp; path: RegExp; also?: PermRequirement[];
  /** Правило действует, только если тело запроса ему подходит (иначе поиск идёт дальше по таблице) */
  when?: (body: unknown) => boolean;
};
/** Действия RPC Проводника, которые что-то пишут; чтение, поиск, отмена и архив отдельного права не требуют */
const EXPLORER_WRITE = new Set(['write', 'publish', 'createDraft', 'publishDraft', 'publishDraftTree', 'createDraftFolder', 'mkdir', 'rename', 'move', 'copy', 'replaceCopy', 'recycleBinRestore']);
const EXPLORER_DELETE = new Set(['trash', 'permanentDelete', 'recycleBinPurge']);
/**
 * Права программы относятся к файлам программы. Что можно с файлами на
 * компьютере, решает сама Windows, поэтому запрос только о них права не требует.
 * «Отменить» и «Очистить корзину» могут касаться и тех и других: право для них
 * проверяет обработчик, когда уже известно, что именно меняется.
 */
const serverAction = (body: unknown, actions: Set<string>): boolean => {
  const request = body as { action?: unknown; ids?: unknown } | null | undefined;
  if (!actions.has(String(request?.action))) return false;
  if (Array.isArray(request?.ids)) return !request.ids.length || request.ids.some((id) => !String(id).startsWith('win:'));
  return involvesServer(request);
};

const EQUIPMENT = { perm: 'equipment.manage', title: 'Правка характеристик оборудования' };
const TAGS = { perm: 'tags.manage', title: 'Создание и правка тегов' };
const UPLOAD = { perm: 'files.upload', title: 'Загрузка файлов' };
/** Ручная позиция с тегом в теле заводит и тег: тогда нужны оба права (как в обработчике, server/routes/equipmentEdit.ts) */
const bodyHasTag = (body: unknown): boolean => !!String((body as { tag?: unknown } | null | undefined)?.tag ?? '').trim();

export const PERM_ROUTES: PermRule[] = [
  { method: /^(POST|PUT|DELETE|PATCH)$/, path: /^\/api\/projects\/?$|^\/api\/projects\/[^/]+(?:\/card|\/params(?:\/[^/]+)?)?$/,
    perm: 'project.manage', title: 'Управление проектами' },
  // E4: «Отмена захвата» удаляет созданные захватом теги — это удаление, а не правка.
  // Стоит выше общего правила тегов проекта.
  { method: /^POST$/, path: /^\/api\/projects\/[^/]+\/tags\/capture-undo\/?$/,
    perm: 'tags.delete', title: 'Удаление тегов', also: [TAGS] },
  { method: /^(POST|PUT|PATCH)$/, path: /^\/api\/projects\/[^/]+\/tags(?:\/|$)/, ...TAGS },
  // «Теги»: правила проекта меняет администратор, работают с тегами все, у кого есть право
  { method: /^PUT$/, path: /^\/api\/projects\/[^/]+\/tag-board\/settings\/?$/, perm: 'tags.rules', title: 'Настройки тегирования' },
  { method: /^(POST|DELETE)$/, path: /^\/api\/projects\/[^/]+\/tag-board(?:\/|$)/, ...TAGS },
  // «Оборудование»: любая правка состава. Загрузка файлов дополнительно требует «Импорт из бланков» (в обработчике)
  { method: /^POST$/, path: /^\/api\/projects\/[^/]+\/equipment\/changes\/?$/, ...EQUIPMENT },
  // «Бланки»: шаблоны проекта меняет тот, кому дано право; заполнять их может каждый участник (исключения ниже)
  { method: /^(POST|PUT|DELETE)$/, path: /^\/api\/projects\/[^/]+\/blanks(?:\/import|\/(?!links$|prompt$|script$|try$|made$)[^/]+(?:\/restore|\/revisions\/[^/]+)?)?\/?$/, perm: 'blanks.manage', title: 'Шаблоны бланков' },
  { method: /^PUT$/, path: /^\/api\/projects\/[^/]+\/blanks\/links\/?$/, ...TAGS },
  // «Закупки» пишут в тег только свой ключ `procurement`, и право у них своё: правка тегов
  // здесь не нужна, а одного права на закупки хватает. Правила стоят выше общего правила тегов.
  { method: /^PATCH$/, path: /^\/api\/tags\/[^/]+\/procurement\/?$/, perm: 'procurement.manage', title: 'Этапы закупки' },
  { method: /^PUT$/, path: /^\/api\/tags\/bulk-metadata\/?$/, perm: 'procurement.manage', title: 'Этапы закупки',
    when: (body) => (body as { source?: unknown } | null | undefined)?.source === 'Закупки' },
  { method: /^(PUT|PATCH)$/, path: /^\/api\/tags\//, ...TAGS },
  // Генератор создаёт тег, и право то же, что у правки: раньше POST сюда не доходил ни одно правило
  { method: /^POST$/, path: /^\/api\/tags\/generate\/?$/, ...TAGS },
  { method: /^DELETE$/, path: /^\/api\/tags\//, perm: 'tags.delete', title: 'Удаление тегов' },
  { method: /^(POST|PUT|DELETE|PATCH)$/, path: /^\/api\/dictionaries|^\/api\/projects\/[^/]+\/(dictionaries|tag-template)/,
    perm: 'dictionaries.manage', title: 'Справочники и шаблоны' },
  // E11: правила тегов проекта — тот же справочник, что шаблон тега. Предпросмотр ничего не пишет.
  { method: /^(PUT|PATCH|DELETE)$/, path: /^\/api\/projects\/[^/]+\/tag-policy\/?$/,
    perm: 'dictionaries.manage', title: 'Справочники и шаблоны' },
  // E6: «четыре глаза» и другие настройки Тегирования проекта — работа того, кто публикует схемы
  { method: /^(PUT|PATCH)$/, path: /^\/api\/projects\/[^/]+\/tagging\/settings\/?$/,
    perm: 'tagging.publish', title: 'Публикация схем' },
  // R2S-6: справочник обозначений импорта меняют и PUT, и DELETE, а не только POST
  { method: /^(POST|PUT|DELETE)$/, path: /^\/api\/(equipment\/import|import\/)/,
    perm: 'equipment.import', title: 'Импорт из бланков' },
  // R2S-2: очередь импорта пишет реестр оборудования, как мастер импорта. Отмену партии
  // разрешает обработчик: автору или тому, у кого есть право импорта (исключение ниже).
  { method: /^POST$/, path: /^\/api\/import-jobs\/?$/, perm: 'equipment.import', title: 'Импорт из бланков' },
  { method: /^(PUT|PATCH)$/, path: /^\/api\/(components|equipment|monoblocks|systems)\//, ...EQUIPMENT },
  // Ручное снятие конфликта меняет компонент так же, как правка, но ходит методом POST
  { method: /^POST$/, path: /^\/api\/components\/[^/]+\/resolve-conflict\/?$/, ...EQUIPMENT },
  // E-new1: главная правка характеристик (принять расчёт, ручное значение, принять и править поле)
  { method: /^POST$/, path: /^\/api\/(equipment\/component|components)\/[^/]+\/(resolve|override|accept-field|manual-edit-field)\/?$/, ...EQUIPMENT },
  // E1: удаление установки целиком, с блоками, позициями и привязками XML
  { method: /^DELETE$/, path: /^\/api\/systems\/[^/]+\/?$/, ...EQUIPMENT },
  // E2: позиции оборудования вручную — удалить, завести (с тегом — и тег), привязать и отвязать тег
  { method: /^DELETE$/, path: /^\/api\/equipment\/component\/[^/]+\/?$/, ...EQUIPMENT },
  { method: /^POST$/, path: /^\/api\/equipment\/(component|monoblock)\/[^/]+\/position\/?$/, ...EQUIPMENT, also: [TAGS], when: bodyHasTag },
  { method: /^POST$/, path: /^\/api\/equipment\/(component|monoblock)\/[^/]+\/position\/?$/, ...EQUIPMENT },
  { method: /^POST$/, path: /^\/api\/equipment\/component\/[^/]+\/tag\/?$/, ...EQUIPMENT, also: [TAGS] },
  { method: /^(POST|DELETE)$/, path: /^\/api\/components\/[^/]+\/tags\/[^/]+\/?$/, ...EQUIPMENT, also: [TAGS] },
  // E-new2: общий для всей программы список категорий оборудования
  { method: /^POST$/, path: /^\/api\/equipment\/categories\/?$/, ...EQUIPMENT },
  // R2S-4: книга атрибутов E3 переписывает характеристики всех позиций проекта; план ничего не пишет
  { method: /^POST$/, path: /^\/api\/projects\/[^/]+\/e3-attribute-upload\/apply\/?$/, ...EQUIPMENT },
  // Создание и переименование файлов и папок; PATCH — переименование старым путём, как rename в RPC
  { method: /^(POST|PATCH)$/, path: /^\/api\/(files|folders)(?:\/|$)/, ...UPLOAD },
  // Проводник на сервере: одно окно — одна точка входа, право по действию в теле запроса, как у /api/files и /api/folders
  { method: /^POST$/, path: /^\/api\/explorer\/rpc\/?$/, ...UPLOAD,
    when: (body) => serverAction(body, EXPLORER_WRITE) },
  { method: /^POST$/, path: /^\/api\/explorer\/rpc\/?$/, perm: 'files.delete', title: 'Удаление файлов и папок',
    when: (body) => serverAction(body, EXPLORER_DELETE) },
  { method: /^(POST|PUT)$/, path: /^\/api\/explorer\/upload\/start\/?$/, ...UPLOAD, when: (body) => !isDiskRoot((body as { rootId?: unknown } | null | undefined)?.rootId) },
  { method: /^(POST|PUT)$/, path: /^\/api\/explorer\/upload\/(?!disk-)[^/]+\/(chunk|done)\/?$/, ...UPLOAD },
  // R2S-5: рабочий стол — папки и перенос; «положить на стол» перекладывает файлы и папки
  { method: /^POST$/, path: /^\/api\/desktop\/(folder|move)\/?$/, ...UPLOAD },
  // M6: модуль кладёт файлы в проект так же, как загрузка
  { method: /^POST$/, path: /^\/api\/modules\/attach\/?$/, ...UPLOAD },
  // R2S-1: «Очистить корзину» стирает файлы навсегда
  { method: /^DELETE$/, path: /^\/api\/projects\/[^/]+\/trash\/?$/, perm: 'files.delete', title: 'Удаление файлов и папок' },
  // Писать обращения и прикладывать к ним файлы — одно право: вложение без
  // обращения никому не нужно, а обращение без вложения бывает часто
  { method: /^(POST|PUT|DELETE)$/, path: /^\/api\/feedback\/(reports|uploads|drafts)/,
    perm: 'feedback.create', title: 'Писать обращения' },
  { method: /^DELETE$/, path: /^\/api\/(files|folders)(?:\/|$)/, perm: 'files.delete', title: 'Удаление файлов и папок' },
  { method: /^(POST|PUT|DELETE)$/, path: /^\/api\/settings\/(procurement_stages|procurement_templates|stage_templates)/,
    perm: 'procurement.setup', title: 'Настройка этапов закупки' },
  // R2S-9: правило «Подсказок» выключается сразу для всех проектов — это работа руководителя
  { method: /^POST$/, path: /^\/api\/insight\/mute\/?$/, perm: 'project.manage', title: 'Управление проектами' },
  // R2S-9: общий профиль разметки столбцов таблицы пишет мастер ввоза Конструктора — тем же правом
  { method: /^POST$/, path: /^\/api\/import-profiles\/?$/, perm: 'builder.edit', title: 'Ведомости Конструктора' },
  ...TAGGING_PERM_RULES, // Тегирование: таблица в server/taggingPermissions.ts
  ...VDR_PERM_RULES, // ВДР: таблица в server/vdrPermissions.ts — её же читает проверка прав
  // Каталог правят немногие, а учится он у всех: запомненный выбор подбора —
  // побочный продукт работы в Конструкторе, а не правка справочника
  { method: /^(POST|PUT|DELETE)$/, path: /^\/api\/blank-templates/, perm: 'blanks.manage', title: 'Шаблоны бланков' },
  { method: /^POST$/, path: /^\/api\/builder\/lists\/[^/]+\/issues(?:\/|$)/, perm: 'builder.issue', title: 'Выпуск бланков' },
  // Применение связей меняет и теги проекта, и ведомость: нужны оба права.
  { method: /^POST$/, path: /^\/api\/builder\/lists\/[^/]+\/tag-apply(?:\/|$)/, ...TAGS, also: [{ perm: 'builder.edit', title: 'Ведомости Конструктора' }] },
  // План тегов ничего не записывает, а выпуск проверен отдельным правом.
  { method: /^(POST|PUT|DELETE)$/, path: /^\/api\/builder\/(?!lists\/[^/]+\/(?:issues|tag-plan)(?:\/|$))/, perm: 'builder.edit', title: 'Ведомости Конструктора' },
];

/** Правило для запроса или null, если запись по этому маршруту не требует отдельного права. */
export function permRuleFor(method: string, route: string, body?: unknown): PermRule | null {
  return PERM_ROUTES.find(r => r.method.test(method) && r.path.test(route) && (!r.when || r.when(body))) ?? null;
}

// ── Запись без отдельного права: явный список ───────────────────────────────
//
// Каждая строка говорит, почему право функции здесь не нужно. Виды причин:
//  - «вход»     — вход, выход, первый запуск: права ещё не у кого спрашивать;
//  - «своё»     — человек меняет только свои записи, чужие отсекает обработчик;
//  - «чтение»   — POST только считает и показывает, в базу не пишет;
//  - «обработчик» — право или роль проверяет сам маршрут (указано какие);
//  - «вопрос»   — поведение ждёт решения владельца и оставлено как есть.
// Строки проверяются только тогда, когда ни одно правило выше не подошло.

export type ExemptionKind = 'вход' | 'своё' | 'чтение' | 'обработчик' | 'вопрос';
export type WriteExemption = { method: RegExp; path: RegExp; kind: ExemptionKind; why: string };
const ANY = /^(POST|PUT|PATCH|DELETE)$/;
const P = '^\\/api\\/projects\\/[^/]+';
const re = (src: string) => new RegExp(src);

export const WRITE_EXEMPTIONS: WriteExemption[] = [
  // ── закрыто шлюзом раньше таблицы (server.ts) ──
  { method: ANY, path: /^\/api\/(db|backup|seed|departments|admin\/(sync-schema|time-anchor))(?:\/|$)/, kind: 'обработчик', why: 'Только владелец или администратор: отсекается шлюзом до этой таблицы' },
  { method: /^(POST|DELETE)$/, path: /^\/api\/users(?:\/[^/]+)?$/, kind: 'обработчик', why: 'Завести и удалить сотрудника — администратор: отсекается шлюзом до этой таблицы' },
  { method: /^(POST|PUT)$/, path: /^\/api\/users\/[^/]+\/(reset-password|status|projects)$/, kind: 'обработчик', why: 'Сброс пароля, отключение и проекты сотрудника: «Управление сотрудниками» (routes/employeeAccess.ts)' },
  { method: /^PUT$/, path: /^\/api\/users\/[^/]+$/, kind: 'своё', why: 'Свой профиль: шлюз пускает только к себе и оставляет в теле имя, пароль и личные данные' },
  // ── вход и служебные адреса ──
  { method: /^POST$/, path: /^\/api\/(login|logout|auth\/password|owner\/setup|e3\/pair)$/, kind: 'вход', why: 'Вход, выход, свой пароль и первый запуск: проверка — пароль, сессия или одноразовый код' },
  { method: /^POST$/, path: /^\/api\/login\/database$/, kind: 'вход', why: 'Смена базы на рабочем месте: только с этой же машины и с секретом оболочки (connection.ts)' },
  { method: /^POST$/, path: /^\/api\/local\/update$/, kind: 'обработчик', why: 'Обновление рабочего места: только с этой же машины, из окна оболочки (connection.ts)' },
  { method: /^POST$/, path: /^\/api\/releases\/[a-z-]+$/, kind: 'обработчик', why: 'Версии программы: только с этой же машины; выкладку и ключ проверяет обработчик (releases.ts)' },
  { method: ANY, path: /^\/api\/service\//, kind: 'обработчик', why: 'Служебные адреса портала проектировщиков: проверяет ключ сервиса, а не сотрудник' },
  { method: ANY, path: /^\/api\/portal\//, kind: 'обработчик', why: 'Кабинет проектировщика (LKOUT) — посредник: права сотрудника проверяет сам LKOUT' },
  { method: ANY, path: /^\/api\/office\/disk\//, kind: 'обработчик', why: 'Файлы самого компьютера: только с этой же машины (diskOffice/routes.ts), права на файл проверяет Windows' },
  // ── своё ──
  { method: ANY, path: /^\/api\/chat\//, kind: 'своё', why: 'Мессенджер: свои сообщения и беседы; автора и участника проверяет обработчик' },
  { method: ANY, path: /^\/api\/notes(?:\/|$)/, kind: 'своё', why: 'Блокнот: свои заметки и выданный к ним доступ' },
  { method: /^POST$/, path: /^\/api\/logs$/, kind: 'своё', why: 'Запись в журнал изменений от своего имени; описание и адрес перехода проверяет обработчик (S24)' },
  { method: /^POST$/, path: /^\/api\/notifications\/read$/, kind: 'своё', why: 'Отметить свои уведомления прочитанными' },
  { method: /^PUT$/, path: /^\/api\/(notif-prefs|presence\/visibility)$/, kind: 'своё', why: 'Свои настройки уведомлений и видимости «в сети»' },
  { method: /^(POST|PUT)$/, path: /^\/api\/open-records$/, kind: 'своё', why: 'Отметка «запись открыта у меня» для предупреждения о чужой правке' },
  { method: ANY, path: /^\/api\/guide\/(chat-reply|chats(?:\/|$))/, kind: 'своё', why: 'Свои разговоры с Помощником' },
  { method: ANY, path: /^\/api\/mail\/(accounts|flag|move|reindex|send|signatures|messages|shared)(?:\/|$)/, kind: 'своё',
    why: 'Почта: свой ящик или общий ящик, в который допущен (mail.shared.manage для настройки). Убрать письмо общего ящика для всех — вопрос C27' },
  { method: ANY, path: /^\/api\/file-sharing\//, kind: 'своё', why: 'Свои публикации файлов: пишет только владелец публикации' },
  { method: ANY, path: /^\/api\/e3\/(pair-code|bridges|cmd)(?:\/|$)/, kind: 'своё', why: 'Свои мосты E3 и команды им' },
  { method: /^(POST|PUT)$/, path: /^\/api\/explorer\/upload\/(start|disk-[^/]+\/(chunk|done))$/, kind: 'обработчик', why: 'Загрузка в папку этого компьютера: только с него самого, права на папку проверяет Windows' },
  { method: /^DELETE$/, path: /^\/api\/explorer\/upload\/[^/]+$/, kind: 'своё', why: 'Отменить свою начатую загрузку' },
  { method: /^(POST|DELETE)$/, path: /^\/api\/(equipment\/view-templates|table-templates)(?:\/|$)/, kind: 'своё',
    why: 'Виды таблиц: личный шаблон меняет только хозяин; общий вид таблицы — общий для отдела' },
  { method: /^PUT$/, path: /^\/api\/shell\/[^/]+$/, kind: 'своё', why: 'Свой рабочий стол: окна, значки и личные настройки; чей — решает сессия (shellState.ts)' },
  { method: /^POST$/, path: /^\/api\/settings\/[^/]+$/, kind: 'обработчик', why: 'Свои настройки; общие — только администратор или правило ключа (settings.ts)' },
  { method: /^PUT$/, path: /^\/api\/users\/[^/]+\/signature$/, kind: 'обработчик', why: 'Своя подпись; чужая — с правом «Управление сотрудниками» (users.ts)' },
  { method: /^POST$/, path: re(`${P}\\/access-request$`), kind: 'обработчик', why: 'Запрос доступа к проекту: не чаще раза в 10 минут, только к существующему проекту' },
  { method: /^POST$/, path: re(`${P}\\/members$`), kind: 'обработчик', why: 'Состав проекта: участник только зовёт коллег, менять состав — с «Управлением проектами» (projectAccess.ts)' },
  { method: /^POST$/, path: /^\/api\/calendar\/events$/, kind: 'своё', why: 'Своё событие календаря' },
  { method: /^(PUT|DELETE)$/, path: /^\/api\/calendar\/events\/[^/]+$/, kind: 'обработчик', why: 'Событие меняет автор; проектное — только тот, кто видит проект (U5, calendar.ts)' },
  { method: /^POST$/, path: /^\/api\/calendar\/events\/[^/]+\/answer$/, kind: 'своё', why: 'Свой ответ на приглашение' },
  { method: /^POST$/, path: /^\/api\/import-jobs\/[^/]+\/cancel$/, kind: 'обработчик', why: 'Отмена партии импорта: автору или с правом «Импорт из бланков» (R2S-2, importJobs.ts)' },
  { method: /^POST$/, path: /^\/api\/modules\/(crashes|journal)$/, kind: 'своё', why: 'Обезличенные счётчики сбоев и журнал своих программ' },
  { method: /^PUT$/, path: /^\/api\/modules\/connection-policy\/rules$/, kind: 'обработчик', why: 'Правила подключений программ: только администратор (moduleJournal.ts)' },
  { method: ANY, path: /^\/api\/feedback\/automatic-incidents(?:\/|$)/, kind: 'обработчик', why: 'Автоматические сбои: пишет программа, разбирает — «Разбор обращений»' },
  // ── только чтение, хоть и POST ──
  { method: /^POST$/, path: /^\/api\/archives\/[^/]+\/(list|test|edit-preview|extract-preview)$/, kind: 'чтение', why: 'Содержимое архива и предпросмотр правки или распаковки' },
  { method: /^POST$/, path: /^\/api\/builder\/lists\/[^/]+\/tag-plan$/, kind: 'чтение', why: 'План тегов ведомости' },
  { method: /^POST$/, path: re(`${P}\\/tagging\\/calc\\/`), kind: 'чтение', why: 'Расчёт и проверка правил тегов' },
  { method: /^POST$/, path: re(`${P}\\/(tag-check|tag-policy\\/preview|e3-attribute-upload\\/plan)$`), kind: 'чтение', why: 'Проверка тегов, предпросмотр правил тегов и плана книги E3' },
  { method: /^POST$/, path: /^\/api\/(excel\/sheets|equipment\/parse-calc|explorer\/zip-ticket)$/, kind: 'чтение', why: 'Листы книги, разбор расчёта, билет на скачивание архивом' },
  { method: /^POST$/, path: /^\/api\/equipment\/(component\/[^/]+\/catalog-source\/preview|source-import\/preview|projects\/[^/]+\/source-targets\/preview)$/, kind: 'чтение', why: 'Предпросмотр привязки к каталогу и ввоза из источника' },
  { method: /^POST$/, path: /^\/api\/project-data\/(query|fn|resolve|office\/query|office-local\/(changes|state|preview|update-fields)|files\/[^/]+\/preview)$/, kind: 'чтение',
    why: 'Данные проекта для документа Офиса: чтение и расчёт без записи' },
  { method: /^POST$/, path: re(`${P}\\/blanks\\/(prompt|script|try|script\\/file|made\\/check|[^/]+\\/(inspect|sample|plan))$`), kind: 'чтение', why: 'Бланки: задание для чата, проверка кода и шаблона, просмотр без записи, сверка сделанных документов' },
  // ── право проверяет обработчик ──
  { method: ANY, path: re(`${P}\\/blanks\\/(made\\/[^/]+(\\/(update|beside|issued))?|[^/]+\\/make)$`), kind: 'обработчик', why: 'Бланки: документы по шаблону делает любой участник проекта, файлы ложатся только на его компьютер (routes/blanks.ts)' },
  { method: ANY, path: /^\/api\/catalog\//, kind: 'обработчик', why: 'Каталог, книги E3: права «Общая база каталога», «Пополнение общей базы», «Каталог проекта», «Загрузка справочников E3» (rightsOf в routes/products.ts, catalogAllowed)' },
  { method: ANY, path: re(`^\\/api\\/e3-exports\\/|${P}\\/(e3\\/|e3-profile$|e3-layout$)`), kind: 'обработчик', why: 'Выгрузка в E3.series: право «Выгрузка в E3.series» и доступ к проекту' },
  { method: ANY, path: /^\/api\/equipment\/projects\/[^/]+\/(catalog-classes|document-bindings|sources)(?:\/|$)/, kind: 'обработчик', why: 'Классы, привязки документов и источники XML: «Правка характеристик оборудования» в обработчике' },
  { method: /^POST$/, path: /^\/api\/equipment\/source-import\/apply$/, kind: 'обработчик', why: 'Ввоз из источника: «Правка характеристик оборудования» в обработчике' },
  { method: /^POST$/, path: /^\/api\/explorer\/project-bindings$/, kind: 'обработчик', why: 'Привязка папок к проектам: администратор или «Управление проектами»' },
  { method: /^(PUT|POST)$/, path: /^\/api\/explorer\/(settings|network)$/, kind: 'обработчик', why: 'Настройки Проводника — администратор; сетевые папки — только на этой машине' },
  { method: /^POST$/, path: /^\/api\/users\/import\/(preview|apply|undo)$/, kind: 'обработчик', why: 'Импорт сотрудников: «Добавление» и «Управление сотрудниками»' },
  { method: ANY, path: /^\/api\/roles(?:\/|$)/, kind: 'обработчик', why: 'Справочник должностей: «Должности: справочник» (страж на весь /api/roles)' },
  { method: /^POST$/, path: /^\/api\/settings\/entity-id-migration\//, kind: 'обработчик', why: 'Перенос номеров записей: только владелец' },
  { method: /^(PUT|POST)$/, path: /^\/api\/office\/files\/[^/]+\/(content|as-xlsx|english|versions\/[^/]+\/restore)$/, kind: 'обработчик',
    why: 'Запись в документ Офиса: право записи в файл (видимость, Общий диск, выпущенный документ)' },
  { method: /^POST$/, path: /^\/api\/office\/revisions\/[^/]+\/draft$/, kind: 'обработчик', why: 'Черновик новой ревизии: право записи в файл' },
  { method: ANY, path: /^\/api\/project-data\/(aliases|signers|blocks|files|office\/templates|office-local\/(write-state|confirm))(?:\/|$)/, kind: 'обработчик',
    why: 'Поля, подписи, блоки и шаблоны документов Офиса: право записи в файл' },
  { method: ANY, path: /^\/api\/translate\//, kind: 'обработчик', why: 'Переводчик: свои термины и записи памяти; чужие — по проверке в обработчике (C17)' },
  // ── вопросы к владельцу: поведение оставлено как было ──
  { method: /^POST$/, path: /^\/api\/archives\/(create|[^/]+\/(edit-apply|extract))$/, kind: 'вопрос', why: 'C6: архивы создают файлы без «Загрузки файлов» — ждёт решения владельца' },
  { method: /^POST$/, path: /^\/api\/office\/files\/(new|[^/]+\/copy)$/, kind: 'вопрос', why: 'C6: «Новый файл» и «Сохранить как» в Офисе без «Загрузки файлов» — ждёт решения владельца' },
  { method: /^POST$/, path: /^\/api\/mail\/attachments\/[^/]+\/to-explorer$/, kind: 'вопрос', why: 'C6: «Вложение → в Проводник» без «Загрузки файлов» — ждёт решения владельца; доступ к папке проверяет обработчик (C4)' },
  { method: /^POST$/, path: /^\/api\/office\/revisions\/[^/]+\/issue$/, kind: 'вопрос', why: 'R2S-8: выпуск ревизии документа Офиса по праву записи — ждёт решения владельца' },
  // RPC Проводника: пишущие действия забрали правила выше, здесь остаются чтение и поиск
  { method: /^POST$/, path: /^\/api\/explorer\/rpc$/, kind: 'чтение', why: 'Чтение, поиск и список в Проводнике' },
];

export const isWriteMethod = (method: string): boolean => /^(POST|PUT|PATCH|DELETE)$/i.test(method);

/** Почему запись разрешена без права, или null — тогда маршрута нет ни в правилах, ни в исключениях. */
export function writeExemptionFor(method: string, route: string): WriteExemption | null {
  const m = method.toUpperCase();
  return WRITE_EXEMPTIONS.find(e => e.method.test(m) && e.path.test(route)) ?? null;
}

export type GateVerdict =
  | { kind: 'rule'; rule: PermRule }
  | { kind: 'exempt'; exemption: WriteExemption | null }
  | { kind: 'deny' };

/**
 * Решение общего шлюза для сотрудника (не владельца и не администратора).
 * Маршруты, которые шлюз уже закрыл раньше (владелец, администратор, сотрудники,
 * подразделения), сюда приходят только у тех, кому можно.
 */
export function gateVerdict(method: string, route: string, body?: unknown): GateVerdict {
  const rule = permRuleFor(method, route, body);
  if (rule) return { kind: 'rule', rule };
  if (!isWriteMethod(method)) return { kind: 'exempt', exemption: null };
  const exemption = writeExemptionFor(method, route);
  return exemption ? { kind: 'exempt', exemption } : { kind: 'deny' };
}

/** Текст отказа по умолчанию: человек видит, что дело не в его правах, а в программе */
export const DENY_BY_DEFAULT_ERROR = 'Это действие не описано в таблице прав сервера, поэтому оно закрыто. Сообщите администратору: ему нужно обновить программу или выполнить действие самому.';
