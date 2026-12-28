/**
 * Всё, из чего E3 собирает проект: «Оборудование», справочник атрибутов, каталог решений, профиль и настройки
 * выгрузки. Читается один раз для окна; «Выгрузка», «Настройки» и «Нет данных» видят одно и то же.
 *
 * Список живой: данные перечитываются, когда что-то записали в E3, изменились «Оборудование» или «Теги» и
 * когда окно вернулось в фокус. Прежнее остаётся на экране, пока идёт чтение, поэтому ничего не мигает.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { E3AttributeBook } from '../../../e3/attributes';
import { collectGaps, type Gap } from '../../../e3/gaps';
import { emptyJsonDoc, type JsonDoc, type JsonPatch } from '../../../e3/jsonSettings';
import type { E3SolutionBook } from '../../../e3/solutionTypes';
import { onE3Changed, onProjectEquipment } from '../../lib/e3Changed';
import { buildGapPositions } from '../../lib/e3GapPositions';
import { buildScheme, type Scheme } from '../../lib/e3Scheme';
import type { ExportSystem } from '../../lib/exportWorkspace';
import { e3AttributesService } from '../../services/e3AttributesService';
import { e3JsonService } from '../../services/e3JsonService';
import { e3SolutionsService, type E3ProfileDoc } from '../../services/e3SolutionsService';

const NO_PROFILE: E3ProfileDoc = { version: 0, answers: {}, updatedAt: '' };
const EMPTY: Scheme = { units: [], byNode: new Map(), skipped: 0 };

async function readSystems(projectId: string): Promise<ExportSystem[]> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/systems`);
  if (!res.ok) throw new Error('«Оборудование» недоступно. Проверьте доступ к проекту');
  return (await res.json()).systems || [];
}

export function useE3Project(projectId: string) {
  const [attributes, setAttributes] = useState<E3AttributeBook | null>(null);
  const [book, setBook] = useState<E3SolutionBook | null>(null);
  const [systems, setSystems] = useState<ExportSystem[] | null>(null);
  const [profile, setProfile] = useState<E3ProfileDoc>(NO_PROFILE);
  const [doc, setDoc] = useState<JsonDoc | null>(null);
  const [error, setError] = useState('');
  const [loadedAt, setLoadedAt] = useState(0);
  const seq = useRef(0);
  const current = useRef(projectId);
  current.current = projectId;

  // Ответы приходят вразнобой: старая запись не должна затереть новую
  const takeDoc = useCallback((id: string, next: JsonDoc) => { if (current.current === id) setDoc((now) => (now && now.version > next.version ? now : next)); }, []);

  const reload = useCallback(async () => {
    const mine = ++seq.current;
    try {
      const [a, b, sys, prof, json] = await Promise.all([
        e3AttributesService.load(), e3SolutionsService.load(),
        projectId ? readSystems(projectId) : [], projectId ? e3SolutionsService.profile(projectId) : NO_PROFILE, projectId ? e3JsonService.load(projectId) : emptyJsonDoc(),
      ]);
      if (mine !== seq.current) return; // пока читали, началось новое чтение: берём его
      setAttributes(a); setBook(b); setSystems(sys); setProfile(prof); takeDoc(projectId, json); setError(''); setLoadedAt(Date.now());
    } catch (e: any) { if (mine === seq.current) setError(e.message || 'Не удалось загрузить данные'); }
  }, [projectId, takeDoc]);

  useEffect(() => { setSystems(null); setDoc(null); setProfile(NO_PROFILE); void reload(); }, [reload]);
  useEffect(() => {
    const again = () => { void reload(); };
    const offs = [
      onE3Changed((d) => {
        if (d?.projectId && d.projectId !== projectId) return;
        // Решение выбрали узлу: читать заново всё оборудование незачем
        if (d?.entity === 'json') { if (projectId) e3JsonService.load(projectId).then((x) => takeDoc(projectId, x)).catch(() => { /* прочитается при следующем обновлении */ }); } else again();
      }),
      ...(projectId ? [onProjectEquipment(projectId, again)] : []),
    ];
    window.addEventListener('focus', again);
    return () => { for (const off of offs) off(); window.removeEventListener('focus', again); };
  }, [projectId, reload, takeDoc]);

  const patch = useCallback(async (change: JsonPatch): Promise<void> => { takeDoc(projectId, await e3JsonService.patch(projectId, change)); }, [projectId, takeDoc]);

  const ready = !!attributes && !!book && !!systems && !!doc;
  const scheme = useMemo(() => (book && systems && doc ? buildScheme(systems, book, profile.answers, doc) : EMPTY), [book, systems, doc, profile]);
  const positions = useMemo(() => (attributes && systems ? buildGapPositions(systems, attributes.items || []) : []), [attributes, systems]);
  const gaps: Gap[] = useMemo(() => {
    if (!ready) return [];
    // Вопрос о решении есть только у узлов, которые идут в файл и которым его не выбрали
    const ask = new Set([...scheme.byNode.values()].filter((n) => ['one', 'many', 'none'].includes(n.state)).map((n) => n.id));
    return collectGaps({ attributes, solutionBook: book, positions, profile: profile.answers, ask });
  }, [ready, attributes, book, positions, profile, scheme]);
  return { ready, error, loadedAt, attributes, book, systems, profile, setProfile, doc: doc || emptyJsonDoc(), scheme, gaps, reload, patch };
}
export type E3Project = ReturnType<typeof useE3Project>;
