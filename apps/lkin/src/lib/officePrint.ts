/**
 * Печать и выгрузка из редакторов Офиса средствами браузера.
 *
 * Редактор отдаёт готовую страницу для печати, где размер каждого листа уже
 * задан. «Сохранить как PDF» — принтер в том же окне браузера.
 */

/** Большая книга приходит частями: каждая — целая страница со своими стилями */
export function joinPrintParts(parts: string[]): string {
  if (parts.length === 1) return parts[0];
  const styles = new Set<string>();
  const bodies: string[] = [];
  for (const part of parts) {
    for (const m of part.matchAll(/<style>([\s\S]*?)<\/style>/g)) styles.add(m[1]);
    bodies.push(/<body[^>]*>([\s\S]*)<\/body>/.exec(part)?.[1] || '');
  }
  // Последний лист части не последний в книге: без разрыва листы слиплись бы
  return `<!doctype html><html lang="ru"><head><meta charset="utf-8"><style>${[...styles].join('\n')}\n.part:not(:last-child){break-after:page}</style></head><body>${bodies.map((b) => `<div class="part">${b}</div>`).join('')}</body></html>`;
}

/** Напечатать страницу, не печатая окно программы целиком */
export function printHtml(html: string): Promise<void> {
  return new Promise((resolve) => {
    const f = document.createElement('iframe');
    f.style.cssText = 'position:fixed;right:100%;bottom:100%;width:0;height:0;border:0';
    f.onload = () => {
      const w = f.contentWindow;
      const done = () => { f.remove(); resolve(); };
      try { w?.focus(); w?.print(); } finally { setTimeout(done, 1000); }
    };
    f.srcdoc = html;
    document.body.appendChild(f);
  });
}

const parts = new Map<string, string[]>();

/**
 * Печать и PDF Таблицы: вызовы редактора, на которые отвечает окно.
 * undefined — вызов не про печать.
 */
export async function sheetOutput(channel: string, request: any): Promise<unknown> {
  if (channel === 'workbook:list-printers') return [];
  if (channel === 'workbook:print') { await printHtml(String(request?.html || '')); return { ok: true }; }
  if (channel !== 'workbook:export-pdf') return undefined;
  const done = { canceled: false, path: 'через окно печати' };
  const part = request?.part as { id: string; index: number; count: number } | undefined;
  if (!part) { await printHtml(String(request?.html || '')); return done; }
  const got = parts.get(part.id) || [];
  got[part.index] = String(request.html || '');
  parts.set(part.id, got);
  if (part.index < part.count - 1) return done;
  parts.delete(part.id);
  await printHtml(joinPrintParts(got));
  return done;
}
