// Программы подбора ВЕЗА на настоящих каталогах: один код для LKOUT и LKIN.
import snapshot from '../data/catalog-snapshot.json';
import type { CatalogSnapshot, ProgramDescriptor, ProgramId, ProgramInput, SelectResult } from './types';
import { AIR_DESCRIPTOR, selectAirValve } from './programs/air-valve';
import { CHECK_DESCRIPTOR, selectCheckValve } from './programs/check-valve';
import { FIRE_DESCRIPTOR, selectFireValve } from './programs/fire-valve';
import { HEATER_DESCRIPTOR, selectHeater } from './programs/hemah-heater';
import { OSA_DESCRIPTOR, selectOsa } from './programs/osa-axial';

export * from './types';
export { resultHash } from './hash';

export const CATALOG_SNAPSHOT = snapshot as unknown as CatalogSnapshot;

export interface Program {
  descriptor: ProgramDescriptor;
  /** Чистая функция: тот же вход и каталог — тот же ответ. */
  select(input: ProgramInput, catalog: CatalogSnapshot): SelectResult;
}

export const PROGRAMS: Record<ProgramId, Program> = {
  'osa-axial': { descriptor: OSA_DESCRIPTOR, select: selectOsa },
  'air-valve': { descriptor: AIR_DESCRIPTOR, select: selectAirValve },
  'fire-valve': { descriptor: FIRE_DESCRIPTOR, select: selectFireValve },
  'check-valve': { descriptor: CHECK_DESCRIPTOR, select: selectCheckValve },
  'hemah-heater': { descriptor: HEATER_DESCRIPTOR, select: selectHeater },
};

export const PROGRAM_IDS = Object.keys(PROGRAMS) as ProgramId[];

export function runProgram(id: ProgramId, input: ProgramInput, catalog: CatalogSnapshot = CATALOG_SNAPSHOT): SelectResult {
  return PROGRAMS[id].select(input, catalog);
}
export { buildSnapshot, snapshotHash, type CatalogComponentRecord, type CatalogFamilyRecord, type PublishedCatalogSnapshot, type SnapshotBuildRecords } from './snapshot';
export { diffVariant, type VariantDiffItem } from './diff';
