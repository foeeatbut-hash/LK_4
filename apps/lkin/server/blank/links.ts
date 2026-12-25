/**
 * Запись связей «чем управляет шкаф».
 *
 * Один шкаф могут править с двух компьютеров сразу, поэтому окно присылает и то, что
 * человек видел, и то, что он оставил, а пишется только разница. Связь, которую тем
 * временем добавил сосед, в разницу не попадает и убранной не считается.
 */
import { getPrisma } from '../context.js';
import { retryDeadlock } from '../dbRetry.js';
import { lockRows } from '../explorerCore.js';
import type { ProjectBlankWorld } from './data.js';

export interface LinkEdit { from: string; was?: string[]; to: string[] }

export async function saveLinks(projectId: string, world: ProjectBlankWorld, edit: LinkEdit, by: string): Promise<void> {
  const { from } = edit;
  const now = world.positions.get(from)!.links;
  const known = (list: string[]) => new Set(list.filter((k) => k !== from && world.positions.has(k)));
  const was = known(edit.was ?? now);
  const want = known(edit.to);
  // Убранное запоминаем отметкой, а не удалением строки: иначе связь с холста или из
  // установки, которую программа находит сама, вернулась бы
  const marks = new Map<string, boolean>();
  for (const k of want) if (!was.has(k)) marks.set(k, false);
  for (const k of was) if (!want.has(k)) marks.set(k, true);
  if (!marks.size) return;
  // Внутри установки программа гадает, только пока человек ничего не отметил. Что он оставил
  // из её догадки, становится его отметкой, но поверх чужой отметки не ложится
  const guessed = now.filter((k) => !marks.has(k) && world.origins.get(`${from}\n${k}`) === 'inside');
  await retryDeadlock(() => getPrisma().$transaction(async (tx: any) => {
    await lockRows(tx, 'Project', [projectId]);
    const rows: any[] = await tx.positionLink.findMany({ where: { projectId, fromKey: from } });
    const old = new Map(rows.map((r) => [String(r.toKey), r]));
    const stamp = { createdByName: by, createdAt: new Date() };
    for (const [toKey, off] of marks) {
      const r = old.get(toKey);
      if (r && r.off !== off) await tx.positionLink.update({ where: { id: r.id }, data: { off, ...stamp } });
    }
    const fresh = [...marks, ...guessed.map((k) => [k, false] as [string, boolean])].filter(([k]) => !old.has(k));
    if (fresh.length) await tx.positionLink.createMany({ data: fresh.map(([toKey, off]) => ({ projectId, fromKey: from, toKey, off, ...stamp })) });
  }, { maxWait: 15_000, timeout: 30_000 }));
}
