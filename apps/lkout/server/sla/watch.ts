import fs from 'node:fs';
import path from 'node:path';
import {
  evaluateSla,
  isActiveRequestStatus,
  plannedDeadlines,
  slaConfigFromSettings,
  toZone,
  type DomainEvent,
  type FrozenSettings,
  type PortalSettings,
  type RequestStatus,
  type SlaBand,
  type SlaResult,
  type StageResult,
  type StageState,
  type StatusEntry,
  type WorkCalendar,
  type ZonedTime,
} from '@veza/core';
import {
  checkNextYearCalendar,
  workCalendarFromSettings,
  type CalendarMissingEvent,
} from './calendar';

export const DEFAULT_DESIGNER_TIMEZONE = 'Europe/Moscow';
export const DEFAULT_WATCH_INTERVAL_MS = 60_000;

export type SlaStageName = 'accept' | 'result';
export type SlaWatchEvent = DomainEvent | CalendarMissingEvent;

export interface StageAlertFlags {
  warned: boolean;
  overdue: boolean;
}

export interface RequestSlaAlerts {
  accept: StageAlertFlags;
  result: StageAlertFlags;
}

export interface WatchedRequest {
  requestId: string;
  projectId: string;
  status: RequestStatus;
  history: readonly StatusEntry[];
  settingsSnapshot?: FrozenSettings | PortalSettings;
  assignedEngineerId?: string | null;
  slaAlerts?: RequestSlaAlerts;
}

export interface StaffSlaView {
  stage: SlaStageName;
  state: StageState;
  deadlineUtc: string | null;
  ratio: number;
  band: SlaBand;
}

export interface DesignerSlaView {
  deadline: ZonedTime | null;
  text: string | null;
}

export interface RequestSlaEvaluation {
  sla: SlaResult;
  alerts: RequestSlaAlerts;
  alertsChanged: boolean;
  events: DomainEvent[];
}

export interface SlaTickResult {
  checked: number;
  events: SlaWatchEvent[];
}

export interface SlaWatcherOptions {
  getRequests: () => readonly WatchedRequest[];
  getSettings: () => PortalSettings;
  onEvent: (event: SlaWatchEvent) => void | Promise<void>;
  onAlertsUpdated?: (requestId: string, alerts: RequestSlaAlerts) => void | Promise<void>;
  now?: () => number;
  intervalMs?: number;
  stateFilePath?: string;
}

export function createEmptySlaAlerts(): RequestSlaAlerts {
  return {
    accept: { warned: false, overdue: false },
    result: { warned: false, overdue: false },
  };
}

function cloneAlerts(alerts?: RequestSlaAlerts): RequestSlaAlerts {
  if (!alerts) return createEmptySlaAlerts();
  return {
    accept: { warned: alerts.accept.warned, overdue: alerts.accept.overdue },
    result: { warned: alerts.result.warned, overdue: alerts.result.overdue },
  };
}

function pickCurrentStage(sla: SlaResult): { stage: SlaStageName; result: StageResult } {
  if (sla.result.state !== 'not_started') {
    return { stage: 'result', result: sla.result };
  }
  return { stage: 'accept', result: sla.accept };
}

function safeToZone(ms: number, timeZone?: string): ZonedTime {
  const candidate = timeZone && timeZone.trim().length > 0 ? timeZone.trim() : DEFAULT_DESIGNER_TIMEZONE;
  try {
    return toZone(ms, candidate);
  } catch {
    return toZone(ms, DEFAULT_DESIGNER_TIMEZONE);
  }
}

function formatDeadlineText(zoned: ZonedTime): string {
  const [year, month, day] = zoned.date.split('-');
  const datePart = year && month && day ? `${day}.${month}.${year}` : zoned.date;
  return `ответим до ${datePart} ${zoned.time}`;
}

export function buildStaffSlaView(
  history: readonly StatusEntry[],
  nowMs: number,
  settingsSource: FrozenSettings | PortalSettings,
  calendarOverride?: WorkCalendar,
): StaffSlaView {
  const cfg = slaConfigFromSettings(settingsSource);
  const cal = calendarOverride ?? workCalendarFromSettings(settingsSource);
  const sla = evaluateSla(history, nowMs, cal, cfg);
  const { stage, result } = pickCurrentStage(sla);

  return {
    stage,
    state: result.state,
    deadlineUtc: result.deadline !== null ? new Date(result.deadline).toISOString() : null,
    ratio: result.ratio,
    band: result.band,
  };
}

export function buildDesignerSlaView(
  history: readonly StatusEntry[],
  nowMs: number,
  settingsSource: FrozenSettings | PortalSettings,
  timeZone?: string,
  calendarOverride?: WorkCalendar,
): DesignerSlaView {
  const cfg = slaConfigFromSettings(settingsSource);
  const cal = calendarOverride ?? workCalendarFromSettings(settingsSource);
  const sla = evaluateSla(history, nowMs, cal, cfg);
  const { result } = pickCurrentStage(sla);

  if (result.state === 'paused') {
    return {
      deadline: null,
      text: 'срок на паузе: ждём ваш ответ',
    };
  }

  if (result.state === 'running' && result.deadline !== null) {
    const deadline = safeToZone(result.deadline, timeZone);
    return {
      deadline,
      text: formatDeadlineText(deadline),
    };
  }

  return { deadline: null, text: null };
}

export function buildPlannedDesignerSla(
  submittedAtMs: number,
  settingsSource: FrozenSettings | PortalSettings,
  timeZone?: string,
  calendarOverride?: WorkCalendar,
): { accept: DesignerSlaView; result: DesignerSlaView } {
  const cfg = slaConfigFromSettings(settingsSource);
  const cal = calendarOverride ?? workCalendarFromSettings(settingsSource);
  const planned = plannedDeadlines(submittedAtMs, cal, cfg);
  const acceptZone = safeToZone(planned.accept, timeZone);
  const resultZone = safeToZone(planned.result, timeZone);

  return {
    accept: { deadline: acceptZone, text: formatDeadlineText(acceptZone) },
    result: { deadline: resultZone, text: formatDeadlineText(resultZone) },
  };
}

function buildSlaEvent(
  type: 'sla.warning' | 'sla.overdue',
  req: WatchedRequest,
  stage: SlaStageName,
  stageResult: StageResult,
  nowMs: number,
): DomainEvent {
  return {
    type,
    actor: { id: 'system', role: 'system' },
    at: new Date(nowMs).toISOString(),
    projectId: req.projectId,
    subject: { kind: 'request', id: req.requestId },
    visibility: 'veza_only',
    payload: {
      stage,
      ratio: stageResult.ratio,
      band: stageResult.band,
      deadlineUtc: stageResult.deadline !== null ? new Date(stageResult.deadline).toISOString() : null,
      recipients: {
        coordinator: true,
        engineerId: req.assignedEngineerId ?? null,
      },
    },
  };
}

export function evaluateRequestSlaAlerts(
  req: WatchedRequest,
  nowMs: number,
  fallbackSettings: PortalSettings,
): RequestSlaEvaluation {
  const source = req.settingsSnapshot ?? fallbackSettings;
  const cfg = slaConfigFromSettings(source);
  const cal = workCalendarFromSettings(source);
  const sla = evaluateSla(req.history, nowMs, cal, cfg);

  const alerts = cloneAlerts(req.slaAlerts);
  const events: DomainEvent[] = [];
  let alertsChanged = false;

  const stages: readonly SlaStageName[] = ['accept', 'result'];
  for (const stageName of stages) {
    const stageResult = sla[stageName];
    if (stageResult.state !== 'running') continue;

    const flags = alerts[stageName];
    if (stageResult.band === 'yellow' && !flags.warned) {
      flags.warned = true;
      alertsChanged = true;
      events.push(buildSlaEvent('sla.warning', req, stageName, stageResult, nowMs));
    } else if (stageResult.band === 'red' && !flags.overdue) {
      flags.overdue = true;
      flags.warned = true;
      alertsChanged = true;
      events.push(buildSlaEvent('sla.overdue', req, stageName, stageResult, nowMs));
    }
  }

  return { sla, alerts, alertsChanged, events };
}

export class SlaWatcher {
  private readonly getRequests: () => readonly WatchedRequest[];
  private readonly getSettings: () => PortalSettings;
  private readonly onEvent: (event: SlaWatchEvent) => void | Promise<void>;
  private readonly onAlertsUpdated?: (requestId: string, alerts: RequestSlaAlerts) => void | Promise<void>;
  private readonly now: () => number;
  private readonly intervalMs: number;
  private readonly stateFilePath?: string;
  private readonly calendarNotifiedYears = new Set<number>();
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(options: SlaWatcherOptions) {
    this.getRequests = options.getRequests;
    this.getSettings = options.getSettings;
    this.onEvent = options.onEvent;
    this.onAlertsUpdated = options.onAlertsUpdated;
    this.now = options.now ?? Date.now;
    this.intervalMs = options.intervalMs ?? DEFAULT_WATCH_INTERVAL_MS;
    this.stateFilePath = options.stateFilePath;
    this.loadState();
  }

  private loadState(): void {
    if (!this.stateFilePath || !fs.existsSync(this.stateFilePath)) return;
    try {
      const parsed = JSON.parse(fs.readFileSync(this.stateFilePath, 'utf8')) as { calendarNotifiedYears?: unknown };
      if (Array.isArray(parsed.calendarNotifiedYears)) {
        for (const y of parsed.calendarNotifiedYears) {
          if (typeof y === 'number' && Number.isInteger(y)) this.calendarNotifiedYears.add(y);
        }
      }
    } catch {}
  }

  private saveState(): void {
    if (!this.stateFilePath) return;
    try {
      fs.mkdirSync(path.dirname(this.stateFilePath), { recursive: true });
      const tmp = `${this.stateFilePath}.tmp.${process.pid}`;
      fs.writeFileSync(tmp, JSON.stringify({ calendarNotifiedYears: [...this.calendarNotifiedYears].sort() }, null, 2), 'utf8');
      fs.renameSync(tmp, this.stateFilePath);
    } catch {}
  }

  async tick(nowMs = this.now()): Promise<SlaTickResult> {
    if (this.running) return { checked: 0, events: [] };
    this.running = true;
    try {
      const settings = this.getSettings();
      const events: SlaWatchEvent[] = [];

      const calendarEvent = checkNextYearCalendar(
        workCalendarFromSettings(settings),
        nowMs,
        this.calendarNotifiedYears,
        settings.deadlines.window.utcOffsetMinutes,
      );
      if (calendarEvent) {
        this.saveState();
        events.push(calendarEvent);
        await this.onEvent(calendarEvent);
      }

      let checked = 0;
      for (const req of this.getRequests()) {
        if (!isActiveRequestStatus(req.status)) continue;
        checked += 1;

        const evaluation = evaluateRequestSlaAlerts(req, nowMs, settings);
        if (evaluation.alertsChanged && this.onAlertsUpdated) {
          await this.onAlertsUpdated(req.requestId, evaluation.alerts);
        }
        for (const ev of evaluation.events) {
          events.push(ev);
          await this.onEvent(ev);
        }
      }

      return { checked, events };
    } finally {
      this.running = false;
    }
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.tick();
    }, this.intervalMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
