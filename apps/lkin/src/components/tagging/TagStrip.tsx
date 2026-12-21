/**
 * Тег как ряд фишек-сегментов. Одна и та же полоса — в конструкторе схемы
 * (с подписями, перетаскиванием и выбором) и в таблицах (компактно, только чтение).
 */
import React from 'react';
import type { Part, SchemeDef, Segment, SegmentKind } from '../../tagging/engine';

export interface StripPart {
  key: string;
  text: string;
  kind: SegmentKind;
  sep: string;
  label?: string;
  missing?: boolean;
  optional?: boolean;
  conditional?: boolean;
  state?: 'error' | 'warn';
  changed?: boolean;
  removed?: boolean;
}

/** Части полосы по схеме и результату сборки: значения подставлены, пропуски — подписями */
export function stripParts(scheme: SchemeDef, parts: Part[] | null, values: Record<string, string> = {}, states: Record<string, 'error' | 'warn'> = {}): StripPart[] {
  const byKey = new Map((parts || []).map((p) => [p.key, p]));
  const out: StripPart[] = [];
  scheme.segments.forEach((seg: Segment, i) => {
    const p = byKey.get(seg.key);
    const sep = out.length ? (seg.sep ?? scheme.separator) : '';
    const text = p ? p.text : values[seg.key] ?? '';
    out.push({ key: seg.key, text: text || `‹${seg.key}›`, kind: seg.kind, sep, label: seg.label, missing: !text, optional: !!seg.optional, conditional: !!seg.when, state: states[seg.key] });
    void i;
  });
  return out;
}

export function TagStrip({
  parts, selected, onSelect, compact, onReorder, draggable, hideLabels,
}: {
  parts: StripPart[];
  selected?: string | null;
  onSelect?: (key: string) => void;
  compact?: boolean;
  draggable?: boolean;
  hideLabels?: boolean;
  onReorder?: (from: string, beforeKey: string | null) => void;
}) {
  const [drag, setDrag] = React.useState<string | null>(null);
  const [over, setOver] = React.useState<string | null>(null);
  return (
    <div className={`tg-strip ${compact ? 'tg-strip-compact' : ''}`} role={onSelect ? 'listbox' : 'img'} aria-label="Сегменты тега">
      {parts.map((p, i) => (
        <React.Fragment key={p.key}>
          {p.sep && i > 0 && <span className="tg-sep" aria-hidden="true">{p.sep}</span>}
          <div
            className="tg-seg"
            data-dragging={drag === p.key}
            data-drop={over === p.key && drag && drag !== p.key ? 'before' : undefined}
            draggable={draggable}
            onDragStart={(e) => { setDrag(p.key); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', p.key); }}
            onDragOver={(e) => { if (drag) { e.preventDefault(); setOver(p.key); } }}
            onDragLeave={() => setOver((o) => (o === p.key ? null : o))}
            onDrop={(e) => { e.preventDefault(); if (drag && drag !== p.key) onReorder?.(drag, p.key); setDrag(null); setOver(null); }}
            onDragEnd={() => { setDrag(null); setOver(null); }}
          >
            {!compact && !hideLabels && <span className="tg-seg-label" title={p.label}>{p.label}</span>}
            <button
              type="button"
              role="option"
              aria-selected={selected === p.key}
              tabIndex={onSelect ? 0 : -1}
              className={`tg-chip ${p.changed ? 'tg-changed' : ''} ${p.removed ? 'tg-removed' : ''}`}
              data-kind={p.kind}
              data-optional={p.optional || undefined}
              data-cond={p.conditional || undefined}
              data-missing={p.missing || undefined}
              data-state={p.state}
              title={`${p.label || p.key}${p.missing ? ' — нет значения' : ''}`}
              onClick={() => onSelect?.(p.key)}
              style={onSelect ? undefined : { cursor: 'default' }}
            >{p.text}</button>
          </div>
        </React.Fragment>
      ))}
    </div>
  );
}

/** Готовый тег строкой: разделители приглушены */
export function TagText({ tag, className = '' }: { tag: string; className?: string }) {
  const bits = tag.split(/([.\-/])/);
  return <span className={`tg-tag ${className}`}>{bits.map((b, i) => (/^[.\-/]$/.test(b) ? <i key={i}>{b}</i> : <React.Fragment key={i}>{b}</React.Fragment>))}</span>;
}
