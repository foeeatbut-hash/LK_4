/** Позиции проекта для других программ: «Теги», «Бланки», Офис, E3. Таблицу напрямую никто не читает. */
import { positionsOf, type EquipmentPosition } from '../../equipment/units/positions.js';
import { readState } from './store.js';

export type { EquipmentPosition };
/** `db` — клиент базы или транзакция: внутри своей транзакции видны и только что записанные позиции */
export async function readPositions(db: any, projectId: string): Promise<Array<EquipmentPosition & { held: boolean }>> {
  return positionsOf(projectId, await readState(db, projectId)).map((p) => ({ ...p, held: p.hold }));
}
