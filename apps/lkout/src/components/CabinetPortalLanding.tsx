import React, { useState } from 'react';
import {
  ArrowRight,
  ClipboardList,
  Compass,
  FolderKanban,
  FolderOpen,
  Moon,
  SlidersHorizontal,
  Sun,
  Wind,
  X,
} from 'lucide-react';
import type { CabinetNavigationIntent, ThemeMode } from '../types/hvac';
import { AppVersionBadge } from './AppVersionBadge';
import { VortexLoader } from './VortexLoader';

export interface CabinetPortalLandingProps {
  draftCount: number;
  unreadMessages: number;
  userLabel: string;
  authenticated?: boolean;
  theme: ThemeMode;
  onChangeTheme: (next: ThemeMode) => void;
  onEnterAccount: (intent?: CabinetNavigationIntent) => void;
  onOpenAuth: () => void;
}

const PLATFORM_METRICS = [
  { value: 'ВЕРОСА', label: '200–900 · ВРАН9', accent: false },
  { value: 'СП 131', label: 'Климат и i-d', accent: true },
  { value: '15 мин', label: 'SLA инженера КП', accent: false },
];

const FEATURE_BLOCKS: Array<{
  id: string;
  icon: React.ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;
  title: string;
  description: string;
  actionLabel: string;
  section: CabinetNavigationIntent['section'];
}> = [
  {
    id: 'projects',
    icon: FolderOpen,
    title: 'Проекты и ХОВС',
    description:
      'Создание объекта за 3 шага, загрузка таблиц ХОВС из Excel по ГОСТ 21.602-2016 и совместная работа команды.',
    actionLabel: 'Открыть проекты',
    section: 'summary',
  },
  {
    id: 'selection',
    icon: SlidersHorizontal,
    title: 'Расчёты и подбор ВЕЗА',
    description:
      'Климатология СП 131.13330, i-d диаграмма, расчёт нагрузок и автоматический подбор установок ВЕРОСА с паспортами.',
    actionLabel: 'Перейти к подбору',
    section: 'selection',
  },
  {
    id: 'requests',
    icon: ClipboardList,
    title: 'Заявки на подбор и КП',
    description:
      'Конструктор заявок в 3 режимах: по системам проекта, по файлам или ручной ввод с контролем SLA.',
    actionLabel: 'Оформить заявку',
    section: 'requests',
  },
  {
    id: 'files',
    icon: FolderKanban,
    title: 'Виртуальный диск и чат',
    description:
      'Хранение ревизий чертежей, опросных листов и переписки с поддержкой и ИИ-помощником «Подручный».',
    actionLabel: 'Открыть диск и чат',
    section: 'communication',
  },
];

const START_STEPS = [
  {
    tag: '01 · Авторизация',
    title: 'Вход или регистрация',
    description:
      'Новый пользователь создаёт профиль за минуту или активирует приглашение, а постоянный — входит в сохранённую сессию.',
  },
  {
    tag: '02 · Воздушный контур',
    title: 'Мгновенная загрузка сессии',
    description:
      'При входе в кабинет запускается окно воздушной загрузки с синхронизацией проектов, ХОВС и непрочитанных сообщений.',
  },
  {
    tag: '03 · Рабочий кабинет',
    title: 'Сводка и подбор ВЕРОСА',
    description:
      'Вы попадаете прямо в сводку активного объекта с готовыми ХОВС, подбором оборудования и статусом заявок.',
  },
];

const WORKSPACE_CONTOURS = [
  {
    title: '1. Исходные данные и СП 131',
    subtitle: 'Климат города, помещения, расходы воздуха',
    badge: 'СП 131',
    tone: 'bg-[var(--green-soft)] text-[var(--green-text)]',
  },
  {
    title: '2. Подбор установок и ХОВС',
    subtitle: 'ВЕРОСА, вентиляторы, клапаны, узлы обвязки',
    badge: 'П1 / В1',
    tone: 'bg-[var(--sky-soft)] text-[var(--sky-text)]',
  },
  {
    title: '3. Виртуальный диск проекта',
    subtitle: '6 папок проекта · история версий и вложений',
    badge: 'ред. 2',
    tone: 'bg-[var(--amber-soft)] text-[var(--amber-text)]',
  },
  {
    title: '4. Заявка в ВЕЗА и чат по проекту',
    subtitle: 'Точный подбор, ТКП и ответы инженера ВЕЗА',
    badge: 'SLA',
    tone: 'bg-[var(--green-soft)] text-[var(--green-text)]',
  },
];

export const CabinetPortalLanding: React.FC<CabinetPortalLandingProps> = ({
  draftCount,
  unreadMessages,
  userLabel,
  authenticated = false,
  theme,
  onChangeTheme,
  onEnterAccount,
  onOpenAuth,
}) => {
  const [previewLoaderOpen, setPreviewLoaderOpen] = useState(false);

  const handlePrimaryEntry = () => {
    if (authenticated) {
      onEnterAccount({ section: 'summary', preserveIfLoaded: true });
    } else {
      onOpenAuth();
    }
  };

  const handleModuleClick = (section: CabinetNavigationIntent['section']) => {
    if (authenticated) {
      onEnterAccount({ section });
    } else {
      onOpenAuth();
    }
  };

  return (
    <div
      id="cabinet-overview"
      data-desk-grid=""
      className="veza-desk-grid min-h-screen bg-[var(--desk)] text-[var(--text)] flex flex-col"
    >
      {/* Верхняя навигация портала ВЕЗА */}
      <header className="h-12 bg-[var(--surface)]/80 backdrop-blur-xl backdrop-saturate-150 border-b border-[var(--line)]/80 px-4 sm:px-6 flex items-center justify-between gap-4 sticky top-0 z-20">
        <div className="flex items-center gap-4 min-w-0">
          <a
            href="#cabinet-overview"
            className="flex items-center gap-2 shrink-0 text-[var(--text)]"
          >
            <span className="w-7 h-7 rounded bg-[var(--accent)] text-[var(--accent-on)] flex items-center justify-center text-[14px] font-bold">
              В
            </span>
            <div className="flex items-baseline gap-1.5">
              <span className="text-[14px] font-bold tracking-tight text-[var(--text)]">ВЕЗА</span>
              <span className="font-mono-tech text-[11px] text-[var(--text-2)]">LKOUT</span>
            </div>
          </a>

          <AppVersionBadge />

          <nav aria-label="Разделы портала ВЕЗА" className="hidden md:flex items-center gap-1">
            <a
              href="#modules"
              className="h-8 px-3 rounded hover:bg-[var(--hover)] text-[var(--text-2)] hover:text-[var(--text)] flex items-center text-[13px] font-medium whitespace-nowrap"
            >
              Возможности
            </a>
            <a
              href="#steps"
              className="h-8 px-3 rounded hover:bg-[var(--hover)] text-[var(--text-2)] hover:text-[var(--text)] flex items-center text-[13px] font-medium whitespace-nowrap"
            >
              Как начать
            </a>
            <button
              type="button"
              onClick={() => handleModuleClick('selection')}
              className="h-8 px-3 rounded hover:bg-[var(--hover)] text-[var(--text-2)] hover:text-[var(--text)] flex items-center text-[13px] font-medium whitespace-nowrap cursor-pointer"
            >
              Подбор онлайн
            </button>
            <a
              href="https://veza.ru/designers/"
              target="_blank"
              rel="noopener noreferrer"
              className="h-8 px-3 rounded hover:bg-[var(--hover)] text-[var(--text-2)] hover:text-[var(--text)] flex items-center text-[13px] font-medium whitespace-nowrap"
            >
              Проектировщикам
            </a>
          </nav>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setPreviewLoaderOpen(true)}
            className="hidden sm:inline-flex h-8 px-3 rounded border border-[var(--line)] bg-[var(--surface)] hover:bg-[var(--hover)] text-[var(--accent-text)] items-center gap-1.5 text-xs font-medium cursor-pointer"
          >
            <Wind className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Окно загрузки</span>
          </button>

          <button
            type="button"
            onClick={() => onChangeTheme(theme === 'dark' ? 'light' : 'dark')}
            aria-label={theme === 'dark' ? 'Включить светлую тему' : 'Включить тёмную тему'}
            title="Светлая / Тёмная тема"
            className="w-8 h-8 rounded border border-[var(--line)] bg-[var(--surface)] hover:bg-[var(--hover)] text-[var(--text-2)] hover:text-[var(--text)] inline-flex items-center justify-center cursor-pointer"
          >
            {theme === 'dark' ? (
              <Sun className="w-4 h-4" aria-hidden="true" />
            ) : (
              <Moon className="w-4 h-4" aria-hidden="true" />
            )}
          </button>

          <button
            type="button"
            onClick={handlePrimaryEntry}
            className="inline-flex items-center gap-1.5 h-8 px-3 text-xs font-semibold text-[var(--accent-on)] bg-[var(--accent)] hover:bg-[var(--accent-hover)] rounded whitespace-nowrap cursor-pointer"
          >
            <span>{authenticated ? 'Открыть кабинет' : 'Войти'}</span>
            <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      </header>

      <main className="flex-1 max-w-[1280px] w-full mx-auto px-4 sm:px-6 py-6 flex flex-col gap-6">
        {/* Hero-обзор + Панель входа / контура работы */}
        <section
          data-veza-card=""
          className="veza-card relative overflow-hidden bg-[var(--surface)] border border-[var(--line)] rounded-lg p-6 sm:p-8 grid grid-cols-1 lg:grid-cols-12 gap-6 items-center"
        >
          {/* Фоновые ламинарные линии воздушного потока */}
          <svg
            className="pointer-events-none absolute inset-0 w-full h-full opacity-30 dark:opacity-20"
            viewBox="0 0 1200 520"
            fill="none"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <path
              d="M-40 140 C 220 90, 420 210, 720 150 C 960 100, 1080 180, 1260 130"
              stroke="var(--accent)"
              className="animate-hero-air"
              strokeWidth="1.25"
              strokeLinecap="round"
            />
            <path
              d="M-40 280 C 260 330, 460 220, 760 290 C 980 340, 1100 260, 1260 300"
              stroke="var(--accent)"
              className="animate-hero-air"
              style={{ animationDelay: '-3.2s' }}
              strokeWidth="1"
              strokeLinecap="round"
            />
            <path
              d="M-40 410 C 240 370, 500 450, 820 390 C 1020 350, 1140 410, 1260 380"
              stroke="var(--line-2)"
              className="animate-hero-air"
              style={{ animationDelay: '-1.6s' }}
              strokeWidth="1"
              strokeLinecap="round"
            />
          </svg>

          {/* Левая часть: Обзор платформы */}
          <div className="relative z-10 lg:col-span-7 flex flex-col gap-3.5">
            <div className="inline-flex items-center gap-2 w-fit px-2.5 h-6 rounded bg-[var(--accent-soft)] text-[var(--accent-text)]">
              <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)]" aria-hidden="true" />
              <span className="font-mono-tech text-[11px] font-semibold">
                veza.ru/cabinet · Инженерный портал ОВиК
              </span>
            </div>

            <h1 className="text-[24px] sm:text-[30px] font-bold leading-tight tracking-tight text-[var(--text)] text-balance">
              Входная обзорная платформа проектировщика ВЕЗА LKOUT
            </h1>

            <p className="text-[13px] sm:text-[14px] text-[var(--text-2)] leading-relaxed max-w-prose text-pretty">
              Единое рабочее пространство для проектирования вентиляции и кондиционирования:
              загрузка ХОВС по ГОСТ 21.602-2016, аэродинамический подбор установок ВЕРОСА, расчёты
              СП 131 и прямые заявки инженерам завода.
            </p>

            {/* Ключевые метрики платформы */}
            <div className="grid grid-cols-3 gap-2.5 pt-1 max-w-lg">
              {PLATFORM_METRICS.map((metric) => (
                <div
                  key={metric.value}
                  className="rounded-md border border-[var(--line)] bg-[var(--side)]/85 px-3 py-2"
                >
                  <div
                    className={`font-mono-tech text-[13px] font-semibold ${
                      metric.accent ? 'text-[var(--accent-text)]' : 'text-[var(--text)]'
                    }`}
                  >
                    {metric.value}
                  </div>
                  <div className="text-[12px] text-[var(--text-2)] truncate">{metric.label}</div>
                </div>
              ))}
            </div>

            {/* Основные действия */}
            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <button
                type="button"
                onClick={handlePrimaryEntry}
                className="h-10 px-5 rounded-md bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-on)] inline-flex items-center justify-center gap-2 text-[13px] font-semibold cursor-pointer"
              >
                <span>{authenticated ? 'Войти в кабинет' : 'Перейти в личный кабинет'}</span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </button>

              {authenticated ? (
                <button
                  type="button"
                  onClick={onOpenAuth}
                  className="h-10 px-4 rounded-md border border-[var(--line-2)] bg-[var(--surface)] hover:bg-[var(--hover)] text-[var(--text)] inline-flex items-center gap-1.5 text-[13px] font-medium cursor-pointer"
                >
                  <span>Сменить аккаунт</span>
                </button>
              ) : (
                <a
                  href="#modules"
                  className="h-10 px-4 rounded-md border border-[var(--line-2)] bg-[var(--surface)] hover:bg-[var(--hover)] text-[var(--text)] inline-flex items-center gap-1.5 text-[13px] font-medium"
                >
                  <Compass className="w-4 h-4 text-[var(--accent-text)]" aria-hidden="true" />
                  <span>Обзор разделов</span>
                </a>
              )}
            </div>

            {/* Статус активной сессии или условий доступа */}
            <div className="pt-3 mt-1 border-t border-[var(--line)] flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--text-3)]">
              {authenticated && userLabel ? (
                <>
                  <span>
                    Активная сессия:{' '}
                    <strong className="font-semibold text-[var(--text)]">{userLabel}</strong>
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    Черновиков:{' '}
                    <strong className="font-mono-tech font-semibold text-[var(--text-2)]">
                      {draftCount}
                    </strong>
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    Сообщений:{' '}
                    <strong className="font-mono-tech font-semibold text-[var(--text-2)]">
                      {unreadMessages}
                    </strong>
                  </span>
                </>
              ) : (
                <>
                  <span>Доступ по рабочему e-mail или приглашению от менеджера ВЕЗА</span>
                  <span aria-hidden="true">·</span>
                  <span>Поддержка светлой и тёмной темы</span>
                </>
              )}
            </div>
          </div>

          {/* Правая часть: Инженерный контур кабинета и быстрый вход */}
          <aside
            aria-label="Контур работы по проекту ОВиК"
            className="relative z-10 lg:col-span-5 bg-[var(--side)]/90 backdrop-blur-md border border-[var(--line)] rounded-lg p-4 sm:p-5 flex flex-col gap-3"
          >
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-[var(--line)]">
              <span className="text-[13px] font-semibold text-[var(--text)]">
                Контур работы по проекту ОВиК
              </span>
              <span className="font-mono-tech text-[11px] font-semibold px-2 py-0.5 rounded bg-[var(--accent-soft)] text-[var(--accent-text)]">
                veza.ru/cabinet
              </span>
            </div>

            <div className="flex flex-col gap-2">
              {WORKSPACE_CONTOURS.map((item) => (
                <div
                  key={item.title}
                  className="p-2.5 bg-[var(--surface)] border border-[var(--line)] rounded-md flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="text-[13px] font-medium text-[var(--text)] truncate">
                      {item.title}
                    </div>
                    <div className="text-[12px] text-[var(--text-2)] truncate">{item.subtitle}</div>
                  </div>
                  <span
                    className={`font-mono-tech text-[11px] font-semibold px-2 py-0.5 rounded shrink-0 ${item.tone}`}
                  >
                    {item.badge}
                  </span>
                </div>
              ))}
            </div>

            <div className="pt-1 flex flex-col gap-2">
              <button
                type="button"
                onClick={handlePrimaryEntry}
                className="h-9 rounded-md bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-on)] inline-flex items-center justify-center gap-1.5 text-[13px] font-semibold cursor-pointer"
              >
                <span>{authenticated ? 'Продолжить работу' : 'Войти или зарегистрироваться'}</span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => setPreviewLoaderOpen(true)}
                className="h-8 rounded-md border border-[var(--line)] bg-[var(--surface)]/75 hover:bg-[var(--hover)] text-[var(--accent-text)] inline-flex items-center justify-center gap-1.5 text-xs font-medium cursor-pointer"
              >
                <Wind className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Посмотреть окно загрузки (вихревая турбина)</span>
              </button>
            </div>
          </aside>
        </section>

        {/* 4 ключевых блока возможностей кабинета */}
        <section id="modules" className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-[15px] font-semibold text-[var(--text)]">Возможности кабинета</h2>
            <span className="text-xs font-medium text-[var(--text-2)]">
              4 базовых контура работы
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 items-stretch">
            {FEATURE_BLOCKS.map((item) => {
              const Icon = item.icon;
              return (
                <article
                  key={item.id}
                  onClick={() => handleModuleClick(item.section)}
                  className="h-full bg-[var(--surface)] border border-[var(--line)] hover:border-[var(--accent)]/50 hover:bg-[var(--hover)]/40 rounded-lg p-4 flex flex-col justify-between gap-4 cursor-pointer"
                >
                  <div className="flex flex-col gap-2">
                    <div className="w-8 h-8 rounded-md bg-[var(--side)] border border-[var(--line)] flex items-center justify-center text-[var(--accent-text)]">
                      <Icon className="w-4 h-4" aria-hidden />
                    </div>
                    <h3 className="text-[13px] font-semibold text-[var(--text)]">{item.title}</h3>
                    <p className="text-[12px] text-[var(--text-2)] leading-relaxed">
                      {item.description}
                    </p>
                  </div>
                  <span className="text-xs font-medium text-[var(--accent-text)] inline-flex items-center gap-1">
                    <span>{item.actionLabel}</span>
                    <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </span>
                </article>
              );
            })}
          </div>
        </section>

        {/* 3 шага старта */}
        <section
          id="steps"
          data-veza-card=""
          className="veza-card bg-[var(--surface)] border border-[var(--line)] rounded-lg p-6 flex flex-col gap-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-[15px] font-semibold text-[var(--text)]">
              Как устроен вход и старт работы
            </h2>
            <span className="text-xs font-medium text-[var(--text-2)]">
              Для новых и постоянных пользователей
            </span>
          </div>

          <ol className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {START_STEPS.map((step) => (
              <li
                key={step.tag}
                className="bg-[var(--side)] border border-[var(--line)] rounded-md p-4 flex flex-col gap-1.5"
              >
                <span className="font-mono-tech text-[11px] font-semibold text-[var(--accent-text)]">
                  {step.tag}
                </span>
                <h3 className="text-[13px] font-semibold text-[var(--text)]">{step.title}</h3>
                <p className="text-[12px] text-[var(--text-2)] leading-relaxed">
                  {step.description}
                </p>
              </li>
            ))}
          </ol>
        </section>
      </main>

      {/* Лаконичный футер */}
      <footer className="border-t border-[var(--line)] bg-[var(--surface)] px-4 sm:px-6 py-4">
        <div className="max-w-[1280px] mx-auto flex flex-wrap items-center justify-between gap-3 text-xs text-[var(--text-2)]">
          <span className="inline-flex items-center gap-2"><span>© ВЕЗА · Личный кабинет ОВиК</span><AppVersionBadge /></span>
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={handlePrimaryEntry}
              className="hover:text-[var(--text)] cursor-pointer"
            >
              Личный кабинет
            </button>
            <a
              href="https://veza.ru/about/"
              target="_blank"
              rel="noopener noreferrer"
              className="hover:text-[var(--text)]"
            >
              О компании ВЕЗА
            </a>
          </div>
        </div>
      </footer>

      {/* Демо-просмотр окна воздушной загрузки (вихревая турбина) */}
      {previewLoaderOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Предпросмотр окна загрузки ВЕЗА LKOUT"
          onClick={() => setPreviewLoaderOpen(false)}
          className="fixed inset-0 z-50 bg-[var(--desk)]/85 backdrop-blur-2xl flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative flex flex-col items-center gap-3 w-full max-w-sm"
          >
            <button
              type="button"
              onClick={() => setPreviewLoaderOpen(false)}
              aria-label="Закрыть предпросмотр"
              className="absolute -top-2 -right-2 z-10 w-8 h-8 rounded-full border border-[var(--line)] bg-[var(--surface)] text-[var(--text-2)] hover:text-[var(--text)] inline-flex items-center justify-center shadow-md cursor-pointer"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
            <VortexLoader
              fullScreen={false}
              title="Вход в кабинет…"
              subtitle={userLabel || 'engineer@veza-ovik.ru'}
            />
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setPreviewLoaderOpen(false)}
                className="h-8 px-3 rounded border border-[var(--line)] bg-[var(--surface)] hover:bg-[var(--hover)] text-xs font-medium text-[var(--text-2)] cursor-pointer"
              >
                Закрыть
              </button>
              <button
                type="button"
                onClick={() => {
                  setPreviewLoaderOpen(false);
                  handlePrimaryEntry();
                }}
                className="h-8 px-3.5 rounded bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-on)] text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
              >
                <span>Войти</span>
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
