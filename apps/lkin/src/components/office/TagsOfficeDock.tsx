import React from 'react';
import { FileText } from 'lucide-react';
import OfficeSidePanel, { type OfficeDocType } from './OfficeSidePanel';

/**
 * Таблица тегов проекта (тип T01 — ДОПУЩЕНИЕ плана кода, код нужно подтвердить
 * у владельца). Документ ведётся строкой ДО, как и бланк Конструктора.
 */
export const TAG_DOC_TYPES: OfficeDocType[] = [{ code: 'T01', label: 'Таблица тегов' }];

/**
 * Кнопка «Документ» и панель «Офис» справа для реестра тегов (решение
 * владельца 20.12.2026, п. 9). Состояние живёт здесь, чтобы встраивание в
 * экран тегов было одной строкой: Registry.tsx правит и раздел тегов, и файл
 * у предела размера (scripts/test-architecture.ts, храповик).
 */
const HEAD = 48; // высота шапки раздела: панель встаёт под ней

export default function TagsOfficeDock({ projectId, projectName }: { projectId?: string; projectName?: string }) {
  const [open, setOpen] = React.useState(false);
  const anchor = React.useRef<HTMLDivElement>(null);
  const [height, setHeight] = React.useState(0);
  // Нулевая по высоте опора первой строкой экрана: раскладку тегов не двигает, а высоту экрана знает
  React.useEffect(() => {
    const parent = anchor.current?.parentElement;
    if (!parent) return;
    const measure = () => setHeight(parent.clientHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(parent);
    return () => observer.disconnect();
  }, []);
  if (!projectId) return null;
  return (
    <div ref={anchor} className="relative z-20 h-0 shrink-0">
      <button type="button" data-tags-office-toggle className={`fx-btn fx-btn-sm absolute right-2 ${open ? 'fx-btn-primary' : ''}`} style={{ top: HEAD + 6 }}
        title="Таблица тегов проекта в панели «Офис»: создать по шаблону, править, выпустить через Документооборот" onClick={() => setOpen((v) => !v)}>
        <FileText className="h-3.5 w-3.5" />Документ
      </button>
      {open && height > HEAD && (
        <div className="absolute right-0 w-[440px] max-w-full" style={{ top: HEAD, height: height - HEAD }}>
          <OfficeSidePanel projectId={projectId} program="tags" objectId={`project:${projectId}`} objectLabel={`Таблица тегов${projectName ? ` · ${projectName}` : ''}`}
            docTypes={TAG_DOC_TYPES} onClose={() => setOpen(false)} />
        </div>
      )}
    </div>
  );
}
