/** «Сообщить о проблеме»: слова человека и шаги перед ними уходят администратору в «Ошибки» */
import React from 'react';
import { create } from 'zustand';
import { happened, outbox } from '../../errorLog/record';
import { ahead, type Place } from '../../errorLog/trail';
import { useToastStore } from '../../store/toastStore';
import { Area, Btn, Dialog, Field } from '../ui';

interface ReportState { place: Place | null; about: string }
export const useReport = create<ReportState>(() => ({ place: null, about: '' }));
/** Место запоминается до открытия: дальше человек работает уже в этом диалоге */
export const openReport = (about = '', place: Place = ahead()): void => useReport.setState({ place, about });

export default function ReportDialog() {
  const { place, about } = useReport();
  return place ? <Report key={place.window + about} place={place} about={about} /> : null;
}

function Report({ place, about }: { place: Place; about: string }) {
  const [text, setText] = React.useState('');
  const addToast = useToastStore((s) => s.addToast);
  const close = () => useReport.setState({ place: null, about: '' });
  const send = async () => {
    const words = text.trim();
    happened({ kind: 'report', level: 'info', title: `${about ? `${about}: ` : ''}${words.split('\n')[0]}`, place, details: { message: `${about ? `${about}\n` : ''}${words}` } });
    close();
    await outbox.flush();
    addToast(outbox.size ? 'Сообщение сохранено и уйдёт администратору, когда вернётся связь' : 'Сообщение у администратора', outbox.size ? 'info' : 'success');
  };
  return (
    <Dialog title="Сообщить о проблеме" onClose={close} footer={<><Btn onClick={close}>Отмена</Btn><Btn tone="primary" disabled={!text.trim()} onClick={() => void send()}>Отправить</Btn></>}>
      <Field label="Что случилось и что вы делали" hint={`Окно «${place.window}» и последние шаги приложатся сами.`}>
        <Area rows={5} autoFocus maxLength={5000} value={text} onChange={(e) => setText(e.target.value)} />
      </Field>
    </Dialog>
  );
}
