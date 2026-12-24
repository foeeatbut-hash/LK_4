import React from 'react';
import type { ProjectCardChanges, ProjectCardField, ProjectFieldConflict } from '../../../shared/projectCard';
import { projectCardService, type ProjectCardData } from '../../services/projectCardService';
import { plainRefusal, type Refusal } from '../equipment/conflictView';
import { acceptConflicts, conflictChanges, typeInto } from './cardDraft';

export interface ProjectCardState {
  card: ProjectCardData | null;
  /** Карточка не прочиталась: текст для человека */
  error: string;
  typed: ProjectCardChanges;
  dirty: number;
  saving: boolean;
  refusal: Refusal | null;
  type: (field: ProjectCardField, value: string) => void;
  reset: () => void;
  save: () => Promise<boolean>;
  reload: () => Promise<void>;
}

/** Карточка выбранного проекта и набранное в ней. `askCode`: согласен ли человек на занятый код; `onGone`: проекта уже нет */
export function useProjectCard(projectId: string | null, askCode: (message: string) => Promise<boolean>, onGone: (message: string) => void): ProjectCardState {
  const [card, setCard] = React.useState<ProjectCardData | null>(null);
  const [error, setError] = React.useState('');
  const [typed, setTyped] = React.useState<ProjectCardChanges>({});
  const [saving, setSaving] = React.useState(false);
  const [refusal, setRefusal] = React.useState<Refusal | null>(null);
  const current = React.useRef(projectId);
  const turn = React.useRef(0);
  current.current = projectId;

  const reload = React.useCallback(async () => {
    if (!projectId) return;
    // Два чтения подряд могут вернуться не по порядку: показываем последнее начатое
    const mine = ++turn.current;
    try {
      const fresh = await projectCardService.card(projectId);
      if (mine === turn.current && current.current === projectId) { setCard(fresh); setError(''); }
    } catch (e: any) {
      if (mine === turn.current && current.current === projectId) setError(e?.message || 'Карточка не прочиталась');
    }
  }, [projectId]);

  React.useEffect(() => {
    setCard(null); setError(''); setTyped({}); setRefusal(null);
    void reload();
  }, [reload]);

  React.useEffect(() => {
    const changed = (e: Event) => {
      const id = (e as CustomEvent).detail?.projectId;
      if (!id || id === projectId) void reload();
    };
    window.addEventListener('socket:project:changed', changed);
    return () => window.removeEventListener('socket:project:changed', changed);
  }, [projectId, reload]);

  const save = async (): Promise<boolean> => {
    if (!projectId || !card) return false;
    setSaving(true); setRefusal(null);
    try {
      let saved: ProjectCardData;
      try { saved = await projectCardService.save(projectId, typed); }
      catch (e: any) {
        if (e?.body?.code !== 'PROJECT_CODE_TAKEN') throw e;
        if (!await askCode(e.message)) return false;
        saved = await projectCardService.save(projectId, typed, true);
      }
      turn.current++;
      if (current.current === projectId) { setCard(saved); setTyped({}); }
      return true;
    } catch (e: any) {
      if (e?.body?.code === 'RECORD_GONE') { setTyped({}); onGone(e.message); return false; }
      if (current.current !== projectId) return false;
      const conflicts: ProjectFieldConflict[] = e?.body?.code === 'PROJECT_FIELDS_CHANGED' ? e.body.conflicts || [] : [];
      if (conflicts.length) {
        const fresh = await projectCardService.card(projectId).catch(() => null);
        if (fresh && current.current === projectId) {
          turn.current++;
          setCard(fresh);
          setTyped((t) => acceptConflicts(t, conflicts, fresh.fields));
        }
        setRefusal({ kind: 'conflict', message: e.message, changes: conflictChanges(conflicts) });
      } else setRefusal(plainRefusal(e?.message || 'Карточка не сохранена'));
      return false;
    } finally { setSaving(false); }
  };

  return {
    card, error, typed, saving, refusal, save, reload,
    dirty: Object.keys(typed).length,
    type: (field, value) => setTyped((t) => typeInto(t, field, value)),
    reset: () => { setTyped({}); setRefusal(null); },
  };
}
