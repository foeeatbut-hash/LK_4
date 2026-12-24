/** Почему человек оказался на экране входа не по своей воле. Показывается там один раз. */
let notice = '';
export function setSessionNotice(text: string): void { notice = text; }
export function takeSessionNotice(): string { const text = notice; notice = ''; return text; }
