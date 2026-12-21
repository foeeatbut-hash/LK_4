import React, { useRef } from 'react';
import { useDialog } from '../utils/useDialog';

interface ModalRootProps extends Omit<React.HTMLAttributes<HTMLDivElement>, 'onClick' | 'onMouseDown'> {
  /** Escape и клик по фону. */
  onClose: () => void;
  /** Запретить закрытие (идёт сохранение, есть несохранённый ввод). */
  blockClose?: boolean;
}

/**
 * Фон модального окна. Заменяет `<div className="fixed inset-0 …">`: добавляет Escape,
 * цикл Tab внутри окна, возврат фокуса и запрет прокрутки страницы под окном.
 * role="dialog" и aria-* можно оставить на фоне или на самом окне, как было раньше.
 */
export const ModalRoot: React.FC<ModalRootProps> = ({ onClose, blockClose, children, ...rest }) => {
  const ref = useRef<HTMLDivElement>(null);
  const { backdropProps } = useDialog(ref, { open: true, onClose, blockClose });
  return (
    <div ref={ref} {...rest} {...backdropProps}>
      {children}
    </div>
  );
};
