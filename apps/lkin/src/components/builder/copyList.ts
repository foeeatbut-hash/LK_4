/**
 * «Подбор скопировали в новый проект» (макет OfficeScenarios, круг 2):
 * спецификация копируется с позициями, а документ — нет. Если у исходной был
 * документ, LKIN спрашивает: «Создать новый документ» (своя строка ДО в новом
 * проекте, ревизия A) или «Без документа». Ничего не создаётся молча.
 */
import { catalogService, type SelectionList } from '../../services/catalogService';
import { docflowCall } from '../../lib/docflowApi';
import { selectAsk } from '../catalog/ui';

export type CopyDocChoice = 'new' | 'none';
export const COPY_DOC_OPTIONS: Array<{ value: CopyDocChoice; label: string }> = [
  { value: 'new', label: 'Создать новый документ (ревизия A в новом проекте)' },
  { value: 'none', label: 'Без документа' },
];

/** Вопрос о документе: какие документы были у исходной спецификации. Пусто — спрашивать не о чем. */
export function copyDocQuestion(docs: Array<{ title: string; cipher: string; revision: string }>): string {
  if (!docs.length) return '';
  const names = docs.map((d) => `${d.cipher || d.title}${d.revision ? `, ревизия ${d.revision}` : ''}`).join('; ');
  return `У спецификации есть документ: ${names}. В новый проект он не копируется: выпуски и ревизии остаются в старом. Создать в новом проекте новый документ со своей ревизией A?`;
}

export async function copyListToProject(list: SelectionList, project: { id: string; name: string }): Promise<{ list: SelectionList; message: string }> {
  const { list: made, sourceDocs } = await catalogService.copyList(list.id, { projectId: project.id });
  const done = `Спецификация «${made.name}» скопирована в проект «${project.name}».`;
  if (!sourceDocs.length) return { list: made, message: done };
  const choice = await selectAsk('Документ в новом проекте', copyDocQuestion(sourceDocs), COPY_DOC_OPTIONS, 'none');
  if (choice !== 'new') return { list: made, message: `${done} Без документа: создать его можно потом кнопкой «Документ».` };
  const registers = await fetch(`/api/vdr/registers?projectId=${encodeURIComponent(project.id)}`).then((r) => (r.ok ? r.json() : { registers: [] })).catch(() => ({ registers: [] }));
  const registerId = registers.registers?.[0]?.id;
  if (!registerId) return { list: made, message: `${done} В проекте «${project.name}» нет реестра ДО: документ создадите кнопкой «Документ», когда реестр появится.` };
  const created: string[] = []; const failed: string[] = [];
  for (const doc of sourceDocs) {
    const answer = await docflowCall<{ binding: { item?: { revision: string } } }>('POST', '/api/docflow/bindings', { projectId: project.id, program: 'builder', objectId: made.id, docType: doc.docType, objectLabel: made.name, registerId, titleRu: made.name });
    if (answer.ok) created.push(`${doc.docType}, ревизия ${answer.data.binding.item?.revision || 'A'}`); else failed.push(answer.data.error || doc.docType);
  }
  return { list: made, message: `${done}${created.length ? ` Новый документ: ${created.join('; ')}.` : ''}${failed.length ? ` Документ не создан: ${failed.join('; ')}` : ''}` };
}
