/**
 * Профиль автоматизации проекта (docs/e3-integration.md, 5.6): ответы на
 * признаки «из профиля» — способ пуска, концевые выключатели, коробки. Один
 * раз на проект вместо ответа в каждой позиции. Порог («до 7,5 кВт — ПП, выше —
 * ПЧИ») здесь только читается и при записи сохраняется как есть: его задаёт
 * тот, кто настраивает проект.
 */
import React from 'react';
import type { E3Feature, E3Profile } from '../../../e3/solutionTypes';
import { ruleSourceText } from './e3SolutionText';
import { Btn, SectionTitle, Select, SettingRow } from '../ui';

export default function E3ProfileForm({ features, answers, dirty, busy, error, canSave, onChange, onSave }: {
  features: E3Feature[]; answers: E3Profile; dirty: boolean; busy: boolean; error: string; canSave: boolean;
  onChange: (id: string, value: string) => void; onSave: () => void;
}) {
  const mine = features.filter((f) => f.kind === 'profile');
  return (
    <section aria-label="Профиль проекта">
      <SectionTitle>Профиль проекта: один ответ на все установки</SectionTitle>
      {!mine.length ? <p className="fx-hint">В каталоге решений нет признаков «из профиля».</p> : mine.map((f) => {
        const a = answers[f.id];
        return (
          <SettingRow key={`${f.mainClass}|${f.id}`} title={f.title} desc={[f.mainClass, f.hint].filter(Boolean).join('. ')}>
            {a !== undefined && typeof a !== 'string'
              ? <span className="fx-hint">порог по «{ruleSourceText(a.source)}»: {a.steps.map((s) => `до ${s.upTo} — ${s.answer}`).join(', ')}, выше — {a.above}</span>
              : <Select value={typeof a === 'string' ? a : ''} disabled={!canSave || busy} aria-label={`${f.title} (${f.mainClass})`} className="w-52" onChange={(v) => onChange(f.id, v)}
                options={[{ value: '', label: 'не задано' }, ...f.values.map((v) => ({ value: v, label: v }))]} />}
          </SettingRow>
        );
      })}
      <div className="mt-3 flex items-center justify-end gap-2">
        {error && <span role="alert" className="fx-error mr-auto">{error}</span>}
        <Btn tone="primary" disabled={!canSave || !dirty || busy} onClick={onSave} title={canSave ? undefined : 'Нужно право «Выгрузка в E3»'}>Сохранить профиль</Btn>
      </div>
    </section>
  );
}
