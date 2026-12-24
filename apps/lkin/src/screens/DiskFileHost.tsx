/** Окно программы Офиса над настоящим файлом компьютера: адрес ?root=…&path=… */
import React, { useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import DiskOfficeEditor, { type DiskEditorKind } from '../components/office/DiskOfficeEditor';
import DiskTextEditor from '../components/office/DiskTextEditor';
import { Empty } from '../components/ui';
import { diskRefOf } from '../lib/diskOffice';

export default function DiskFileHost({ kind }: { kind: DiskEditorKind | 'text' }) {
  const [params] = useSearchParams();
  const root = params.get('root') || '';
  const path = params.get('path') || '';
  const ref = useMemo(() => diskRefOf(new URLSearchParams({ root, path })), [root, path]);
  if (!ref) return <Empty title="Файл не выбран" text="Откройте его из Проводника или с рабочего стола." />;
  // Другой файл в том же окне — другой редактор: ничего от прежнего не остаётся
  const key = `${root}\n${path}`;
  return kind === 'text' ? <DiskTextEditor key={key} fileRef={ref} /> : <DiskOfficeEditor key={key} kind={kind} fileRef={ref} />;
}
