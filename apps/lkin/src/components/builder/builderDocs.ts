import React from 'react';
import { docflowCall } from '../../lib/docflowApi';
import type { DocLinkDto, IssueDto } from '../../../shared/docflow/links';
import type { OfficeDocType } from '../office/OfficeSidePanel';

/**
 * Документы спецификации Конструктора в панели «Офис» и в выпуске: тип строки
 * ДО. Бланк-заказ — E06, как в бланках проекта 22062 (22062-U001-E06-001).
 * У спецификации их может быть несколько (бланк и опросный лист), у каждого
 * своя строка ДО и свои ревизии.
 */
export const BUILDER_DOC_TYPES: OfficeDocType[] = [
  { code: 'E06', label: 'Бланк-заказ' },
];


export interface BuilderDocument {
  loaded: boolean;
  item: { id: string; cipher: string; title: string; revision: string; status: string } | null;
  file: DocLinkDto | null;
  issues: IssueDto[];
  reload: () => Promise<void>;
}

/**
 * Документ спецификации (бланк-заказ) — строка ДО, привязанная к ведомости:
 * от неё номер ревизии и выпуск. Своего счётчика ревизий у Конструктора нет.
 */
export function useBuilderDocument(projectId: string, listId: string, docType = BUILDER_DOC_TYPES[0].code): BuilderDocument {
  const [state, setState] = React.useState<Omit<BuilderDocument, 'reload'>>({ loaded: false, item: null, file: null, issues: [] });
  const reload = React.useCallback(async () => {
    const answer = await docflowCall<{ bindings: Array<{ docType: string; item: BuilderDocument['item']; file: DocLinkDto | null; issues: IssueDto[] }> }>(
      'GET', `/api/docflow/bindings?projectId=${encodeURIComponent(projectId)}&program=builder&objectId=${encodeURIComponent(listId)}`);
    const found = answer.ok ? (answer.data.bindings || []).find((b) => b.docType === docType) || null : null;
    setState({ loaded: true, item: found?.item || null, file: found?.file || null, issues: found?.issues || [] });
  }, [projectId, listId, docType]);
  React.useEffect(() => { void reload(); }, [reload]);
  React.useEffect(() => {
    const onChanged = () => { void reload(); };
    window.addEventListener('socket:vdr:changed', onChanged);
    return () => window.removeEventListener('socket:vdr:changed', onChanged);
  }, [reload]);
  return { ...state, reload };
}
