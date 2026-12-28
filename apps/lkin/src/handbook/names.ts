/**
 * Русские названия того, что хранит программа.
 *
 * Руководство пишется для инженера, а не для того, кто эту программу делал.
 * Инженеру нужно знать, что удаление проекта уносит с собой теги, папки и
 * закупки, — и совершенно не нужно знать, что внутри они называются Tag,
 * Folder и DocRegisterItem. Раньше в разделе «что хранится» стояли ровно эти
 * английские слова, и человек упирался в них на первой же статье.
 *
 * Английские имена при этом никуда не делись: они по-прежнему записаны в
 * статьях и по-прежнему сверяются с базой данных набором проверок
 * (scripts/test-handbook.ts). Переименовали таблицу — проверка падает, статью
 * правят. Просто человеку показывается перевод, а не исходное имя.
 *
 * Отсюда правило: у каждого имени, встречающегося в статьях, должен быть
 * перевод. Отсутствие перевода — тоже провал проверки, иначе английские слова
 * начнут просачиваться обратно по одному.
 */

/** Что хранится: имя в базе → как это называют люди. */
export const THING_RU: Record<string, string> = {
  AppSetting: 'настройка программы',
  BlankTemplate: 'шаблон бланка подбора',
  BlankDocTemplate: 'шаблон документа с параметрами',
  BlankDocBody: 'версия шаблона',
  BlankMade: 'сделанный по шаблону документ',
  PositionLink: 'чем управляет шкаф',
  CatalogClass: 'класс оборудования',
  CatalogComponent: 'комплектующее из Каталога',
  CatalogFamily: 'семейство оборудования',
  CatalogLearn: 'выученный выбор подбора',
  CatalogManufacturer: 'производитель',
  CatalogProduct: 'изделие Каталога',
  CatalogRevision: 'снимок правки справочника',
  CatalogTagRule: 'правило кода в теге',
  ImportProfile: 'формат таблицы заказчика',
  SelectionBatch: 'отменяемое действие в ведомости',
  SelectionIssue: 'выпуск бланков',
  SelectionItem: 'позиция ведомости подбора',
  SelectionList: 'ведомость подбора',
  AppUpdate: 'обновление программы',
  ChatAttachment: 'файл из чата',
  ChatGroup: 'группа чата',
  ChatMessage: 'сообщение чата',
  ChatRead: 'отметка «прочитано до»',
  ChatFolder: 'своя папка разговоров',
  ChatDraft: 'черновик разговора',
  ChatMention: 'упоминание в сообщении',
  ChatMemberSetting: 'закреп, «без звука» и архив разговора',
  ComponentElement: 'элемент оборудования',
  ConstructorDoc: 'таблица или текстовый документ',
  ConstructorDocVersion: 'версия книги',
  Dictionary: 'справочник значений',
  DictionaryItem: 'значение справочника',
  DocRegister: 'реестр документов',
  DocRegisterItem: 'строка реестра документов',
  DocRegisterItemRevision: 'выпуск ревизии строки реестра',
  DocRegisterItemEvent: 'запись истории статуса и выпусков',
  DocRemark: 'замечание заказчика',
  DocObjectBinding: 'привязка документа к объекту программы',
  DocFileLink: 'связь файла со строкой реестра',
  DocflowSettings: 'настройки документооборота проекта',
  DocflowPlan: 'план действий документооборота',
  DocflowKitRow: 'строка комплекта документов',
  DocStandard: 'стандарт документооборота',
  Equipment: 'оборудование',
  EquipmentHistory: 'история оборудования',
  EquipmentRecord: 'установка или отдельное изделие',
  EquipmentSystem: 'система оборудования',
  FeedbackAttachment: 'вложение обращения',
  FeedbackComment: 'сообщение в обращении',
  FeedbackEvent: 'событие обращения',
  FeedbackOutbox: 'очередь уведомлений об обращениях',
  FeedbackReadState: 'личная отметка «прочитано» в обращении',
  FeedbackReport: 'обращение',
  FeedbackUpload: 'загружаемый файл обращения',
  FileNode: 'файл',
  PdfMarkup: 'пометка на чертеже',
  FileChunk: 'кусок содержимого файла',
  FileVersion: 'прежняя версия файла',
  PdfMarkupTransfer: 'отметка о переносе замечания в сам файл',
  Folder: 'папка',
  MailAccount: 'почтовый ящик',
  MailActivity: 'событие в переписке',
  MailAttachment: 'вложение письма',
  MailDraft: 'черновик письма',
  MailFolder: 'папка почты',
  MailMessage: 'письмо',
  MailSeenLocal: 'личная отметка «прочитано»',
  MailSignature: 'подпись в письме',
  MailSignatureImage: 'картинка в подписи',
  MailThreadState: 'состояние переписки',
  Monoblock: 'моноблок',
  NoteShare: 'доступ к заметке',
  Notification: 'уведомление',
  Project: 'проект',
  Role: 'роль сотрудника',
  ProgramError: 'ошибка программы: одинаковые сбои вместе',
  ProgramLog: 'запись о сбое или действии',
  SystemChangeLog: 'запись журнала изменений',
  Tag: 'тег',
  TagBook: 'правила тегов проекта',
  TagTemplate: 'шаблон обозначения',
  TagPosition: 'внутренний тег позиции',
  TagClassCode: 'код класса',
  TagKipRule: 'шаблон КИП',
  TagDesignation: 'тег проекта',
  TagIssueBatch: 'выдача тегов',
  TagImportBatch: 'пакет сверки реестра',
  TagImportRow: 'строка пакета сверки',
  TagRegistry: 'реестр тегов проектировщика',
  TagRegistryMask: 'маска проектных тегов',
  User: 'сотрудник',
  UserNote: 'заметка',
};

/**
 * Чем связаны. Служебные имена полей заменяем на то, что связь означает.
 *
 * Пары, где связь описана словами уже в самой статье («вложенные папки»),
 * оставляем как есть: переводить там нечего.
 */
export const LINK_RU: Record<string, string> = {
  // Записи из нескольких полей — целиком: по отдельности они читаются хуже
  'mainTags и additionalTags': 'помечен этими тегами',
  'senderId и receiverId': 'от кого и кому',
  'authorId и assigneeId': 'кто написал и кто разбирает',
  'reportId и userId — личная отметка прочтения': 'к какому обращению и чья отметка',

  accountId: 'лежит в этом ящике',
  classId: 'относится к этому классу оборудования',
  familyId: 'подобрано из этого семейства',
  listId: 'входит в эту ведомость подбора',
  manufacturerId: 'выпускает этот производитель',
  templateId: 'выпускается по этому шаблону',
  reportId: 'к какому обращению',
  chatGroupId: 'написано в этой группе',
  threadRootId: 'ответ в ветке этого сообщения',
  createdById: 'кто создал',
  updatedById: 'кто изменил',
  dictionaryId: 'из этого справочника',
  docId: 'относится к этой книге',
  elementId: 'описывает этот элемент',
  equipmentId: 'указывает на это оборудование',
  folderId: 'лежит в этой папке',
  linkedElementId: 'привязано к этому элементу',
  messageId: 'относится к этому письму',
  monoblockId: 'входит в этот моноблок',
  fileId: 'на каком файле стоит',
  markupId: 'какое замечание',
  noteId: 'относится к этой заметке',
  ownerId: 'чьё это',
  parentId: 'вложено сюда',
  projectId: 'принадлежит этому проекту',
  registerId: 'входит в этот реестр документов',
  systemId: 'входит в эту систему',
};

/** Русское имя хранимого; неизвестное отдаём как есть. */
export function thingRu(name: string): string {
  return THING_RU[name] || name;
}

/**
 * Русское описание связи.
 *
 * В статьях встречаются и составные записи вида «createdById и updatedById»
 * или «parentId — вложенные папки». Разбираем их по частям: имя поля
 * переводим, пояснение по-русски оставляем как есть.
 */
export function linkRu(via: string): string {
  const src = String(via || '').trim();
  if (!src) return '';
  if (LINK_RU[src]) return LINK_RU[src];

  // Пояснение после тире уже написано для человека
  const dash = src.split(/\s+—\s+/);
  if (dash.length > 1) return dash.slice(1).join(' — ');

  const parts = src.split(/\s+и\s+/).map((p) => p.trim());
  const named = parts.map((p) => LINK_RU[p]).filter(Boolean);
  if (named.length === parts.length) return named.join(' и ');

  // Не поле, а фраза («mainTags и additionalTags») — оставляем как написано
  return src;
}

/** Имена, у которых ещё нет перевода. Для набора проверок. */
export function missingNames(used: string[]): string[] {
  return used.filter((n) => !THING_RU[n]);
}
