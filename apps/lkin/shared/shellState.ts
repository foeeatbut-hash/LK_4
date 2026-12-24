/** Части рабочего стола сотрудника, которые хранятся в базе. Общее для окна и сервера. */
export const SHELL_PARTS = [
  /** Окна основного экрана */
  'windows',
  /** Окна второго экрана (вторая вкладка на другом мониторе) */
  'windows-2',
  /** Значки, папки стола, закреплённое в «Пуске» и на панели */
  'desk',
  /** Личные настройки по ключам: src/lib/userPrefs.ts */
  'prefs',
] as const;
export type ShellPart = (typeof SHELL_PARTS)[number];
export const isShellPart = (part: unknown): part is ShellPart => (SHELL_PARTS as readonly unknown[]).includes(part);

/** Раскладка и настройки — короткие записи. Больше значит, что сюда кладут не то */
export const MAX_SHELL_BYTES = 512 * 1024;
