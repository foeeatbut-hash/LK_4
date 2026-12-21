/**
 * Метка хранится в самом сообщении, чтобы запрос оставался понятен и после
 * перезапуска клиента, когда локальный переключатель F уже сброшен.
 */
export type GuideMessageKind = 'request' | 'reply' | null;

/** Подписи над сообщением (решение владельца 19.12: Flux Guide → «Помощник») */
export const GUIDE_REPLY_LABEL = 'F · Помощник';
export const GUIDE_REQUEST_LABEL = 'Запрос Помощнику';
/** Начало ответа в тексте сообщения: новое «F · Помощник» и прежнее «F · Flux Guide» в старых сообщениях */
export const GUIDE_REPLY_PREFIX = /^F · (?:Помощник|Flux Guide)(?:\r?\n){1,2}/;

export function parseGuideMessage(content: string, markers: { guideRequest?: boolean; guideReply?: boolean } = {}): { kind: GuideMessageKind; text: string } {
  const value = String(content || '');
  if (markers.guideRequest) return { kind: 'request', text: value };
  if (markers.guideReply) {
    const reply = value.match(GUIDE_REPLY_PREFIX);
    return { kind: 'reply', text: reply ? value.slice(reply[0].length) : value };
  }
  return { kind: null, text: value };
}
