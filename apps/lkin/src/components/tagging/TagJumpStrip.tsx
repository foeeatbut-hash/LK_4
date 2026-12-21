/**
 * Переход «тег ↔ позиция оборудования» (часть 2 задания TAG, макет Tagging.dc.html,
 * блок «Выбранная позиция»).
 *
 * В «Оборудовании» над карточкой позиции:
 *  • пришли из карточки тега — строка «Открыто из тега U001-V01» и «← К тегу»;
 *  • позиция снята или не нашлась — понятный текст, почему на экране не то, что ждали;
 *  • позиция с тегом, открытая иначе, — «Карточка тега»: обратный путь в «Теги».
 *
 * Сама навигация — у экрана: компонент только показывает и зовёт обработчики.
 */
import React from 'react';
import { ArrowLeft, ArrowRight, Info, X } from 'lucide-react';

export interface TagJumpSource { tagId: string; identifier?: string }

/** Почему переход привёл не туда, куда хотели: позиция снята или её нет */
export type TagJumpProblem = 'removed' | 'missing' | '';

export const TAG_JUMP_TEXT = {
  removed: 'Позиция снята: её нет в последнем расчёте или её заменили. Тег остаётся при ней, а её характеристики — последние известные.',
  missing: 'Позиция не найдена: её удалили из проекта. Тег больше не привязан к оборудованию — привязать его можно здесь, у нужной позиции.',
  unbound: 'Тег не привязан к оборудованию. Откройте «Оборудование», выберите позицию и укажите у неё этот тег.',
} as const;

/** Адрес «Оборудования» с позицией и тегом, откуда пришли (по нему — кнопка «← К тегу») */
export function equipmentHrefOf(componentId: string, tagId?: string): string {
  const q = new URLSearchParams({ component: componentId });
  if (tagId) q.set('fromTag', tagId);
  return `/equipment?${q.toString()}`;
}

/** Адрес карточки тега в «Тегах» */
export function tagCardHrefOf(tagId: string): string {
  return `/registry?${new URLSearchParams({ tag: tagId, card: '1' }).toString()}`;
}

/** Разбор адреса «Оборудования»: какую позицию открыть и из какого тега пришли */
export function readEquipmentJump(params: URLSearchParams): { componentId: string; fromTagId: string } {
  return {
    componentId: params.get('component') || params.get('element') || '',
    fromTagId: params.get('fromTag') || '',
  };
}

export default function TagJumpStrip({ from, problem, tags, onBack, onOpenTag, onDismiss }: {
  from: TagJumpSource | null;
  problem: TagJumpProblem;
  /** Теги выбранной позиции — для обратного перехода, когда пришли не из тега */
  tags?: Array<{ id: string; identifier: string }>;
  onBack: (tagId: string) => void;
  onOpenTag: (tagId: string) => void;
  onDismiss: () => void;
}) {
  const own = (tags || []).filter((t) => t && t.id);
  if (!from && !problem && !own.length) return null;
  return (
    <div className="flex flex-col gap-1.5 px-3 py-2 border-b border-[var(--flux-line)]" data-testid="tag-jump-strip">
      {from && (
        <div className="flex items-center gap-2 min-w-0">
          <button type="button" className="fx-btn fx-btn-sm" onClick={() => onBack(from.tagId)} data-testid="tag-jump-back">
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            К тегу
          </button>
          <span className="text-xs text-slate-500 dark:text-slate-400 truncate">
            Открыто из тега {from.identifier ? <span className="font-mono">{from.identifier}</span> : null}
          </span>
          <button type="button" className="fx-ibtn ml-auto" aria-label="Скрыть" title="Скрыть" onClick={onDismiss}>
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      )}
      {problem && (
        <p className="fx-note fx-note-warn flex items-start gap-1.5 text-xs" role="status" data-testid="tag-jump-problem">
          <Info className="h-3.5 w-3.5 mt-0.5 shrink-0" aria-hidden="true" />
          <span>{TAG_JUMP_TEXT[problem]}</span>
        </p>
      )}
      {!from && own.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs text-slate-500 dark:text-slate-400">Тег позиции:</span>
          {own.map((t) => (
            <button key={t.id} type="button" className="fx-btn fx-btn-sm fx-btn-quiet" onClick={() => onOpenTag(t.id)} title="Открыть карточку тега в «Тегах»">
              <span className="font-mono">{t.identifier}</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
