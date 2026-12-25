/**
 * Страница шаблона в уменьшенном виде: текст, таблицы и квадратики параметров.
 *
 * В галерее по ней узнают бланк, а в окне «По описанию» она же собирается на глазах:
 * блоки появляются по одному (`grow`). Размеры — в долях ширины листа, поэтому вид
 * одинаков в карточке и во весь диалог. Бумага белая и в тёмной теме, как в редакторе.
 */
import React from 'react';
import type { BlankSketch, SketchBlock, SketchText } from '../../../office/blank/types';

const SHEET_PX = 794;
const Line = ({ text }: { text: SketchText }) => <>{text.map((x, i) => (
  <span key={i} className={`${x.bold ? 'font-semibold' : ''} ${x.chip ? 'rounded-[3px] border border-emerald-300 bg-emerald-50 px-1 text-emerald-800' : ''}`}>{x.s}</span>
))}</>;
const ALIGN = { left: 'text-left', center: 'text-center', right: 'text-right' };

function Block({ b }: { b: SketchBlock }) {
  if (b.t === 'p') return <p className={`min-h-[1em] whitespace-pre-wrap leading-snug ${ALIGN[b.align]}`} style={{ fontSize: b.size * 1.33 }}><Line text={b.text} /></p>;
  const all = b.widths.reduce((n, w) => n + w, 0) || 1;
  return (
    <table className="my-2 w-full table-fixed border-collapse text-[13px] leading-tight">
      <colgroup>{b.widths.map((w, i) => <col key={i} style={{ width: `${(w / all) * 100}%` }} />)}</colgroup>
      <tbody>{b.rows.map((r, i) => <tr key={i} className="h-5">{r.map((c, j) => <td key={j} className="overflow-hidden border border-slate-400 px-1.5 py-0.5 align-middle"><Line text={c} /></td>)}</tr>)}</tbody>
    </table>
  );
}

export default function SketchPage({ sketch, width, grow }: { sketch: BlankSketch | null; width: number; grow?: boolean }) {
  const sheet = sketch?.landscape ? 1123 : SHEET_PX;
  const high = sketch?.landscape ? 794 : 1123;
  const scale = width / sheet;
  const total = sketch?.body.length || 0;
  const [shown, setShown] = React.useState(grow ? 0 : total);
  React.useEffect(() => {
    if (!grow || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) { setShown(total); return; }
    setShown(0);
    const timer = setInterval(() => setShown((n) => { if (n >= total) clearInterval(timer); return Math.min(total, n + 1); }), 140);
    return () => clearInterval(timer);
  }, [sketch, grow, total]);
  return (
    <div className="relative shrink-0 overflow-hidden rounded-[2px] border border-slate-200 bg-white dark:border-slate-700" style={{ width, height: high * scale }} aria-hidden="true">
      {sketch && (
        <div className="absolute left-0 top-0 flex flex-col text-slate-900" style={{ width: sheet, height: high, padding: '56px 64px', transform: `scale(${scale})`, transformOrigin: '0 0' }}>
          <div className="mb-4 text-slate-500">{sketch.header.map((b, i) => <Block key={i} b={b} />)}</div>
          <div className="min-h-0 flex-1 overflow-hidden">{sketch.body.slice(0, shown).map((b, i) => <div key={i} className={grow ? 'fx-rise-in' : ''}><Block b={b} /></div>)}</div>
          <div className="mt-4 text-slate-500">{sketch.footer.map((b, i) => <Block key={i} b={b} />)}</div>
        </div>
      )}
    </div>
  );
}
