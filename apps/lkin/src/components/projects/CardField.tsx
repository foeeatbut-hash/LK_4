import React from 'react';
import { PERSON_PREFIX, PROJECT_STATUS_TITLES, type ProjectCardChanges, type ProjectCardField } from '../../../shared/projectCard';
import { shownValue } from './cardDraft';

export interface CardPerson { value: string; label: string }

const changedText = (field: ProjectCardField): string =>
  field.changed ? `Изменил: ${field.changed.by || 'имя не записано'}, ${new Date(field.changed.at).toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' })}` : '';

/** Подсказка подписи: постоянное имя поля и кто менял последним */
export const fieldHint = (field: ProjectCardField): string => [`Имя для бланков: ${field.key}`, changedText(field)].filter(Boolean).join('\n');

export interface CardFieldProps {
  field: ProjectCardField;
  typed: ProjectCardChanges;
  people: CardPerson[];
  disabled?: boolean;
  onType: (field: ProjectCardField, value: string) => void;
  id: string;
  label?: string;
}

/** Поле ввода по виду значения, без подписи */
export function CardInput({ field, typed, people, disabled, onType, id, label }: CardFieldProps) {
  const value = shownValue(field, typed);
  const common = { id, disabled, 'aria-label': label, className: 'fx-input w-full min-w-0' };
  const type = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => onType(field, e.target.value);

  if (field.type === 'long') return <textarea {...common} rows={4} value={value} onChange={type} className={`${common.className} resize-y`} />;
  if (field.type === 'date') return <input {...common} type="date" value={value} onChange={type} />;
  if (field.type === 'choice') {
    const options = field.options ?? [];
    return (
      <select {...common} value={value} onChange={type} className={`${common.className} cursor-pointer`}>
        {field.code !== 'status' && <option value="">—</option>}
        {/* Вариант убрали из списка, а в проекте он записан: показываем, а не подменяем первым */}
        {value && !options.includes(value) && <option value={value}>{value}</option>}
        {options.map((o) => <option key={o} value={o}>{field.code === 'status' ? PROJECT_STATUS_TITLES[o] : o}</option>)}
      </select>
    );
  }
  if (field.type === 'person') {
    const known = people.find((p) => p.value === value);
    const text = known?.label ?? (value.startsWith(PERSON_PREFIX) ? field.text : value);
    return (
      <>
        <input {...common} list={`${id}-people`} value={text} autoComplete="off" placeholder="Сотрудник или имя"
          onChange={(e) => onType(field, people.find((p) => p.label === e.target.value)?.value ?? e.target.value)} />
        <datalist id={`${id}-people`}>{people.map((p) => <option key={p.value} value={p.label} />)}</datalist>
      </>
    );
  }
  return <input {...common} type="text" inputMode={field.type === 'number' ? 'decimal' : undefined} value={value} onChange={type} placeholder={field.sample} />;
}

export function CardField(props: CardFieldProps) {
  const { field, typed, id } = props;
  return (
    <div className={field.type === 'long' ? 'col-span-full' : ''}>
      <div className="flex gap-1 mb-1">
        <label htmlFor={id} className="fx-label truncate" title={fieldHint(field)}>{field.title}{field.unit && `, ${field.unit}`}</label>
        {typed[field.code] && <span className="fx-label text-amber-600 dark:text-amber-400" title="Не сохранено" aria-hidden="true">•</span>}
      </div>
      <CardInput {...props} />
    </div>
  );
}
