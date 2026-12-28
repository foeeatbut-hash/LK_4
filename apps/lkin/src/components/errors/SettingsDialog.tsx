import React from 'react';
import type { ErrorSettings } from '../../../shared/errorLog/model';
import { useToastStore } from '../../store/toastStore';
import { Btn, Dialog, Input, SettingRow, Switch } from '../ui';
import { errorsApi } from './api';

const ROWS: Array<[keyof ErrorSettings['keep'], string]> = [['problems', 'Ошибки, фризы и сообщения'], ['slow', 'Лаги и отказы'], ['actions', 'Обычные действия и служебные строки']];

export default function SettingsDialog({ onClose }: { onClose: () => void }) {
  const [value, setValue] = React.useState<ErrorSettings | null>(null);
  const [failure, setFailure] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const addToast = useToastStore((s) => s.addToast);
  React.useEffect(() => { errorsApi.settings().then((r) => setValue(r.settings), (e) => setFailure(e.message)); }, []);
  const right = !!value && ROWS.every(([k]) => Number.isInteger(value.keep[k]) && value.keep[k] >= 1 && value.keep[k] <= 365);
  const save = async () => {
    setBusy(true);
    try { await errorsApi.saveSettings(value!); addToast('Настройки сохранены', 'success'); onClose(); } catch (e: any) { setFailure(e.message); setBusy(false); }
  };
  return (
    <Dialog title="Что и сколько хранить" onClose={onClose} busy={busy} footer={<><Btn onClick={onClose} disabled={busy}>Отмена</Btn><Btn tone="primary" disabled={!right || busy} onClick={() => void save()}>Сохранить</Btn></>}>
      {failure && <p role="alert" className="fx-error pb-2">{failure}</p>}
      {value && <>
        {ROWS.map(([key, title]) => (
          <SettingRow key={key} title={title} desc="Дней, от 1 до 365">
            <Input type="number" min={1} max={365} aria-label={title} className="!w-20" value={value.keep[key] || ''} onChange={(e) => setValue({ ...value, keep: { ...value.keep, [key]: Number(e.target.value) } })} />
          </SettingRow>
        ))}
        <SettingRow title="Записывать обычные действия" desc="Кто что открыл, сохранил и удалил. Без них останутся только сбои.">
          <Switch label="Записывать обычные действия" checked={value.everything} onChange={(everything) => setValue({ ...value, everything })} />
        </SettingRow>
      </>}
    </Dialog>
  );
}
