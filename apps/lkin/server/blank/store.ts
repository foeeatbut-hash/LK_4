/**
 * Шаблоны бланков в базе: файл Word или Excel по редакциям, правила, история.
 *
 * Содержимое лежит кусками (пакет MySQL ограничен) и пишется одной транзакцией
 * вместе с номером редакции. Правка из редактора сверяется с хешем, с которого
 * началась: двое на разных компьютерах друг друга не затрут.
 */
import { createHash, randomUUID } from 'node:crypto';
import type { BlankFormat, BlankRules, BlankTemplateView } from '../../office/blank/types.js';
import { AppError, broadcast, getPrisma } from '../context.js';
import { retryDeadlock } from '../dbRetry.js';
import { lockRows } from '../explorerCore.js';

const CHUNK = 1024 * 1024;
const KEEP_REVISIONS = 20;
const SAME_SITTING_MS = 10 * 60_000;
export const MAX_TEMPLATE = 40 * 1024 * 1024;
export const sha256 = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex');

export interface Actor { id: string | null; name: string }
export type TemplateView = BlankTemplateView;

export const cleanRules = (raw: any): BlankRules => ({
  mode: raw?.mode === 'one' ? 'one' : 'each', forClass: String(raw?.forClass || '').slice(0, 60),
  filter: String(raw?.filter || '').slice(0, 2000), fileName: String(raw?.fileName || '').slice(0, 500),
});
const json = (s: string): any => { try { return JSON.parse(s || '{}'); } catch { return {}; } };

export const viewOf = (r: any): TemplateView => ({
  id: r.id, projectId: r.projectId, name: r.name, note: r.note, shelf: r.shelf, format: r.format === 'excel' ? 'excel' : 'word', rules: cleanRules(json(r.rules)), rulesRev: r.rulesRev,
  rev: r.rev, sha: r.sha, size: r.size, hasScript: !!r.script, createdBy: r.createdByName, updatedBy: r.updatedByName,
  createdAt: new Date(r.createdAt).toISOString(), updatedAt: new Date(r.updatedAt).toISOString(), archived: !!r.archivedAt,
});
export const extOf = (format: BlankFormat): string => (format === 'excel' ? '.xlsx' : '.docx');
export const announce = (projectId: string, templateId = ''): void => broadcast('blanks:changed', { projectId, templateId });

export async function templateRow(projectId: string, id: string): Promise<any> {
  const row = await getPrisma().blankDocTemplate.findUnique({ where: { id } });
  if (!row || row.projectId !== projectId) throw new AppError(404, 'Такого шаблона нет: его удалили или он в другом проекте');
  return row;
}
export async function listTemplates(projectId: string): Promise<TemplateView[]> {
  const rows = await getPrisma().blankDocTemplate.findMany({ where: { projectId }, orderBy: [{ shelf: 'asc' }, { createdAt: 'asc' }] });
  return rows.map(viewOf);
}

async function putBody(tx: any, templateId: string, rev: number, bytes: Buffer, sha: string, by: string): Promise<void> {
  for (let idx = 0, from = 0; from < bytes.length; idx++, from += CHUNK) {
    await tx.blankDocBody.create({ data: { id: randomUUID(), templateId, rev, idx, data: bytes.subarray(from, from + CHUNK), sha, size: bytes.length, byName: by, at: new Date() } });
  }
}

export interface NewTemplate { projectId: string; name: string; note?: string; shelf?: string; format: BlankFormat; rules: BlankRules; script?: string; bytes: Buffer }

/** Имя шаблона в проекте одно: занятое становится «Имя (2)» */
async function freeName(tx: any, projectId: string, wanted: string, exceptId = ''): Promise<string> {
  const base = String(wanted || '').replace(/\s+/g, ' ').trim().slice(0, 120) || 'Новый шаблон';
  const rows = await tx.blankDocTemplate.findMany({ where: { projectId, archivedAt: null }, select: { id: true, name: true } });
  const taken = new Set(rows.filter((r: any) => r.id !== exceptId).map((r: any) => String(r.name).toLowerCase()));
  for (let n = 1; ; n++) { const s = n === 1 ? base : `${base} (${n})`; if (!taken.has(s.toLowerCase())) return s; }
}

export async function createTemplate(t: NewTemplate, by: Actor): Promise<TemplateView> {
  if (t.bytes.length > MAX_TEMPLATE) throw new AppError(413, `Файл шаблона больше ${MAX_TEMPLATE / 1048576} МБ`);
  const id = randomUUID();
  const sha = sha256(t.bytes);
  const row = await retryDeadlock(() => getPrisma().$transaction(async (tx: any) => {
    // Двое создают шаблоны разом: по очереди второй увидит имя первого и получит «(2)»
    await lockRows(tx, 'Project', [t.projectId]);
    const made = await tx.blankDocTemplate.create({ data: {
      id, projectId: t.projectId, name: await freeName(tx, t.projectId, t.name), note: t.note || '', shelf: String(t.shelf || '').trim().slice(0, 80), format: t.format,
      rules: JSON.stringify(cleanRules(t.rules)), script: t.script || '', rev: 1, sha, size: t.bytes.length,
      createdById: by.id, createdByName: by.name, updatedByName: by.name, createdAt: new Date(), updatedAt: new Date(),
    } });
    await putBody(tx, id, 1, t.bytes, sha, by.name);
    return made;
  }, { maxWait: 15_000, timeout: 60_000 }));
  announce(t.projectId, id);
  return viewOf(row);
}

export async function bodyOf(templateId: string, rev: number): Promise<Buffer> {
  const parts = await getPrisma().blankDocBody.findMany({ where: { templateId, rev }, orderBy: { idx: 'asc' }, select: { data: true } });
  if (!parts.length) throw new AppError(404, 'Файла этого шаблона в базе нет');
  return Buffer.concat(parts.map((p: any) => Buffer.from(p.data)));
}

/** null — шаблон за это время изменили: пусть решает человек */
export async function saveBody(row: any, bytes: Buffer, baseSha: string, by: Actor, keepScript = false): Promise<TemplateView | null> {
  if (bytes.length > MAX_TEMPLATE) throw new AppError(413, `Файл шаблона больше ${MAX_TEMPLATE / 1048576} МБ`);
  const sha = sha256(bytes);
  if (sha === row.sha) return viewOf(row);
  const db = getPrisma();
  const saved = await db.$transaction(async (tx: any) => {
    const now = new Date();
    const last = await tx.blankDocBody.findFirst({ where: { templateId: row.id, rev: row.rev }, orderBy: { idx: 'asc' }, select: { at: true, byName: true } });
    const r = await tx.blankDocTemplate.updateMany({
      where: { id: row.id, sha: baseSha, rev: row.rev },
      // Файл поправили руками: код, из которого его собрали, ему больше не соответствует
      data: { rev: row.rev + 1, sha, size: bytes.length, updatedByName: by.name, updatedAt: now, ...(keepScript ? {} : { script: '' }) },
    });
    if (r.count !== 1) return null;
    await putBody(tx, row.id, row.rev + 1, bytes, sha, by.name);
    // Автосохранение пишет часто: за один присест остаётся одна прежняя редакция
    const revs: any[] = await tx.blankDocBody.findMany({ where: { templateId: row.id, idx: 0, rev: { lt: row.rev } }, orderBy: { rev: 'desc' }, select: { rev: true, at: true, byName: true } });
    const drop: number[] = revs.slice(KEEP_REVISIONS).map((x) => x.rev);
    if (last && revs[0] && last.byName === revs[0].byName && new Date(last.at).getTime() - new Date(revs[0].at).getTime() < SAME_SITTING_MS && revs[0].rev !== 1) drop.push(row.rev);
    if (drop.length) await tx.blankDocBody.deleteMany({ where: { templateId: row.id, rev: { in: drop } } });
    return tx.blankDocTemplate.findUnique({ where: { id: row.id } });
  }, { timeout: 60_000 });
  if (!saved) return null;
  announce(row.projectId, row.id);
  return viewOf(saved);
}

export async function saveRules(projectId: string, id: string, rulesRev: number, p: { name?: string; note?: string; shelf?: string; rules?: BlankRules }, by: Actor): Promise<TemplateView> {
  const db = getPrisma();
  const row = await templateRow(projectId, id);
  const r = await db.blankDocTemplate.updateMany({
    where: { id, rulesRev },
    data: {
      ...(p.name !== undefined ? { name: await freeName(db, projectId, p.name, id) } : {}), ...(p.note !== undefined ? { note: String(p.note).slice(0, 2000) } : {}),
      ...(p.shelf !== undefined ? { shelf: String(p.shelf).trim().slice(0, 80) } : {}), ...(p.rules ? { rules: JSON.stringify(cleanRules({ ...json(row.rules), ...p.rules })) } : {}),
      rulesRev: rulesRev + 1, updatedByName: by.name, updatedAt: new Date(),
    },
  });
  if (r.count !== 1) throw new AppError(409, `Настройки шаблона только что изменил ${row.updatedByName || 'другой сотрудник'}. Показаны свежие, повторите правку`);
  announce(projectId, id);
  return viewOf(await templateRow(projectId, id));
}

export async function archiveTemplate(projectId: string, id: string, on: boolean): Promise<void> {
  const row = await templateRow(projectId, id);
  await getPrisma().blankDocTemplate.updateMany({ where: { id }, data: { archivedAt: on ? new Date() : null, ...(on ? {} : { name: await freeName(getPrisma(), projectId, row.name, id) }) } });
  announce(projectId, id);
}

export async function revisions(projectId: string, id: string): Promise<Array<{ rev: number; at: string; by: string; size: number; current: boolean }>> {
  const row = await templateRow(projectId, id);
  const list = await getPrisma().blankDocBody.findMany({ where: { templateId: id, idx: 0 }, orderBy: { rev: 'desc' }, select: { rev: true, at: true, byName: true, size: true } });
  return list.map((x: any) => ({ rev: x.rev, at: new Date(x.at).toISOString(), by: x.byName, size: x.size, current: x.rev === row.rev }));
}
