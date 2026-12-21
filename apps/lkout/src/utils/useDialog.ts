import { useCallback, useEffect, useRef, type MouseEvent, type RefObject } from 'react';

// Поведение модальных окон в одном месте: Escape, цикл Tab внутри окна, фокус на первом
// поле при открытии и возврат на кнопку, которая окно открыла, запрет прокрутки страницы
// под окном. Закрытие по фону — только если нажатие началось и закончилось на фоне:
// выделение текста в поле, дотянутое за край окна, больше не закрывает его.

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

const openDialogs: symbol[] = [];
let scrollLocks = 0;
let savedOverflow = '';

function lockScroll(): void {
  if (scrollLocks === 0) {
    savedOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
  }
  scrollLocks += 1;
}

function unlockScroll(): void {
  scrollLocks = Math.max(0, scrollLocks - 1);
  if (scrollLocks === 0) document.body.style.overflow = savedOverflow;
}

function visibleFocusable(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (el) => el.offsetParent !== null || el === document.activeElement,
  );
}

export interface DialogOptions {
  open: boolean;
  onClose: () => void;
  /** Escape и клик по фону не закрывают окно (например, идёт сохранение или есть несохранённый ввод). */
  blockClose?: boolean;
}

export function useDialog<T extends HTMLElement>(
  ref: RefObject<T | null>,
  { open, onClose, blockClose = false }: DialogOptions,
) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const blockRef = useRef(blockClose);
  blockRef.current = blockClose;

  useEffect(() => {
    if (!open) return;
    const id = Symbol('dialog');
    openDialogs.push(id);
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    lockScroll();

    const root = ref.current;
    if (root && !root.contains(document.activeElement)) {
      const first = visibleFocusable(root)[0];
      if (first) first.focus({ preventScroll: true });
      else {
        root.setAttribute('tabindex', '-1');
        root.focus({ preventScroll: true });
      }
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (openDialogs[openDialogs.length - 1] !== id) return;
      if (e.key === 'Escape' && !e.defaultPrevented) {
        if (blockRef.current) return;
        e.stopPropagation();
        closeRef.current();
        return;
      }
      if (e.key !== 'Tab' || !ref.current) return;
      const items = visibleFocusable(ref.current);
      if (items.length === 0) {
        e.preventDefault();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (e.shiftKey && (active === first || !ref.current.contains(active))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (active === last || !ref.current.contains(active))) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown, true);

    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      const at = openDialogs.indexOf(id);
      if (at >= 0) openDialogs.splice(at, 1);
      unlockScroll();
      if (opener && document.contains(opener)) opener.focus({ preventScroll: true });
    };
  }, [open, ref]);

  const pressedOnBackdrop = useRef(false);
  const backdropProps = {
    onMouseDown: (e: MouseEvent<HTMLElement>) => {
      pressedOnBackdrop.current = e.target === e.currentTarget;
    },
    onClick: (e: MouseEvent<HTMLElement>) => {
      if (e.target === e.currentTarget && pressedOnBackdrop.current && !blockRef.current) {
        closeRef.current();
      }
      pressedOnBackdrop.current = false;
    },
  };

  const requestClose = useCallback(() => {
    if (!blockRef.current) closeRef.current();
  }, []);

  return { backdropProps, requestClose };
}
