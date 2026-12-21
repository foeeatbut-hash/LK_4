/**
 * Лист «Общие» в Параметрах: тема, плотность, присутствие, экраны, запуск.
 *
 * Вынесен из SettingsScreen отдельным файлом, а не оставлен там: экран уже
 * упирался в потолок размера, и добавить в него ещё один блок значило бы
 * поднять потолок вместо того, чтобы разгрузить файл.
 */
import React from 'react';
import { Seg, SettingRow, Switch } from '../ui';
import SectionShell from './SectionShell';
import FluxLogo from '../FluxLogo';
import OnlineVisibility from './OnlineVisibility';
import { useStore } from '../../store/store';
import { promptPwaInstall, usePwaState } from '../../lib/pwa';

export default function GeneralSection({ theme, toggleTheme, density, setDensity, addToast, user }: any) {
  const glass = useStore((s) => s.glass);
  const setGlass = useStore((s) => s.setGlass);
  const pwa = usePwaState();
  return (
    <SectionShell title="Общие" desc="Внешний вид программы.">
      <div id="appearance" className="fx-set-group">
        <h3 className="fx-group-title">Вид</h3>
        <SettingRow title="Тема интерфейса">
          <Seg label="Тема интерфейса" value={theme === 'dark' ? 'dark' : 'light'}
            onChange={(v) => { if ((v === 'dark') !== (theme === 'dark')) toggleTheme(); }}
            options={[{ value: 'light', label: 'Светлая' }, { value: 'dark', label: 'Тёмная' }]} />
        </SettingRow>
        <SettingRow title="Плотность" desc="Сколько строк помещается на экране: таблицы и списки во всех разделах.">
          <Seg label="Плотность" value={density} onChange={setDensity}
            options={[{ value: 'compact', label: 'Компактно' }, { value: 'standard', label: 'Стандарт' }, { value: 'comfortable', label: 'Просторно' }]} />
        </SettingRow>
        {/* Прозрачность только у оболочки (Пуск, панель задач, шапки окон, меню,
            диалоги); таблицы и формы всегда сплошные. Система с «уменьшить
            прозрачность» (prefers-reduced-transparency) её не получает вовсе */}
        <SettingRow title="Прозрачность" desc="Пуск, панель задач, заголовки окон, меню и диалоги просвечивают. Рабочие таблицы остаются сплошными.">
          <Switch label="Прозрачность" checked={glass.on} onChange={(on) => setGlass({ on })} />
        </SettingRow>
        <SettingRow title="Уровень прозрачности" desc={`${glass.level} %`}>
          <input type="range" className="fx-range" min={0} max={100} step={5} value={glass.level} disabled={!glass.on}
            aria-label="Уровень прозрачности" onChange={(e) => setGlass({ level: Number(e.target.value) })} />
        </SettingRow>
      </div>

      {/* Присутствие. Блок сам решает, показываться ли: право скрыть себя
          есть только у главного администратора, и спрашивается оно у сервера */}
      <OnlineVisibility addToast={addToast} />

      <div className="fx-set-group">
        <h3 className="fx-group-title">О программе</h3>
        {pwa.canInstall && (
          <SettingRow title="Приложение на устройстве" desc="Откроется в отдельном окне со своим значком на панели задач.">
            <button
              type="button"
              onClick={() => { void promptPwaInstall(); }}
              className="fx-btn fx-btn-primary text-xs px-3 py-1.5"
            >
              Установить приложение
            </button>
          </SettingRow>
        )}
        {pwa.isIosHint && (
          <SettingRow title="Установка на iPhone" desc="Откройте меню «Поделиться» в Safari и выберите «На экран Домой».">
            <span className="text-xs text-slate-500 dark:text-slate-400">Поделиться → На экран Домой</span>
          </SettingRow>
        )}
        <div className="flex items-center gap-3 py-3">
          <FluxLogo size={36} radius={10} />
          <div className="min-w-0">
            <div className="text-slate-900 dark:text-white">Flux <span className="text-slate-400 tabular-nums ml-1">{__APP_VERSION_LABEL__}</span></div>
            <div className="text-xs text-slate-500 dark:text-slate-400">Разработка Раупова Хусрава</div>
          </div>
        </div>
        {/* Лицензия Apache-2.0 разрешает переименовать редактор, но требует
            назвать исходный проект и приложить его LICENSE и NOTICE — они
            лежат рядом с редактором (tools/genoffice/build.mjs) */}
        <div className="text-xs text-slate-500 dark:text-slate-400 pb-3">
          Сторонние компоненты: редактор документов Офиса основан на GenOffice (Apache-2.0),{' '}
          <a className="underline" href="genoffice/NOTICE" target="_blank" rel="noreferrer">лицензия и уведомление</a>.
        </div>
      </div>
    </SectionShell>
  );
}

// ── Менеджмент: редактор этапов закупки и шаблонов ─────────────────────────────
// Стандартный набор этапов — общий по умолчанию. Дополнительно можно завести
// именованные шаблоны со своими этапами и правилами применения: отделы (классы),
// типы оборудования, категории установок, подстроки обозначения. Отдельным
// тегам шаблон назначается вручную в разделе «Менеджмент».

// Переиспользуемый редактор списка этапов (для стандартного набора и шаблонов)

