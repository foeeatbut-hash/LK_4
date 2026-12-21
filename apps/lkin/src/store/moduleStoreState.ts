/**
 * Состояние проверенных программ в окне.
 *
 * Магазина нет: программы приходят только вместе со сборкой (modules/bundled),
 * поэтому `local` остаётся пустым. Хранилище оставлено для разделов, которые
 * спрашивают о выпусках (замечания и сбои программ).
 */
import { create } from 'zustand';
import type { StoreListing } from '../../modules/store/model';
import type { ModuleManifest } from '../../modules/contract';
import type { ModuleChannel } from '../../modules/trust/claims';

export interface LocalState {
  ok: boolean; error?: string; userId: string; channels: ModuleChannel[];
  installed: Record<string, { version: string; at: number; dirty?: boolean; noAuto?: boolean }>;
  revoked?: { releases: string[]; keys: string[] };
  channelCaps?: Record<string, string>;
  available: Array<{ moduleId: string; version: string; channel: ModuleChannel; author: string; manifest: ModuleManifest }>;
  fallbacks: Record<string, { wanted: string; running: string | null }>;
  runnable: Array<{ manifest: ModuleManifest; version: string; channel: ModuleChannel; author: string }>;
  dev?: Array<{ moduleId: string; version: string; live?: boolean; manifest?: ModuleManifest; developer?: string; accepted?: boolean; sha256?: string; name?: string }>;
  at?: number; version?: string;
}
import { syncInstalledSections } from '../workspace/sections';

interface ModuleStoreState {
  listings: StoreListing[];
  autoUpdate: boolean;
  local: LocalState | null;
  loaded: boolean;
  /** Нет связи с сервером: показано то, что было, а установленное работает с кэша */
  offline: boolean;
  error: string;
  /** moduleId → что идёт сейчас («Скачивание…», «Проверка подписи…»); есть ключ — идёт загрузка */
  busy: Record<string, string>;
  set: (patch: Partial<ModuleStoreState>) => void;
  setBusy: (moduleId: string, text: string | null) => void;
  setLocal: (local: LocalState | null) => void;
}

export const useModuleStore = create<ModuleStoreState>((set) => ({
  listings: [], autoUpdate: false, local: null, loaded: false, offline: false, error: '', busy: {},
  set: (patch) => set(patch),
  setBusy: (moduleId, text) => set((s) => {
    const busy = { ...s.busy };
    if (text === null) delete busy[moduleId]; else busy[moduleId] = text;
    return { busy };
  }),
  setLocal: (local) => {
    set({ local });
    // Запускается только проверенное главным процессом: его манифесты и попадают в «Пуск»
    // Пакет разработки той же программы на время заменяет выпущенную: в «Пуске» одна запись, и это запись разработки
    const dev = (local?.dev || []).filter((d) => d.live && d.manifest);
    syncInstalledSections([
      ...(local?.runnable || []).filter((r) => !dev.some((d) => d.moduleId === r.manifest.id))
        .map((r) => ({ manifest: r.manifest, version: r.version, channel: r.channel, author: r.author })),
      ...dev.map((d) => ({ manifest: d.manifest!, version: d.version, channel: 'test' as const, dev: { developer: d.developer, accepted: d.accepted, sha256: d.sha256 } })),
    ]);
  },
}));
