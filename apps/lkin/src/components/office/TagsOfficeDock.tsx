import React from 'react';
import { createPortal } from 'react-dom';
import { FileText } from 'lucide-react';
import { OFFICE_LINKS } from '../../lib/officeLinks';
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
export default function TagsOfficeDock({ projectId, projectName }: { projectId?: string; projectName?: string }) {
  const [open, setOpen] = React.useState(false);
  const anchor = React.useRef<HTMLDivElement>(null);
  // Кнопка стоит в шапке раздела (место оставляет RegistryHeader): поверх экрана она закрывала поиск
  const [slot, setSlot] = React.useState<HTMLElement | null>(null);
  // Панель встаёт под шапкой, а шапка в узком окне занимает больше одной строки
  const [size, setSize] = React.useState({ head: 0, height: 0 });
  // Нулевая по высоте опора первой строкой экрана: раскладку тегов не двигает, а высоту экрана знает
  React.useEffect(() => {
    const parent = anchor.current?.parentElement;
    if (!parent) return;
    const place = parent.querySelector<HTMLElement>('[data-tags-office-slot]');
    setSlot(place);
    const head = place?.closest<HTMLElement>('.fx-head');
    const measure = () => setSize({ head: head?.offsetHeight ?? 0, height: parent.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(parent);
    if (head) observer.observe(head);
    return () => observer.disconnect();
  }, [projectId]);
  if (!projectId || !OFFICE_LINKS) return null;
  return (
    <div ref={anchor} className="relative z-20 h-0 shrink-0">
      {slot && createPortal(<button type="button" data-tags-office-toggle className={`fx-btn ${open ? 'fx-btn-primary' : ''}`} aria-pressed={open}
        title="Таблица тегов проекта в панели «Офис»: создать по шаблону, править, выпустить через Документооборот" onClick={() => setOpen((v) => !v)}>
        <FileText className="h-3.5 w-3.5" />Документ
      </button>, slot)}
      {open && size.height > size.head && (
        <div className="absolute right-0 w-[440px] max-w-full" style={{ top: size.head, height: size.height - size.head }}>
          <OfficeSidePanel projectId={projectId} program="tags" objectId={`project:${projectId}`} objectLabel={`Таблица тегов${projectName ? ` · ${projectName}` : ''}`}
            docTypes={TAG_DOC_TYPES} onClose={() => setOpen(false)} />
        </div>
      )}
    </div>
  );
}
