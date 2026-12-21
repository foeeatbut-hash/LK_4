/**
 * Значок «i» у проектного тега: откуда он (specs/tagging-design-part2.md, «Откуда этот проектный тег»).
 * «Из реестра ОВ rev B, файл …, лист 1, строка 47. Принято 19.12 в 14:20: почему. Применено …, пакет №12»,
 * с именами тех, кто принял и применил; ниже — цепочка прежних значений.
 */
import React from 'react';
import { Info } from 'lucide-react';
import { Dialog, Empty, IconBtn } from '../../ui';
import { call, errorText } from '../../../tagging/api';
import { fmtDate, lk } from './lkApi';

const STATUS: Record<string, string> = { confirmed: 'действует', superseded: 'заменён', withdrawn: 'снят в реестре', disputed: 'спорный', void: 'отменён откатом', derived: 'выведен по маске' };

function line(o: any): string {
  const src = [o.registry ? `Из реестра «${o.registry}»${o.revision ? ` rev ${o.revision}` : ''}` : 'Из реестра', o.fileName ? `файл ${o.fileName}` : '', o.sheet ? `лист ${o.sheet}` : '', o.rowNo ? `строка ${o.rowNo}` : ''].filter(Boolean).join(', ');
  const took = o.decidedAt ? `Принято ${fmtDate(o.decidedAt)}${o.decidedByName ? ` (${o.decidedByName})` : ''}${o.why || o.reason ? `: ${[o.why, o.reason].filter(Boolean).join('; ')}` : ''}.` : '';
  const applied = o.appliedAt ? `Применено ${fmtDate(o.appliedAt)}${o.appliedByName ? ` (${o.appliedByName})` : ''}${o.batchNo ? `, пакет №${o.batchNo}` : ''}.` : '';
  return [`${src}.`, took, applied].filter(Boolean).join(' ');
}

export function ProjectTagOrigin({ projectId, positionId, tag }: { projectId: string; positionId: string; tag?: string }) {
  const [open, setOpen] = React.useState(false);
  const [data, setData] = React.useState<any>(null);
  const [error, setError] = React.useState('');
  const show = async () => {
    setOpen(true); setError('');
    try { setData(await call<any>('GET', `${lk(projectId)}/positions/${positionId}/project-tag-origin`)); } catch (e) { setError(errorText(e)); }
  };
  return (
    <>
      <IconBtn label={`Откуда проектный тег${tag ? ` ${tag}` : ''}`} onClick={() => void show()} className="align-middle"><Info className="h-3.5 w-3.5" /></IconBtn>
      {open && (
        <Dialog title={`Откуда тег ${data?.projectTag || tag || ''}`} onClose={() => setOpen(false)} width="max-w-lg">
          {error && <div className="tg-issue" data-sev="error">{error}</div>}
          {!data && !error && <div className="tg-skeleton" />}
          {data && !data.current && !data.chain.length && <Empty title="Проектного тега нет" text="У позиции пока только внутренний тег." />}
          {data?.current && (
            <div className="space-y-1">
              <div className="tg-mono">{data.current.value}</div>
              <p className="text-sm whitespace-normal">{line(data.current)}</p>
              {data.current.sources.length > 0 && <p className="text-sm tg-muted">Подтверждён и другими реестрами: {data.current.sources.map((s: any) => s.registry || 'реестр').join(', ')}.</p>}
            </div>
          )}
          {data?.chain.length > 0 && (
            <div className="mt-3">
              <div className="tg-h">Прежние значения</div>
              <ul className="text-sm space-y-1">
                {data.chain.map((c: any, i: number) => <li key={i}><span className="tg-mono">{c.value}</span> — {STATUS[c.status] || c.status}. <span className="tg-muted">{line(c)}</span></li>)}
              </ul>
            </div>
          )}
        </Dialog>
      )}
    </>
  );
}
