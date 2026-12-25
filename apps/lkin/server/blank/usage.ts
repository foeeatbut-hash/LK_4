/** Где стоит параметр проекта: прежде чем убрать его, программа называет шаблоны, которым он нужен */
import { parse, projectField, readChip, type Ast } from '../../office/blank/lang.js';
import { chipsOfText } from '../../office/blank/script.js';
import type { BlankProjectField } from '../../office/blank/types.js';
import { scanDocx } from './docx.js';
import { bodyOf, viewOf } from './store.js';
import { scanXlsx } from './xlsx.js';

function uses(src: string, field: BlankProjectField): boolean {
  const world = { positions: new Map(), classes: new Map(), project: new Map([[field.code, field]]) };
  const walk = (a: Ast): boolean => (a.t === 'path' ? a.v[0].w === 'project' && !!projectField(a.v.slice(1), world) : a.t === 'fn' ? a.a.some(walk) : a.t === 'op' ? walk(a.l) || walk(a.r) : false);
  const chip = readChip(src);
  return [chip.expr, chip.opt.where, chip.opt.sort?.replace(/^\s*-/, '')].some((s) => { const { ast } = s ? parse(s) : { ast: null }; return !!ast && walk(ast); });
}

export async function templatesUsing(prisma: any, projectId: string, field: { code: string; title: string }): Promise<string[]> {
  const rows = await prisma.blankDocTemplate.findMany({ where: { projectId, archivedAt: null } });
  const out: string[] = [];
  for (const row of rows) {
    const v = viewOf(row);
    // Повреждённый шаблон не повод запрещать правку параметра
    const found = await bodyOf(row.id, row.rev).then((b) => (v.format === 'excel' ? scanXlsx(b) : scanDocx(b))).catch(() => null);
    if ([...(found?.chips || []).map((c) => c.raw), ...chipsOfText(v.rules.fileName), v.rules.filter].some((s) => s && uses(s, { ...field, text: '', unit: '' }))) out.push(v.name);
  }
  return out;
}
