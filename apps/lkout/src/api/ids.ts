// Идентификаторы записей. Date.now() не годится: два запроса в одну миллисекунду
// (пакетные приглашения, импорт помещений) получили бы один и тот же id.
export function newId(prefix: string): string {
  return `${prefix}-${globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
}
