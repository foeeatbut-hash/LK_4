import React, { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Copy, ExternalLink, Link2, RefreshCw } from 'lucide-react';
import ContextMenu, { type MenuItem } from './ContextMenu';

/** Правая кнопка там, где у программы нет своего меню: вместо меню браузера — короткое своё */
export default function PageMenu() {
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const navigate = useNavigate();
  const { pathname } = useLocation();

  useEffect(() => {
    const copy = (value: string) => void navigator.clipboard.writeText(value).catch(() => window.prompt('Скопируйте текст', value));
    const onMenu = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (!target || e.defaultPrevented || target.closest('[data-context-menu],input,textarea,select,[contenteditable="true"],[role="textbox"],video,audio,canvas')) return;
      const picked = (window.getSelection()?.toString() || '').trim();
      const link = target.closest<HTMLAnchorElement>('a[href]');
      if (link && !/^https?:$/.test(link.protocol)) return;
      e.preventDefault();
      setMenu({ x: e.clientX, y: e.clientY, items: picked.length > 1 ? [
        { label: 'Копировать', icon: <Copy />, onClick: () => copy(picked) },
      ] : link ? [
        { label: 'Открыть в новой вкладке', icon: <ExternalLink />, onClick: () => window.open(link.href, '_blank', 'noopener,noreferrer') },
        { label: 'Копировать адрес ссылки', icon: <Link2 />, onClick: () => copy(link.href) },
      ] : [
        { label: 'Назад', icon: <ArrowLeft />, disabled: !(window.history.state?.idx > 0), onClick: () => navigate(-1) },
        { label: 'Вперёд', icon: <ArrowRight />, onClick: () => navigate(1) },
        { label: 'Обновить страницу', icon: <RefreshCw />, onClick: () => { if (window.confirm('Перезагрузить LKIN? Несохранённые изменения могут быть потеряны.')) window.location.reload(); } },
        { label: 'Копировать адрес страницы', icon: <Link2 />, separated: true, onClick: () => copy(window.location.href) },
      ] });
    };
    document.addEventListener('contextmenu', onMenu);
    return () => document.removeEventListener('contextmenu', onMenu);
  }, [navigate]);
  useEffect(() => setMenu(null), [pathname]);

  return menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />;
}
