// Управление заявками со стороны сотрудников ВЕЗА: /api/staff/requests/* (R05, R08).
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  applyTransition,
  canTransition,
  checkAddPositions,
  checkSubmit,
  externalRequestLabel,
  freezeSettingsForRequest,
  isActiveRequestStatus,
  limitSettingsFrom,
  REQUEST_STATUSES,
  type FrozenSettings,
  type RequestStatus,
  type ResultVersion,
  type StatusEntry,
} from '@veza/core';
import { getDb } from '../../src/api/mockDb';
import { eventLog } from '../../src/api/events';
import type { SelectionRequest } from '../../src/types/hvac';
import { buildStaffSlaView } from '../sla/watch';
import { readStaffJson, recordStaffEvent, sendStaffJson, staffAuditProfile, toCoreRole, type StaffActor, type StaffContext } from './events';
import {
  computePositionAllowed,
  evaluateRequestVerification,
  normalizePositionStatus,
  type StaffPositionRecord,
} from './positions';
import { publishNextResultVersion } from './results';

export interface StaffRequestRecord extends SelectionRequest {
  coreStatus?: RequestStatus;
  statusHistory?: StatusEntry[];
  settingsSnapshot?: FrozenSettings;
  assignedStaffId?: string;
  assignedStaffName?: string;
  resultVersions?: ResultVersion[];
  approvedVersion?: number;
  closeReason?: string;
  submittedAt?: string;
  /** Кто отправил заявку: нужен, чтобы считать лимит «на проектировщика». */
  submittedBy?: string;
  staleAfterResult?: boolean;
}

const REQ_STATUS_SET = new Set<string>(REQUEST_STATUSES);

function safeDecode(value: string): string | null {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

export function normalizeRequestStatus(req: StaffRequestRecord): RequestStatus {
  if (req.coreStatus && REQ_STATUS_SET.has(req.coreStatus)) return req.coreStatus;
  if (REQ_STATUS_SET.has(req.status as string)) return req.status as RequestStatus;
  if (req.status === 'draft') return 'draft';
  if (req.status === 'proposal_ready') return 'published';
  return 'submitted';
}

export function ensureStatusHistory(req: StaffRequestRecord, nowMs: number): StatusEntry[] {
  if (!Array.isArray(req.statusHistory) || req.statusHistory.length === 0) {
    const at = Date.parse(req.submittedAt ?? req.updatedAt ?? '') || nowMs;
    req.statusHistory = [{ at, status: normalizeRequestStatus(req) }];
  }
  return req.statusHistory;
}

export function computeRequestAllowed(status: RequestStatus, actor: StaffActor): string[] {
  const coreRole = toCoreRole(actor.role);
  if (!coreRole) return [];
  const allowed: string[] = [];
  if (canTransition(status, 'accepted', coreRole)) allowed.push('accept');
  if (coreRole === 'coordinator' && isActiveRequestStatus(status) && status !== 'pending_confirmation') allowed.push('assign');
  if (canTransition(status, 'waiting_designer', coreRole)) allowed.push('ask');
  if (canTransition(status, 'published', coreRole)) allowed.push('publish');
  if (canTransition(status, 'closed', coreRole)) allowed.push('close');
  return allowed;
}

// Статусы, в которых заявка уже ушла от проектировщика. Кабинет шлёт «предварительный»
// и «точный» подбор, ядро знает только submitted: сводим к одному признаку.
const SUBMITTED_LIKE = new Set<string>(['submitted', 'pending_confirmation', 'preliminary', 'exact_review', 'sent']);

export function isSubmittedLikeStatus(status: string | undefined): boolean {
  return Boolean(status && SUBMITTED_LIKE.has(status));
}

// Обновляет срок «ответим до» в самой заявке из серверного расчёта срока
// (рабочие часы, календарь, паузы). Проектировщик видит его в своём поясе.
export function syncDueAt(req: StaffRequestRecord, nowMs: number, ctx: StaffContext): void {
  const view = buildStaffSlaView(ensureStatusHistory(req, nowMs), nowMs, req.settingsSnapshot ?? ctx.settingsStore.get());
  if (view.state === 'running' && view.deadlineUtc) {
    req.dueAt = view.deadlineUtc;
  } else {
    delete req.dueAt;
  }
}

function sameOrg(db: ReturnType<typeof getDb>, projectId: string, orgId: string): boolean {
  return db.projects.find((p) => p.id === projectId)?.orgId === orgId;
}

// Лимиты по текущим настройкам. Вызывается ДО записи отправки, чтобы отказ ничего не менял.
export function checkSubmissionLimits(
  req: StaffRequestRecord,
  designerUserId: string,
  ctx: StaffContext,
  itemsCount?: number,
): { ok: true } | { ok: false; message: string } {
  const db = getDb();
  const limitCfg = limitSettingsFrom(ctx.settingsStore.get());
  const proj = db.projects.find((p) => p.id === req.projectId);
  const orgId = proj?.orgId ?? '';
  const activeOfOrg = (db.requests as StaffRequestRecord[]).filter(
    (r) => r.id !== req.id && sameOrg(db, r.projectId, orgId) && isActiveRequestStatus(normalizeRequestStatus(r)),
  );
  // В режиме «на проектировщика» считаем его собственные заявки; у старых записей автора нет — берём по организации.
  const designerActive = activeOfOrg.filter((r) => !r.submittedBy || r.submittedBy === designerUserId).length;
  const activeIds = new Set(activeOfOrg.map((r) => r.id));
  const orgPositions = (db.positions as StaffPositionRecord[]).filter(
    (pos) => pos.requestId && activeIds.has(pos.requestId),
  ).length;
  const positionsInRequest = itemsCount ?? req.items?.length ?? 0;
  const usage = {
    designerActiveRequests: designerActive,
    positionsInRequest,
    organizationPositionsInWork: orgPositions,
  };
  const submitCheck = checkSubmit(limitCfg, usage);
  if (!submitCheck.allowed) return { ok: false, message: submitCheck.message };
  return { ok: true };
}

// Вызывается сервером LKOUT после того, как проектировщик отправил заявку:
// замораживает снимок настроек и запускает отбор позиций. Повторный вызов
// для уже отправленной заявки ничего не делает (иначе любая правка заявки
// возвращала бы проверенные позиции в очередь).
export function onDesignerRequestSubmitted(
  req: StaffRequestRecord,
  designerUserId: string,
  ctx: StaffContext,
): { ok: true; alreadySubmitted?: boolean } | { ok: false; message: string } {
  if (req.settingsSnapshot) return { ok: true, alreadySubmitted: true };

  const db = getDb();
  const nowMs = ctx.now ? ctx.now() : Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const settings = ctx.settingsStore.get();

  const limits = checkSubmissionLimits(req, designerUserId, ctx);
  if (!limits.ok) return limits;

  const proj = db.projects.find((p) => p.id === req.projectId);
  const orgId = proj?.orgId ?? '';
  req.settingsSnapshot = freezeSettingsForRequest(settings);
  req.submittedBy = designerUserId;
  const targetStatus = normalizeRequestStatus(req);
  req.coreStatus = targetStatus;
  req.submittedAt = req.submittedAt ?? nowIso;
  // История заявки начинается с момента отправки, а не с создания черновика.
  req.statusHistory = [{ at: nowMs, status: targetStatus }];
  req.turn = 'veza';
  if (targetStatus === 'submitted') syncDueAt(req, nowMs, ctx);
  else delete req.dueAt; // ждёт подтверждения доступа: срок пока не идёт

  const priorOrgRequests = (db.requests as StaffRequestRecord[]).filter((r) => {
    if (r.id === req.id) return false;
    return sameOrg(db, r.projectId, orgId) && r.settingsSnapshot !== undefined;
  }).length;

  evaluateRequestVerification(req, req.settingsSnapshot, { requestOrdinal: priorOrgRequests + 1 }, nowIso, ctx);

  recordStaffEvent(
    ctx,
    {
      type: 'request.submitted',
      actor: { id: designerUserId, role: 'designer' },
      at: nowIso,
      projectId: req.projectId,
      subject: { kind: 'request', id: req.id },
      from: 'draft',
      to: targetStatus,
      visibility: 'all',
    },
    { actorName: 'Проектировщик', summary: `Заявка ${req.code || req.id} отправлена (${targetStatus})` },
  );
  return { ok: true };
}

// Если проектировщик ответил в теме заявки, находящейся в waiting_designer, сервер сам возвращает её в accepted.
export function onDesignerRepliedToThread(projectId: string, designerUserId: string, ctx: StaffContext): void {
  const db = getDb();
  const nowMs = ctx.now ? ctx.now() : Date.now();
  const nowIso = new Date(nowMs).toISOString();

  for (const r of db.requests as StaffRequestRecord[]) {
    if (r.projectId !== projectId) continue;
    if (normalizeRequestStatus(r) !== 'waiting_designer') continue;
    const tr = applyTransition(
      { requestId: r.id, projectId: r.projectId, status: 'waiting_designer', updatedAt: r.updatedAt ?? nowIso },
      { to: 'accepted', actor: { id: designerUserId, role: 'designer' }, at: nowIso },
    );
    if (tr.ok) {
      r.coreStatus = 'accepted';
      (r as { status: string }).status = 'accepted';
      r.turn = 'veza';
      r.updatedAt = tr.state.updatedAt;
      ensureStatusHistory(r, nowMs).push({ at: nowMs, status: 'accepted' });
      syncDueAt(r, nowMs, ctx);
      recordStaffEvent(ctx, tr.event, {
        actorName: 'Проектировщик',
        summary: `Ответ проектировщика: заявка ${r.code || r.id} возвращена в работу`,
      });
    }
  }
}

// 'ГГГГ-ММ-ДД' -> граница суток по Москве (рабочий пояс ВЕЗА); пусто или мусор -> null.
function parseDay(raw: string | null, endOfDay: boolean): number | null {
  const v = (raw ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const ms = Date.parse(`${v}T${endOfDay ? '23:59:59.999' : '00:00:00.000'}+03:00`);
  return Number.isFinite(ms) ? ms : null;
}

export async function handleStaffRequests(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  actor: StaffActor,
  ctx: StaffContext,
): Promise<void> {
  const db = getDb();
  const nowMs = ctx.now ? ctx.now() : Date.now();
  const nowIso = new Date(nowMs).toISOString();

  // GET /api/staff/requests — реестр
  if (url.pathname === '/api/staff/requests' && req.method === 'GET') {
    const statusFilter = (url.searchParams.get('status') ?? '').trim();
    const orgFilter = (url.searchParams.get('org') ?? '').trim().toLowerCase();
    const engineerFilter = (url.searchParams.get('engineer') ?? '').trim();
    const q = (url.searchParams.get('q') ?? '').trim().toLowerCase();
    const fromMs = parseDay(url.searchParams.get('from'), false);
    const toMs = parseDay(url.searchParams.get('to'), true);
    const page = Math.max(1, Math.floor(Number(url.searchParams.get('page') ?? 1)) || 1);
    const pageSize = 25;

    let list = (db.requests as StaffRequestRecord[]).map((r) => {
      const proj = db.projects.find((p) => p.id === r.projectId);
      const status = normalizeRequestStatus(r);
      const sla = buildStaffSlaView(ensureStatusHistory(r, nowMs), nowMs, r.settingsSnapshot ?? ctx.settingsStore.get());
      return {
        id: r.id,
        code: r.code,
        title: r.title,
        projectId: r.projectId,
        projectName: proj?.name ?? '',
        orgId: proj?.orgId ?? '',
        orgName: db.organizations.find((o) => o.id === proj?.orgId)?.name ?? '',
        status,
        externalLabel: externalRequestLabel(status),
        assignedStaffId: r.assignedStaffId ?? null,
        assignedStaffName: r.assignedStaffName ?? null,
        sla,
        createdAt: r.submittedAt ?? r.createdAt,
        updatedAt: r.updatedAt,
      };
    });

    // Черновики проектировщика сотрудникам не показываем: они ещё не отправлены.
    list = list.filter((r) => r.status !== 'draft');
    if (fromMs !== null) list = list.filter((r) => Date.parse(r.updatedAt) >= fromMs);
    if (toMs !== null) list = list.filter((r) => Date.parse(r.updatedAt) <= toMs);
    list.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
    if (statusFilter) list = list.filter((r) => r.status === statusFilter);
    if (orgFilter) list = list.filter((r) => r.orgId.toLowerCase() === orgFilter || r.orgName.toLowerCase().includes(orgFilter));
    if (engineerFilter) list = list.filter((r) => r.assignedStaffId === engineerFilter);
    if (q) {
      list = list.filter(
        (r) =>
          r.title.toLowerCase().includes(q) ||
          r.code.toLowerCase().includes(q) ||
          r.projectName.toLowerCase().includes(q) ||
          r.orgName.toLowerCase().includes(q),
      );
    }

    const total = list.length;
    const items = list.slice((page - 1) * pageSize, page * pageSize);
    sendStaffJson(res, 200, { ok: true, items, total, page, pageSize });
    return;
  }

  // GET /api/staff/requests/:id
  const detailMatch = url.pathname.match(/^\/api\/staff\/requests\/([^/]+)$/);
  if (detailMatch && req.method === 'GET') {
    const id = safeDecode(detailMatch[1]);
    if (id === null) {
      sendStaffJson(res, 400, { ok: false, code: 'VALIDATION', message: 'Некорректная кодировка идентификатора заявки.' });
      return;
    }
    const item = (db.requests as StaffRequestRecord[]).find((r) => r.id === id);
    if (!item || normalizeRequestStatus(item) === 'draft') {
      sendStaffJson(res, 404, { ok: false, code: 'NOT_FOUND', message: 'Заявка не найдена.' });
      return;
    }
    const status = normalizeRequestStatus(item);
    const proj = db.projects.find((p) => p.id === item.projectId);
    const positions = (db.positions as StaffPositionRecord[])
      .filter((p) => p.requestId === item.id)
      .map((p) => {
        const pst = normalizePositionStatus(p);
        return { ...p, status: pst, allowed: computePositionAllowed(pst, actor) };
      });
    const entityIds = new Set<string>([item.id, ...positions.map((p) => p.id)]);
    const allEvents = eventLog
      .snapshot()
      .filter((e) => entityIds.has(e.entityId))
      .map((e) => ({ id: e.id, at: e.at, actorName: e.actorName, action: e.action, type: e.action, summary: e.summary }));
    const evOffset = Math.max(0, Number(url.searchParams.get('eventsOffset') ?? 0) || 0);
    const evLimitRaw = Number(url.searchParams.get('eventsLimit') ?? 100);
    const evLimit = Number.isFinite(evLimitRaw) && evLimitRaw > 0 ? Math.min(Math.floor(evLimitRaw), 500) : 100;
    const events = allEvents.slice(evOffset, evOffset + evLimit);
    const sla = buildStaffSlaView(
      ensureStatusHistory(item, nowMs),
      nowMs,
      item.settingsSnapshot ?? ctx.settingsStore.get(),
    );
    sendStaffJson(res, 200, {
      ok: true,
      request: {
        ...item,
        status,
        externalLabel: externalRequestLabel(status),
        projectName: proj?.name ?? '',
        orgName: db.organizations.find((o) => o.id === proj?.orgId)?.name ?? '',
        sla,
        positions,
        resultVersions: item.resultVersions ?? [],
        settingsSnapshot: item.settingsSnapshot ?? null,
        events,
        eventsTotal: allEvents.length,
        eventsHasMore: evOffset + events.length < allEvents.length,
        allowed: computeRequestAllowed(status, actor),
      },
    });
    return;
  }

  // GET /api/staff/requests/:id/files и /api/staff/requests/:id/files/:fileId (4.1, BUG-27)
  type RawChatAttachment = {
    id?: string;
    fileId?: string;
    refId?: string;
    type?: string;
    name?: string;
    label?: string;
    mime?: string;
    size?: number;
    storageKind?: 'file' | 'external_link';
    externalUrl?: string;
    externalProvider?: string;
    declaredSizeLabel?: string;
    accessNote?: string;
    linkStatus?: string;
  };
  type RawChatFile = {
    name?: string;
    mime?: string;
    size?: number;
    dataBase64?: string;
    base64?: string;
    dataUrl?: string;
  };
  type RawChatMsg = {
    deletedAt?: string;
    timestamp?: string;
    createdAt?: string;
    senderName?: string;
    authorName?: string;
    attachment?: RawChatAttachment;
    attachments?: RawChatAttachment[];
  };
  const extractAttachments = (msg: RawChatMsg): RawChatAttachment[] =>
    Array.isArray(msg.attachments) ? msg.attachments : msg.attachment ? [msg.attachment] : [];
  const attachmentFileId = (a: RawChatAttachment): string | undefined => a.refId || a.fileId || a.id;
  const isExternalLinkAttachment = (a: RawChatAttachment): boolean =>
    a.type === 'external_link' || a.storageKind === 'external_link' || Boolean(a.externalUrl);

  const filesListMatch = url.pathname.match(/^\/api\/staff\/requests\/([^/]+)\/files$/);
  if (filesListMatch && req.method === 'GET') {
    const reqId = safeDecode(filesListMatch[1]);
    if (reqId === null) {
      sendStaffJson(res, 400, { ok: false, code: 'VALIDATION', message: 'Некорректная кодировка идентификатора заявки.' });
      return;
    }
    const item = (db.requests as StaffRequestRecord[]).find((r) => r.id === reqId);
    if (!item || normalizeRequestStatus(item) === 'draft') {
      sendStaffJson(res, 404, { ok: false, code: 'NOT_FOUND', message: 'Заявка не найдена.' });
      return;
    }
    const threads = (db.threads ?? []).filter((th) => th.projectId === item.projectId);
    const chatFiles = (db as unknown as { chatFiles?: Record<string, RawChatFile> }).chatFiles ?? {};
    const seen = new Set<string>();
    const files: Array<{
      id: string;
      name: string;
      mime: string;
      size: number;
      uploadedAt: string;
      uploadedBy: string;
      threadId: string;
      storageKind: 'file' | 'external_link';
      externalUrl?: string;
      externalProvider?: string;
      declaredSizeLabel?: string;
      accessNote?: string;
      linkStatus?: string;
    }> = [];
    for (const th of threads) {
      for (const rawMsg of th.messages ?? []) {
        const msg = rawMsg as unknown as RawChatMsg;
        if (msg.deletedAt) continue;
        const atts = extractAttachments(msg);
        for (const a of atts) {
          if (a.type === 'request' || a.type === 'calculation') continue;
          const fid = attachmentFileId(a);
          if (!fid || seen.has(fid)) continue;
          seen.add(fid);
          const isExt = isExternalLinkAttachment(a);
          const stored = chatFiles[fid];
          files.push({
            id: fid,
            name: a.label || a.name || stored?.name || fid,
            mime: a.mime || stored?.mime || (isExt ? 'text/x-uri' : 'application/octet-stream'),
            size: isExt ? 0 : Number(a.size ?? stored?.size ?? 0),
            uploadedAt: String(msg.timestamp || msg.createdAt || ''),
            uploadedBy: String(msg.senderName || msg.authorName || ''),
            threadId: th.id,
            storageKind: isExt ? 'external_link' : 'file',
            ...(isExt
              ? {
                  externalUrl: a.externalUrl,
                  externalProvider: a.externalProvider,
                  declaredSizeLabel: a.declaredSizeLabel,
                  accessNote: a.accessNote,
                  linkStatus: a.linkStatus,
                }
              : {}),
          });
        }
      }
    }
    sendStaffJson(res, 200, { ok: true, files });
    return;
  }

  const fileDlMatch = url.pathname.match(/^\/api\/staff\/requests\/([^/]+)\/files\/([^/]+)$/);
  if (fileDlMatch && req.method === 'GET') {
    const reqId = safeDecode(fileDlMatch[1]);
    const fileId = safeDecode(fileDlMatch[2]);
    if (reqId === null || fileId === null) {
      sendStaffJson(res, 400, { ok: false, code: 'VALIDATION', message: 'Некорректная кодировка адреса файла.' });
      return;
    }
    if (!/^[A-Za-z0-9_-]{3,120}$/.test(fileId)) {
      sendStaffJson(res, 400, { ok: false, code: 'VALIDATION', message: 'Некорректный идентификатор файла.' });
      return;
    }
    const item = (db.requests as StaffRequestRecord[]).find((r) => r.id === reqId);
    if (!item || normalizeRequestStatus(item) === 'draft') {
      sendStaffJson(res, 404, { ok: false, code: 'NOT_FOUND', message: 'Заявка не найдена.' });
      return;
    }
    const threads = (db.threads ?? []).filter((th) => th.projectId === item.projectId);
    let ownsFile = false;
    let matchedAtt: RawChatAttachment | undefined;
    let fallbackName = fileId;
    let fallbackMime = 'application/octet-stream';
    for (const th of threads) {
      for (const rawMsg of th.messages ?? []) {
        const msg = rawMsg as unknown as RawChatMsg;
        if (msg.deletedAt) continue;
        const atts = extractAttachments(msg);
        const hit = atts.find((a) => attachmentFileId(a) === fileId);
        if (hit) {
          ownsFile = true;
          matchedAtt = hit;
          if (hit.label || hit.name) fallbackName = hit.label || hit.name!;
          if (hit.mime) fallbackMime = hit.mime;
          break;
        }
      }
      if (ownsFile) break;
    }
    if (!ownsFile) {
      sendStaffJson(res, 404, { ok: false, code: 'NOT_FOUND', message: 'Файл заявки не найден.' });
      return;
    }
    if (matchedAtt && isExternalLinkAttachment(matchedAtt)) {
      sendStaffJson(res, 422, {
        ok: false,
        code: 'EXTERNAL_LINK',
        message: 'Вложение является внешней облачной ссылкой и недоступно для бинарного скачивания.',
        externalUrl: matchedAtt.externalUrl,
      });
      return;
    }
    const chatFiles = (db as unknown as { chatFiles?: Record<string, RawChatFile> }).chatFiles ?? {};
    const stored = chatFiles[fileId];
    if (!stored) {
      sendStaffJson(res, 404, { ok: false, code: 'NOT_FOUND', message: 'Файл заявки не найден.' });
      return;
    }
    const raw = stored.dataBase64 || stored.base64 || (stored.dataUrl ? stored.dataUrl.replace(/^data:[^;]+;base64,/, '') : '');
    if (!raw) {
      sendStaffJson(res, 404, { ok: false, code: 'NOT_FOUND', message: 'Содержимое файла заявки отсутствует.' });
      return;
    }
    const buf = Buffer.from(raw, 'base64');
    const safeName = (stored.name || fallbackName).replace(/[\r\n"\\/]/g, '_');
    const encodedName = encodeURIComponent(stored.name || fallbackName);
    const rawMime = stored.mime || fallbackMime;
    const mime = typeof rawMime === 'string' && /^[\w.+-]+\/[\w.+-]+$/.test(rawMime) ? rawMime : 'application/octet-stream';
    res.writeHead(200, {
      'Content-Type': mime,
      'Content-Length': String(buf.length),
      'Content-Disposition': `attachment; filename="${safeName}"; filename*=UTF-8''${encodedName}`,
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "sandbox; default-src 'none'",
      'Cache-Control': 'no-store',
    });
    res.end(buf);
    return;
  }

  // POST /api/staff/requests/:id/(accept|assign|ask|close|publish)
  const actMatch = url.pathname.match(/^\/api\/staff\/requests\/([^/]+)\/(accept|assign|ask|close|publish)$/);
  if (!actMatch || req.method !== 'POST') {
    sendStaffJson(res, 404, { ok: false, code: 'NOT_FOUND', message: 'Нет такого адреса.' });
    return;
  }

  const reqId = safeDecode(actMatch[1]);
  if (reqId === null) {
    sendStaffJson(res, 400, { ok: false, code: 'VALIDATION', message: 'Некорректная кодировка идентификатора заявки.' });
    return;
  }
  const action = actMatch[2] as 'accept' | 'assign' | 'ask' | 'close' | 'publish';
  const item = (db.requests as StaffRequestRecord[]).find((r) => r.id === reqId);
  if (!item) {
    sendStaffJson(res, 404, { ok: false, code: 'NOT_FOUND', message: 'Заявка не найдена.' });
    return;
  }

  const coreRole = toCoreRole(actor.role);
  if (!coreRole) {
    sendStaffJson(res, 403, { ok: false, code: 'FORBIDDEN', message: 'Представитель не может менять статус заявки.' });
    return;
  }

  const body = await readStaffJson<Record<string, unknown>>(req, res);
  if (!body) return;
  const currentStatus = normalizeRequestStatus(item);

  if (action === 'assign') {
    if (coreRole !== 'coordinator') {
      sendStaffJson(res, 403, { ok: false, code: 'FORBIDDEN', message: 'Назначать исполнителя может только координатор.' });
      return;
    }
    const staffId = typeof body.staffId === 'string' ? body.staffId.trim() : '';
    const staffName = typeof body.name === 'string' ? body.name.trim() : '';
    if (!staffId || !staffName) {
      sendStaffJson(res, 400, { ok: false, code: 'VALIDATION', message: 'Нужны staffId и name.' });
      return;
    }
    if (!isActiveRequestStatus(currentStatus) || currentStatus === 'pending_confirmation') {
      sendStaffJson(res, 409, { ok: false, code: 'TRANSITION', message: 'Назначить можно только заявку, которая сейчас в работе ВЕЗА.' });
      return;
    }
    item.assignedStaffId = staffId;
    item.assignedStaffName = staffName;
    item.updatedAt = nowIso;
    // Назначение — внутреннее дело ВЕЗА: пишем в журнал, но не в связь с проектировщиком.
    eventLog.record({
      actor: staffAuditProfile(actor, coreRole),
      projectId: item.projectId,
      entityKind: 'request',
      entityId: item.id,
      action: 'request.assigned',
      summary: `Заявка ${item.code || item.id}: назначен ${staffName}`,
      after: { assignedStaffId: staffId },
      visibility: 'veza_only',
      at: nowIso,
    });
    ctx.scheduleSave();
    sendStaffJson(res, 200, { ok: true, requestId: item.id, assignedStaffId: staffId, assignedStaffName: staffName });
    return;
  }

  if (action === 'publish') {
    const pub = publishNextResultVersion({
      requestId: item.id,
      existingVersions: item.resultVersions ?? [],
      createdBy: actor.staffId,
      createdAt: nowIso,
      note: typeof body.note === 'string' ? body.note : undefined,
    });
    if (!pub.ok) {
      sendStaffJson(res, 400, { ok: false, code: 'NOTHING_TO_PUBLISH', message: pub.reason });
      return;
    }
    // Если заявка уже published, разрешаем публикацию следующей версии (Изм. N+1); иначе проверяем переход через ядро.
    if (currentStatus !== 'published') {
      const tr = applyTransition(
        { requestId: item.id, projectId: item.projectId, status: currentStatus, updatedAt: item.updatedAt ?? nowIso },
        { to: 'published', actor: { id: actor.staffId, role: coreRole }, at: nowIso, payload: { version: pub.version.n } },
      );
      if (!tr.ok) {
        sendStaffJson(res, 409, { ok: false, code: 'TRANSITION', coreCode: tr.code, message: tr.message });
        return;
      }
      item.coreStatus = 'published';
      (item as { status: string }).status = 'published';
      item.turn = 'designer';
      item.updatedAt = tr.state.updatedAt;
      ensureStatusHistory(item, nowMs).push({ at: nowMs, status: 'published' });
      recordStaffEvent(ctx, tr.event, {
        actorName: actor.name,
        summary: `Опубликован результат «Изм. ${pub.version.n}» по заявке ${item.code || item.id}`,
      });
    } else {
      item.updatedAt = nowIso;
      recordStaffEvent(
        ctx,
        {
          type: 'request.published',
          actor: { id: actor.staffId, role: coreRole },
          at: nowIso,
          projectId: item.projectId,
          subject: { kind: 'request', id: item.id },
          from: 'published',
          to: 'published',
          visibility: 'all',
          payload: { version: pub.version.n },
        },
        { actorName: actor.name, summary: `Опубликована новая версия «Изм. ${pub.version.n}»` },
      );
    }
    item.resultVersions = pub.versions;
    item.staleAfterResult = false;
    syncDueAt(item, nowMs, ctx);
    ctx.scheduleSave();
    sendStaffJson(res, 200, { ok: true, version: pub.version, status: item.coreStatus });
    return;
  }

  // Текст вопроса и причина закрытия обязательны: проектировщик увидит их как есть.
  const askText = typeof body.text === 'string' ? body.text.trim() : '';
  const closeReason = typeof body.reason === 'string' ? body.reason.trim() : '';
  if (action === 'ask' && !askText) {
    sendStaffJson(res, 400, { ok: false, code: 'VALIDATION', message: 'Напишите вопрос проектировщику.' });
    return;
  }
  if (action === 'ask' && askText.length > 2000) {
    sendStaffJson(res, 400, { ok: false, code: 'VALIDATION', message: 'Вопрос не длиннее 2000 знаков.' });
    return;
  }
  if (action === 'close' && !closeReason) {
    sendStaffJson(res, 400, { ok: false, code: 'VALIDATION', message: 'Укажите причину закрытия заявки.' });
    return;
  }

  const targetMap: Record<'accept' | 'ask' | 'close', RequestStatus> = {
    accept: 'accepted',
    ask: 'waiting_designer',
    close: 'closed',
  };
  const target = targetMap[action];
  const tr = applyTransition(
    { requestId: item.id, projectId: item.projectId, status: currentStatus, updatedAt: item.updatedAt ?? nowIso },
    { to: target, actor: { id: actor.staffId, role: coreRole }, at: nowIso },
  );
  if (!tr.ok) {
    sendStaffJson(res, 409, { ok: false, code: 'TRANSITION', coreCode: tr.code, message: tr.message });
    return;
  }

  item.coreStatus = target;
  (item as { status: string }).status = target;
  item.updatedAt = tr.state.updatedAt;
  ensureStatusHistory(item, nowMs).push({ at: nowMs, status: target });

  if (action === 'accept') {
    item.turn = 'veza';
    if (!item.assignedStaffId) {
      item.assignedStaffId = actor.staffId;
      item.assignedStaffName = actor.name;
    }
  } else if (action === 'ask') {
    item.turn = 'designer';
    const text = askText;
    if (text) {
      // Вопрос по заявке — в тему заявки, а не в обращение или обсуждение проектировщика
      let thread =
        db.threads.find((t) => t.requestId === item.id) ??
        db.threads.find((t) => t.projectId === item.projectId && !t.requestId && !t.topicKind);
      if (!thread) {
        thread = {
          id: `thr-${item.projectId}`,
          projectId: item.projectId,
          title: item.title || 'Переписка по заявке',
          topic: 'Заявка',
          unreadCount: 0,
          updatedAt: nowIso,
          messages: [],
        } as any;
        db.threads.push(thread!);
      }
      thread!.messages.push({
        id: `msg-${nowMs}-${Math.random().toString(36).slice(2, 6)}`,
        authorId: actor.staffId,
        authorName: actor.name,
        authorRole: 'veza_engineer',
        text,
        createdAt: nowIso,
      } as any);
      thread!.updatedAt = nowIso;
    }
  } else if (action === 'close') {
    item.closeReason = closeReason;
  }
  syncDueAt(item, nowMs, ctx);

  recordStaffEvent(ctx, tr.event, {
    actorName: actor.name,
    summary: `Заявка ${item.code || item.id}: ${externalRequestLabel(currentStatus)} → ${externalRequestLabel(target)}`,
  });
  ctx.scheduleSave();
  sendStaffJson(res, 200, {
    ok: true,
    request: {
      id: item.id,
      status: target,
      assignedStaffId: item.assignedStaffId ?? null,
      assignedStaffName: item.assignedStaffName ?? null,
      allowed: computeRequestAllowed(target, actor),
    },
  });
}
