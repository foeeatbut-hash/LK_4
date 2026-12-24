import React from 'react';
import { Sun, Moon } from 'lucide-react';

/**
 * Рамка окна входа: фон, переключатель темы, карточка с заголовком и строка с версией.
 * Прокручивается сама: на невысоком экране нижние блоки иначе были бы недоступны.
 */
interface LoginFrameProps {
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  title: string;
  version: string;
  children: React.ReactNode;
}

export default function LoginFrame({ theme, onToggleTheme, title, version, children }: LoginFrameProps) {
  return (
    <div id="login-screen-root" className="login-ground h-full w-full overflow-y-auto flex flex-col font-sans text-slate-800 dark:text-slate-100 relative p-4">
      <div className="absolute top-4 right-4 z-40">
        <button type="button" onClick={onToggleTheme} className="fx-btn fx-btn-icon" title="Переключить тему" aria-label="Переключить тему">
          {theme === 'dark' ? <Sun className="w-5 h-5 text-amber-500" /> : <Moon className="w-5 h-5 text-emerald-600" />}
        </button>
      </div>

      <main className="w-full max-w-md m-auto shrink-0 bg-white dark:bg-slate-900 rounded-sm border border-slate-300 dark:border-slate-700 shadow-modal">
        <div className="px-6 py-3 border-b border-slate-300 dark:border-slate-700 text-sm font-semibold tracking-tight">{title}</div>
        <div className="p-6">{children}</div>
      </main>

      {/* Версия сборки помогает сообщить поддержке, какая программа установлена. */}
      <div className="w-full shrink-0 flex items-center justify-between gap-3 px-4 pt-4 text-xs text-slate-400 dark:text-slate-500">
        <span>Разработка <span className="font-semibold text-slate-500 dark:text-slate-400">Раупова Хусрава</span></span>
        <span className="data text-2xs">{version}</span>
      </div>
    </div>
  );
}
