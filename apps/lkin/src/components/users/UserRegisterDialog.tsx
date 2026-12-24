import React, { useState } from 'react';
import { dataService, type User } from '../../services/dataService';
import NameFields, { EMPTY_NAME, type NameValue } from '../NameFields';
import DepartmentPicker from './DepartmentPicker';
import PositionFields, { type PositionFieldsValue } from './PositionFields';
import type { Role } from '../../lib/roles';
import type { DepartmentRow } from '../../services/departmentService';
import type { Credentials } from './CredentialsDialog';
import { Btn, Dialog, Field, Input, Seg } from '../ui';

interface Props {
  /** Должности справочника без уровней доступа */
  positions: Role[];
  departments: DepartmentRow[];
  /** Подразделение, выбранное в фильтре списка, — подставляется само */
  initialDept: string;
  isOwner: boolean;
  onClose: () => void;
  /** Заведён: снаружи показывают логин и временный пароль и перечитывают список */
  onCreated: (created: User, credentials: Credentials) => void | Promise<void>;
}

/**
 * Регистрация сотрудника: ФИО, логин, должности, права, подразделение, срок.
 * Пароль придумывает сервер: временный, показывается один раз после создания.
 */
export default function UserRegisterDialog({ positions, departments, initialDept, isOwner, onClose, onCreated }: Props) {
  const [nameValue, setNameValue] = useState<NameValue>(EMPTY_NAME);
  const [symbol, setSymbol] = useState('');
  const [pos, setPos] = useState<PositionFieldsValue>({ primary: '', extras: [], level: 'EMPLOYEE' });
  const [access, setAccess] = useState<'usual' | 'position'>('usual');
  const [dept, setDept] = useState(initialDept);
  const [validUntil, setValidUntil] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const login = symbol.trim();
    if (!nameValue.lastName.trim() || !nameValue.firstName.trim()) { setError('Укажите фамилию и имя сотрудника'); return; }
    if (!login) { setError('Укажите табельный номер / логин'); return; }
    // Символ @ в логине путает вход по почте и по табельному номеру
    if (login.includes('@')) { setError('Табельный номер должен быть обычными цифрами или буквами без символа @'); return; }
    if (!pos.primary) { setError('Выберите основную должность'); return; }
    setBusy(true);
    try {
      const created = await dataService.createUser({
        lastName: nameValue.lastName.trim(),
        firstName: nameValue.firstName.trim(),
        middleName: nameValue.middleName.trim(),
        gender: nameValue.gender,
        birthDate: nameValue.birthDate || null,
        symbol: login,
        positionCode: pos.primary,
        extraPositions: pos.extras,
        ...(isOwner && pos.level === 'ADMIN' ? { accessLevel: 'ADMIN' as const } : access === 'position' ? { permissions: '{}' } : {}),
        validUntil: validUntil ? new Date(`${validUntil}T23:59:59`).toISOString() : null,
        ...(dept ? { departmentId: dept } : {}),
      });
      onClose();
      await onCreated(created, { userId: created.id, name: created.name, symbol: created.symbol, password: created.temporaryPassword || '', until: created.tempPasswordUntil });
    } catch (err: any) {
      // Сервер сам говорит, кем занят логин
      setError(err.message || 'Не удалось зарегистрировать нового сотрудника');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog title="Регистрация сотрудника" onClose={onClose} busy={busy}
      footer={<>
        <Btn size="lg" disabled={busy} onClick={onClose}>Отмена</Btn>
        <Btn size="lg" tone="primary" type="submit" form="user-create-form" disabled={busy}>{busy ? 'Создание…' : 'Зарегистрировать'}</Btn>
      </>}>
      {error && <p className="fx-error mb-3" role="alert">{error}</p>}
      <form id="user-create-form" onSubmit={submit} className="space-y-3">
        <NameFields value={nameValue} onChange={setNameValue} disabled={busy} />
        <Field label="Табельный номер (ID)" hint="Логин для входа: уникальный, без символа @.">
          <Input required value={symbol} onChange={(e) => setSymbol(e.target.value)} disabled={busy} placeholder="Например, 4519" className="code" />
        </Field>
        <PositionFields positions={positions} value={pos} onChange={setPos} canSetLevel={isOwner} disabled={busy} />
        {pos.level !== 'ADMIN' && <div className="fx-field">
          <span className="fx-label">Права</span>
          <Seg label="Права нового сотрудника" value={access} onChange={setAccess} options={[{ value: 'usual', label: 'Обычные рабочие' }, { value: 'position', label: 'Только по должности' }]} />
          <span className="fx-hint">{access === 'usual' ? 'Все программы, кроме управления и общих справочников. Уточнить можно в карточке.' : 'Только то, что даёт должность. Остальное откроете в карточке.'}</span>
        </div>}
        <Field label="Подразделение" hint="Выбранное в фильтре списка подставляется само; можно оставить пустым.">
          <DepartmentPicker value={dept} onChange={setDept} departments={departments} emptyLabel="Без подразделения" disabled={busy} ariaLabel="Подразделение сотрудника" />
        </Field>
        <Field label="Срок действия профиля" hint="После этой даты сотрудник не сможет войти. Пусто — бессрочно.">
          <Input type="date" value={validUntil} onChange={(e) => setValidUntil(e.target.value)} disabled={busy} />
        </Field>
      </form>
    </Dialog>
  );
}
