// Раздел «Сообщения»: переписка проектировщика с ВЕЗА, проектные обсуждения и Подручный.
// Сам мессенджер — в components/messenger; здесь точка входа для кабинета.
import React from 'react';
import { Messenger } from '../messenger/Messenger';
import type { MsgSection } from '../messenger/ThreadList';
import type {
  ChatThread,
  HvacProject,
  ProjectFileRecord,
  SelectionRequest,
  UserProfile,
} from '../../types/hvac';

export interface CommunicationSectionProps {
  threads: ChatThread[];
  projects: HvacProject[];
  requests: SelectionRequest[];
  currentUser: Pick<UserProfile, 'id' | 'name' | 'initials' | 'roleLabel'>;
  activeThreadId: string;
  prefillMessage?: string | null;
  onConsumePrefill?: () => void;
  onSelectThread: (threadId: string) => void;
  /** Заявка (и позиция в ней), на которую сослались в переписке. */
  onOpenRequestFromChat: (requestId: string, position?: number) => void;
  /** Прочитанное изменилось: кабинет обновляет метки непрочитанного. */
  onChanged: () => void;
  /** Опциональный список файлов виртуального диска проекта (иначе читается из localStorage). */
  projectFiles?: ProjectFileRecord[];
  /** Опциональный колбэк при автоиндексации вложений из чата в виртуальный диск проекта. */
  onProjectFilesChange?: (next: ProjectFileRecord[]) => void;
  /** Опциональный начальный раздел сообщений (Поддержка / Проект / Подручный). */
  initialSection?: MsgSection;
  /** Опциональный активный проект кабинета. */
  activeProjectId?: string;
}

export const CommunicationSection: React.FC<CommunicationSectionProps> = ({
  onOpenRequestFromChat,
  ...rest
}) => <Messenger {...rest} onOpenRequest={onOpenRequestFromChat} />;
