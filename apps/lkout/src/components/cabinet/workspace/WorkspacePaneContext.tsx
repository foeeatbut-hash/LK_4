import { createContext, useContext, useEffect, useRef } from 'react';
import type { PaneId } from '../../../utils/workspaceLayout';

/**
 * Контекст панели для разделов. Раздел с несохранёнными правками сообщает
 * об этом через `useWorkspaceDirty(dirty, { key, label, save })`: рабочая область
 * предупредит при закрытии/смене панели, смене проекта и закрытии вкладки браузера.
 */
export interface DirtyEntry {
  /** Что именно не сохранено (показывается пользователю в окне подтверждения). */
  label: string;
  /** Необязательное сохранение: если задано, в окне подтверждения доступна кнопка «Сохранить». */
  save?: () => Promise<boolean> | boolean | void;
}

export interface WorkspacePaneContextValue {
  pane: PaneId;
  tabId: string;
  setDirty: (sourceKey: string, entry: DirtyEntry | null) => void;
}

export const WorkspacePaneContext = createContext<WorkspacePaneContextValue | null>(null);

export function useWorkspacePane(): WorkspacePaneContextValue | null {
  return useContext(WorkspacePaneContext);
}

export interface UseWorkspaceDirtyOptions {
  /** Ключ источника внутри вкладки (по умолчанию 'default'), чтобы вложенные формы не затирали друг друга. */
  key?: string;
  label?: string;
  save?: DirtyEntry['save'];
}

/** Отметить раздел как «есть несохранённые изменения» на время, пока dirty = true. */
export function useWorkspaceDirty(dirty: boolean, options?: UseWorkspaceDirtyOptions): void {
  const ctx = useContext(WorkspacePaneContext);
  const setDirty = ctx?.setDirty;
  const sourceKey = options?.key ?? 'default';
  const label = options?.label ?? 'Несохранённые изменения';
  const saveRef = useRef(options?.save);
  saveRef.current = options?.save;
  const hasSave = Boolean(options?.save);

  useEffect(() => {
    if (!setDirty) return;
    if (dirty) {
      setDirty(sourceKey, {
        label,
        save: hasSave ? () => saveRef.current?.() : undefined,
      });
    } else {
      setDirty(sourceKey, null);
    }
    return () => setDirty(sourceKey, null);
  }, [dirty, setDirty, sourceKey, label, hasSave]);
}
