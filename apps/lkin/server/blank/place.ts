/**
 * Шаблон бланка как файл для редактора Офиса.
 *
 * Редакторы умеют работать с файлом на диске: автосохранение, «кто правит», прежние
 * версии, уберечь правки при сбое. Шаблон живёт в базе, поэтому на диске у него
 * рабочая копия в папке данных LK-in: перед открытием она берётся из базы, а каждая
 * запись сначала ложится в базу. Адрес файла — { lk-templates, <проект>/<шаблон>/имя }.
 */
import { mkdir, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { TEMPLATE_ROOT } from '../../office/blank/types.js';
import { appDataDir } from '../dataDir.js';
import { getPrisma } from '../context.js';
import { isPrivilegedUser } from '../accessPolicy.js';
import { DiskError, keepFiles, type DiskPlace } from '../diskOffice/resolve.js';
import { inTurn, shaOf } from '../diskOffice/store.js';
import { safeName } from '../officeHostApps.js';
import { canSeeProject } from '../routes/members.js';
import { bodyOf, extOf, saveBody } from './store.js';

/** Взять из базы, если на диске не та редакция. Подмена файла целиком: читатель не увидит половину */
async function pull(row: any, path: string): Promise<void> {
  await inTurn(`template:${row.id}`, async () => {
    if ((await shaOf(path).catch(() => null))?.sha256 === row.sha) return;
    const bytes = await bodyOf(row.id, row.rev);
    const dir = dirname(path);
    await mkdir(dir, { recursive: true });
    const tmp = join(dir, `.${randomUUID()}`);
    await writeFile(tmp, bytes);
    await rename(tmp, path);
    // Шаблон переименовали: рабочая копия под прежним именем больше не нужна
    for (const n of await readdir(dir)) if (join(dir, n) !== path && n[0] !== '.') await rm(join(dir, n), { force: true }).catch(() => undefined);
  });
}

export function setupTemplatePlaces(mayEdit: (user: any) => boolean): void {
  keepFiles(TEMPLATE_ROOT, async (ref, user): Promise<DiskPlace> => {
    const [projectId, id] = String(ref.relativePath || '').split('/');
    if (!user?.id) throw new DiskError(401, 'LOGIN', 'Требуется вход в систему');
    const row = id ? await getPrisma().blankDocTemplate.findUnique({ where: { id } }) : null;
    if (!row || row.projectId !== projectId) throw new DiskError(404, 'NOT_FOUND', 'Такого шаблона нет: его удалили или он в другом проекте');
    if (!(await canSeeProject(String(user.id), projectId, isPrivilegedUser(user)))) throw new DiskError(403, 'DENIED', 'Нет доступа к проекту этого шаблона');
    const name = `${safeName(row.name)}${extOf(row.format)}`;
    const absolutePath = join(appDataDir(), 'office', 'templates', row.id, name);
    await pull(row, absolutePath);
    const allowed = mayEdit(user);
    return {
      absolutePath, name, network: false, writable: allowed && !row.archivedAt,
      reason: row.archivedAt ? 'Шаблон в корзине' : allowed ? '' : 'Менять шаблоны может тот, кому дано право «Шаблоны бланков»',
      keeper: {
        room: `template-${row.id}`,
        save: async (bytes, baseSha) => {
          const fresh = await getPrisma().blankDocTemplate.findUnique({ where: { id: row.id } });
          const saved = fresh && fresh.sha === baseSha ? await saveBody(fresh, bytes, baseSha, { id: String(user.id), name: String(user.name || '') }) : null;
          if (!saved) throw new DiskError(409, 'CHANGED', 'Шаблон изменили в другом месте, пока он был открыт здесь', { currentSha256: fresh?.sha || '' });
        },
      },
    };
  });
}
