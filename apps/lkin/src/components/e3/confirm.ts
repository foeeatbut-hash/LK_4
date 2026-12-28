import { useModalStore, type ConfirmOptions } from '../../store/modalStore';

/** Спросить подтверждение общим окном программы */
export const confirmAsk = (title: string, message?: string, opts?: ConfirmOptions) => useModalStore.getState().openConfirm(title, message, opts);
