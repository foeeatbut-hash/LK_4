/**
 * «JSON для UniTR»: установка уходит файлом в плагин UniTR (E3.series), по файлу
 * на установку. Узлы и решения — те же, что на вкладке «Схема»: снятые с выгрузки
 * («off») в файл не идут, решение — подобранное вкладкой. Сборка — e3/unitrJson.ts.
 */
import React, { useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import { buildUnitrInstall, unitrFileName, unitrText, UNITR_TEMPLATES, type UnitrNode } from '../../../e3/unitrJson';
import type { E3SolutionBook } from '../../../e3/solutionTypes';
import { Btn, Select } from '../ui';
import { WindowDialog } from '../ui/WindowDialog';
import { reportSaveError, saveText } from '../../lib/saveToWindows';
import { useToastStore } from '../../store/toastStore';
import type { SchemeUnit } from './useSchemeData';

const ALL = '__all__';

export function unitrNodes(unit: SchemeUnit, off: Record<string, boolean>): UnitrNode[] {
  return unit.nodes.filter((n) => !off[n.id] && !n.removed).map((n) => ({
    id: n.id, cls: n.cls, name: n.name, order: n.order,
    ...(n.line ? { line: n.line } : {}),
    solution: n.selection.status === 'one' && !n.selection.solution?.removed ? n.selection.solution || null : null,
    componentTags: n.componentTags,
    projectTags: [n.label, ...(n.item.tags || []).map((t) => String(t.identifier || '').trim())].filter(Boolean),
    parentId: n.item.parentElementId ?? null,
    ...(n.label ? { tag: n.label } : {}),
  }));
}

interface Batch {
  files: { name: string; text: string }[];
  notes: string[];
}

export default function E3UnitrButton({ units, off, book }: { units: SchemeUnit[]; off: Record<string, boolean>; book: E3SolutionBook }) {
  const [which, setWhich] = useState(ALL);
  const [template, setTemplate] = useState<string>(UNITR_TEMPLATES[0]);
  const [busy, setBusy] = useState(false);
  const say = useToastStore((s) => s.addToast);
  const [review, setReview] = useState<Batch | null>(null);
  const [includeProjectTags, setIncludeProjectTags] = useState(true);
  const active = useMemo(() => units.filter((u) => u.id !== '__removed').map((u) => ({
    id: u.id, name: u.name.trim(), unmatchedTags: u.unmatchedTags, nodes: unitrNodes(u, off),
  })).filter((u) => u.nodes.length), [units, off]);
  const ready = active.filter((u) => u.name && u.nodes.some((n) => n.solution));
  const options = [{ value: ALL, label: `Все установки (${ready.length})` }, ...ready.map((u) => ({ value: u.id, label: u.name }))];
  // После снятия выбранной установки нельзя молча переключаться на пакетный экспорт.
  const stale = which !== ALL && !ready.some((u) => u.id === which);
  if (stale) options.unshift({ value: which, label: 'Выберите установку' });

  const save = async ({ files }: Batch) => {
    setReview(null);
    setBusy(true);
    let saved = 0;
    try {
      for (const file of files) {
        const res = await saveText(file.name, file.text);
        if (res.canceled) break;
        if (!res.ok) { reportSaveError(res); break; }
        saved++;
      }
    } catch (error) {
      say(error instanceof Error ? error.message : 'Не удалось сохранить JSON для UniTR', 'error');
    } finally {
      if (saved) say(`Сохранено файлов для UniTR: ${saved} из ${files.length}`, saved === files.length ? 'success' : 'info');
      setBusy(false);
    }
  };

  const run = () => {
    const batch: Batch = { files: [], notes: [] };
    const names = new Set<string>();
    for (const u of active) {
      if (which !== ALL && u.id !== which) continue;
      if (!u.name) { batch.notes.push(`Пропущена установка без обозначения (${u.id})`); continue; }
      if (includeProjectTags && u.unmatchedTags?.length) {
        batch.notes.push(`${u.name} — у этих тегов нет узла схемы: ${u.unmatchedTags.join('; ')}`);
      }
      const { install, warnings } = buildUnitrInstall(u.name, u.nodes, book, { template, includeProjectTags, sheetName: String(batch.files.length + 1) });
      // Два служебных элемента «Начало» и «Конец» сами по себе не образуют схему.
      if (install.Line1.length <= 2) { batch.notes.push(`${u.name} пропущена — нет блоков с типовым решением`); continue; }
      const name = unitrFileName(install.InstallCode);
      const key = name.normalize().toLowerCase();
      if (names.has(key)) {
        say(`Несколько установок дают одно имя файла «${name}». Уточните обозначения или выгрузите по отдельности.`, 'error');
        return;
      }
      names.add(key);
      batch.files.push({ name, text: unitrText(install) });
      for (const warning of warnings) batch.notes.push(`${u.name} — ${warning}`);
    }
    if (batch.notes.length) setReview(batch);
    else if (batch.files.length) void save(batch);
  };

  if (!active.length && !review) return null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Select disabled={busy} value={which} onChange={setWhich} options={options} aria-label="Какую установку выгрузить в UniTR" className="w-auto max-w-56" />
      <Select disabled={busy} value={template} onChange={setTemplate} options={UNITR_TEMPLATES.map((t) => ({ value: t, label: t }))} aria-label="Шаблон листа UniTR" className="w-auto" />
      <label className="flex items-center gap-1 text-xs" title="Добавлять полные проектные теги в Description. Краткие обозначения EquipmentTag сохраняются.">
        <input type="checkbox" disabled={busy} checked={includeProjectTags} onChange={(e) => setIncludeProjectTags(e.target.checked)} />
        Теги в Description
      </label>
      <Btn tone="ghost" disabled={busy || stale} onClick={run} title="Файл JSON по установке для плагина UniTR в E3.series: линии притока и вытяжки, типовые решения и теги"><Download className="w-3.5 h-3.5" /> JSON для UniTR</Btn>
      {review && <WindowDialog label="Проверка JSON для UniTR" onClose={() => setReview(null)} className="fx-dialog w-full max-w-xl" resizable={false}>
        <div className="fx-dialog-head" data-dialog-drag><h3>{review.files.length ? `Проверьте выгрузку UniTR. Файлов: ${review.files.length}` : 'Нет готовых схем для UniTR'}</h3></div>
        <ul className="fx-dialog-body max-h-[50vh] overflow-y-auto space-y-2 break-words">
          {review.notes.map((note, i) => <li key={i}>{note}</li>)}
        </ul>
        <div className="fx-dialog-foot">
          <Btn onClick={() => setReview(null)}>{review.files.length ? 'Отмена' : 'Закрыть'}</Btn>
          {!!review.files.length && <Btn tone="primary" onClick={() => void save(review)}>Сохранить JSON</Btn>}
        </div>
      </WindowDialog>}
    </div>
  );
}
