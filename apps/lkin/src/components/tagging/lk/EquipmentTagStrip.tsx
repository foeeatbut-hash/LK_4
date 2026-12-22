/**
 * «Оборудование» → установка: сколько у неё черновых тегов и переход в «Тегирование»
 * (part2, «Процесс», этап 4: «У установки жёлтая плашка «Теги: черновик · N» и кнопка
 * «Открыть в Тегировании»»). Переход открывает эту установку на вкладке «Установки».
 * Сервер — GET …/tagging/lk/system-tags.
 */
import React from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { useStore } from '../../../store/store';
import { can } from '../../../lib/permissions';
import { call } from '../../../tagging/api';
import { lk } from './lkApi';
import { systemTagsText, taggingHrefOf, type SystemTags } from './systemTags';

export default function EquipmentTagStrip({ projectId, systemId }: { projectId: string; systemId: string }) {
  const user = useStore((s) => s.user);
  const navigate = useNavigate();
  const [data, setData] = React.useState<SystemTags | null>(null);
  const [failed, setFailed] = React.useState(false);
  const allowed = can(user as never, 'tagging.view');
  React.useEffect(() => {
    let off = false;
    setData(null); setFailed(false);
    if (!allowed || !projectId || !systemId) return;
    call<SystemTags>('GET', `${lk(projectId)}/system-tags?systemId=${encodeURIComponent(systemId)}`).then((r) => { if (!off) setData(r); }).catch(() => { if (!off) setFailed(true); });
    return () => { off = true; };
  }, [projectId, systemId, allowed]);
  if (!allowed || failed) return null;
  // Место под плашку занято сразу: иначе карточка установки съезжает вниз, когда приходит ответ
  if (!data) return <div className="flex items-center px-3 py-2 border-b border-[var(--flux-line)]" aria-hidden="true"><span className="fx-btn fx-btn-sm invisible">&nbsp;</span></div>;
  const view = systemTagsText(data);
  return (
    <div className="flex items-center gap-2 px-3 py-2 border-b border-[var(--flux-line)]" data-testid="equipment-tag-strip">
      <span className={view.warn ? 'fx-note fx-note-warn text-xs' : 'text-xs text-slate-500 dark:text-slate-400'} title={data.unit ? `Установка ${data.unit.fullCode}` : undefined}>{view.text}</span>
      <button type="button" className="fx-btn fx-btn-sm ml-auto" onClick={() => navigate(taggingHrefOf(data.unit?.id))}>
        Открыть в Тегировании<ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
    </div>
  );
}
