import type { Response } from 'express';
import type { ActorRef, EventEnvelope } from '@veza/core';
import { nextProjectId } from './entityIds.js';
import { ensureProjectFolders } from './projectFolders.js';

export const PORTAL_PROJECT_EVENT_TYPES = [
  'project.created',
  'project.updated',
  'project.archived',
] as const;

export type PortalProjectEventType = (typeof PORTAL_PROJECT_EVENT_TYPES)[number];
export type ProjectOrigin = 'internal' | 'designer';

export const DESIGNER_PROJECT_READONLY_MESSAGE =
  'Карточку проекта проектировщика нельзя редактировать в LKIN: данные изменяет проектировщик.';

export interface PortalProjectRecord {
  id: string;
  version: number;
  name: string;
  code: string;
  customer: string;
  contractor: string;
  description: string;
  info: string;
  status: string;
  system: boolean;
  origin: string;
  externalId: string | null;
  externalOrgId: string | null;
  externalOrgName: string | null;
}

export interface PortalProjectPayload {
  externalId?: string;
  name?: string;
  code?: string;
  description?: string;
  externalOrgId?: string;
  externalOrgName?: string;
  archived?: boolean;
}

/** Минимальный интерфейс БД: совместим с PrismaClient (SQLite/PostgreSQL) и моками в тестах. */
export interface PortalProjectsDb {
  project: {
    findFirst: (args: { where: { externalId: string } }) => Promise<PortalProjectRecord | null>;
    create: (args: { data: Record<string, unknown> }) => Promise<PortalProjectRecord>;
    update: (args: {
      where: { id: string };
      data: Record<string, unknown>;
    }) => Promise<PortalProjectRecord>;
  };
}

export interface PortalProjectGroupHooks {
  ensure: (project: PortalProjectRecord) => Promise<void>;
  rename: (project: PortalProjectRecord) => Promise<void>;
  archive: (project: PortalProjectRecord, archived: boolean) => Promise<void>;
}

export interface PortalProjectHandlerDeps {
  getPrisma: () => PortalProjectsDb;
  ensureFolders?: (db: PortalProjectsDb, projectId: string) => Promise<number>;
  generateId?: (db: PortalProjectsDb) => Promise<string>;
  /** Флаг включения шага группы проекта (R16). До R16 по умолчанию false. */
  enableProjectGroup?: boolean;
  groupHooks?: PortalProjectGroupHooks;
  notifyAll?: (category: string, title: string, body?: string, targetRoute?: string) => Promise<void>;
  log?: (msg: string) => void;
}

export interface PortalProjectResult {
  handled: boolean;
  action: 'created' | 'updated' | 'archived' | 'restored' | 'noop' | 'not_found' | 'ignored';
  projectId?: string;
}

const EVENT_SET = new Set<string>(PORTAL_PROJECT_EVENT_TYPES);

export function isPortalProjectEvent(type: string): type is PortalProjectEventType {
  return EVENT_SET.has(type);
}

export function isDesignerProject(
  project: { origin?: string | null } | null | undefined,
): boolean {
  return project?.origin === 'designer';
}

export function rejectDesignerProjectEdit(
  res: Response,
  project: { origin?: string | null } | null | undefined,
): boolean {
  if (!isDesignerProject(project)) return false;
  res.status(403).json({
    ok: false,
    error: DESIGNER_PROJECT_READONLY_MESSAGE,
    code: 'DESIGNER_PROJECT_READONLY',
    message: DESIGNER_PROJECT_READONLY_MESSAGE,
  });
  return true;
}

function asString(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

function readPayload(envelope: EventEnvelope): PortalProjectPayload {
  const raw = envelope.event.payload;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  return raw as PortalProjectPayload;
}

function resolveExternalId(envelope: EventEnvelope, payload: PortalProjectPayload): string {
  return (
    asString(payload.externalId) ||
    asString(envelope.event.subject?.id) ||
    asString(envelope.event.projectId)
  );
}

function isUniqueError(err: unknown): boolean {
  return Boolean(
    err && typeof err === 'object' && 'code' in err && (err as { code?: unknown }).code === 'P2002',
  );
}

export function createPortalProjectHandler(deps: PortalProjectHandlerDeps) {
  const ensureFolders =
    deps.ensureFolders ?? ((db, projectId) => ensureProjectFolders(db, projectId));
  const generateId = deps.generateId ?? ((db) => nextProjectId(db));
  const enableGroup =
    deps.enableProjectGroup ?? process.env.LKIN_PORTAL_PROJECT_GROUP === '1';
  const log = deps.log ?? ((m: string) => console.log(m));

  return async function handlePortalProjectEvent(
    envelope: EventEnvelope,
    _actor: ActorRef,
  ): Promise<PortalProjectResult> {
    const type = String(envelope.event?.type ?? '');
    if (!isPortalProjectEvent(type)) {
      return { handled: false, action: 'ignored' };
    }

    const payload = readPayload(envelope);
    const externalId = resolveExternalId(envelope, payload);
    if (!externalId) {
      return { handled: true, action: 'ignored' };
    }

    const db = deps.getPrisma();

    if (type === 'project.created') {
      const existing = await db.project.findFirst({ where: { externalId } });
      if (existing) {
        return { handled: true, action: 'noop', projectId: existing.id };
      }

      const name = asString(payload.name) || 'Без названия';
      const code = asString(payload.code);
      const externalOrgId = asString(payload.externalOrgId) || null;
      const externalOrgName = asString(payload.externalOrgName) || null;
      const description = asString(payload.description);

      let created: PortalProjectRecord;
      try {
        created = await db.project.create({
          data: {
            id: await generateId(db),
            name,
            code,
            customer: externalOrgName ?? '',
            contractor: '',
            description,
            info: '',
            status: 'ACTIVE',
            system: false,
            origin: 'designer',
            externalId,
            externalOrgId,
            externalOrgName,
          },
        });
      } catch (err) {
        if (isUniqueError(err)) {
          const raced = await db.project.findFirst({ where: { externalId } });
          return { handled: true, action: 'noop', projectId: raced?.id };
        }
        throw err;
      }

      await ensureFolders(db, created.id).catch((e: unknown) => {
        const msg = e instanceof Error ? e.message : String(e);
        log(`[Проекты портала] папки проекта ${created.id} не созданы: ${msg}`);
      });

      if (enableGroup && deps.groupHooks) {
        await deps.groupHooks.ensure(created);
      }

      if (deps.notifyAll) {
        await deps.notifyAll(
          'ПРОЕКТЫ',
          `Новый проект проектировщика: ${created.name}`,
          externalOrgName ? `Организация: ${externalOrgName}` : '',
          '/projects',
        );
      }

      return { handled: true, action: 'created', projectId: created.id };
    }

    const existing = await db.project.findFirst({ where: { externalId } });
    if (!existing) {
      return { handled: true, action: 'not_found' };
    }

    if (type === 'project.updated') {
      const data: Record<string, unknown> = { version: { increment: 1 } };
      if (payload.name !== undefined) {
        data.name = asString(payload.name) || existing.name;
      }
      if (payload.code !== undefined) {
        data.code = asString(payload.code);
      }
      if (payload.description !== undefined) {
        data.description = asString(payload.description);
      }
      if (payload.externalOrgId !== undefined) {
        data.externalOrgId = asString(payload.externalOrgId) || null;
      }
      if (payload.externalOrgName !== undefined) {
        const orgName = asString(payload.externalOrgName);
        data.externalOrgName = orgName || null;
        data.customer = orgName;
      }

      const updated = await db.project.update({ where: { id: existing.id }, data });

      if (enableGroup && deps.groupHooks) {
        await deps.groupHooks.rename(updated);
      }

      return { handled: true, action: 'updated', projectId: updated.id };
    }

    const archived = payload.archived !== false;
    const updated = await db.project.update({
      where: { id: existing.id },
      data: {
        status: archived ? 'ARCHIVED' : 'ACTIVE',
        version: { increment: 1 },
      },
    });

    if (enableGroup && deps.groupHooks) {
      await deps.groupHooks.archive(updated, archived);
    }

    return {
      handled: true,
      action: archived ? 'archived' : 'restored',
      projectId: updated.id,
    };
  };
}
