import type { Change, OwnerRow } from '../../../equipment/units/docs';
import type { ProductLibrary } from '../../../catalog/products/library';
import type { ProjectTags } from '../../store/projectTags';

export interface EquipmentJob { op: string; changes: Change[]; give: string[]; drop: string[] }
export interface EquipmentEnv {
  host: HTMLElement;
  root: ShadowRoot;
  frame: HTMLElement;
  signal: AbortSignal;
  project: { id: string; code: string };
  rows: OwnerRow[];
  canEdit: boolean;
  canImport: boolean;
  /** Окно впереди: клавиши относятся к нему */
  active: () => boolean;
  /** Личная настройка: одно имя — прочитать, с значением — записать, null — убрать */
  pref: (name: string, value?: unknown) => any;
  /** Ошибка со `status`: отказ 4xx отменяет правку, остальное повторяется */
  save: (job: EquipmentJob) => Promise<unknown>;
  read: (keys: string[] | null) => Promise<OwnerRow[]>;
  fail: (message: string) => void;
  tags: () => ProjectTags | null;
  lib: () => ProductLibrary | null;
  openTag: (posId: string) => void;
}
export interface EquipmentView {
  changed: (d: { op?: string; keys?: string[] }) => void;
  resync: () => void;
  tags: () => void;
  catalog: () => void;
  open: (id: string) => boolean;
  unsaved: () => boolean;
}
export function mountEquipment(env: EquipmentEnv): EquipmentView;
