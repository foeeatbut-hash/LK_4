import type { Express, Request, Response } from 'express';
import { getPrisma, pushToUser, sendError } from '../context.js';
import { VERSION_CONFLICT } from '../../src/lib/refusalTexts.js';
import { isShellPart, MAX_SHELL_BYTES } from '../../shared/shellState.js';

// Рабочий стол сотрудника: окна, значки, панель задач, «Пуск» и личные настройки.
//
// Раньше всё это жило в памяти браузера: на другом компьютере человек получал
// пустой стол, а двое за одним компьютером — один стол на двоих. Теперь стол
// лежит в общей базе (UserShellState) и принадлежит человеку.
//
// Чей стол — решает сессия, а не запрос: ни прочитать, ни записать чужой нельзя,
// администратору тоже. Запись идёт по версии: два компьютера одного человека не
// затирают друг друга молча — проигравший получает 409 и нынешнее значение,
// складывает своё с ним и повторяет (src/lib/shellSync.ts).

const conflict = async (res: Response, userId: string, part: string) => {
  const row = await getPrisma().userShellState.findUnique({ where: { userId_part: { userId, part } } });
  return res.status(409).json({
    error: 'Стол изменён на другом компьютере.', code: VERSION_CONFLICT,
    current: row ? { version: row.version, value: parse(row.value) } : null,
  });
};

/** Испорченную строку не отдаём как ошибку: человек остался бы без стола. Программа возьмёт начальный вид. */
function parse(text: string): unknown {
  try { return JSON.parse(text); } catch { return null; }
}

export function registerShellStateRoutes(app: Express): void {
  const me = (req: Request): string => String((req as any).authUser?.id || '');

  app.get('/api/shell', async (req: Request, res: Response) => {
    try {
      const userId = me(req);
      if (!userId) return res.status(401).json({ error: 'Требуется вход' });
      const rows = await getPrisma().userShellState.findMany({ where: { userId } });
      const parts: Record<string, { version: number; value: unknown }> = {};
      for (const row of rows) parts[row.part] = { version: row.version, value: parse(row.value) };
      res.json({ parts });
    } catch (err: any) { sendError(res, err); }
  });

  // `version` — та, от которой отталкивались; 0 — на сервере этой части ещё не было
  app.put('/api/shell/:part', async (req: Request, res: Response) => {
    try {
      const userId = me(req);
      if (!userId) return res.status(401).json({ error: 'Требуется вход' });
      const { part } = req.params;
      if (!isShellPart(part)) return res.status(400).json({ error: 'Неизвестная часть рабочего стола' });
      const base = req.body?.version;
      if (!Number.isInteger(base) || base < 0) return res.status(400).json({ error: 'Не указана версия' });
      const value = req.body?.value;
      if (!value || typeof value !== 'object' || Array.isArray(value)) return res.status(400).json({ error: 'Не передано значение' });
      const text = JSON.stringify(value);
      if (Buffer.byteLength(text, 'utf8') > MAX_SHELL_BYTES) return res.status(413).json({ error: 'Настройки рабочего стола слишком большие' });

      const prisma = getPrisma();
      if (base === 0) {
        try { await prisma.userShellState.create({ data: { userId, part, value: text } }); }
        catch (err: any) {
          // Второй компьютер успел создать строку раньше — обычное расхождение версий
          if (err?.code === 'P2002') return conflict(res, userId, part);
          throw err;
        }
      } else {
        const done = await prisma.userShellState.updateMany({
          where: { userId, part, version: base }, data: { value: text, version: base + 1 },
        });
        if (!done.count) return conflict(res, userId, part);
      }
      const version = base + 1;
      // Другие окна и компьютеры этого же человека перечитают сами; значение в событие не кладём
      pushToUser(userId, 'shell:changed', { part, version, by: String(req.body?.client || '') });
      res.json({ version });
    } catch (err: any) { sendError(res, err); }
  });
}
