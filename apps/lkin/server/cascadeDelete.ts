/**
 * Каскадное удаление, объявленное в схеме, — руками (R2S-10).
 *
 * В prisma/schema*.prisma у 29 связей стоит `onDelete: Cascade` (и у 5 —
 * `SetNull`), но автомиграция (server/schema-sync.ts) создаёт внешние ключи
 * только у скрытых таблиц «многие ко многим». На свежей SQLite и на части
 * общих баз этих ключей нет: удаление родителя оставляет детей без хозяина —
 * сообщения удалённого сотрудника, куски файлов, строки истории. На PostgreSQL,
 * собранной скриптом db-setup, те же ключи есть, и база удаляет детей сама.
 * Чтобы все базы вели себя одинаково, маршрут, удаляющий родителя, зовёт
 * deleteWithCascade: дети удаляются (или отвязываются) явно, в той же транзакции.
 *
 * Внешние ключи живым таблицам здесь не добавляются: ADD CONSTRAINT на базе с
 * уже висячими строками упадёт или потребует их удалить — это отдельная
 * проверенная миграция (см. заметки SEC).
 *
 * Таблица сверяется со схемой набором scripts/test-sec-fixes.ts: новая связь с
 * каскадом в схеме без строки здесь — провал проверки.
 */

type Link = { child: string; field: string };

/** Родитель → дети, которых база удалила бы вместе с ним (onDelete: Cascade) */
export const CASCADE_CHILDREN: Record<string, Link[]> = {
  Project: [
    { child: 'ConstructorDoc', field: 'projectId' }, { child: 'Dictionary', field: 'projectId' },
    { child: 'TagTemplate', field: 'projectId' }, { child: 'Folder', field: 'projectId' },
    { child: 'Tag', field: 'projectId' }, { child: 'EquipmentSystem', field: 'projectId' },
    { child: 'ChatGroup', field: 'projectId' },
  ],
  ConstructorDoc: [{ child: 'ConstructorDocVersion', field: 'docId' }],
  DocRegister: [{ child: 'DocRegisterItem', field: 'registerId' }],
  DocRegisterItem: [{ child: 'DocflowKitRow', field: 'itemId' }],
  Dictionary: [{ child: 'DictionaryItem', field: 'dictionaryId' }],
  DictionaryItem: [{ child: 'DictionaryItem', field: 'parentId' }],
  Folder: [{ child: 'Folder', field: 'parentId' }, { child: 'FileNode', field: 'folderId' }],
  FileNode: [{ child: 'PdfMarkup', field: 'fileId' }, { child: 'FileChunk', field: 'fileId' }],
  EquipmentSystem: [{ child: 'Monoblock', field: 'systemId' }],
  Monoblock: [{ child: 'ComponentElement', field: 'monoblockId' }],
  ComponentElement: [{ child: 'EquipmentHistory', field: 'elementId' }],
  EquipmentXmlSource: [{ child: 'EquipmentXmlCandidate', field: 'sourceId' }],
  EquipmentXmlCandidate: [{ child: 'EquipmentXmlApplication', field: 'candidateId' }],
  ChatGroup: [{ child: 'ChatTopic', field: 'groupId' }, { child: 'ChatMessage', field: 'chatGroupId' }],
  User: [{ child: 'UserShellState', field: 'userId' }, { child: 'ChatMessage', field: 'senderId' }, { child: 'ChatMessage', field: 'receiverId' }],
  ChatMessage: [{ child: 'ChatAttachment', field: 'messageId' }, { child: 'GuideReply', field: 'messageId' }],
  CalEvent: [{ child: 'CalGuest', field: 'eventId' }],
  FeedbackUpload: [{ child: 'FeedbackUploadChunk', field: 'uploadId' }],
};

/** Родитель → дети, у которых ссылка на него обнуляется (onDelete: SetNull) */
export const SET_NULL_CHILDREN: Record<string, Link[]> = {
  Equipment: [{ child: 'Tag', field: 'equipmentId' }],
  ChatTopic: [{ child: 'ChatMessage', field: 'topicId' }],
  ComponentElement: [{ child: 'ChatMessage', field: 'linkedElementId' }],
  Project: [{ child: 'ChatMessage', field: 'linkedProjectId' }],
  ChatMessage: [{ child: 'ChatMessage', field: 'replyToId' }],
};

const delegate = (model: string) => model.charAt(0).toLowerCase() + model.slice(1);

/** Таблицу ребёнка создают лениво при первом обращении (обращения, Помощник): нет таблицы — нет и детей */
const missingTable = (e: any): boolean => e?.code === 'P2021' || /no such table|does(?:n't| not) exist/i.test(String(e?.message || ''));
async function onChild<T>(run: () => Promise<T>, fallback: T): Promise<T> {
  try { return await run(); } catch (e) { if (missingTable(e)) return fallback; throw e; }
}

/**
 * Удаляет записи `model` с этими id вместе с каскадом из схемы: сначала самых
 * дальних потомков, потом родителей. Можно звать с транзакцией (tx) или с клиентом. Возвращает,
 * сколько строк каждой модели удалено. На PostgreSQL ошибка внутри транзакции
 * обрывает её, поэтому пропуск ещё не созданной таблицы надёжен только вне транзакции.
 */
export async function deleteWithCascade(tx: any, model: string, ids: string[], counts: Record<string, number> = {}, seen = new Set<string>()): Promise<Record<string, number>> {
  const todo = [...new Set(ids.map(String))].filter(id => !seen.has(`${model}:${id}`));
  if (!todo.length) return counts;
  for (const id of todo) seen.add(`${model}:${id}`);
  for (const link of SET_NULL_CHILDREN[model] || []) {
    await onChild(() => tx[delegate(link.child)].updateMany({ where: { [link.field]: { in: todo } }, data: { [link.field]: null } }), null);
  }
  for (const link of CASCADE_CHILDREN[model] || []) {
    // У листа (куски файла, строки истории) своих детей нет — удаляем одним запросом, без списка id
    if (!CASCADE_CHILDREN[link.child] && !SET_NULL_CHILDREN[link.child]) {
      const r: any = await onChild(() => tx[delegate(link.child)].deleteMany({ where: { [link.field]: { in: todo } } }), { count: 0 });
      counts[link.child] = (counts[link.child] || 0) + Number(r?.count || 0);
      continue;
    }
    const rows: any[] = await onChild(() => tx[delegate(link.child)].findMany({ where: { [link.field]: { in: todo } }, select: { id: true } }), []);
    if (rows.length) await deleteWithCascade(tx, link.child, rows.map((r: any) => String(r.id)), counts, seen);
  }
  const r = await tx[delegate(model)].deleteMany({ where: { id: { in: todo } } });
  counts[model] = (counts[model] || 0) + Number(r?.count || 0);
  return counts;
}
