import React from 'react';
import type { SlaBand, StageState } from '@veza/core';

export interface StaffSlaView {
  stage: 'accept' | 'result';
  state: StageState;
  deadlineUtc: string | null;
  ratio: number;
  band: SlaBand;
  remainingMs?: number;
}

const BAND_COLOR: Record<SlaBand, string> = {
  green: 'bg-[var(--flux-ok)]',
  yellow: 'bg-[var(--flux-warn)]',
  red: 'bg-[var(--flux-bad)]',
};

function fmtDuration(ms: number): string {
  const totalMin = Math.max(1, Math.round(Math.abs(ms) / 60_000));
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return h > 0 ? `${h} ч ${m} мин` : `${m} мин`;
}

const MSK = 'Europe/Moscow';
const STAGE_LABEL: Record<StaffSlaView['stage'], string> = { accept: 'Принять', result: 'Результат' };

function dayKey(d: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: MSK, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

// «сегодня / завтра / 03.12» по московскому календарю: срок считается в рабочем поясе ВЕЗА.
function fmtWhen(iso: string, nowMs = Date.now()): { day: string; time: string } | null {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const time = new Intl.DateTimeFormat('ru-RU', { timeZone: MSK, hour: '2-digit', minute: '2-digit' }).format(d);
  const key = dayKey(d);
  const today = dayKey(new Date(nowMs));
  const tomorrow = dayKey(new Date(nowMs + 86_400_000));
  const yesterday = dayKey(new Date(nowMs - 86_400_000));
  const day = key === today ? 'сегодня' : key === tomorrow ? 'завтра' : key === yesterday ? 'вчера' : new Intl.DateTimeFormat('ru-RU', { timeZone: MSK, day: '2-digit', month: '2-digit' }).format(d);
  return { day, time };
}

export function SlaBar({ sla }: { sla: StaffSlaView }) {
  const paused = sla.state === 'paused';
  const done = sla.state === 'done' || sla.state === 'stopped';
  const pct = paused || done ? 100 : Math.min(100, Math.max(6, Math.round(sla.ratio * 100)));
  const color = paused || done ? 'bg-[var(--flux-line-strong)]' : (BAND_COLOR[sla.band] ?? 'bg-[var(--flux-line-strong)]');
  const stage = STAGE_LABEL[sla.stage];

  let line1 = '—';
  let line2 = '';
  let title = `${stage}: срок не идёт`;
  if (paused) {
    line1 = 'на паузе';
    line2 = 'ждём проектировщика';
    title = `${stage}: срок на паузе, пока ответ за проектировщиком. Рабочие часы не расходуются.`;
  } else if (done) {
    line1 = 'срок закрыт';
    title = `${stage}: этап завершён`;
  } else if (sla.deadlineUtc) {
    const diff = sla.remainingMs ?? Date.parse(sla.deadlineUtc) - Date.now();
    const when = fmtWhen(sla.deadlineUtc);
    const whenText = when ? `${when.day} ${when.time} МСК` : '';
    line1 = diff >= 0 ? `${stage} до ${when ? `${when.time} МСК` : ''}` : 'просрочено';
    line2 = diff >= 0 ? `${when?.day ?? ''} · ост. ${fmtDuration(diff)}` : `на ${fmtDuration(diff)} · ${when?.day ?? ''}`;
    title = diff >= 0
      ? `${stage}: ответить до ${whenText}. Осталось ${fmtDuration(diff)} рабочего времени.`
      : `${stage}: срок вышел ${whenText}, просрочено на ${fmtDuration(diff)} рабочего времени.`;
  }

  return (
    <div className="shrink-0 flex flex-col gap-0.5 w-36" title={title} aria-label={title} data-sla-band={paused ? 'paused' : sla.band}>
      <div className="h-1.5 w-full rounded-full bg-[var(--flux-sel)] overflow-hidden">
        <div className={`h-full rounded-full transition-all ${color}`} style={{ width: `${pct}%` }} />
      </div>
      <span className="text-[11px] leading-tight text-[var(--flux-text)] truncate tabular-nums">{line1}</span>
      {line2 && <span className="text-[11px] leading-tight text-[var(--flux-text-muted)] truncate tabular-nums">{line2}</span>}
    </div>
  );
}
