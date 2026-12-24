import React, { useState } from 'react';
import { Btn, Dialog } from '../ui';
import { copyPlainText } from '../../lib/copyTable';

export interface Credentials { userId: string; name: string; symbol: string; password: string; until?: string | Date | null }

/** Логин и временный пароль для передачи сотруднику. Пароль виден один раз: в базе остаётся только его хеш. */
export default function CredentialsDialog({ credentials: c, title, onClose, onOpenCard }: {
  credentials: Credentials; title: string; onClose: () => void; onOpenCard?: () => void;
}) {
  const [copied, setCopied] = useState<boolean | null>(null);
  const until = c.until ? new Date(c.until).toLocaleDateString('ru-RU') : '';
  const text = `Вход в LK-in\nЛогин: ${c.symbol}\nВременный пароль: ${c.password}\n${until ? `Действует до ${until}. ` : ''}При первом входе задайте свой пароль.`;
  return (
    <Dialog title={title} onClose={onClose} footer={<>
      {onOpenCard && <Btn size="lg" className="mr-auto" onClick={onOpenCard}>Настроить доступ</Btn>}
      <Btn size="lg" onClick={async () => setCopied(await copyPlainText(text))}>{copied ? 'Скопировано' : 'Скопировать'}</Btn>
      <Btn size="lg" tone="primary" onClick={onClose}>Готово</Btn>
    </>}>
      <p className="mb-3">Передайте сотруднику <span className="text-slate-900 dark:text-white">{c.name}</span>:</p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 items-baseline mb-3">
        <dt className="fx-label">Логин</dt><dd className="code select-all text-slate-900 dark:text-white" data-credential="login">{c.symbol}</dd>
        <dt className="fx-label">Временный пароль</dt><dd className="code select-all text-base text-slate-900 dark:text-white" data-credential="password">{c.password}</dd>
      </dl>
      <p className="fx-hint">{until ? `Действует до ${until}. ` : ''}При первом входе программа попросит задать свой пароль. После закрытия окна этот пароль не посмотреть, можно только выдать новый.</p>
      <p className="fx-hint" role="status">{copied === false ? 'Скопировать не удалось: выделите пароль и скопируйте вручную.' : ''}</p>
    </Dialog>
  );
}
