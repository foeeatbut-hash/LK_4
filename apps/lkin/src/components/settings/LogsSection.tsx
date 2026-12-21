/**
 * Журналы и ошибки в параметрах.
 *
 * Вынесено из экрана параметров: он и без того на пределе размера, а здесь
 * два разных дела — где лежат файлы журналов и как рассказать о сбое.
 */
import React, { useState } from 'react';
import SectionShell from './SectionShell';
import ReportProblem from './ReportProblem';
import DiagnosticsCard from './DiagnosticsCard';
import { can } from '../../lib/permissions';
import { useStore } from '../../store/store';

export default function LogsSection({ addLog }: { addLog: (level: string, where: string, text: string) => void }) {
  /**
   * Журналы — не дело сотрудника.
   *
   * Решение владельца: человек, у которого сломалось, нажимает «Сообщить об
   * ошибке» и пишет строку; записи уезжают с обращением сами. Папки, выгрузки и
   * счётчики потерь ему не нужны — они нужны тому, кто разбирает, и ему же
   * показываются. Раньше здесь было наоборот: файлы предлагалось найти и
   * отправить самому, и до отправки доходили единицы.
   */
  const me = useStore((s) => s.user);
  const forTriage = can(me as any, 'feedback.diagnostics') || can(me as any, 'feedback.triage');
  const [report, setReport] = useState(false);

  return (
    <SectionShell title="Ошибки и сбои"
      desc={forTriage ? 'Где искать журналы и как сообщить о сбое.' : 'Как сообщить о сбое.'}>
      <div className="max-w-lg space-y-4">
        {forTriage && <DiagnosticsCard />}

        {!forTriage && (
          <div className="fx-set-group space-y-2">
            <div className="text-xs font-medium text-slate-800 dark:text-slate-150">Что-то сломалось</div>
            <p className="text-2xs text-slate-500 dark:text-slate-400 leading-relaxed">
              Напишите, что случилось, — программа сама приложит свои технические записи
              за последнее время. Искать и отправлять файлы не нужно.
            </p>
            <button type="button" onClick={() => setReport(true)}
              className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer">
              Сообщить об ошибке
            </button>
          </div>
        )}

        {forTriage && (
          <div className="fx-set-group space-y-2">
            <div className="text-xs font-medium text-slate-800 dark:text-slate-150">Журналы сервера</div>
            <p className="text-2xs text-slate-500 dark:text-slate-400">
              Журнал запуска сервера (backend-init.log) лежит в папке данных сервера; действия сотрудников — в разделе «Журнал».
            </p>
            <button type="button" onClick={() => setReport(true)}
              className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer">
              Сообщить об ошибке
            </button>
          </div>
        )}
      </div>

      {report && <ReportProblem onClose={() => setReport(false)} />}
    </SectionShell>
  );
}
