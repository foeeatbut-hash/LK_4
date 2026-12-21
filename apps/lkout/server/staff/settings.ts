// Хранилище и маршруты настроек «Кабинет проектировщика» (GET/PUT /api/staff/settings).
import fs from 'node:fs';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { DEFAULT_PORTAL_SETTINGS, diffSettings, validateSettings, type PortalSettings } from '@veza/core';
import { readStaffJson, recordStaffEvent, sendStaffJson, type StaffActor, type StaffContext } from './events';

function cloneSettings(s: PortalSettings): PortalSettings {
  return JSON.parse(JSON.stringify(s)) as PortalSettings;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function mergeSettingsCandidate(base: PortalSettings, patch: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = cloneSettings(base) as unknown as Record<string, unknown>;
  for (const [key, val] of Object.entries(patch)) {
    if (isPlainObject(val) && isPlainObject(out[key])) {
      const mergedSection: Record<string, unknown> = { ...(out[key] as Record<string, unknown>) };
      for (const [subKey, subVal] of Object.entries(val)) {
        if (isPlainObject(subVal) && isPlainObject(mergedSection[subKey])) {
          mergedSection[subKey] = { ...(mergedSection[subKey] as Record<string, unknown>), ...subVal };
        } else {
          mergedSection[subKey] = subVal;
        }
      }
      out[key] = mergedSection;
    } else {
      out[key] = val;
    }
  }
  return out;
}

export class PortalSettingsStore {
  private readonly filePath: string;
  private current: PortalSettings = cloneSettings(DEFAULT_PORTAL_SETTINGS);

  constructor(dataDir: string) {
    this.filePath = path.join(dataDir, 'portal-settings.json');
    this.load();
  }

  private load(): void {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    if (!fs.existsSync(this.filePath)) return;
    try {
      const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
      const check = validateSettings(raw);
      if (check.ok) this.current = check.settings;
    } catch {
      this.current = cloneSettings(DEFAULT_PORTAL_SETTINGS);
    }
  }

  private save(): void {
    const tmp = `${this.filePath}.tmp.${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify(this.current, null, 2), 'utf8');
    fs.renameSync(tmp, this.filePath);
  }

  get(): PortalSettings {
    return cloneSettings(this.current);
  }

  set(next: PortalSettings): void {
    this.current = cloneSettings(next);
    this.save();
  }
}

export async function handleStaffSettings(
  req: IncomingMessage,
  res: ServerResponse,
  actor: StaffActor,
  ctx: StaffContext,
): Promise<void> {
  if (req.method === 'GET') {
    sendStaffJson(res, 200, { ok: true, settings: ctx.settingsStore.get() });
    return;
  }
  if (req.method !== 'PUT') {
    sendStaffJson(res, 405, { ok: false, code: 'METHOD_NOT_ALLOWED', message: 'Ожидается GET или PUT.' });
    return;
  }
  if (actor.role !== 'admin') {
    sendStaffJson(res, 403, {
      ok: false,
      code: 'FORBIDDEN',
      message: 'Изменять настройки кабинета может только администратор.',
    });
    return;
  }
  const body = await readStaffJson(req, res);
  if (!body) return;
  const before = ctx.settingsStore.get();
  const validation = validateSettings(mergeSettingsCandidate(before, body));
  if (!validation.ok) {
    sendStaffJson(res, 400, {
      ok: false,
      code: 'VALIDATION',
      message: validation.errors.map((e) => (e.path ? `${e.path}: ${e.message}` : e.message)).join(' '),
      errors: validation.errors,
    });
    return;
  }
  const after = validation.settings;
  const changes = diffSettings(before, after);
  ctx.settingsStore.set(after);

  const nowIso = new Date(ctx.now ? ctx.now() : Date.now()).toISOString();
  recordStaffEvent(
    ctx,
    {
      type: 'settings.changed',
      actor: { id: actor.staffId, role: 'coordinator' },
      at: nowIso,
      projectId: '',
      subject: { kind: 'project', id: 'portal-settings' },
      visibility: 'veza_only',
      payload: { changes },
    },
    { actorName: actor.name, summary: `Обновлены настройки кабинета (${changes.length} изм.)` },
  );
  ctx.scheduleSave();
  sendStaffJson(res, 200, { ok: true, settings: after, changes });
}
