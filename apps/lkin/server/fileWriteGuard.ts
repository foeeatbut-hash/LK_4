/**
 * Общие запреты на запись файлов и папок — одно место для всех путей записи.
 *
 * Запрет записи в архивный проект раньше жил только в Проводнике
 * (explorerRpc.ts) и в сервисном хранилище. Архивы, «Вложение → в Проводник»,
 * «Новый файл» и сохранение Офиса его не знали и клали файлы в архивный проект
 * (C-new3). Теперь все они спрашивают здесь, и текст отказа у всех один.
 *
 * Тут же тексты отказа по правам «Загрузка файлов» и «Удаление файлов и
 * папок»: общий шлюз прав (server.ts + permRoutes.ts) — первая защита, а
 * обработчики повторяют проверку сами, чтобы маршрут, забытый в таблице, не
 * оказался открыт всем.
 */

export const ARCHIVED_PROJECT_TEXT = 'Проект в архиве: его папка открыта только для чтения. Верните проект в работу в программе «Проекты».';
export const DISK_WRITE_TEXT = 'Общий диск открыт всем на чтение, а класть и удалять на нём — по праву «Общий диск». Его выдаёт администратор в разделе «Сотрудники».';
export const UPLOAD_RIGHT_TEXT = 'Недостаточно прав: «Загрузка файлов». Обратитесь к администратору.';
export const DELETE_RIGHT_TEXT = 'Недостаточно прав: «Удаление файлов и папок». Обратитесь к администратору.';

/** Проект в архиве: в его папки не пишут ни Проводник, ни архивы, ни вложения, ни Офис */
export async function projectWriteRefusal(prisma: any, projectId: string | null | undefined): Promise<string> {
  if (!projectId) return '';
  const project = await prisma.project.findUnique({ where: { id: String(projectId) }, select: { status: true } });
  return project?.status === 'ARCHIVED' ? ARCHIVED_PROJECT_TEXT : '';
}

/** То же по папке: проект берётся у папки. Корень раздела (папки нет) проекту не принадлежит */
export async function folderWriteRefusal(prisma: any, folderId: string | null | undefined): Promise<string> {
  if (!folderId) return '';
  const folder = await prisma.folder.findUnique({ where: { id: String(folderId) }, select: { projectId: true } });
  return projectWriteRefusal(prisma, folder?.projectId);
}

/** То же по файлу: проект — у его папки */
export async function fileWriteRefusal(prisma: any, fileId: string | null | undefined): Promise<string> {
  if (!fileId) return '';
  const file = await prisma.fileNode.findUnique({ where: { id: String(fileId) }, select: { folderId: true } });
  return folderWriteRefusal(prisma, file?.folderId);
}

/**
 * Есть ли у сотрудника право — для второй защиты в обработчиках.
 *
 * `can` (userCan в server.ts) синхронный и в LK_3 смотрел только личные права, без
 * прав должностей (S1, правит SEC). Поэтому, где сервер передал `may` — асинхронную
 * проверку тем же способом, что у общего шлюза (должность + личное), — берём её:
 * иначе вторая защита отказывала бы тем, кого шлюз законно пропустил.
 */
export interface FeatureDeps {
  can: (user: any, feature: string) => boolean;
  may?: (user: any, feature: string) => Promise<boolean>;
}
export async function hasFeature(deps: FeatureDeps, user: any, feature: string): Promise<boolean> {
  return deps.may ? deps.may(user, feature) : deps.can(user, feature);
}
