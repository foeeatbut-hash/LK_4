/**
 * Правая панель: центр уведомлений и месяц под ним.
 *
 * Как в Windows 11, это скруглённые карточки у правого края, въезжающие справа
 * и стоящие над панелью задач. Колонка прозрачна для мыши: между карточками и
 * вокруг них видны и доступны окна программ. Панель задач она не накрывает:
 * та опора оболочки.
 *
 * Закрывается по Esc и щелчку мимо, как всплывающие панели системы.
 */
import React from 'react';
import { useOverlay } from '../store/overlayStore';
import { Z } from '../lib/layers';
import { useNotificationStore } from '../store/notificationStore';
import { BAR_H } from '../lib/metrics';
import { DOCK_GAP, NOTIF_W } from '../lib/rightPanels';
import NotificationsPanel from './NotificationsPanel';
import MonthCard from './shell/MonthCard';
import type { DisplayRect } from '../../workspace/displays';

/** Сколько карточка догорает на уходе: короче прихода */
const LEAVE_MS = 140;

/** Панель остаётся в дереве на время ухода, чтобы успел доиграть выезд */
function usePresence(on: boolean): { mounted: boolean; leaving: boolean } {
  const [mounted, setMounted] = React.useState(on);
  React.useEffect(() => {
    if (on) { setMounted(true); return; }
    const t = setTimeout(() => setMounted(false), LEAVE_MS);
    return () => clearTimeout(t);
  }, [on]);
  return { mounted: on || mounted, leaving: !on && mounted };
}

export default function RightDock({ bounds }: { bounds?: DisplayRect } = {}) {
  const notifOpen = useNotificationStore((s) => s.panelOpen);
  const setNotifOpen = useNotificationStore((s) => s.setPanelOpen);
  const [width, setWidth] = React.useState(() => (typeof window === 'undefined' ? 1600 : window.innerWidth));
  React.useEffect(() => {
    const onResize = () => setWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const { mounted, leaving } = usePresence(notifOpen);

  // Пока колонка открыта, страница браузера уступает место: родной слой
  // Chromium выше любой разметки, и без этого панель оказалась бы под страницей
  useOverlay(notifOpen);

  const boxRef = React.useRef<HTMLDivElement>(null);
  // Центр уведомлений закрывается как всплывающая панель: Esc и щелчок мимо.
  // Кнопки трея, открывающие его, из «мимо» исключены (data-tray-toggle),
  // иначе щелчок по колокольчику закрывал бы панель и тут же открывал снова
  React.useEffect(() => {
    if (!notifOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setNotifOpen(false);
    };
    const onDown = (e: MouseEvent) => {
      const t = e.target as HTMLElement | null;
      if (!t || t.closest('[data-right-dock], [data-tray-toggle], [data-context-menu], .fx-pop, .fx-dialog')) return;
      setNotifOpen(false);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onDown, true);
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('mousedown', onDown, true); };
  }, [notifOpen, setNotifOpen]);

  if (!mounted) return null;

  // Без отдельных мониторов колонка занимает весь стол над панелью задач;
  // с ними — рабочую область активного монитора
  const place: React.CSSProperties = bounds
    ? { left: bounds.x, top: bounds.y, width: bounds.w, height: Math.max(1, bounds.h - BAR_H) }
    : { left: 0, top: 0, right: 'var(--flux-rail-w, 0px)', bottom: 'var(--flux-taskbar-h, 0px)' };

  return (
    <div
      ref={boxRef}
      data-right-dock
      style={{ ...place, zIndex: Z.tray, padding: DOCK_GAP, gap: DOCK_GAP }}
      className="absolute flex flex-row justify-end items-end pointer-events-none"
    >
      <div
        data-dock-column="notifications"
        style={{ width: Math.min(NOTIF_W, (bounds?.w ?? width) - DOCK_GAP * 2) }}
        className={`${leaving ? 'fx-dock-out' : 'fx-dock-in'} shrink-0 h-full max-h-full flex flex-col justify-end gap-2 pointer-events-none
                    [&>*]:pointer-events-auto`}
      >
        <NotificationsPanel /><MonthCard />
      </div>
    </div>
  );
}
