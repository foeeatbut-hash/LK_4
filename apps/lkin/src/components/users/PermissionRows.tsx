import { useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { Btn, Input, Status, Switch } from '../ui';
import { FEATURES, FEATURE_GROUPS, ADMIN_FEATURES, entryOf, adminEntryOf, type FeatureDef, type PermMap } from '../../lib/permissions';
import type { AccessLevel } from '../../../shared/positions';

/** Дата и время для input[type=datetime-local] */
const toDateTimeInput = (value: any): string => {
  if (!value) return '';
  const d = new Date(value);
  if (isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

interface Props {
  level: AccessLevel;
  isOwner: boolean;
  /** Личные права сотрудника (поверх должностей) */
  perms: PermMap;
  setPerms: (update: (prev: PermMap) => PermMap) => void;
  /** Что уже дают должности: основная целиком и включённое у дополнительных */
  positionPerms: PermMap;
  disabled?: boolean;
}

/**
 * Доступ к программам в карточке сотрудника.
 *
 * Права собраны по программам. Переключатель показывает то, что действует на
 * самом деле: должность, умолчание и личное вместе. Личная запись появляется,
 * только когда решение расходится с должностью, — тогда выключенное право
 * действительно закрыто, даже если должность его даёт.
 *
 * Администратору рабочие функции доступны все; его полномочия (admin.*) выдаёт
 * и видит только владелец.
 */
export default function PermissionRows({ level, isOwner, perms, setPerms, positionPerms, disabled }: Props) {
  const [opened, setOpened] = useState<Set<string>>(new Set());
  const setUntil = (feature: string, value: string) =>
    setPerms((prev) => ({ ...prev, [feature]: { enabled: true, until: value ? new Date(value).toISOString() : null } }));

  if (level === 'ADMIN') {
    const toggle = (feature: string, enabled: boolean) => setPerms((prev) => ({ ...prev, [feature]: { enabled, until: null } }));
    return (
      <div>
        <Status tone="slate">Рабочие программы доступны администратору полностью</Status>
        <p className="fx-hint mt-2">Полномочия администратора назначает владелец.</p>
        {isOwner && ADMIN_FEATURES.map((feature) => {
          // Часть полномочий открыта, пока владелец явно их не снял (ADMIN_OPEN_BY_DEFAULT)
          const entry = adminEntryOf(perms, feature.id);
          return <div key={feature.id} className="fx-set-row items-start">
            <div className="fx-set-text">{feature.label}<div className="fx-set-desc">{feature.desc}</div>
              {entry?.enabled && <label className="flex flex-wrap items-center gap-2 mt-2 text-xs text-slate-500 dark:text-slate-400">Действует до<Input type="datetime-local" value={toDateTimeInput(entry.until)} onChange={(event) => setUntil(feature.id, event.target.value)} disabled={disabled} className="w-auto" /><span>{entry.until ? '' : 'Бессрочно'}</span></label>}
            </div>
            <Switch checked={!!entry?.enabled} onChange={(value) => toggle(feature.id, value)} label={feature.label} disabled={disabled} />
          </div>;
        })}
      </div>
    );
  }

  const byPosition = (id: string) => !!entryOf(positionPerms, id)?.enabled;
  const active = (id: string) => !!entryOf({ ...positionPerms, ...perms }, id)?.enabled;
  const apply = (features: FeatureDef[], on: boolean) => setPerms((prev) => {
    const next = { ...prev };
    for (const f of features) {
      if (on === byPosition(f.id)) delete next[f.id];
      else if (!on || !next[f.id]?.enabled) next[f.id] = { enabled: on, until: null };
    }
    return next;
  });
  const fold = (group: string) => setOpened((prev) => {
    const next = new Set(prev);
    if (!next.delete(group)) next.add(group);
    return next;
  });

  return (
    <div>
      {FEATURE_GROUPS.map((group) => {
        const features = FEATURES.filter((f) => f.group === group);
        const on = features.filter((f) => active(f.id)).length;
        const open = opened.has(group);
        return (
          <section key={group} data-permission-group={group}>
            <div className="fx-set-row">
              <button type="button" aria-expanded={open} onClick={() => fold(group)} className="fx-set-text flex items-center gap-2 text-left cursor-pointer">
                <ChevronRight className={`w-3.5 h-3.5 shrink-0 text-slate-400 transition-transform ${open ? 'rotate-90' : ''}`} />
                <span>{group}</span>
                <span className="fx-set-desc tabular-nums">{on === 0 ? 'закрыто' : on === features.length ? 'полный доступ' : `${on} из ${features.length}`}</span>
              </button>
              {/* Включить всё разом нельзя, если среди прав есть опасные: их выдают по одному */}
              <Switch checked={on > 0} label={`${group}: ${on > 0 ? 'закрыть всё' : 'открыть обычные права'}`} disabled={disabled}
                onChange={(value) => { apply(value ? features.filter((f) => !f.risky) : features, value); if (value) setOpened((prev) => new Set(prev).add(group)); }} />
            </div>
            {open && features.map((f) => {
              const entry = perms[f.id];
              const enabled = active(f.id);
              const until = entryOf({ ...positionPerms, ...perms }, f.id)?.until;
              const expired = !!until && new Date(until).getTime() < Date.now();
              return (
                <div key={f.id} className="fx-set-row items-start pl-6">
                  <div className="fx-set-text">
                    <span className="inline-flex items-center gap-2 flex-wrap">
                      {f.label}
                      {f.risky && <Status tone="amber">осторожно</Status>}
                      {!entry && enabled && positionPerms[f.id]?.enabled && <Status tone="sky">по должности</Status>}
                      {entry && !entry.enabled && byPosition(f.id) && <Status tone="rose">запрещено лично</Status>}
                      {enabled && expired && <Status tone="rose">истекло</Status>}
                    </span>
                    <div className="fx-set-desc">{f.desc}</div>
                    {enabled && (
                      <span className="flex items-center gap-2 flex-wrap mt-1.5 text-xs text-slate-500 dark:text-slate-400">
                        действует до
                        <Input type="datetime-local" aria-label={`${f.label}: действует до`} value={toDateTimeInput(until)} onChange={(ev) => setUntil(f.id, ev.target.value)} disabled={disabled} className="w-auto" />
                        {until ? <Btn size="sm" tone="ghost" onClick={() => setUntil(f.id, '')}>бессрочно</Btn> : <span>бессрочно</span>}
                      </span>
                    )}
                  </div>
                  <Switch checked={enabled} onChange={(value) => apply([f], value)} label={f.label} disabled={disabled} />
                </div>
              );
            })}
          </section>
        );
      })}
    </div>
  );
}
