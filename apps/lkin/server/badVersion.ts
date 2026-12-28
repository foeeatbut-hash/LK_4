import type { Response } from 'express';

/** 400: присланная версия не читается — не принимаем за «версии нет» и не пишем вслепую. */
export const badVersion = (res: Response): unknown => res.status(400).json({ error: 'Ожидаемая версия записи не читается' });
