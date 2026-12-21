/**
 * Утверждение тегов: сводка проверки и отметка «видел» с комментарием — одна на группу
 * одинаковых предупреждений. Ошибки не дают утвердить: такие позиции остаются черновиками.
 */
import React from 'react';
import { Btn, Dialog, Field, Input } from '../../ui';
import type { CheckIssue } from '../../../tagging/internal';
import { groupWarnings } from './lkApi';

export function ApproveDialog({ needAck, blocked, busy, onClose, onApprove }: {
  needAck: CheckIssue[];
  blocked: Array<{ id: string; code: string; reasons: string[] }>;
  busy?: boolean;
  onClose: () => void;
  onApprove: (acks: Array<{ fingerprint: string; comment: string }>) => void;
}) {
  const groups = groupWarnings(needAck);
  const [comments, setComments] = React.useState<Record<string, string>>({});
  const ready = groups.every((g) => String(comments[g.code] || '').trim());
  return (
    <Dialog title="Проверка перед утверждением" onClose={onClose} busy={busy} width="max-w-xl"
      footer={<><Btn onClick={onClose} disabled={busy}>Отмена</Btn>{groups.length > 0 && <Btn tone="primary" disabled={!ready || busy} onClick={() => onApprove(groups.flatMap((g) => g.items.map((i) => ({ fingerprint: i.fingerprint, comment: comments[g.code].trim() }))))}>Видел, утвердить</Btn>}</>}>
      <p className="text-sm mb-3">{blocked.length ? `Ошибок: ${blocked.length} — эти позиции остаются черновиками. ` : ''}{groups.length ? `Предупреждений: ${needAck.length}. Утвердить можно после отметки «видел» с комментарием.` : ''}</p>
      {blocked.length > 0 && (
        <div className="mb-3">
          <div className="fx-label mb-1">Не утверждены из-за ошибок</div>
          {blocked.slice(0, 20).map((b) => (
            <div key={b.id} className="tg-issue" data-sev="error"><span><span className="tg-mono">{b.code}</span> — {b.reasons.join('; ')}</span></div>
          ))}
        </div>
      )}
      {groups.map((g) => (
        <div key={g.code} className="mb-3">
          <div className="tg-issue"><span>{g.message}{g.items.length > 1 ? ` (и ещё у ${g.items.length - 1})` : ''}</span></div>
          <Field label="Комментарий: что проверено">
            <Input value={comments[g.code] || ''} onChange={(e) => setComments((c) => ({ ...c, [g.code]: e.target.value }))} placeholder="Напр. реле на втором фильтре не нужно" />
          </Field>
        </div>
      ))}
    </Dialog>
  );
}
