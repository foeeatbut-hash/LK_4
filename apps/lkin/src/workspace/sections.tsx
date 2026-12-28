/**
 * Реестр разделов программы — единый источник правды о том, какой путь какому
 * экрану соответствует. Используется и роутером, и рабочим столом (Workspace),
 * который держит разделы «живыми» (keep-alive) и раскладывает их по панелям.
 *
 * Каждый раздел лениво подгружается (как и раньше), плюс несёт метаданные:
 *  - scroll: 'auto'  — раздел прокручивается сам (стандартный контент)
 *            'fixed' — раздел занимает всю высоту и управляет прокруткой внутри
 *  - pad: нужен ли внешний отступ p-6 (у таблиц/чатов свой лэйаут)
 */
import React, { lazy } from 'react';
import { useSearchParams } from 'react-router-dom';
import { resolveSectionPath } from '../lib/sectionAliases';
import { DocAppIcon, SheetAppIcon, PdfAppIcon, NotesAppIcon } from '../components/ui/FileBadge';
import {
  ProjectsAppIcon, RegistryAppIcon, EquipmentAppIcon, CatalogAppIcon, E3FluxAppIcon, ArchivesAppIcon,
  ExplorerAppIcon, TranslateAppIcon, FeedbackAppIcon, SettingsAppIcon, LogsAppIcon, UsersAppIcon,
  RequestsAppIcon, SelectionAppIcon, BlanksAppIcon,
} from '../components/icons/AppIcons';

const Explorer = lazy(() => import('../screens/Explorer'));
const Tags = lazy(() => import('../screens/Tags'));
const Equipment = lazy(() => import('../screens/Equipment'));
const WindowsFileHost = lazy(() => import('../screens/WindowsFileHost'));
const UsersManagement = lazy(() => import('../screens/UsersManagement'));
const MdFileHost = lazy(() => import('../screens/MdFileHost'));
// Настоящий файл компьютера (?root=…&path=…) — у всех программ Офиса одинаково
const DiskFileHost = lazy(() => import('../screens/DiskFileHost'));
// Текстовый файл (.md, .txt): с диска или из базы программы
function TextEntry() {
  const [params] = useSearchParams();
  return params.get('root') && params.get('path') ? <DiskFileHost kind="text" /> : <MdFileHost />;
}
const ProjectsManagement = lazy(() => import('../screens/ProjectsManagement'));
const BlanksScreen = lazy(() => import('../screens/BlanksScreen'));
const BlankTemplateHost = lazy(() => import('../screens/BlankTemplateHost'));
const RequestsScreen = lazy(() => import('../screens/requests/RequestsScreen'));
const SelectionScreen = lazy(() => import('../screens/selection/SelectionScreen'));
const LogsManagement = lazy(() => import('../screens/LogsManagement'));
const SettingsScreen = lazy(() => import('../screens/SettingsScreen'));
const FeedbackScreen = lazy(() => import('../screens/FeedbackScreen'));
const OfficeHost = lazy(() => import('../screens/OfficeHost'));
// PDF и Таблица Flux Office: один экран, редактор выбирается параметром
const OfficePdf = lazy(() => import('../screens/OfficeAppHost').then((m) => ({ default: () => <m.default app="pdf" /> })));
const OfficeSheet = lazy(() => import('../screens/OfficeAppHost').then((m) => ({ default: () => <m.default app="sheets" /> })));
// Окно программы без файла — стартовое окно (создать, недавние, файлы
// проекта); с файлом — редактор
const OfficeHome = lazy(() => import('../screens/OfficeHome'));
// .xls и .csv: Таблица правит только .xlsx — рядом кладётся копия и открывается она
const SheetCopyEntry = lazy(() => import('../screens/SheetCopyEntry'));
const officeEntry = (kind: 'doc' | 'sheet' | 'pdf', Editor: React.ComponentType) => function OfficeEntry() {
  const [params] = useSearchParams();
  if (params.get('root') && params.get('path')) return <DiskFileHost kind={kind === 'doc' ? 'docs' : kind === 'sheet' ? 'sheets' : 'pdf'} />;
  if (params.get('file')) return <Editor />;
  if (kind === 'sheet' && params.get('convert')) return <SheetCopyEntry />;
  return <OfficeHome kind={kind} />;
};
const DocEntry = officeEntry('doc', OfficeHost);
const SheetEntry = officeEntry('sheet', OfficeSheet);
const PdfEntry = officeEntry('pdf', OfficePdf);
const CatalogScreen = lazy(() => import('../screens/CatalogScreen'));
const TranslateScreen = lazy(() => import('../screens/TranslateScreen'));
const E3FluxScreen = lazy(() => import('../screens/E3FluxScreen'));
const ArchivesScreen = lazy(() => import('../screens/Archives'));

/**
 * Область данных раздела — см. src/lib/projectScope.ts.
 *
 *  'project' — раздел показывает данные одного проекта; смена проекта меняет
 *              в нём всё;
 *  'global'  — раздел живёт поверх проектов и от переключения не меняется;
 *  'mixed'   — в разделе есть и то и другое (Настройки).
 *
 * Поле обязательное. Раздел, не сказавший, к чему он относится, — это ровно та
 * неясность, из-за которой у людей и возникал вопрос «а эти данные чьи?».
 */
export type SectionScope = 'project' | 'global' | 'mixed';

/**
 * Откуда раздел берёт счётчик на нижней панели. Красный кружок означает «надо
 * разобрать», поэтому его нет у разделов, где число — это просто «сколько
 * открыто»: разбирать там нечего.
 */
export type SectionBadge = 'feedback';

export interface SectionDef {
  path: string;
  title: string;
  scope: SectionScope;
  scroll: 'auto' | 'fixed';
  pad: boolean;
  adminOnly?: boolean;
  /**
   * Раздел открывается по праву доступа. Без права его нет ни в меню, ни в
   * Пуске, ни по прямому адресу — и отвечает он словами, а не пустотой
   */
  feature?: string;
  /**
   * Раздел — встроенная программа, доступ к которой выдаётся отдельной осью
   * прав (src/lib/appPolicy.ts). От `feature` отличается тем, что роль
   * администратора его не обходит и что запрет можно записать явно.
   */
  entitlement?: string;
  /**
   * Как выглядит отказ.
   *
   * 'normal'  — раздел прячется из списков, но по прямому адресу объясняет,
   *             что дело в праве: человек должен понять, что это не поломка;
   * 'stealth' — раздела для человека не существует. Ни в Пуске, ни на столе,
   *             ни в поиске, ни в руководстве, ни у помощника; прямой адрес
   *             молча возвращает на рабочий стол. Так устроена игровая платформа:
   *             сотрудник без доступа не должен узнать даже о её наличии.
   */
  accessMode?: 'normal' | 'stealth';
  /** Значок раздела: тот же в Пуске, в заголовке окна и на панели задач */
  icon?: React.ComponentType<{ className?: string; size?: number }>;
  /** Стоит на нижней панели всегда, даже когда не запущен */
  pinned?: boolean;
  /**
   * Встроенная работа с файлом: запускается открытием/созданием из Проводника,
   * но не показывается отдельной программой в Пуске и закреплениях.
   */
  fileOnly?: boolean;
  badge?: SectionBadge;
  /**
   * Можно открыть несколькими окнами.
   *
   * Ставится там, где у раздела есть что открывать по отдельности: две папки
   * Проводника, две ведомости, два чертежа. Незаявленное считается единичным
   * намеренно: второе окно «Сотрудников» не даёт ничего, кроме двух
   * одинаковых списков, — а объяснять человеку, почему их два, нечем.
   */
  multi?: boolean;
  Component: React.LazyExoticComponent<React.ComponentType<any>> | React.FunctionComponent;
}

export const SECTIONS: SectionDef[] = [
  { path: '/requests', title: 'Заявки', icon: RequestsAppIcon, scope: 'global', scroll: 'fixed', pad: false, feature: 'requests.view', Component: RequestsScreen },
  { path: '/selection', title: 'Подбор', icon: SelectionAppIcon, scope: 'global', scroll: 'fixed', pad: false, feature: 'selection.use', Component: SelectionScreen },
  { path: '/projects', title: 'Проекты', icon: ProjectsAppIcon, scope: 'global', scroll: 'fixed', pad: false, Component: ProjectsManagement },
  { path: '/registry', title: 'Теги', icon: RegistryAppIcon, scope: 'project', scroll: 'fixed', pad: false, pinned: true, Component: Tags },
  { path: '/equipment', title: 'Оборудование', icon: EquipmentAppIcon, scope: 'project', scroll: 'fixed', pad: false, pinned: true, Component: Equipment },
  { path: '/windows-file', title: 'Файл Windows', icon: DocAppIcon, scope: 'global', scroll: 'fixed', pad: false, multi: true, fileOnly: true, Component: WindowsFileHost },
  // Бланки — документы по шаблонам с данными проекта. Шаблон правят в Документе или Таблице
  // с панелью параметров; файл шаблона лежит в базе, поэтому окно у него своё
  { path: '/blanks', title: 'Бланки', icon: BlanksAppIcon, scope: 'project', scroll: 'fixed', pad: false, Component: BlanksScreen },
  { path: '/blank-template', title: 'Шаблон бланка', icon: BlanksAppIcon, scope: 'global', scroll: 'fixed', pad: false, fileOnly: true, multi: true, Component: BlankTemplateHost },
  // Каталог — справочник оборудования программы, а не проекта
  { path: '/catalog', title: 'Каталог', icon: CatalogAppIcon, scope: 'global', scroll: 'fixed', pad: false, Component: CatalogScreen },
  // E3Flux — всё про E3.series: атрибуты проекта, справочник атрибутов, дальше
  // типовые решения и схема. Проектная область: таблица строится по проекту
  { path: '/e3flux', title: 'E3Flux', icon: E3FluxAppIcon, scope: 'project', scroll: 'fixed', pad: false, Component: E3FluxScreen },
  { path: '/archives', title: 'Архив', icon: ArchivesAppIcon, scope: 'project', scroll: 'fixed', pad: false, fileOnly: true, Component: ArchivesScreen },
  { path: '/explorer', title: 'Проводник', icon: ExplorerAppIcon, scope: 'global', scroll: 'fixed', pad: false, pinned: true, multi: true, Component: Explorer },
  // Редакторы остаются маршрутами для существующих файлов и создания новых,
  // но не дублируют файловые действия самостоятельными программами в Пуске.
  { path: '/sheet', title: 'Таблица', icon: SheetAppIcon, scope: 'project', scroll: 'fixed', pad: false, fileOnly: true, multi: true, Component: SheetEntry },
  { path: '/doc', title: 'Документ', icon: DocAppIcon, scope: 'project', scroll: 'fixed', pad: false, fileOnly: true, multi: true, Component: DocEntry },
  // PDF — редактор Flux Office (GenOffice), открывается из Проводника своим
  // окном; пометки пишутся в сам файл
  { path: '/pdf', title: 'PDF', icon: PdfAppIcon, scope: 'global', scroll: 'fixed', pad: false, fileOnly: true, multi: true, Component: PdfEntry },
  // Прежние адреса редакторов файлов (ссылки из 1.16) — синонимы /doc и /sheet
  { path: '/office-sheet', title: 'Таблица', icon: SheetAppIcon, scope: 'global', scroll: 'fixed', pad: false, multi: true, fileOnly: true, Component: SheetEntry },
  { path: '/office-doc', title: 'Документ', icon: DocAppIcon, scope: 'global', scroll: 'fixed', pad: false, multi: true, fileOnly: true, Component: DocEntry },
  // Переводчик — программа с окном: перевод
  // идёт рядом с ведомостью, а не поверх неё. Область проектная: словарь и
  // память принадлежат проекту, у соседнего заказчика свои названия
  { path: '/translate', title: 'Переводчик', icon: TranslateAppIcon, scope: 'project', scroll: 'fixed', pad: false, Component: TranslateScreen },
  { path: '/notes', title: 'Текст', icon: NotesAppIcon, scope: 'global', scroll: 'auto', pad: false, multi: true, fileOnly: true, Component: TextEntry },
  // Обращения — общий раздел: обращение живёт не в проекте, а в программе, и
  // после переключения проекта не должно пропадать из списка
  { path: '/feedback', title: 'Замечания и предложения', icon: FeedbackAppIcon, scope: 'global', scroll: 'fixed', pad: false, badge: 'feedback', feature: 'feedback.create', Component: FeedbackScreen },
  { path: '/settings', title: 'Настройки', icon: SettingsAppIcon, scope: 'mixed', scroll: 'fixed', pad: false, Component: SettingsScreen },
  { path: '/logs', title: 'Журнал', icon: LogsAppIcon, scope: 'global', scroll: 'fixed', pad: false, feature: 'log.view', Component: LogsManagement },
  { path: '/users', title: 'Сотрудники', icon: UsersAppIcon, scope: 'global', scroll: 'fixed', pad: false, adminOnly: true, Component: UsersManagement },
];

const BY_PATH = new Map(SECTIONS.map((s) => [s.path, s]));

// Раздел по пути ('/registry' и т.п.). Неизвестный путь окна не открывает
// (isKnownSection), ответ для него нужен только типам
export function sectionForPath(pathname: string): SectionDef {
  return BY_PATH.get(resolveSectionPath(pathname)) || SECTIONS[0];
}

export function isKnownSection(pathname: string): boolean {
  return BY_PATH.has(resolveSectionPath(pathname));
}

/** Область данных раздела; неизвестный путь считаем общим. */
export function scopeForPath(pathname: string): SectionScope {
  return BY_PATH.get(resolveSectionPath(pathname))?.scope || 'global';
}
