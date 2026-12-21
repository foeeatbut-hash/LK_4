import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ChevronLeft,
  Download,
  ExternalLink,
  MessageSquare,
  Pin,
  Search,
  Sparkles,
  WifiOff,
  X,
} from 'lucide-react';
import type { HashtagRef } from '@veza/core';
import { fetchChatThreads, searchChat } from '../../api';
import type { ChatSearchHit } from '../../api/chat';
import { canEditMessage, unreadMessages, type SyncMessage } from '../../../server/chatModel';
import type {
  ChatAttachment,
  ChatParticipant,
  ChatThread,
  HvacProject,
  ProjectFileCategory,
  ProjectFileRecord,
  SelectionRequest,
  UserProfile,
} from '../../types/hvac';
import { buildRows, requestNumberOf, type FeedRow } from '../../utils/chatView';
import { addExternalLinkRevision, addFileRevision, routeFolderForSource } from '../../utils/projectFiles';
import { Composer, PROJECT_FILES_STORAGE_KEY, type ComposerHandle } from './Composer';
import { downloadAttachment, loadAttachmentBlob, type PreparedFile } from './files';
import { MessageItem, type ItemActions } from './MessageItem';
import {
  ThreadList,
  type ListFilter,
  type LocalThreadSummary,
  type MsgSection,
  type ProjectDiscussionGroup,
} from './ThreadList';
import type { SendInput } from './useThreadSync';
import { useThreadSync } from './useThreadSync';
import { VirtualFeed, type FeedHandle, type ViewportInfo } from './VirtualFeed';

export interface MessengerProps {
  threads: ChatThread[];
  projects: HvacProject[];
  requests: SelectionRequest[];
  currentUser: Pick<UserProfile, 'id' | 'name' | 'initials' | 'roleLabel'>;
  activeThreadId: string;
  prefillMessage?: string | null;
  onConsumePrefill?: () => void;
  onSelectThread: (threadId: string) => void;
  /** Открыть заявку (и позицию в ней) в соседней панели. */
  onOpenRequest: (requestId: string, position?: number) => void;
  /** Прочитанное изменилось: обновить метки непрочитанного в кабинете. */
  onChanged: () => void;
  /** Опциональный список файлов виртуального диска проекта. */
  projectFiles?: ProjectFileRecord[];
  /** Опциональный колбэк при автоиндексации вложений из чата. */
  onProjectFilesChange?: (next: ProjectFileRecord[]) => void;
  /** Опциональный начальный раздел сообщений. */
  initialSection?: MsgSection;
  /** Опциональный активный проект кабинета. */
  activeProjectId?: string;
}

interface LocalThread extends LocalThreadSummary {
  subtitle?: string;
  participants: ChatParticipant[];
  messages: SyncMessage[];
}

const NARROW_PX = 768;
const SUMMARY_POLL_MS = 15_000;
const LOCAL_THREADS_KEY = 'veza_local_msg_threads_v2';

const AI_QUICK_PROMPTS = [
  'Подбор установки ВЕРОСА',
  'Проверка расхода и напора ΔP',
  'Сравнить ВЕРОСА-200-045 и 056-EC',
  'Помощь по заявке и замечаниям',
  'Черновик письма в ВЕЗА',
];

function isSupportBackendThread(t: ChatThread): boolean {
  if (!t.projectId) return true;
  return /поддерж|support|sup-|техподдерж|сервис/i.test(`${t.section ?? ''} ${t.subject} ${t.hashtag ?? ''}`);
}

function inferFileCategory(name: string, mime: string): ProjectFileCategory {
  const lower = name.toLowerCase();
  if (/\.(dwg|dxf|rvt|rfa|ifc|png|jpe?g|webp|gif)$/.test(lower) || mime.startsWith('image/')) {
    return 'drawing';
  }
  if (/\.(xlsx|xls|csv)$/.test(lower)) {
    return 'spec';
  }
  if (/кп|kp|ткп/i.test(lower)) {
    return 'kp';
  }
  if (/расч|calc/i.test(lower)) {
    return 'calc';
  }
  return 'other';
}

function readStoredProjectFiles(): ProjectFileRecord[] {
  try {
    const raw = window.localStorage.getItem(PROJECT_FILES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as ProjectFileRecord[]) : [];
  } catch {
    return [];
  }
}

function makeDefaultLocalThreads(projectName: string, me: { id: string; name: string; initials: string; role: string }): LocalThread[] {
  const now = Date.now();
  const iso = (offsetMin: number) => new Date(now - offsetMin * 60_000).toISOString();

  return [
    {
      id: 'local-grp-ov',
      section: 'project',
      group: 'Проектные группы',
      kind: 'group',
      icon: 'air',
      title: 'Инженеры ОВ',
      crumb: `Проект · ${projectName} › Проектные группы`,
      badge: '6 участников',
      badgeTone: 'neutral',
      metaRight: '6 уч.',
      preview: 'Лебедева Е.: Скорости в магистралях после В1 — 5,4 м/с',
      updatedAt: iso(45),
      subtitle: 'Увязка расхода воздуха, магистралей и венткамер',
      participants: [
        { id: me.id, name: me.name, initials: me.initials, role: me.role, side: 'designer' },
        { id: 'eng-lebedeva', name: 'Лебедева Елена Павловна', initials: 'ЛЕ', role: 'Инженер ОВиК II категории', side: 'designer' },
        { id: 'eng-smirnov', name: 'Смирнов Игорь Владимирович', initials: 'СИ', role: 'Ведущий инженер-подборщик ВЕЗА', side: 'veza' },
      ],
      messages: [
        {
          id: 'lmsg-ov-1',
          seq: 1,
          sender: 'user',
          authorId: me.id,
          authorName: me.name,
          authorInitials: me.initials,
          authorRole: me.role,
          text: `Свели баланс расхода воздуха по объекту «${projectName}»: суммарный приток 48 200 м³/ч, резерв по напору учтён.`,
          timestamp: iso(52),
        },
        {
          id: 'lmsg-ov-2',
          seq: 2,
          sender: 'user',
          authorId: 'eng-lebedeva',
          authorName: 'Лебедева Елена Павловна',
          authorInitials: 'ЛЕ',
          authorRole: 'Инженер ОВиК II категории',
          text: 'Проверила скорости в магистралях после В1 — 5,4 м/с, по акустике и СП 60.13330 всё в пределах нормы.',
          timestamp: iso(45),
        },
      ],
    },
    {
      id: 'local-grp-kipia',
      section: 'project',
      group: 'Проектные группы',
      kind: 'group',
      icon: 'cpu',
      title: 'Инженеры КИПиА',
      crumb: `Проект · ${projectName} › Проектные группы`,
      badge: '4 участника',
      badgeTone: 'sky',
      metaRight: '4 уч.',
      preview: 'Петров М.: Щиты ЩУ и Modbus RTU/TCP для П1–П4',
      updatedAt: iso(70),
      subtitle: 'Щиты автоматики ЩУ, датчики ΔP и диспетчеризация',
      participants: [
        { id: me.id, name: me.name, initials: me.initials, role: me.role, side: 'designer' },
        { id: 'eng-petrov', name: 'Петров Максим Андреевич', initials: 'ПМ', role: 'Инженер КИПиА и автоматизации', side: 'designer' },
      ],
      messages: [
        {
          id: 'lmsg-kipia-1',
          seq: 1,
          sender: 'user',
          authorId: 'eng-petrov',
          authorName: 'Петров Максим Андреевич',
          authorInitials: 'ПМ',
          authorRole: 'Инженер КИПиА и автоматизации',
          text: 'Заложили шлюз Modbus RTU/TCP в щиты ЩУ для приточных установок П1–П4. Мощность двигателя П2 остаётся 2,2 кВт — кабель и частотник менять не нужно.',
          timestamp: iso(70),
        },
      ],
    },
    {
      id: 'local-grp-hovs',
      section: 'project',
      group: 'Проектные группы',
      kind: 'group',
      icon: 'valve',
      title: 'Теплоснабжение и ХОВС',
      crumb: `Проект · ${projectName} › Проектные группы`,
      badge: '3 участника',
      badgeTone: 'neutral',
      metaRight: '3 уч.',
      preview: 'Кузнецов Н.: Узлы обвязки калориферов 80/60 °C',
      updatedAt: iso(1440),
      subtitle: 'Узлы смешения, калориферы, холодоснабжение и спецификация ХОВС',
      participants: [
        { id: me.id, name: me.name, initials: me.initials, role: me.role, side: 'designer' },
        { id: 'eng-kuznetsov', name: 'Кузнецов Николай Сергеевич', initials: 'КН', role: 'Инженер ТГВ и тепловых пунктов', side: 'veza' },
      ],
      messages: [
        {
          id: 'lmsg-hovs-1',
          seq: 1,
          sender: 'veza',
          authorId: 'eng-kuznetsov',
          authorName: 'Кузнецов Николай Сергеевич',
          authorInitials: 'КН',
          authorRole: 'Инженер ТГВ и тепловых пунктов',
          text: 'Узлы обвязки калориферов на 80/60 °C увязаны с ИТП, располагаемый перепад 150 кПа. Расход гликоля на охладитель проверен.',
          timestamp: iso(1440),
        },
      ],
    },
    {
      id: 'local-sub-direct',
      section: 'project',
      group: 'Треды и чаты',
      kind: 'subthread',
      icon: 'chat',
      title: 'Чат: Смирнов И.В. (ВЕЗА)',
      crumb: `Проект · ${projectName} › Чаты внутри проекта`,
      badge: 'Личный чат',
      badgeTone: 'neutral',
      metaRight: 'Вчера',
      preview: 'Смирнов И.В.: Спецификация по оборудованию подтверждена',
      updatedAt: iso(1320),
      subtitle: 'Ведущий инженер-подборщик ВЕЗА · доб. 214',
      participants: [
        { id: me.id, name: me.name, initials: me.initials, role: me.role, side: 'designer' },
        { id: 'veza-smirnov', name: 'Смирнов Игорь Владимирович', initials: 'СИ', role: 'Ведущий инженер-подборщик ВЕЗА', side: 'veza' },
      ],
      messages: [
        {
          id: 'lmsg-direct-1',
          seq: 1,
          sender: 'veza',
          authorId: 'veza-smirnov',
          authorName: 'Смирнов Игорь Владимирович',
          authorInitials: 'СИ',
          authorRole: 'Ведущий инженер-подборщик ВЕЗА',
          text: 'Добрый день! Если потребуется оперативно сверить габариты секций ВЕРОСА или выгрузить обновлённые .rfa, пишите сюда — подключусь сразу.',
          timestamp: iso(1320),
        },
      ],
    },
    {
      id: 'local-sup-204',
      section: 'support',
      group: 'Обращения',
      kind: 'support',
      icon: 'support',
      title: '#SUP-204 · Подбор ВЕРОСА-200',
      crumb: 'Поддержка ВЕЗА › Обращения',
      badge: 'В работе',
      badgeTone: 'sky',
      metaRight: 'SLA 15м',
      preview: 'Дежурный инженер: Проверили нестандартный напор 680 Па',
      updatedAt: iso(25),
      subtitle: 'Дежурный инженер технической поддержки ВЕЗА · SLA 15 мин',
      participants: [
        { id: me.id, name: me.name, initials: me.initials, role: me.role, side: 'designer' },
        { id: 'veza-support-1', name: 'Морозов Алексей Викторович', initials: 'ТП', role: 'Дежурный инженер технической поддержки ВЕЗА', side: 'veza' },
      ],
      messages: [
        {
          id: 'lmsg-sup-1',
          seq: 1,
          sender: 'veza',
          authorId: 'veza-support-1',
          authorName: 'Морозов Алексей Викторович',
          authorInitials: 'ТП',
          authorRole: 'Дежурный инженер технической поддержки ВЕЗА',
          text: 'Проверили рабочую точку 3 200 м³/ч при 680 Па для ВЕРОСА-200: рекомендуем рабочее колесо с частотным преобразователем на 55 Гц, запас по шуму 3 дБА.',
          timestamp: iso(25),
        },
      ],
    },
    {
      id: 'local-sup-198',
      section: 'support',
      group: 'Обращения',
      kind: 'support',
      icon: 'support',
      title: '#SUP-198 · Выгрузка ХОВС в XLSX',
      crumb: 'Поддержка ВЕЗА › Обращения',
      badge: 'Решён',
      badgeTone: 'green',
      metaRight: 'Вчера',
      preview: 'Шаблон спецификации обновлён под ГОСТ Р 21.1101',
      updatedAt: iso(1500),
      subtitle: 'Служба поддержки кабинета ВЕЗА',
      participants: [
        { id: me.id, name: me.name, initials: me.initials, role: me.role, side: 'designer' },
        { id: 'veza-support-1', name: 'Морозов Алексей Викторович', initials: 'ТП', role: 'Дежурный инженер технической поддержки ВЕЗА', side: 'veza' },
      ],
      messages: [
        {
          id: 'lmsg-sup-2',
          seq: 1,
          sender: 'veza',
          authorId: 'veza-support-1',
          authorName: 'Морозов Алексей Викторович',
          authorInitials: 'ТП',
          authorRole: 'Дежурный инженер технической поддержки ВЕЗА',
          text: 'Обновили шаблон выгрузки спецификации ХОВС в XLSX под форму ГОСТ Р 21.1101. Проверьте экспорт в разделе «Спецификация».',
          timestamp: iso(1500),
        },
      ],
    },
    {
      id: 'local-ai-calc',
      section: 'ai',
      group: 'ИИ-чат',
      kind: 'ai',
      icon: 'ai',
      title: 'Проверка П2 и расчёт по СП 131',
      crumb: 'Подручный › ИИ-чат',
      badge: 'ИИ-ассистент',
      badgeTone: 'accent',
      metaRight: 'Сейчас',
      preview: 'Подобрал варианты ВЕРОСА-200 с меньшей длиной секции',
      updatedAt: iso(5),
      subtitle: 'Инженерный ИИ-помощник ВЕЗА (СП 60 / СП 131 / каталог ВЕРОСА)',
      participants: [
        { id: me.id, name: me.name, initials: me.initials, role: me.role, side: 'designer' },
        { id: 'veza-ai', name: 'Подручный', initials: 'П', role: 'Инженерный ИИ-помощник ВЕЗА (СП 60 / каталог)', side: 'veza' },
      ],
      messages: [
        {
          id: 'lmsg-ai-1',
          seq: 1,
          sender: 'user',
          authorId: me.id,
          authorName: me.name,
          authorInitials: me.initials,
          authorRole: me.role,
          text: 'Подручный, проверь, есть ли у ВЕЗА вариант П2 короче 2 600 мм при расходе 3 200 м³/ч и напоре 540 Па.',
          timestamp: iso(6),
        },
        {
          id: 'lmsg-ai-2',
          seq: 2,
          sender: 'veza',
          authorId: 'veza-ai',
          authorName: 'Подручный',
          authorInitials: 'П',
          authorRole: 'Инженерный ИИ-помощник ВЕЗА (СП 60 / каталог)',
          text: 'Проверил линейку ВЕРОСА-200: при замене карманного фильтра F7 на компактный кассетный длина секции уменьшается на 180 мм (итого 2 420 мм), запас по напору 540 Па сохраняется.',
          timestamp: iso(5),
        },
      ],
    },
    {
      id: 'local-ai-spec',
      section: 'ai',
      group: 'ИИ-чат',
      kind: 'ai',
      icon: 'ai',
      title: 'Сверка спецификации П1–П4 и ЩУ',
      crumb: 'Подручный › ИИ-чат',
      badge: 'ИИ-ассистент',
      badgeTone: 'accent',
      metaRight: '10:15',
      preview: 'Найдено 1 расхождение по датчику ΔP',
      updatedAt: iso(95),
      subtitle: 'Инженерный ИИ-помощник ВЕЗА (СП 60 / каталог)',
      participants: [
        { id: me.id, name: me.name, initials: me.initials, role: me.role, side: 'designer' },
        { id: 'veza-ai', name: 'Подручный', initials: 'П', role: 'Инженерный ИИ-помощник ВЕЗА (СП 60 / каталог)', side: 'veza' },
      ],
      messages: [
        {
          id: 'lmsg-ai-3',
          seq: 1,
          sender: 'veza',
          authorId: 'veza-ai',
          authorName: 'Подручный',
          authorInitials: 'П',
          authorRole: 'Инженерный ИИ-помощник ВЕЗА (СП 60 / каталог)',
          text: 'Сверил спецификацию оборудования и ведомость КИПиА: на системе П2 требуется добавить датчик перепада давления 0–1000 Па для контроля загрязнения фильтра F7.',
          timestamp: iso(95),
        },
      ],
    },
  ];
}

function loadLocalThreads(
  projectName: string,
  me: { id: string; name: string; initials: string; role: string },
): LocalThread[] {
  try {
    const raw = window.localStorage.getItem(LOCAL_THREADS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed as LocalThread[];
      }
    }
  } catch {
    // fallback to defaults
  }
  return makeDefaultLocalThreads(projectName, me);
}

function generateAiEngineeringReply(
  prompt: string,
  projectName: string,
  requests: SelectionRequest[],
): string {
  const q = prompt.trim();
  const lower = q.toLowerCase();
  const firstReq = requests[0];
  const reqLabel = firstReq ? `${firstReq.code} (${firstReq.title})` : 'текущей заявке';

  if (q === 'Подбор установки ВЕРОСА' || /подбор|вероса|установк/.test(lower)) {
    if (/сравн|045|056/.test(lower)) {
      return 'Сравнение для рабочей точки 3 200 м³/ч / 540 Па:\n• ВЕРОСА-200-045: шум 63 дБА, мощность 2,20 кВт, КПД 76%, длина 2 480 мм — оптимальна по бюджету и габариту.\n• ВЕРОСА-200-056-EC: шум 57 дБА (−6 дБА), мощность 1,95 кВт, длина 2 720 мм (+240 мм) — лучше при жёстких требованиях по акустике.';
    }
    return `Для предварительного подбора ВЕРОСА по проекту «${projectName}»:\n• До 4 500 м³/ч — линейка ВЕРОСА-200 (компактный корпус, EC или АД с ПЧ).\n• От 4 500 до 18 000 м³/ч — ВЕРОСА-500 (модульные секции, рекуператор пластинчатый/роторный).\nУкажите расход (м³/ч), свободный напор (Па) и режим теплоносителя — прикину типоразмер, габариты и мощность двигателя.`;
  }

  if (q === 'Проверка расхода и напора ΔP' || /расход|напор|давлен|Δp|dp|па\b|м³/.test(lower)) {
    return `Проверка аэродинамики по СП 60.13330 для «${projectName}»:\n1. Запас по расходу воздуха на подсосы: +5–8% для класса герметичности B.\n2. Запас по статическому давлению ΔP: +10% (мин. +40 Па) на загрязнение фильтра F7.\n3. Рекомендуемая скорость в магистральных воздуховодах: 4,5–6,0 м/с; на ответвлениях: до 3,5 м/с.\nЕсли пришлёте значения L и ΔP по конкретной системе, проверю рабочую точку по каталогу ВЕЗА.`;
  }

  if (q === 'Сравнить ВЕРОСА-200-045 и 056-EC' || /045|056/.test(lower)) {
    return 'ВЕРОСА-200-045: 63 дБА, 2,20 кВт, КПД 76%, длина 2 480 мм (оптимально по стоимости и габариту венткамеры).\nВЕРОСА-200-056-EC: 57 дБА, 1,95 кВт, длина 2 720 мм (+240 мм), встроенное регулирование EC без отдельного ПЧ.';
  }

  if (q === 'Помощь по заявке и замечаниям' || /заявк|замечан|сверк|спецификац/.test(lower)) {
    const posCount = firstReq ? firstReq.items.length : 4;
    return `Чек-лист по ${reqLabel} (${posCount} поз.):\n1. Подтвердить габарит по длине приточной установки с учётом зоны обслуживания фильтра (≥600 мм).\n2. Сверить комплектацию щита ЩУ: наличие датчика ΔP 0–1000 Па и интерфейса Modbus RTU/TCP.\n3. Проверить параметры теплоносителя (80/60 °C) и перепад давления на узле обвязки.`;
  }

  if (q === 'Черновик письма в ВЕЗА' || /письм|черновик|отправ/.test(lower)) {
    return `Черновик сообщения инженеру ВЕЗА:\n«Коллеги, добрый день! По проекту «${projectName}» (${reqLabel}) подтверждаем габариты установок и рабочие точки по напору. Просим зафиксировать комплектацию щитов ЩУ с Modbus RTU и направить обновлённые листы подбора + .rfa в текущей редакции.»`;
  }

  if (/габарит|длин|венткамер|фильтр/.test(lower)) {
    return 'По габариту ВЕРОСА-200: переход с карманного фильтра F7 на компактный кассетный экономит 180 мм длины корпуса. Не забудьте оставить зону обслуживания со стороны выемки фильтра не менее 600 мм.';
  }

  if (/кипиа|щит|modbus|автоматик|датчик/.test(lower)) {
    return 'По КИПиА для приточных установок ВЕЗА: стандартный щит ЩУ включает контроль перепада на фильтре (датчик ΔP 0–1000 Па), защиту калорифера от замораживания (капиллярный термостат + датчик обратной воды) и опциональный шлюз Modbus RTU/TCP.';
  }

  return `Проверил контекст проекта «${projectName}» и каталог ВЕЗА: критических расхождений с СП 60.13330 не обнаружено. Уточните систему (например, П1/П2), расход в м³/ч или требуемый напор ΔP в Па — подготовлю точный расчёт и рекомендации по подбору.`;
}

export const Messenger: React.FC<MessengerProps> = ({
  threads,
  projects,
  requests,
  currentUser,
  activeThreadId,
  prefillMessage,
  onConsumePrefill,
  onSelectThread,
  onOpenRequest,
  onChanged,
  projectFiles,
  onProjectFilesChange,
  initialSection,
  activeProjectId,
}) => {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const feedRef = useRef<FeedHandle | null>(null);
  const localFeedEndRef = useRef<HTMLDivElement | null>(null);
  const composerRef = useRef<ComposerHandle | null>(null);
  const prevPropThreadRef = useRef<string>(activeThreadId);

  const [height, setHeight] = useState<number>(580);
  const [narrow, setNarrow] = useState(false);
  const [mobileView, setMobileView] = useState<'list' | 'conv'>('list');
  const [summaries, setSummaries] = useState<ChatThread[]>(threads);

  const [activeSection, setActiveSection] = useState<MsgSection>(() => {
    if (initialSection) return initialSection;
    if (typeof window !== 'undefined') {
      const h = (window.location.hash || '').replace('#', '');
      if (h === 'support' || h === 'ai' || h === 'project') return h;
    }
    return 'project';
  });

  const [selectedProjectId, setSelectedProjectId] = useState<string>(() => {
    if (activeProjectId) return activeProjectId;
    const activeT = threads.find((t) => t.id === activeThreadId);
    if (activeT?.projectId) return activeT.projectId;
    return projects[0]?.id ?? 'all';
  });

  const me = useMemo(
    () => ({ id: currentUser.id, name: currentUser.name, initials: currentUser.initials, role: currentUser.roleLabel }),
    [currentUser.id, currentUser.name, currentUser.initials, currentUser.roleLabel],
  );

  const activeProjectObj = useMemo(
    () => projects.find((p) => p.id === selectedProjectId) ?? projects[0],
    [projects, selectedProjectId],
  );
  const activeProjectName = activeProjectObj?.shortName || activeProjectObj?.name || 'Проект ОВиК';

  const [localThreads, setLocalThreads] = useState<LocalThread[]>(() => loadLocalThreads(activeProjectName, me));
  const [selectedLocalId, setSelectedLocalId] = useState<string | null>(() => {
    if (initialSection === 'ai') return 'local-ai-calc';
    if (initialSection === 'support') return 'local-sup-204';
    return threads.length === 0 ? 'local-grp-ov' : null;
  });

  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<ListFilter>('all');
  const [globalHits, setGlobalHits] = useState<ChatSearchHit[]>([]);
  const [globalSearching, setGlobalSearching] = useState(false);

  const [searchOpen, setSearchOpen] = useState(false);
  const [inQuery, setInQuery] = useState('');
  const [inHits, setInHits] = useState<ChatSearchHit[]>([]);
  const [pinsOpen, setPinsOpen] = useState(false);
  const [pinIdx, setPinIdx] = useState(0);

  const [replyTo, setReplyTo] = useState<SyncMessage | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState('');
  const [confirmDelete, setConfirmDelete] = useState<SyncMessage | null>(null);
  const [actionsId, setActionsId] = useState<string | null>(null);
  const [flashKey, setFlashKey] = useState<string | null>(null);
  const [jumpKey, setJumpKey] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [lightbox, setLightbox] = useState<{ label: string; url: string | null; error?: string } | null>(null);
  const lightboxReqIdRef = useRef(0);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      lightboxReqIdRef.current += 1;
    };
  }, []);
  const closeLightbox = () => {
    lightboxReqIdRef.current += 1;
    setLightbox(null);
  };
  const [dragging, setDragging] = useState(false);
  const [now, setNow] = useState(() => new Date());
  const [view, setView] = useState<{ atBottom: boolean; maxSeq: number; unreadAbove: boolean; unreadBelow: number }>({
    atBottom: true,
    maxSeq: 0,
    unreadAbove: false,
    unreadBelow: 0,
  });

  // Сохранение локальных обсуждений, групп и ИИ-диалогов в localStorage
  // (с дебаунсом, ограничением числа сообщений и без тяжёлых base64-превью)
  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        const sanitized = localThreads.map((t) => ({
          ...t,
          messages: t.messages.slice(-200).map((m) =>
            m.attachments?.some((a) => typeof a.preview === 'string' && a.preview.startsWith('data:'))
              ? {
                  ...m,
                  attachments: m.attachments.map((a) =>
                    typeof a.preview === 'string' && a.preview.startsWith('data:')
                      ? { ...a, preview: undefined }
                      : a,
                  ),
                }
              : m,
          ),
        }));
        window.localStorage.setItem(LOCAL_THREADS_KEY, JSON.stringify(sanitized));
      } catch {
        // не блокируем работу при переполнении localStorage
      }
    }, 400);
    return () => window.clearTimeout(timer);
  }, [localThreads]);

  // Синхронизация при внешнем переключении activeThreadId из кабинета (например, из заявки)
  useEffect(() => {
    if (activeThreadId && activeThreadId !== prevPropThreadRef.current) {
      prevPropThreadRef.current = activeThreadId;
      const target = summaries.find((t) => t.id === activeThreadId) ?? threads.find((t) => t.id === activeThreadId);
      if (target) {
        setSelectedLocalId(null);
        setActiveSection(isSupportBackendThread(target) ? 'support' : 'project');
        if (target.projectId) setSelectedProjectId(target.projectId);
        setMobileView('conv');
      }
    }
  }, [activeThreadId, summaries, threads]);

  useEffect(() => {
    if (activeProjectId && projects.some((p) => p.id === activeProjectId)) {
      setSelectedProjectId(activeProjectId);
    }
  }, [activeProjectId, projects]);

  const { projectBackendAll, supportBackendAll } = useMemo(() => {
    const proj: ChatThread[] = [];
    const sup: ChatThread[] = [];
    for (const t of summaries) {
      if (isSupportBackendThread(t)) sup.push(t);
      else proj.push(t);
    }
    return { projectBackendAll: proj, supportBackendAll: sup };
  }, [summaries]);

  const backendActiveId = summaries.some((t) => t.id === activeThreadId) ? activeThreadId : (summaries[0]?.id ?? '');
  const activeLocalThread = useMemo(
    () => (selectedLocalId ? localThreads.find((t) => t.id === selectedLocalId) ?? null : null),
    [selectedLocalId, localThreads],
  );
  const isLocalActive = activeLocalThread !== null;

  const summary = !isLocalActive ? summaries.find((t) => t.id === backendActiveId) ?? null : null;
  const full = !isLocalActive ? threads.find((t) => t.id === backendActiveId) ?? summary : null;

  const onReadChange = useCallback(() => {
    onChanged();
    void fetchChatThreads()
      .then((l) => setSummaries((prev) => mergeSummaries(prev, l)))
      .catch(() => undefined);
  }, [onChanged]);

  const sync = useThreadSync(full, me, onReadChange);
  const thread = summary;
  const closed = !isLocalActive && Boolean(sync.meta.closedAt ?? thread?.closedAt);
  const participants = isLocalActive
    ? activeLocalThread.participants
    : thread?.participants ?? full?.participants ?? [];

  const effectiveActiveId = isLocalActive ? activeLocalThread.id : backendActiveId;

  // ----- размеры -----
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return undefined;
    const scroller = el.closest('.overflow-y-auto') as HTMLElement | null;
    const measure = () => {
      setNarrow(el.clientWidth < NARROW_PX);
      if (scroller) {
        const cs = getComputedStyle(scroller);
        const h = scroller.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
        setHeight(Math.max(500, Math.floor(h)));
      } else {
        setHeight(Math.max(500, window.innerHeight - 200));
      }
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    if (scroller) ro.observe(scroller);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(t);
  }, []);

  // ----- список тем -----
  useEffect(() => {
    setSummaries((prev) => mergeSummaries(prev, threads));
  }, [threads]);

  useEffect(() => {
    let stop = false;
    const tick = () => {
      if (stop || document.hidden) return;
      fetchChatThreads()
        .then((l) => !stop && setSummaries((prev) => mergeSummaries(prev, l)))
        .catch(() => undefined);
    };
    const t = setInterval(tick, SUMMARY_POLL_MS);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, []);

  // Поиск по всем темам (бэкенд).
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setGlobalHits([]);
      setGlobalSearching(false);
      return undefined;
    }
    setGlobalSearching(true);
    let cancelled = false;
    const t = setTimeout(() => {
      searchChat(q)
        .then((h) => !cancelled && setGlobalHits(h))
        .catch(() => !cancelled && setGlobalHits([]))
        .finally(() => !cancelled && setGlobalSearching(false));
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [query]);

  // Поиск внутри темы (для бэкенда и локальных тредов).
  useEffect(() => {
    const q = inQuery.trim();
    if (!searchOpen || !effectiveActiveId || (q.length < 2 && !q.startsWith('#'))) {
      setInHits([]);
      return undefined;
    }
    if (isLocalActive && activeLocalThread) {
      const lower = q.toLowerCase();
      const matched: ChatSearchHit[] = activeLocalThread.messages
        .filter((m) => !m.deletedAt && m.text.toLowerCase().includes(lower))
        .map((m) => ({
          threadId: activeLocalThread.id,
          messageId: m.id,
          seq: m.seq ?? 0,
          authorName: m.authorName,
          snippet: m.text.slice(0, 120),
          timestamp: m.timestamp,
        }));
      setInHits(matched);
      return undefined;
    }
    let cancelled = false;
    const t = setTimeout(() => {
      searchChat(q, backendActiveId)
        .then((h) => !cancelled && setInHits(h))
        .catch(() => !cancelled && setInHits([]));
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [inQuery, searchOpen, effectiveActiveId, isLocalActive, activeLocalThread, backendActiveId]);

  // Смена темы сбрасывает временное состояние.
  useEffect(() => {
    setReplyTo(null);
    setEditingId(null);
    setSearchOpen(false);
    setInQuery('');
    setPinsOpen(false);
    setPinIdx(0);
    setActionsId(null);
    setConfirmDelete(null);
    setView({ atBottom: true, maxSeq: 0, unreadAbove: false, unreadBelow: 0 });
  }, [effectiveActiveId]);

  // Предзаполнение текста (например, из расчёта).
  useEffect(() => {
    if (prefillMessage) {
      composerRef.current?.setText(prefillMessage);
      onConsumePrefill?.();
    }
  }, [prefillMessage, onConsumePrefill, effectiveActiveId]);

  const toastTimerRef = useRef<number | null>(null);
  const flashTimerRef = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
      if (flashTimerRef.current !== null) window.clearTimeout(flashTimerRef.current);
    },
    [],
  );

  const showToast = useCallback((text: string) => {
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    setToast(text);
    toastTimerRef.current = window.setTimeout(() => {
      toastTimerRef.current = null;
      setToast((t) => (t === text ? null : t));
    }, 4500);
  }, []);

  /** Единая последовательная автоиндексация файлов с ПК и облачных ссылок из переписки в виртуальный диск (06 Переписка и вложения). */
  const indexChatMessageAssets = useCallback(
    (
      uploaded: PreparedFile[] | undefined,
      attachments: ChatAttachment[] | undefined,
      meta: { id: string; subject: string; projectId?: string | null; hashtag?: string },
    ): ChatAttachment[] | undefined => {
      const filesToIndex = uploaded ?? [];
      const externalAtts = (attachments ?? []).filter(
        (a) =>
          (a.type === 'external_link' || a.storageKind === 'external_link' || Boolean(a.externalUrl)) &&
          Boolean(a.externalUrl),
      );
      if (filesToIndex.length === 0 && externalAtts.length === 0) return attachments;

      try {
        const base: ProjectFileRecord[] =
          projectFiles && projectFiles.length > 0 ? [...projectFiles] : readStoredProjectFiles();
        const folder = routeFolderForSource('chat');
        const nowIso = new Date().toISOString();
        let updated = base;
        let filesAdded = 0;

        for (const f of filesToIndex) {
          updated = addFileRevision(updated, {
            id: `pf-chat-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
            projectId: meta.projectId ?? null,
            folder,
            category: inferFileCategory(f.name, f.mime),
            name: f.name,
            mime: f.mime,
            sizeBytes: f.size,
            authorName: currentUser.name,
            storageKey: `chat:${meta.id}:${f.id}`,
            nowIso,
            comment: `Вложение из переписки: ${meta.subject}`,
            requestCode: meta.hashtag,
          });
          filesAdded += 1;
        }

        const addedLinkNames: string[] = [];
        const indexedByRef = new Map<string, ProjectFileRecord>();

        for (const att of externalAtts) {
          if (!att.externalUrl) continue;
          const existingOnDisk = att.fileId ? updated.find((f) => f.id === att.fileId) : undefined;
          if (existingOnDisk) {
            indexedByRef.set(att.refId, existingOnDisk);
            continue;
          }
          const res = addExternalLinkRevision(updated, {
            projectId: att.projectId ?? meta.projectId ?? null,
            folder,
            name: att.label,
            externalUrl: att.externalUrl,
            declaredSizeLabel: att.declaredSizeLabel,
            accessNote: att.accessNote,
            authorName: currentUser.name,
            nowIso,
            comment: `Ссылка из переписки: ${meta.subject}`,
            requestCode: meta.hashtag,
          });
          updated = res.files;
          addedLinkNames.push(res.record.name);
          indexedByRef.set(att.refId, res.record);
        }

        if (filesAdded > 0 || addedLinkNames.length > 0) {
          try {
            window.localStorage.setItem(PROJECT_FILES_STORAGE_KEY, JSON.stringify(updated));
          } catch {
            // Не блокируем отправку сообщения, если localStorage переполнен или недоступен.
          }
          onProjectFilesChange?.(updated);
          window.dispatchEvent(new CustomEvent('veza:project-files-updated'));

          if (filesAdded > 0 && addedLinkNames.length > 0) {
            showToast(
              `Файлы (${filesAdded}) и ссылки (${addedLinkNames.length}) сохранены в «06 Переписка и вложения».`,
            );
          } else if (filesAdded > 0) {
            showToast(
              filesAdded === 1
                ? `Файл «${filesToIndex[0].name}» сохранён в «06 Переписка и вложения».`
                : `Файлы (${filesAdded}) сохранены в «06 Переписка и вложения».`,
            );
          } else {
            showToast(
              addedLinkNames.length === 1
                ? `Ссылка «${addedLinkNames[0]}» сохранена в «06 Переписка и вложения».`
                : `Ссылки (${addedLinkNames.length}) сохранены в «06 Переписка и вложения».`,
            );
          }
        }

        if (!attachments || indexedByRef.size === 0) return attachments;

        return attachments.map((att) => {
          const rec = indexedByRef.get(att.refId);
          if (!rec) return att;
          return {
            ...att,
            type: 'external_link',
            storageKind: 'external_link',
            fileId: att.fileId ?? rec.id,
            revision: att.revision ?? rec.currentRevision,
            externalUrl: att.externalUrl ?? rec.externalUrl,
            externalProvider: att.externalProvider ?? rec.externalProvider,
            declaredSizeLabel: att.declaredSizeLabel ?? rec.declaredSizeLabel,
            accessNote: att.accessNote ?? rec.accessNote,
            linkStatus: att.linkStatus ?? rec.linkStatus ?? 'active',
          };
        });
      } catch {
        return attachments;
      }
    },
    [currentUser.name, onProjectFilesChange, projectFiles, showToast],
  );

  // ----- переключение 3 разделов и создание обсуждений -----
  const handleSelectSection = useCallback(
    (sec: MsgSection) => {
      setActiveSection(sec);
      if (sec === 'project') {
        const firstBackend = projectBackendAll.find(
          (t) => selectedProjectId === 'all' || !t.projectId || t.projectId === selectedProjectId,
        );
        if (firstBackend) {
          setSelectedLocalId(null);
          onSelectThread(firstBackend.id);
        } else {
          const firstLocal = localThreads.find((t) => t.section === 'project');
          if (firstLocal) setSelectedLocalId(firstLocal.id);
        }
      } else if (sec === 'support') {
        if (supportBackendAll[0]) {
          setSelectedLocalId(null);
          onSelectThread(supportBackendAll[0].id);
        } else {
          const firstSup = localThreads.find((t) => t.section === 'support');
          if (firstSup) setSelectedLocalId(firstSup.id);
        }
      } else {
        const firstAi = localThreads.find((t) => t.section === 'ai');
        if (firstAi) setSelectedLocalId(firstAi.id);
      }
    },
    [projectBackendAll, supportBackendAll, selectedProjectId, localThreads, onSelectThread],
  );

  const handleCreateDiscussion = useCallback(
    (title: string, group: ProjectDiscussionGroup) => {
      const id = `local-disc-${Date.now().toString(36)}`;
      const nowIso = new Date().toISOString();
      const projId = selectedProjectId !== 'all' ? selectedProjectId : activeProjectObj?.id;
      const newThread: LocalThread = {
        id,
        section: 'project',
        projectId: projId,
        group,
        kind: 'subthread',
        icon: 'forum',
        title,
        crumb: `Проект · ${activeProjectName} › ${group}`,
        badge: 'Новое',
        badgeTone: 'accent',
        preview: `${group} · только что`,
        updatedAt: nowIso,
        subtitle: `Обсуждение в группе «${group}»`,
        participants: [
          { id: me.id, name: me.name, initials: me.initials, role: me.role, side: 'designer' },
          { id: 'veza-smirnov', name: 'Смирнов Игорь Владимирович', initials: 'СИ', role: 'Ведущий инженер-подборщик ВЕЗА', side: 'veza' },
        ],
        messages: [
          {
            id: `lmsg-${Date.now().toString(36)}`,
            seq: 1,
            sender: 'user',
            authorId: me.id,
            authorName: me.name,
            authorInitials: me.initials,
            authorRole: me.role,
            text: `Открыто обсуждение по теме «${title}» (${group}). Коллеги, подключайтесь.`,
            timestamp: nowIso,
          },
        ],
      };
      setLocalThreads((prev) => [newThread, ...prev]);
      setSelectedLocalId(id);
      setActiveSection('project');
      setMobileView('conv');
      showToast(`Обсуждение «${title}» создано.`);
    },
    [selectedProjectId, activeProjectObj?.id, activeProjectName, me, showToast],
  );

  const handleCreateSupportTicket = useCallback(
    (title: string) => {
      const num = 205 + localThreads.filter((t) => t.section === 'support').length;
      const id = `local-sup-${Date.now().toString(36)}`;
      const nowIso = new Date().toISOString();
      const fullTitle = `#SUP-${num} · ${title}`;
      const newThread: LocalThread = {
        id,
        section: 'support',
        group: 'Обращения',
        kind: 'support',
        icon: 'support',
        title: fullTitle,
        crumb: 'Поддержка ВЕЗА › Обращения',
        badge: 'В работе',
        badgeTone: 'sky',
        metaRight: 'SLA 15м',
        preview: 'Обращение зарегистрировано · ждём ответ дежурного инженера',
        updatedAt: nowIso,
        subtitle: 'Служба технической поддержки ВЕЗА · SLA 15 мин',
        participants: [
          { id: me.id, name: me.name, initials: me.initials, role: me.role, side: 'designer' },
          { id: 'veza-support-1', name: 'Морозов Алексей Викторович', initials: 'ТП', role: 'Дежурный инженер технической поддержки ВЕЗА', side: 'veza' },
        ],
        messages: [
          {
            id: `lmsg-sup-${Date.now().toString(36)}`,
            seq: 1,
            sender: 'veza',
            authorId: 'veza-support-1',
            authorName: 'Морозов Алексей Викторович',
            authorInitials: 'ТП',
            authorRole: 'Дежурный инженер технической поддержки ВЕЗА',
            text: `Обращение ${fullTitle} принято в работу (SLA 15 мин). Опишите задачу или приложите расчёт / чертёж.`,
            timestamp: nowIso,
          },
        ],
      };
      setLocalThreads((prev) => [newThread, ...prev]);
      setSelectedLocalId(id);
      setActiveSection('support');
      setMobileView('conv');
    },
    [localThreads, me],
  );

  const handleCreateAiChat = useCallback(() => {
    const num = localThreads.filter((t) => t.section === 'ai').length + 1;
    const id = `local-ai-${Date.now().toString(36)}`;
    const nowIso = new Date().toISOString();
    const newThread: LocalThread = {
      id,
      section: 'ai',
      group: 'ИИ-чат',
      kind: 'ai',
      icon: 'ai',
      title: `Инженерный расчёт #${num}`,
      crumb: 'Подручный › ИИ-чат',
      badge: 'ИИ-ассистент',
      badgeTone: 'accent',
      metaRight: 'Сейчас',
      preview: 'Готов помочь с подбором ВЕРОСА, ΔP и СП 60',
      updatedAt: nowIso,
      subtitle: 'Инженерный ИИ-помощник ВЕЗА (СП 60 / СП 131 / каталог)',
      participants: [
        { id: me.id, name: me.name, initials: me.initials, role: me.role, side: 'designer' },
        { id: 'veza-ai', name: 'Подручный', initials: 'П', role: 'Инженерный ИИ-помощник ВЕЗА (СП 60 / каталог)', side: 'veza' },
      ],
      messages: [
        {
          id: `lmsg-ai-init-${Date.now().toString(36)}`,
          seq: 1,
          sender: 'veza',
          authorId: 'veza-ai',
          authorName: 'Подручный',
          authorInitials: 'П',
          authorRole: 'Инженерный ИИ-помощник ВЕЗА (СП 60 / каталог)',
          text: `Готов помочь по проекту «${activeProjectName}». Выберите быструю подсказку ниже или задайте вопрос по подбору ВЕРОСА, расходу, напору ΔP или заявке.`,
          timestamp: nowIso,
        },
      ],
    };
    setLocalThreads((prev) => [newThread, ...prev]);
    setSelectedLocalId(id);
    setActiveSection('ai');
    setMobileView('conv');
  }, [localThreads, me, activeProjectName]);

  // ----- отправка в локальный тред (группы, обсуждения, поддержка, Подручный) -----
  const sendLocalMessage = useCallback(
    (targetThread: LocalThread, input: SendInput) => {
      const threadMeta = {
        id: targetThread.id,
        subject: targetThread.title,
        projectId: targetThread.projectId ?? activeProjectObj?.id ?? null,
      };
      const enrichedAttachments = indexChatMessageAssets(input.files, input.attachments, threadMeta);

      const nowIso = new Date().toISOString();
      const nextSeq = (targetThread.messages[targetThread.messages.length - 1]?.seq ?? 0) + 1;
      const fileAtts: ChatAttachment[] = (input.files ?? []).map((f) => ({
        type: f.mime.startsWith('image/') ? 'image' : 'file',
        refId: f.id,
        label: f.name,
        meta: f.sizeLabel,
        mime: f.mime,
        preview: f.preview,
        path: '06 Переписка и вложения',
      }));
      const allAtts = [...(enrichedAttachments ?? []), ...fileAtts];

      const replyTarget = input.replyToId
        ? targetThread.messages.find((m) => m.id === input.replyToId)
        : undefined;

      const userMsg: SyncMessage = {
        id: `lmsg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
        seq: nextSeq,
        sender: 'user',
        authorId: me.id,
        authorName: me.name,
        authorInitials: me.initials,
        authorRole: me.role,
        text: input.text,
        timestamp: nowIso,
        mentions: input.mentions,
        replyToId: input.replyToId,
        replyPreview: replyTarget
          ? {
              authorName: replyTarget.authorName,
              text: replyTarget.text.slice(0, 120),
              seq: replyTarget.seq,
            }
          : undefined,
        attachments: allAtts.length > 0 ? allAtts : undefined,
      };

      const appended: SyncMessage[] = [userMsg];
      let nextPreview = `Вы: ${input.text || allAtts[0]?.label || 'вложение'}`;

      if (targetThread.section === 'ai') {
        const projectReqs = requests.filter(
          (r) => !activeProjectObj?.id || r.projectId === activeProjectObj.id,
        );
        const replyText = generateAiEngineeringReply(
          input.text || 'Помощь по заявке и замечаниям',
          activeProjectName,
          projectReqs.length > 0 ? projectReqs : requests,
        );
        const aiMsg: SyncMessage = {
          id: `lmsg-ai-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
          seq: nextSeq + 1,
          sender: 'veza',
          authorId: 'veza-ai',
          authorName: 'Подручный',
          authorInitials: 'П',
          authorRole: 'Инженерный ИИ-помощник ВЕЗА (СП 60 / каталог)',
          text: replyText,
          timestamp: new Date(Date.now() + 250).toISOString(),
        };
        appended.push(aiMsg);
        nextPreview = replyText.split('\n')[0];
      }

      setLocalThreads((prev) =>
        prev.map((t) =>
          t.id === targetThread.id
            ? {
                ...t,
                messages: [...t.messages, ...appended],
                preview: nextPreview,
                updatedAt: nowIso,
                metaRight: 'Сейчас',
              }
            : t,
        ),
      );
      setReplyTo(null);
      requestAnimationFrame(() => {
        localFeedEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
      });
    },
    [indexChatMessageAssets, activeProjectObj?.id, activeProjectName, me, requests],
  );

  // ----- строки ленты -----
  const backendMessages = sync.loadedFor === backendActiveId ? sync.state.messages : [];
  const messages = isLocalActive ? activeLocalThread.messages : backendMessages;

  const rows = useMemo(
    () =>
      buildRows(messages, {
        now,
        unreadFromSeq: isLocalActive ? null : sync.openUnread.fromSeq,
        unreadCount: isLocalActive ? 0 : sync.openUnread.count,
      }),
    [messages, now, isLocalActive, sync.openUnread.fromSeq, sync.openUnread.count],
  );
  const scope = useMemo(() => ({ viewerId: me.id }), [me.id]);

  const clockNow = () => Date.now() + sync.clockOffsetMs;

  const onViewport = useCallback(
    (v: ViewportInfo) => {
      if (isLocalActive) return;
      let maxSeq = 0;
      let unreadIdx = -1;
      for (let i = Math.max(0, v.first); i <= Math.min(rows.length - 1, v.last); i += 1) {
        const r = rows[i];
        if (r.kind === 'message' || r.kind === 'system') maxSeq = Math.max(maxSeq, r.message.seq ?? 0);
      }
      unreadIdx = rows.findIndex((r) => r.kind === 'unread');
      const below = unreadMessages(backendMessages, maxSeq, scope).length;
      setView({ atBottom: v.atBottom, maxSeq, unreadAbove: unreadIdx >= 0 && unreadIdx < v.first, unreadBelow: below });
      if (maxSeq > 0 && !document.hidden) sync.markReadUpTo(maxSeq);
    },
    // sync.markReadUpTo устойчив
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [isLocalActive, rows, backendMessages, scope, sync.markReadUpTo],
  );

  useEffect(() => {
    const on = () => {
      if (!isLocalActive && !document.hidden && view.maxSeq > 0) sync.markReadUpTo(view.maxSeq);
    };
    document.addEventListener('visibilitychange', on);
    return () => document.removeEventListener('visibilitychange', on);
  }, [isLocalActive, view.maxSeq, sync]);

  // ----- переходы -----
  const [pendingJump, setPendingJump] = useState<{ threadId: string; messageId: string; seq: number } | null>(null);

  useEffect(() => {
    if (!pendingJump || sync.loadedFor !== pendingJump.threadId) return;
    let cancelled = false;
    const { messageId, seq } = pendingJump;
    setPendingJump(null);
    void sync
      .ensureLoaded(seq)
      .then((ok) => {
        if (cancelled) return;
        if (ok) setJumpKey(messageId);
        else showToast('Сообщение недоступно.');
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [pendingJump, sync, showToast]);

  useEffect(() => {
    if (!jumpKey) return;
    if (rows.some((r) => r.key === jumpKey)) {
      feedRef.current?.scrollToKey(jumpKey, 'center');
      setFlashKey(jumpKey);
      if (flashTimerRef.current !== null) window.clearTimeout(flashTimerRef.current);
      const targetKey = jumpKey;
      flashTimerRef.current = window.setTimeout(() => {
        flashTimerRef.current = null;
        setFlashKey((k) => (k === targetKey ? null : k));
      }, 1800);
      setJumpKey(null);
    }
  }, [jumpKey, rows]);

  const jumpToMessage = useCallback(
    async (id: string, seq?: number) => {
      const inList = messages.find((m) => m.id === id);
      if (!inList && !isLocalActive && seq !== undefined) {
        const ok = await sync.ensureLoaded(seq);
        if (!ok) {
          showToast('Сообщение недоступно.');
          return;
        }
      } else if (!inList) {
        showToast('Сообщение недоступно.');
        return;
      }
      setJumpKey(id);
    },
    [messages, isLocalActive, sync, showToast],
  );

  const jumpToHit = useCallback(
    async (h: ChatSearchHit) => {
      if (h.threadId !== effectiveActiveId) {
        setSelectedLocalId(null);
        const target = summaries.find((t) => t.id === h.threadId);
        if (target) setActiveSection(isSupportBackendThread(target) ? 'support' : 'project');
        onSelectThread(h.threadId);
        setMobileView('conv');
        setPendingJump({ threadId: h.threadId, messageId: h.messageId, seq: h.seq });
        return;
      }
      await jumpToMessage(h.messageId, h.seq);
    },
    [effectiveActiveId, summaries, jumpToMessage, onSelectThread],
  );

  const toBottom = useCallback(async () => {
    if (isLocalActive) {
      localFeedEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
      return;
    }
    if (sync.state.hasMoreAfter) await sync.jumpToLatest();
    feedRef.current?.scrollToBottom();
  }, [isLocalActive, sync]);

  const openRequestByNumber = (n: number, position?: number) => {
    const pid = isLocalActive ? activeProjectObj?.id : thread?.projectId;
    const req =
      requests.find((r) => requestNumberOf(r.code) === n && (!pid || r.projectId === pid)) ??
      requests.find((r) => requestNumberOf(r.code) === n);
    if (!req) {
      showToast(`Заявка №${n} в этом проекте не найдена.`);
      return;
    }
    onOpenRequest(req.id, position);
  };

  const onHashtag = (ref: HashtagRef, raw: string) => {
    if (ref.kind === 'request') openRequestByNumber(ref.number);
    else if (ref.kind === 'position') {
      const rid = thread?.requestId ?? requests[0]?.id;
      if (rid) onOpenRequest(rid, ref.number);
      else showToast('У этой темы нет заявки, позицию открыть нельзя.');
    } else {
      setSearchOpen(true);
      setInQuery(raw);
    }
  };

  // ----- действия над сообщениями -----
  const actions: ItemActions = {
    onReply: (m) => {
      setReplyTo(m);
      composerRef.current?.focus();
    },
    onPin: async (m) => {
      if (isLocalActive && activeLocalThread) {
        setLocalThreads((prev) =>
          prev.map((t) =>
            t.id === activeLocalThread.id
              ? {
                  ...t,
                  messages: t.messages.map((msg) =>
                    msg.id === m.id ? { ...msg, pinnedAt: msg.pinnedAt ? undefined : new Date().toISOString() } : msg,
                  ),
                }
              : t,
          ),
        );
        return;
      }
      const err = await sync.pin(m.id, !m.pinnedAt);
      if (err) showToast(err);
    },
    onCopy: (m) => {
      void navigator.clipboard?.writeText(m.text).then(
        () => showToast('Текст скопирован.'),
        () => showToast('Не удалось скопировать.'),
      );
    },
    onEdit: (m) => {
      setEditingId(m.id);
      setEditText(m.text);
    },
    onDelete: (m) => setConfirmDelete(m),
    onRetry: sync.retry,
    onDiscard: sync.discard,
    onJumpTo: (id) => {
      const target = messages.find((m) => m.id === id);
      const src = messages.find((m) => m.replyToId === id);
      void jumpToMessage(id, target?.seq ?? src?.replyPreview?.seq);
    },
    onOpenRequest: (id, pos) => onOpenRequest(id, pos),
    onHashtag,
    onOpenImage: (a) => {
      const reqId = ++lightboxReqIdRef.current;
      if (a.preview) {
        setLightbox({ label: a.label, url: a.preview });
        return;
      }
      setLightbox({ label: a.label, url: null });
      loadAttachmentBlob(a.refId, {
        storage: a.storage,
        projectId: a.projectId,
        name: a.label,
        mime: a.mime,
      }).then(
        (f) => {
          if (!mountedRef.current || lightboxReqIdRef.current !== reqId) {
            if (f.url && f.url.startsWith('blob:')) URL.revokeObjectURL(f.url);
            return;
          }
          setLightbox({ label: a.label, url: f.url });
        },
        () => {
          if (!mountedRef.current || lightboxReqIdRef.current !== reqId) return;
          setLightbox({ label: a.label, url: null, error: 'Не удалось открыть изображение.' });
        },
      );
    },
    onDownload: (a) => {
      downloadAttachment(a.refId, {
        storage: a.storage,
        projectId: a.projectId,
        name: a.label,
        mime: a.mime,
      }).catch(() => showToast('Файл сохранён в папке «06 Переписка и вложения».'));
    },
    onToggleActions: (id) => setActionsId((cur) => (cur === id ? null : id)),
  };

  useEffect(
    () => () => {
      if (lightbox?.url && lightbox.url.startsWith('blob:')) URL.revokeObjectURL(lightbox.url);
    },
    [lightbox?.url],
  );

  const startEditLast = () => {
    const last = [...messages]
      .reverse()
      .find((m) => m.authorId === me.id && (isLocalActive || canEditMessage(m, me.id, clockNow())) && m.text);
    if (last) actions.onEdit(last);
  };

  const submitEdit = async () => {
    if (!editingId) return;
    const id = editingId;
    const original = messages.find((m) => m.id === id);
    setEditingId(null);
    if (!original || editText.trim() === original.text) return;

    if (isLocalActive && activeLocalThread) {
      setLocalThreads((prev) =>
        prev.map((t) =>
          t.id === activeLocalThread.id
            ? {
                ...t,
                messages: t.messages.map((msg) =>
                  msg.id === id ? { ...msg, text: editText.trim(), editedAt: new Date().toISOString() } : msg,
                ),
              }
            : t,
        ),
      );
      return;
    }

    const err = await sync.edit(id, editText);
    if (err) showToast(err);
  };

  const editor = (
    <div className="space-y-1.5 min-w-[220px]">
      <label htmlFor="chat-edit" className="sr-only">
        Изменить сообщение
      </label>
      <textarea
        id="chat-edit"
        autoFocus
        value={editText}
        onChange={(e) => setEditText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            setEditingId(null);
          } else if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            void submitEdit();
          }
        }}
        rows={Math.min(8, Math.max(2, editText.split('\n').length))}
        className="w-full resize-none px-2.5 py-1.5 text-[13px] bg-[var(--surface)] text-[var(--text)] border border-[var(--line-2)] rounded-[6px] focus:outline-none focus:border-[var(--accent)]"
      />
      <div className="flex items-center gap-2 text-[11px] text-[var(--text-3)]">
        <button
          type="button"
          onClick={() => void submitEdit()}
          className="px-2.5 py-1 rounded-[5px] bg-[var(--accent)] text-[var(--accent-on)] font-semibold cursor-pointer"
        >
          Сохранить
        </button>
        <button
          type="button"
          onClick={() => setEditingId(null)}
          className="px-2.5 py-1 rounded-[5px] border border-[var(--line-2)] bg-[var(--surface)] text-[var(--text-2)] hover:bg-[var(--hover)] cursor-pointer"
        >
          Отмена
        </button>
        <span>Enter — сохранить, Esc — отмена</span>
      </div>
    </div>
  );

  const renderRow = (row: FeedRow) => {
    switch (row.kind) {
      case 'day':
        return (
          <div className="flex justify-center py-2.5">
            <span className="px-2.5 py-0.5 rounded-[4px] text-[11px] font-medium text-[var(--text-2)] bg-[var(--side)] border border-[var(--line)]">
              {row.label}
            </span>
          </div>
        );
      case 'unread':
        return (
          <div
            className="flex items-center gap-3 px-4 py-2 text-[11px] font-semibold text-[var(--accent-text)]"
            role="separator"
            aria-label="Новые сообщения"
          >
            <span className="flex-1 h-px bg-[var(--accent)]/40" />
            <span>Новые сообщения{row.count > 0 ? ` · ${row.count}` : ''}</span>
            <span className="flex-1 h-px bg-[var(--accent)]/40" />
          </div>
        );
      case 'system':
        return <p className="px-4 py-2 text-center text-[11px] text-[var(--text-3)]">{row.message.text}</p>;
      default: {
        const m = row.message;
        return (
          <MessageItem
            message={m}
            continued={row.continued}
            endsGroup={row.endsGroup}
            meId={me.id}
            peerReadSeq={isLocalActive ? 999_999 : sync.meta.peerReadSeq}
            participants={participants}
            requests={requests}
            searchQuery={searchOpen ? inQuery : ''}
            flash={flashKey === m.id}
            actionsOpen={actionsId === m.id}
            canEdit={isLocalActive ? m.authorId === me.id && !m.deletedAt : canEditMessage(m, me.id, clockNow())}
            closed={closed}
            pinnedNow={Boolean(m.pinnedAt)}
            actions={actions}
            editing={editingId === m.id}
            editor={editor}
          />
        );
      }
    }
  };

  // ----- перетаскивание файлов -----
  const hasFiles = (e: React.DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');
  const dragProps = closed
    ? {}
    : {
        onDragEnter: (e: React.DragEvent) => hasFiles(e) && setDragging(true),
        onDragOver: (e: React.DragEvent) => {
          if (hasFiles(e)) e.preventDefault();
        },
        onDragLeave: (e: React.DragEvent) => {
          if (e.currentTarget === e.target || !e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false);
        },
        onDrop: (e: React.DragEvent) => {
          if (!hasFiles(e)) return;
          e.preventDefault();
          setDragging(false);
          composerRef.current?.addFiles(Array.from(e.dataTransfer.files));
        },
      };

  // ----- закреплённые -----
  const pins = useMemo(
    () => (isLocalActive ? activeLocalThread.messages.filter((m) => Boolean(m.pinnedAt) && !m.deletedAt) : sync.pinned),
    [isLocalActive, activeLocalThread, sync.pinned],
  );
  const pin = pins.length ? pins[Math.min(pinIdx, pins.length - 1)] : null;

  const showList = !narrow || mobileView === 'list';
  const showConv = !narrow || mobileView === 'conv';

  const project = isLocalActive
    ? activeProjectObj
    : projects.find((p) => p.id === thread?.projectId);
  const linkedRequest = !isLocalActive && thread?.requestId
    ? requests.find((r) => r.id === thread.requestId)
    : requests.find((r) => project && r.projectId === project.id);

  const headerCrumb = isLocalActive
    ? activeLocalThread.crumb
    : `Проект · ${project?.shortName || project?.name || 'Объект'} › ${thread?.section || 'Главные треды проекта'}`;
  const headerTitle = isLocalActive ? activeLocalThread.title : thread?.subject ?? 'Переписка';
  const headerSubtitle = isLocalActive
    ? activeLocalThread.subtitle
    : [thread?.vezaSpecialist, thread?.vezaRole, thread?.vezaPhoneExt].filter(Boolean).join(' · ');

  const statusBadge = isLocalActive
    ? {
        label: activeLocalThread.badge ?? 'Активно',
        cls:
          activeLocalThread.badgeTone === 'amber'
            ? 'bg-[var(--amber-soft)] text-[var(--amber-text)]'
            : activeLocalThread.badgeTone === 'green'
              ? 'bg-[var(--green-soft)] text-[var(--green-text)]'
              : activeLocalThread.badgeTone === 'sky'
                ? 'bg-[var(--sky-soft)] text-[var(--sky-text)]'
                : activeLocalThread.badgeTone === 'accent'
                  ? 'bg-[var(--accent-soft)] text-[var(--accent-text)]'
                  : 'bg-[var(--side)] border border-[var(--line)] text-[var(--text-2)]',
      }
    : closed
      ? { label: 'Тема закрыта', cls: 'bg-[var(--side)] border border-[var(--line)] text-[var(--text-3)]' }
      : sync.meta.turn === 'designer'
        ? { label: 'Ждут вас', cls: 'bg-[var(--amber-soft)] text-[var(--amber-text)]' }
        : sync.meta.turn === 'veza'
          ? { label: 'Ждём ответа ВЕЗА', cls: 'bg-[var(--sky-soft)] text-[var(--sky-text)]' }
          : { label: 'Активно', cls: 'bg-[var(--green-soft)] text-[var(--green-text)]' };

  const isAiConversation = isLocalActive && activeLocalThread.section === 'ai';
  const composerProjectId = isLocalActive ? activeLocalThread.projectId ?? activeProjectObj?.id ?? null : thread?.projectId ?? null;

  return (
    <div
      ref={rootRef}
      style={{ height }}
      className="grid grid-cols-1 md:grid-cols-12 border border-[var(--line)] rounded-[8px] overflow-hidden bg-[var(--surface)] text-[var(--text)]"
    >
      {showList && (
        <aside
          className={
            narrow
              ? 'col-span-1 min-h-0 flex flex-col bg-[var(--side)]'
              : 'md:col-span-4 border-r border-[var(--line)] bg-[var(--side)] min-h-0 flex flex-col'
          }
        >
          <ThreadList
            activeSection={activeSection}
            onSelectSection={handleSelectSection}
            threads={projectBackendAll}
            supportBackendThreads={supportBackendAll}
            localThreads={localThreads}
            projects={projects}
            selectedProjectId={selectedProjectId}
            onSelectProjectId={setSelectedProjectId}
            activeId={effectiveActiveId}
            query={query}
            onQuery={setQuery}
            filter={filter}
            onFilter={setFilter}
            hits={globalHits}
            searching={globalSearching}
            meId={me.id}
            onSelectBackend={(id) => {
              setSelectedLocalId(null);
              onSelectThread(id);
              setMobileView('conv');
            }}
            onSelectLocal={(id) => {
              setSelectedLocalId(id);
              setMobileView('conv');
            }}
            onCreateDiscussion={handleCreateDiscussion}
            onCreateSupportTicket={handleCreateSupportTicket}
            onCreateAiChat={handleCreateAiChat}
            onOpenHit={(h) => void jumpToHit(h)}
          />
        </aside>
      )}

      {showConv && (isLocalActive || thread) && (
        <section
          aria-label={`Переписка: ${headerTitle}`}
          className={
            narrow
              ? 'relative col-span-1 min-h-0 flex flex-col bg-[var(--surface)]'
              : 'relative md:col-span-8 min-h-0 flex flex-col bg-[var(--surface)]'
          }
          {...dragProps}
        >
          {/* Шапка переписки в стиле Stitch Screen 8 */}
          <header className="min-h-[48px] flex items-center justify-between gap-3 px-3 sm:px-4 py-2 border-b border-[var(--line)] bg-[var(--surface)]">
            <div className="flex items-start gap-2 min-w-0 flex-1">
              {narrow && (
                <button
                  type="button"
                  onClick={() => setMobileView('list')}
                  aria-label="К списку тем"
                  className="mt-0.5 p-1.5 -ml-1.5 rounded-[6px] text-[var(--text-2)] hover:bg-[var(--hover)] cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" aria-hidden="true" />
                </button>
              )}
              <div className="min-w-0 flex-1 flex flex-col">
                <span className="text-[11px] leading-[14px] font-semibold text-[var(--text-2)] truncate">
                  {headerCrumb}
                </span>
                <div className="flex items-center gap-2 mt-0.5 min-w-0">
                  <h2 className="text-[15px] font-semibold leading-5 truncate" title={headerTitle}>
                    {headerTitle}
                  </h2>
                  <span
                    className={`shrink-0 px-2 py-0.5 rounded-[4px] text-[11px] leading-[14px] font-semibold ${statusBadge.cls}`}
                  >
                    {statusBadge.label}
                  </span>
                  {!isLocalActive && thread?.hashtag && (
                    <span className="hidden sm:inline shrink-0 px-1.5 py-0.5 rounded-[4px] bg-[var(--side)] border border-[var(--line)] font-mono-tech text-[11px] leading-[14px] text-[var(--text-2)]">
                      {thread.hashtag}
                    </span>
                  )}
                </div>
                {headerSubtitle && (
                  <p className="text-[12px] leading-4 text-[var(--text-2)] truncate mt-0.5">{headerSubtitle}</p>
                )}
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {linkedRequest && (
                <button
                  type="button"
                  onClick={() => onOpenRequest(linkedRequest.id)}
                  className="hidden sm:inline-flex items-center gap-1.5 h-7 px-3 rounded-[6px] border border-[var(--line-2)] bg-[var(--surface)] hover:bg-[var(--hover)] text-[12px] font-medium text-[var(--text)] cursor-pointer"
                >
                  <span>Открыть рядом с заявкой</span>
                  <ExternalLink className="w-3.5 h-3.5 text-[var(--text-2)]" aria-hidden="true" />
                </button>
              )}
              <button
                type="button"
                onClick={() => setSearchOpen((o) => !o)}
                aria-label="Поиск по теме"
                title="Поиск по сообщениям темы"
                aria-pressed={searchOpen}
                className={`h-7 w-7 grid place-items-center rounded-[6px] border cursor-pointer ${
                  searchOpen
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-text)]'
                    : 'border-[var(--line-2)] bg-[var(--surface)] text-[var(--text-2)] hover:bg-[var(--hover)]'
                }`}
              >
                <Search className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          </header>

          {/* Поиск внутри темы */}
          {searchOpen && (
            <div className="border-b border-[var(--line)] bg-[var(--side)] px-3 sm:px-4 py-2">
              <label htmlFor="chat-in-search" className="sr-only">
                Найти в теме
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="chat-in-search"
                  autoFocus
                  value={inQuery}
                  onChange={(e) => setInQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      setSearchOpen(false);
                      setInQuery('');
                    } else if (e.key === 'Enter' && inHits[0]) {
                      void jumpToHit(inHits[0]);
                    }
                  }}
                  placeholder="Найти в теме: слово, файл, #тег"
                  className="flex-1 h-8 px-2.5 text-[12px] bg-[var(--surface)] border border-[var(--line-2)] rounded-[6px] focus:outline-none focus:border-[var(--accent)]"
                />
                <span className="text-[11px] font-mono-tech tabular-nums text-[var(--text-3)] shrink-0">
                  {inQuery.trim().length >= 2 || inQuery.startsWith('#') ? `${inHits.length} найдено` : ''}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setSearchOpen(false);
                    setInQuery('');
                  }}
                  aria-label="Закрыть поиск"
                  className="p-1.5 rounded-[4px] text-[var(--text-3)] hover:text-[var(--text)] hover:bg-[var(--hover)] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
              {inHits.length > 0 && (
                <ul className="mt-2 max-h-40 overflow-y-auto pane-scroll rounded-[6px] border border-[var(--line)] bg-[var(--surface)] divide-y divide-[var(--line)]">
                  {inHits.slice(0, 20).map((h) => (
                    <li key={h.messageId}>
                      <button
                        type="button"
                        onClick={() => void jumpToHit(h)}
                        className="w-full text-left px-2.5 py-1.5 text-[12px] hover:bg-[var(--hover)] cursor-pointer"
                      >
                        <span className="text-[var(--text-3)] mr-1.5">{h.authorName.split(/\s+/)[0]}</span>
                        <span className="text-[var(--text)]">{h.snippet}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {/* Закреплённые сообщения */}
          {pin && (
            <div className="border-b border-[var(--line)] bg-[var(--side)]/70 px-3 sm:px-4 py-1.5">
              <div className="flex items-center gap-2">
                <Pin className="w-3.5 h-3.5 text-[var(--accent-text)] shrink-0" aria-hidden="true" />
                <button
                  type="button"
                  onClick={() => {
                    void jumpToMessage(pin.id, pin.seq);
                    setPinIdx((i) => (i + 1) % pins.length);
                  }}
                  className="min-w-0 flex-1 text-left text-[12px] truncate cursor-pointer"
                  aria-label={`Закреплённое сообщение: ${pin.text.slice(0, 80)}. Перейти к нему`}
                >
                  <span className="font-semibold text-[var(--text)]">{pin.authorName.split(/\s+/)[0]}: </span>
                  <span className="text-[var(--text-2)]">
                    {pin.text || (pin.attachments?.[0] ?? pin.attachment)?.label}
                  </span>
                </button>
                {pins.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setPinsOpen((o) => !o)}
                    aria-expanded={pinsOpen}
                    className="text-[11px] font-medium text-[var(--accent-text)] hover:underline cursor-pointer shrink-0"
                  >
                    Закреплено: {pins.length}
                  </button>
                )}
              </div>
              {pinsOpen && (
                <ul className="mt-1.5 space-y-0.5">
                  {pins.map((p) => (
                    <li key={p.id}>
                      <button
                        type="button"
                        onClick={() => void jumpToMessage(p.id, p.seq)}
                        className="w-full text-left text-[12px] truncate px-2 py-1 rounded-[4px] hover:bg-[var(--hover)] cursor-pointer"
                      >
                        <span className="font-semibold">{p.authorName.split(/\s+/)[0]}: </span>
                        <span className="text-[var(--text-2)]">{p.text}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {/* Статусы связи (для реальных тредов бэкенда) */}
          {!isLocalActive && !sync.online && (
            <div
              role="status"
              className="flex items-center gap-2 px-4 py-1.5 text-[12px] bg-[var(--amber-soft)] text-[var(--amber-text)] border-b border-[var(--line)]"
            >
              <WifiOff className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              Нет связи. Сообщения уйдут, когда она появится.
            </div>
          )}
          {!isLocalActive && sync.online && sync.pollError && (
            <div
              role="status"
              className="flex items-center gap-2 px-4 py-1.5 text-[12px] bg-[var(--amber-soft)] text-[var(--amber-text)] border-b border-[var(--line)]"
            >
              <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span className="flex-1">Сервер не отвечает, новые сообщения могут запаздывать. Пробуем снова.</span>
            </div>
          )}

          {/* Лента сообщений */}
          <div className="relative flex-1 min-h-0 bg-[var(--surface)]">
            {isLocalActive ? (
              <div className="absolute inset-0 overflow-y-auto pane-scroll pb-4">
                {rows.length === 0 ? (
                  <div className="h-full grid place-items-center p-6 text-center text-[12px] text-[var(--text-2)]">
                    <div>
                      <MessageSquare className="w-6 h-6 mx-auto mb-2 text-[var(--text-3)]" aria-hidden="true" />
                      <p className="text-[13px] font-semibold text-[var(--text)]">В этом обсуждении пока тихо</p>
                      <p className="mt-1">Напишите первое сообщение или прикрепите файл проекта.</p>
                    </div>
                  </div>
                ) : (
                  rows.map((row) => <div key={row.key}>{renderRow(row)}</div>)
                )}
                <div ref={localFeedEndRef} />
              </div>
            ) : sync.loadError && messages.length === 0 ? (
              <div className="h-full grid place-items-center p-6 text-center">
                <div>
                  <p className="text-[13px] font-semibold text-[var(--text)]">Не удалось загрузить переписку</p>
                  <p className="text-[12px] text-[var(--text-2)] mt-1">{sync.loadError}</p>
                  <button
                    type="button"
                    onClick={sync.reload}
                    className="mt-3 px-3 h-8 text-[12px] font-medium rounded-[6px] border border-[var(--line-2)] hover:bg-[var(--hover)] cursor-pointer"
                  >
                    Повторить
                  </button>
                </div>
              </div>
            ) : messages.length === 0 && !sync.loading ? (
              <div className="h-full grid place-items-center p-6 text-center text-[12px] text-[var(--text-2)]">
                <div>
                  <p className="text-[13px] font-semibold text-[var(--text)]">В этой теме пока тихо</p>
                  <p className="mt-1">Напишите первое сообщение: инженер ВЕЗА ответит здесь.</p>
                </div>
              </div>
            ) : (
              <VirtualFeed
                ref={feedRef}
                rows={rows}
                resetKey={`${backendActiveId}|${sync.openUnread.fromSeq ?? ''}`}
                initial={sync.openUnread.fromSeq != null ? { type: 'key', key: 'unread' } : { type: 'bottom' }}
                renderRow={renderRow}
                hasMoreBefore={sync.state.hasMoreBefore}
                hasMoreAfter={sync.state.hasMoreAfter}
                onLoadOlder={() => void sync.loadOlder().catch(() => showToast('Не удалось подгрузить историю.'))}
                onLoadNewer={() => void sync.loadNewer().catch(() => undefined)}
                onViewport={onViewport}
                ariaLabel="Сообщения темы"
                className="absolute inset-0"
              />
            )}

            {!isLocalActive && view.unreadAbove && (
              <button
                type="button"
                onClick={() => feedRef.current?.scrollToKey('unread', 'start')}
                className="absolute top-2.5 left-1/2 -translate-x-1/2 px-3 h-7 rounded-full text-[12px] font-semibold bg-[var(--surface)] text-[var(--accent-text)] border border-[var(--accent)] shadow-[var(--shadow-pop)] cursor-pointer"
              >
                К первому непрочитанному
              </button>
            )}

            {!isLocalActive && !view.atBottom && messages.length > 0 && (
              <button
                type="button"
                onClick={() => void toBottom()}
                aria-label={view.unreadBelow ? `К последним сообщениям, новых: ${view.unreadBelow}` : 'К последним сообщениям'}
                className="absolute bottom-3 right-4 h-9 min-w-9 px-2.5 inline-flex items-center justify-center gap-1.5 rounded-full text-[12px] bg-[var(--surface)] text-[var(--text)] border border-[var(--line-2)] shadow-[var(--shadow-pop)] cursor-pointer"
              >
                {view.unreadBelow > 0 && (
                  <span className="font-semibold text-[var(--accent-text)] font-mono-tech tabular-nums">
                    {view.unreadBelow}
                  </span>
                )}
                <ArrowDown className="w-4 h-4" aria-hidden="true" />
              </button>
            )}

            {toast && (
              <div
                role="status"
                className="absolute bottom-3 left-1/2 -translate-x-1/2 max-w-[90%] px-3 py-1.5 rounded-[6px] text-[12px] bg-[var(--text)] text-[var(--surface)] shadow-[var(--shadow-pop)] z-20"
              >
                {toast}
              </div>
            )}

            {confirmDelete && (
              <div
                role="alertdialog"
                aria-label="Удалить сообщение"
                className="absolute inset-0 z-30 grid place-items-center bg-black/30 p-4"
              >
                <div className="w-full max-w-xs rounded-[12px] bg-[var(--surface)] border border-[var(--line-2)] p-4 shadow-[var(--shadow-win)]">
                  <p className="text-[14px] font-semibold">Удалить сообщение?</p>
                  <p className="text-[12px] text-[var(--text-2)] mt-1">
                    Оно исчезнет у обеих сторон. Вложенные файлы в папке «06 Переписка и вложения» останутся.
                  </p>
                  <div className="mt-3 flex justify-end gap-2">
                    <button
                      type="button"
                      autoFocus
                      onClick={() => setConfirmDelete(null)}
                      className="px-3 h-8 text-[12px] font-medium rounded-[6px] border border-[var(--line-2)] hover:bg-[var(--hover)] cursor-pointer"
                    >
                      Отмена
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        const m = confirmDelete;
                        setConfirmDelete(null);
                        if (isLocalActive && activeLocalThread) {
                          setLocalThreads((prev) =>
                            prev.map((t) =>
                              t.id === activeLocalThread.id
                                ? {
                                    ...t,
                                    messages: t.messages.map((msg) =>
                                      msg.id === m.id ? { ...msg, deletedAt: new Date().toISOString() } : msg,
                                    ),
                                  }
                                : t,
                            ),
                          );
                          return;
                        }
                        const err = await sync.remove(m.id);
                        if (err) showToast(err);
                      }}
                      className="px-3 h-8 text-[12px] rounded-[6px] bg-[var(--rose)] text-[var(--on-primary)] font-semibold cursor-pointer"
                    >
                      Удалить
                    </button>
                  </div>
                </div>
              </div>
            )}

            {dragging && (
              <div className="absolute inset-0 z-30 grid place-items-center border-2 border-dashed border-[var(--accent)] bg-[var(--accent-soft)]/90 text-[13px] font-semibold text-[var(--accent-text)] pointer-events-none">
                Отпустите файлы, чтобы приложить к сообщению (автосохранение в 06 Переписка и вложения)
              </div>
            )}
          </div>

          {/* Панель быстрых инженерных подсказок для «Подручного» (Stitch Screen 8) */}
          {isAiConversation && activeLocalThread && (
            <div className="px-3 sm:px-4 pt-2.5 pb-1.5 border-t border-[var(--line)] bg-[var(--side)] flex items-center gap-1.5 flex-wrap">
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--text-2)] mr-1">
                <Sparkles className="w-3 h-3 text-[var(--accent-text)]" aria-hidden="true" />
                Быстрые подсказки:
              </span>
              {AI_QUICK_PROMPTS.map((chip) => (
                <button
                  key={chip}
                  type="button"
                  onClick={() => sendLocalMessage(activeLocalThread, { text: chip })}
                  className="h-6 px-2.5 rounded-full border border-[var(--line-2)] bg-[var(--surface)] hover:border-[var(--accent)] hover:text-[var(--accent-text)] text-[11px] font-medium text-[var(--text)] cursor-pointer transition-colors"
                >
                  {chip}
                </button>
              ))}
            </div>
          )}

          {closed ? (
            <p className="px-4 py-3 text-[12px] text-[var(--text-2)] border-t border-[var(--line)] bg-[var(--side)]">
              Тема закрыта: новые сообщения в неё не добавляются.
            </p>
          ) : (
            <Composer
              ref={composerRef}
              threadId={effectiveActiveId}
              projectId={composerProjectId}
              projectFiles={projectFiles}
              participants={participants}
              requests={
                composerProjectId ? requests.filter((r) => r.projectId === composerProjectId) : requests
              }
              meId={me.id}
              isAiMode={isAiConversation}
              replyTo={
                replyTo
                  ? {
                      id: replyTo.id,
                      authorName: replyTo.authorName,
                      text: replyTo.text || (replyTo.attachments?.[0]?.label ?? 'Вложение'),
                    }
                  : null
              }
              editing={editingId !== null}
              onCancelReply={() => setReplyTo(null)}
              onSend={(input) => {
                if (isLocalActive && activeLocalThread) {
                  sendLocalMessage(activeLocalThread, input);
                  return;
                }
                const threadMeta = thread
                  ? {
                      id: thread.id,
                      subject: thread.subject,
                      projectId: thread.projectId,
                      hashtag: thread.hashtag,
                    }
                  : null;
                const enrichedAttachments = threadMeta
                  ? indexChatMessageAssets(input.files, input.attachments, threadMeta)
                  : input.attachments;
                void sync.send({
                  ...input,
                  attachments: enrichedAttachments,
                });
                setReplyTo(null);
                feedRef.current?.scrollToBottom();
              }}
              onEditLast={startEditLast}
              onProblem={showToast}
            />
          )}
        </section>
      )}

      {/* Просмотр изображения */}
      {lightbox && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={lightbox.label}
          className="fixed inset-0 z-50 grid place-items-center bg-black/70 p-4"
          onClick={closeLightbox}
          onKeyDown={(e) => e.key === 'Escape' && closeLightbox()}
        >
          <div className="max-w-[92vw] max-h-[88vh] flex flex-col gap-2" onClick={(e) => e.stopPropagation()}>
            {lightbox.url ? (
              <img
                src={lightbox.url}
                alt={lightbox.label}
                className="max-w-full max-h-[80vh] object-contain rounded-[8px] bg-[var(--surface)]"
              />
            ) : (
              <p className="text-[13px] text-white p-6">{lightbox.error ?? 'Загружаем…'}</p>
            )}
            <div className="flex items-center justify-between text-[12px] text-white">
              <span className="truncate">{lightbox.label}</span>
              <span className="flex gap-2">
                {lightbox.url && (
                  <a
                    href={lightbox.url}
                    download={lightbox.label}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[6px] bg-white/15 hover:bg-white/25"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden="true" /> Скачать
                  </a>
                )}
                <button
                  type="button"
                  autoFocus
                  onClick={closeLightbox}
                  className="px-2.5 py-1 rounded-[6px] bg-white/15 hover:bg-white/25 cursor-pointer"
                >
                  Закрыть
                </button>
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

/** Список тем обновляется целиком: полное окно сообщений для открытия темы берётся из данных кабинета. */
function mergeSummaries(_prev: ChatThread[], next: ChatThread[]): ChatThread[] {
  return next;
}
