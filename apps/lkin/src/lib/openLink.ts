/**
 * Открыть ссылку — одним способом на всю программу: новой вкладкой браузера.
 *
 * Своего встроенного браузера в программе нет; страница открывается рядом,
 * а программа остаётся на месте.
 *
 * Открываются только https: и mailto: (U6). Ссылку «Подключиться» пишет любой
 * участник встречи, и раньше javascript:… или посторонний протокол срабатывали
 * у каждого, кто её нажмёт — в окне встречи или во всплывающем напоминании.
 * Сервер такие ссылки тоже не сохраняет (server/routes/calendar.ts), а здесь
 * вторая линия — для записей, сохранённых до проверки.
 */
export function safeLinkUrl(url: string): string {
  const target = String(url || '').trim();
  if (!target) return '';
  try {
    const parsed = new URL(target);
    return parsed.protocol === 'https:' || parsed.protocol === 'mailto:' ? parsed.href : '';
  } catch (_) {
    return '';
  }
}

/** true — ссылка открыта; false — её нет или схема не годится. */
export function openLink(url: string): boolean {
  const target = safeLinkUrl(url);
  if (!target) return false;
  window.open(target, '_blank', 'noopener');
  return true;
}
