/**
 * Данные проекта по группам: объект, договор, участники, ответственные, условия, параметры администратора.
 *
 * Состав и порядок полей — shared/projectCard.ts. Отсюда же значения берут бланки и документы,
 * поэтому подсказка у подписи говорит постоянное имя поля.
 */
import React from 'react';
import { PARTY_DETAILS, PROJECT_PARTIES, PROJECT_SECTIONS, isProjectColumn, type ProjectCardField } from '../../../shared/projectCard';
import { ENV_CONFIG } from '../../config/env';
import { Btn, SectionTitle } from '../ui';
import { CardField, CardInput, fieldHint, type CardPerson } from './CardField';
import type { ProjectCardState } from './useProjectCard';

/** Сотрудники для полей «Ответственные». Однофамильцев различает логин */
export function usePeople(enabled: boolean): CardPerson[] {
  const [people, setPeople] = React.useState<CardPerson[]>([]);
  React.useEffect(() => {
    if (!enabled) return;
    let alive = true;
    void fetch(`${ENV_CONFIG.apiUrl}/users`).then((r) => (r.ok ? r.json() : [])).then((d) => {
      const rows: any[] = (Array.isArray(d) ? d : d?.users || []).filter((u: any) => u.isActive !== false && u.name);
      const twice = (name: string) => rows.filter((u) => u.name === name).length > 1;
      if (alive) setPeople(rows.map((u) => ({ value: `user:${u.id}`, label: twice(u.name) ? `${u.name} (${u.symbol})` : u.name })));
    }).catch(() => { /* список не пришёл: имя можно вписать руками */ });
    return () => { alive = false; };
  }, [enabled]);
  return people;
}

export default function ProjectCard({ state, canEdit, onParams }: {
  state: ProjectCardState; canEdit: boolean;
  /** Открыть «Параметры проекта» в Настройках; нет — человек не администратор */
  onParams?: () => void;
}) {
  const people = usePeople(canEdit);
  const uid = React.useId();
  const fields = state.card?.fields ?? [];
  const byCode = new Map(fields.map((f) => [f.code, f]));
  // Карточку проекта из LK-out ведёт проектировщик; остальные данные заполняем мы
  const fromDesigner = state.card?.project.origin === 'designer';
  const props = (field: ProjectCardField) => ({
    field, people, typed: state.typed, onType: state.type, id: `${uid}-${field.code}`,
    disabled: state.saving || field.archived || (fromDesigner && isProjectColumn(field.code)),
  });

  return (
    <>
      {PROJECT_SECTIONS.map(({ id, title }) => {
        const own = fields.filter((f) => f.section === id && (canEdit || f.value));
        if (!own.length && !(id === 'own' && onParams)) return null;
        return (
          <section key={id} aria-label={title}>
            <SectionTitle right={id === 'own' && onParams ? <Btn size="sm" onClick={onParams}>Настроить параметры</Btn> : undefined}>{title}</SectionTitle>
            {!canEdit ? <ReadOnly fields={own} /> : id === 'parties' ? (
              <div className="overflow-x-auto pt-1">
                <table className="w-full min-w-[640px]">
                  <thead><tr><th className="w-28" />{PARTY_DETAILS.map((d) => <th key={d.suffix} scope="col" className="fx-label text-left pb-1 pl-1.5">{d.title}</th>)}</tr></thead>
                  <tbody>
                    {PROJECT_PARTIES.map((p) => (
                      <tr key={p.code}>
                        <th scope="row" className="fx-label text-left whitespace-nowrap">{p.title}</th>
                        {PARTY_DETAILS.map((d) => {
                          const field = byCode.get(`${p.code}${d.suffix}`);
                          return <td key={d.suffix} className="pl-1.5 pb-1.5" title={field && fieldHint(field)}>{field && <CardInput {...props(field)} label={field.title} />}</td>;
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : own.length ? (
              <div className="grid grid-cols-1 @[520px]:grid-cols-2 gap-x-3 gap-y-2.5 pt-1">
                {own.map((f) => <CardField key={f.code} {...props(f)} />)}
              </div>
            ) : <p className="fx-hint py-1">Добавьте то, чего не хватает в карточке: параметр появится только в этом проекте.</p>}
          </section>
        );
      })}
    </>
  );
}

function ReadOnly({ fields }: { fields: ProjectCardField[] }) {
  return (
    <dl className="grid grid-cols-1 @[520px]:grid-cols-2 gap-x-6 gap-y-2 pt-1">
      {fields.map((f) => (
        <div key={f.code} className={f.type === 'long' ? 'col-span-full' : ''}>
          <dt className="fx-label" title={fieldHint(f)}>{f.title}</dt>
          <dd className="text-sm text-slate-800 dark:text-slate-300 whitespace-pre-line break-words">{f.text}{f.unit && ` ${f.unit}`}</dd>
        </div>
      ))}
    </dl>
  );
}
