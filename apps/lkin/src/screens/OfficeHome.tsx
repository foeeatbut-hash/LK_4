/**
 * Стартовое окно программы Flux Office — как начальный экран Word и Excel.
 *
 * Документ, Таблица и PDF правят файлы, а не записи в базе, поэтому окно
 * программы без файла — не пустая библиотека документов, а три вопроса,
 * с которых начинается работа: создать новый, продолжить недавний или
 * открыть файл проекта. Открытие идёт тем же адресом, что двойной щелчок в
 * Проводнике: одна дорога к файлу, одно окно на файл.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useStore } from '../store/store';
import { useToastStore } from '../store/toastStore';
import { useRecentStore } from '../store/recentStore';
import { visibleRecentDocs, whenLabel, type DocKind } from '../lib/recentDocs';
import { isWordFile, isExcelFile, isPdf, openHref, type FileLike } from '../lib/fileTypes';
import { type BlankKind } from '../lib/blankFiles';
import { createBlankDiskFile, currentDiskFolder, diskHref, showInWindow } from '../lib/diskOffice';
import { usePaneId } from '../lib/paneTitle';
import { recentBadge } from '../lib/fileBadge';
import FileBadge from '../components/ui/FileBadge';
import { ICON_SIZE } from '../lib/metrics';
import { Btn, Empty, Input, SectionHead, SectionTitle } from '../components/ui';
import { countOf, type WordKey } from '../lib/plural';

export type OfficeHomeKind = 'doc' | 'sheet' | 'pdf';

const TITLE: Record<OfficeHomeKind, string> = { doc: 'Документ', sheet: 'Таблица', pdf: 'PDF' };
const SAMPLE: Record<OfficeHomeKind, string> = { doc: 'Документ.docx', sheet: 'Таблица.xlsx', pdf: 'Файл.pdf' };
const RECENT_KIND: Record<OfficeHomeKind, DocKind> = { doc: 'text', sheet: 'sheet', pdf: 'pdf' };
/** Чем программа открывает файл: то же правило, что у двойного щелчка */
const FITS: Record<OfficeHomeKind, (f: FileLike) => boolean> = { doc: isWordFile, sheet: isExcelFile, pdf: isPdf };
const WORD: Record<OfficeHomeKind, WordKey> = { doc: 'документ', sheet: 'книга', pdf: 'файл' };
const NONE: Record<OfficeHomeKind, string> = { doc: 'В проекте пока нет документов Word', sheet: 'В проекте пока нет книг Excel', pdf: 'В проекте нет PDF' };

interface ProjectFile { id: string; name: string; type?: string; folderId?: string | null; folderName: string; updatedAt: number }

export default function OfficeHome({ kind }: { kind: OfficeHomeKind }) {
  const navigate = useNavigate();
  const paneId = usePaneId();
  const addToast = useToastStore((s) => s.addToast);
  const projectId = useStore((s: any) => s.activeProject?.id || null) as string | null;
  const recentAll = useRecentStore((s) => s.docs);
  const [busy, setBusy] = useState(false);

  const recent = useMemo(
    () => visibleRecentDocs(recentAll, projectId).filter((d) => d.kind === RECENT_KIND[kind] && /[?&](file|root)=/.test(d.href)).slice(0, 8),
    [recentAll, projectId, kind],
  );

  const create = async () => {
    if (kind === 'pdf' || busy) return;
    setBusy(true);
    try {
      // Сразу настоящий файл: в открытой папке Проводника, а без неё — на рабочем столе
      const made = await createBlankDiskFile(kind as BlankKind, currentDiskFolder());
      if (made.note) addToast(made.note, 'info');
      showInWindow(paneId, diskHref(made)!);
    } catch (e: any) {
      addToast(`Не удалось создать файл: ${e.message}`, 'error');
    } finally { setBusy(false); }
  };

  return (
    <div className="h-full flex flex-col min-h-0">
      <SectionHead
        title={<span className="flex items-center gap-2"><FileBadge file={SAMPLE[kind]} kind={kind} size={ICON_SIZE.title} />{TITLE[kind]}</span>}
        actions={<>
          {kind !== 'pdf' && (
            <Btn tone="primary" onClick={create} disabled={busy} data-tour="office-new-btn">
              {kind === 'doc' ? 'Новый документ' : 'Новая таблица'}
            </Btn>
          )}
          <Btn onClick={() => navigate('/explorer')}>Открыть из Проводника</Btn>
        </>}
      />
      <div className="flex-1 min-h-0 overflow-auto px-4 pb-4">
        {recent.length > 0 && (
          <section className="mb-4">
            <SectionTitle>Недавние</SectionTitle>
            {recent.map((d) => (
              <button key={d.href} type="button" onClick={() => navigate(d.href)} className="fx-li w-full text-left">
                <FileBadge file={d.title} kind={recentBadge(d)} size={ICON_SIZE.row} />
                <span className="flex-1 min-w-0 truncate" title={d.title}>{d.title}</span>
                <span className="text-xs text-slate-400 shrink-0">{whenLabel(d.at)}</span>
              </button>
            ))}
          </section>
        )}

        {recent.length === 0 && (
          <Empty title="Здесь появятся недавние файлы"
            text={kind === 'pdf' ? 'Откройте PDF из Проводника или с рабочего стола.' : 'Создайте новый файл или откройте готовый из Проводника или с рабочего стола.'} />
        )}
      </div>
    </div>
  );
}
