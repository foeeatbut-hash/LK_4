/** «Ошибки и сбои» в Настройках: привычное место, откуда сообщают о проблеме */
import React from 'react';
import { useNavigate } from 'react-router-dom';
import { hasAdminRole } from '../../lib/permissions';
import { useStore } from '../../store/store';
import { openReport } from '../errors/ReportDialog';
import { Btn, SettingRow } from '../ui';
import SectionShell from './SectionShell';

export default function LogsSection() {
  const user = useStore((s) => s.user);
  const navigate = useNavigate();
  return (
    <SectionShell title="Ошибки и сбои" desc="Программа записывает сбои сама. Напишите, если что-то работает не так, а ошибки не видно.">
      <SettingRow title="Сообщить о проблеме" desc="Администратор увидит ваши слова и последние шаги в программе"><Btn tone="primary" onClick={() => openReport()}>Сообщить</Btn></SettingRow>
      {hasAdminRole(user as any) && <SettingRow title="Программа «Ошибки»" desc="Все сбои сотрудников по разделам"><Btn onClick={() => navigate('/errors')}>Открыть</Btn></SettingRow>}
    </SectionShell>
  );
}
