import type { Express, Request, Response } from 'express';
import { getPrisma, sendError } from '../context.js';

/**
 * Адрес перехода из записи журнала — только путь внутри программы (S24): окно
 * открывает его как маршрут, и чужой сайт или `javascript:` сюда попадать не должен.
 */
export function safeTargetRoute(raw: unknown): string {
  const route = String(raw ?? '').trim().slice(0, 300);
  return /^\/(?!\/)[^\s\\<>"'`]*$/.test(route) ? route : '';
}

// Журнал системных изменений (кто что менял) — читается на «Главной» и в логах.
// Право чтения — «Журнал действий» (log.view), как у /api/logs/actions (U2): раньше
// сюда пускали только администратора, и выданное право не работало.
export function registerLogRoutes(app: Express, deps: { can: (user: any, feature: string) => boolean }): void {
  // Последние записи (200)
  app.get('/api/logs', async (req: Request, res: Response) => {
    try {
      const me = (req as any).authUser;
      if (!me) return res.status(401).json({ error: 'Требуется вход' });
      if (!deps.can(me, 'log.view')) return res.status(403).json({ error: 'Журнал изменений доступен по праву «Журнал действий»' });
      const logs = await getPrisma().systemChangeLog.findMany({ orderBy: { createdAt: 'desc' }, take: 200 });
      res.json({ logs });
    } catch (err: any) { sendError(res, err); }
  });

  // Добавить запись в журнал
  app.post('/api/logs', async (req: Request, res: Response) => {
    try {
      // Автор — тот, кто вошёл, а не тот, кем назвалось окно: имя из тела
      // запроса позволяло записать действие на любого сотрудника
      const me = (req as any).authUser;
      if (!me) return res.status(401).json({ error: 'Требуется вход' });
      const description = String(req.body?.description ?? '').trim().slice(0, 2000);
      if (!description) return res.status(400).json({ error: 'Укажите описание изменения' });
      const targetRoute = safeTargetRoute(req.body?.targetRoute);
      const log = await getPrisma().systemChangeLog.create({
        data: {
          userName: me.name || me.symbol || 'Сотрудник',
          userSymbol: me.symbol || '',
          description,
          targetRoute,
        },
      });
      res.json({ log });
    } catch (err: any) { sendError(res, err); }
  });
}
