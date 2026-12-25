/**
 * Загрузка заполненной книги атрибутов E3 (docs/e3-integration.md, 9.1).
 *
 * Два шага (flux-data-safety): `plan` читает книгу и называет, что изменится, —
 * ничего не пишет; `apply` пересчитывает тот же план по свежим данным и пишет
 * одной транзакцией. Данные КИП ложатся правками «Оборудования» в группу «КИП»
 * позиции (server/equipment/store.ts). Окну возвращаются обратные правки: отмена
 * загрузки отправляет их тем же путём, что и любую другую правку состава.
 *
 * Книга приходит уже прочитанной окном (листы в виде таблиц) и проверяется как
 * чужой ввод: размеры ограничены, ключи строк сверяются с проектом.
 */
import type { Express, Request, Response } from 'express';
import { getPrisma, sendError } from '../context.js';
import { isPrivilegedUser } from '../accessPolicy.js';
import { canSeeProject } from './members.js';
import { catalogSetting } from '../catalogWorkspace.js';
import { invert, ownerKey, type Change } from '../../equipment/units/docs.js';
import { saveChanges } from '../equipment/store.js';
import { readElements, type TreeElement } from '../equipment/tree.js';
import { cardActor } from './projectCard.js';
import { assertEquipmentPerm } from '../equipmentPermission.js';
import type { E3Attribute, E3AttributeBook } from '../../e3/attributes.js';
import { KIP_GROUP, kipOf, planUpload, readBook, type BookSheet, type UploadPlan, type UploadPosition } from '../../e3/attributeUpload.js';

const MAX_SHEETS = 40;
const MAX_ROWS = 50_000;
const MAX_COLS = 600;

class Refusal extends Error { constructor(public status: number, message: string) { super(message); } }

/** Листы из запроса: ограниченные по размеру таблицы, ячейки — строки */
function sheetsOf(raw: unknown): BookSheet[] {
  if (!Array.isArray(raw) || !raw.length) throw new Refusal(400, 'Не передана книга');
  if (raw.length > MAX_SHEETS) throw new Refusal(400, `В книге больше ${MAX_SHEETS} листов`);
  let rows = 0;
  return raw.map((s: any) => {
    const aoa = Array.isArray(s?.aoa) ? s.aoa : [];
    rows += aoa.length;
    if (rows > MAX_ROWS) throw new Refusal(400, `В книге больше ${MAX_ROWS} строк`);
    return {
      name: String(s?.name ?? '').slice(0, 100),
      aoa: aoa.map((r: any) => (Array.isArray(r) ? r.slice(0, MAX_COLS).map((c: any) => (typeof c === 'string' ? c.slice(0, 1000) : c == null ? '' : String(c))) : [])),
    };
  });
}

interface Loaded { plan: UploadPlan; issues: string[]; byId: Map<string, TreeElement> }

export function registerE3AttributeUploadRoutes(app: Express, deps: { loadBook?: (db: any) => Promise<E3Attribute[]> } = {}): void {
  const loadBook = deps.loadBook || (async (db: any) => ((await catalogSetting(db, 'e3_attributes', { items: [] })) as E3AttributeBook).items || []);

  /** Позиции проекта и план по книге. Одна функция на оба шага: запись пишет ровно то, что план показал бы сейчас */
  async function build(req: Request, sheetsRaw: unknown): Promise<Loaded> {
    const me = (req as any).authUser;
    if (!me?.id) throw new Refusal(401, 'Нужно войти в программу');
    const projectId = String(req.params.projectId || '');
    if (!projectId || !(await canSeeProject(String(me.id), projectId, isPrivilegedUser(me)))) throw new Refusal(403, 'Нет доступа к проекту. Попросите добавить вас в состав.');
    const db = getPrisma();
    const read = readBook(sheetsOf(sheetsRaw));
    const byId = new Map((await readElements(db, projectId)).map((c) => [c.id, c]));
    const positions: UploadPosition[] = [...byId.values()].map((c) => {
      const tags = c.tags.map((t) => t.identifier);
      return { id: c.id, cls: c.equipClass, tags, label: tags[0] || c.name || c.itemCode, kip: kipOf(c.specs) };
    });
    return { plan: planUpload(read, await loadBook(db), positions), issues: read.issues, byId };
  }

  const run = (fn: (req: Request, res: Response) => Promise<void>) => async (req: Request, res: Response) => {
    try { await fn(req, res); } catch (e: any) { sendError(res, e, e instanceof Refusal ? e.status : 500); }
  };

  app.post('/api/projects/:projectId/e3-attribute-upload/plan', run(async (req, res) => {
    const { plan, issues } = await build(req, req.body?.sheets);
    res.json({ plan, issues });
  }));

  app.post('/api/projects/:projectId/e3-attribute-upload/apply', run(async (req, res) => {
    // R2S-4: книга переписывает характеристики многих позиций разом — нужно право
    // на их правку, а не только участие в проекте (вторая защита после таблицы прав)
    try { await assertEquipmentPerm(req, 'equipment.manage'); } catch (e: any) { throw new Refusal(403, e.message); }
    const { plan, issues, byId } = await build(req, req.body?.sheets);
    if (!plan.writes.length) throw new Refusal(409, 'Книга ничего не меняет — записывать нечего');
    // У каждой правки стоит прежнее значение: если коллега успел изменить то же место, не пишется ничего
    const changes: Change[] = plan.writes.flatMap((w) => {
      const el = byId.get(w.id)!, had = kipOf(el.specs);
      return w.changes.map((c): Change => ({ op: 'set', key: ownerKey(el.key), sec: 'edits', at: `${el.key}|${KIP_GROUP}|${c.attr}`, was: had[c.attr], now: c.after }));
    });
    await saveChanges(String(req.params.projectId), { changes, give: [], drop: [] }, cardActor(req));
    res.json({ ok: true, undo: invert(changes), written: plan.writes.length, values: changes.length, errors: plan.errors, notes: plan.notes, issues });
  }));
}
