import React, { useEffect, useMemo, useState } from 'react';
import { dataService, type User } from '../../services/dataService';
import NameFields from '../NameFields';
import ConflictNotice from '../ui/ConflictNotice';
import DepartmentPicker from './DepartmentPicker';
import PositionFields from './PositionFields';
import PermissionRows from './PermissionRows';
import UserProjects, { type UserProjectsReply } from './UserProjects';
import CredentialsDialog, { type Credentials } from './CredentialsDialog';
import { cardChanges, cardDifference, cardForm, rebaseCard, toDateInput, type CardForm } from '../../lib/employeeCard';
import { employeeState } from '../../lib/employeeState';
import type { FieldChange } from '../../lib/recordChanges';
import type { Role } from '../../lib/roles';
import type { DepartmentRow } from '../../services/departmentService';
import { departmentLabel } from '../../../shared/departments';
import { mergePositionPermissions } from '../../../shared/positions';
import { useModalStore } from '../../store/modalStore';
import { Btn, Dialog, Field, Input, Status, Tabs } from '../ui';

const { openConfirm } = useModalStore.getState();

const presetDate = (days: number): string => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return toDateInput(d);
};

interface Props {
  user: User;
  /** Должности справочника без уровней доступа */
  positions: Role[];
  departments: DepartmentRow[];
  isOwner: boolean;
  mayManage: boolean;
  /** С какой вкладки открыть */
  initialTab?: CardTab;
  onClose: () => void;
  /** Сохранено или удалено: список перечитывается снаружи */
  onChanged: () => void | Promise<void>;
  addToast: (message: string, type?: any) => void;
}

export type CardTab = 'profile' | 'rights' | 'projects';

/**
 * Карточка сотрудника: профиль, права, проекты.
 *
 * Вход (пароль, отключение, увольнение) меняется сразу, отдельными кнопками
 * сверху; остальное — черновик до «Сохранить». Уходят только изменённые поля и
 * версия, которую видел администратор: если карточку за это время поменял
 * коллега, показывается, что именно, а своя правка остаётся в форме.
 */
export default function UserAccessDialog({ user, positions, departments, isOwner, mayManage, initialTab = 'profile', onClose, onChanged, addToast }: Props) {
  /** Профиль, каким его последний раз отдал сервер; от него считается правка */
  const [live, setLive] = useState<User>(user);
  const [form, setForm] = useState<CardForm>(() => cardForm(user));
  const [tab, setTab] = useState<CardTab>(initialTab);
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState<{ message: string; changes: FieldChange[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [issued, setIssued] = useState<Credentials | null>(null);
  const [projects, setProjects] = useState<UserProjectsReply | null>(null);
  const [projectsError, setProjectsError] = useState('');
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const legacy = !!live.legacyBootstrap;
  const set = (patch: Partial<CardForm>) => setForm((prev) => ({ ...prev, ...patch }));

  // Что уже дают выбранные должности: пересчитывается, пока их меняют в карточке
  const positionPerms = useMemo(() => {
    const raw = (code: string) => positions.find((p) => p.code === code)?.permissions;
    return mergePositionPermissions(raw(form.primary), form.extras.map(raw)) as any;
  }, [positions, form.primary, form.extras]);

  useEffect(() => {
    if (tab !== 'projects' || projects) return;
    let alive = true;
    dataService.getUserProjects(live.id)
      .then((reply) => { if (alive) { setProjects(reply); setProjectsError(''); } })
      .catch((err: any) => { if (alive) setProjectsError(err.message || 'Не удалось загрузить проекты'); });
    return () => { alive = false; };
  }, [tab, projects, live.id]);

  const base = useMemo(() => cardForm(live), [live]);
  const changes = cardChanges(base, form);
  const projectDiff = (projects?.projects || []).filter((p) => !p.open && picked[p.id] !== undefined && picked[p.id] !== p.member);
  const dirty = Object.keys(changes).length > 0 || projectDiff.length > 0 || !!password;

  /** Свежий профиль с сервера: нетронутые поля обновляются, своя правка остаётся */
  const accept = (fresh: Partial<User>) => {
    const next = { ...live, ...fresh } as User;
    setForm((prev) => rebaseCard(base, prev, cardForm(next)));
    setLive(next);
  };

  const refuse = (err: any, fallback: string) => {
    const current = err?.body?.code === 'VERSION_CONFLICT' ? err.body.current : null;
    if (current) {
      const next = { ...live, ...current } as User;
      setConflict({
        message: `${err.message} Ваши изменения остались в карточке. Проверьте и нажмите «Сохранить» ещё раз.`,
        changes: cardDifference(live, next, {
          position: (code) => positions.find((p) => p.code === code)?.name || code,
          department: (id) => departmentLabel(departments, id),
        }),
      });
      setError('');
      accept(current);
      void onChanged();
    } else {
      setConflict(null);
      setError(err?.message || fallback);
    }
  };

  /** Действие над входом: выполняется сразу, черновик карточки не трогает */
  const act = async (work: () => Promise<void>, fallback: string) => {
    setBusy(true); setError(''); setConflict(null);
    try { await work(); await onChanged(); } catch (err: any) { refuse(err, fallback); } finally { setBusy(false); }
  };

  const resetPassword = async () => {
    if (!await openConfirm(`Выдать «${live.name}» новый временный пароль?`, 'Прежний пароль перестанет действовать, и сотрудник выйдет из программы на всех компьютерах.', { confirmLabel: 'Выдать пароль' })) return;
    await act(async () => {
      const res = await dataService.resetUserPassword(live.id, live.version);
      accept(res.user);
      setIssued({ userId: live.id, name: live.name, symbol: res.user.symbol, password: res.temporaryPassword, until: res.tempPasswordUntil });
    }, 'Не удалось выдать пароль');
  };

  const setStatus = async (status: 'active' | 'disabled' | 'dismissed') => {
    if (status === 'disabled' && !await openConfirm(`Отключить вход для «${live.name}»?`, 'Сотрудник сразу выйдет из программы. Включить вход можно в любой момент.', { confirmLabel: 'Отключить' })) return;
    if (status === 'dismissed' && !await openConfirm(`Уволить «${live.name}»?`, 'Вход закроется сразу. Документы, переписка и имя в истории останутся, а сам сотрудник уйдёт из общего списка в отбор «Уволены».', { confirmLabel: 'Уволить', tone: 'danger' })) return;
    await act(async () => {
      const res = await dataService.setUserStatus(live.id, status, live.version);
      accept(res.user);
      addToast(status === 'active' ? 'Вход открыт' : status === 'disabled' ? 'Вход отключён' : 'Сотрудник уволен, его записи сохранены', 'success');
    }, 'Не удалось изменить состояние');
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError(''); setConflict(null);
    const stop = (message: string) => { setTab('profile'); setError(message); };
    if (!form.lastName.trim() && !form.firstName.trim()) return stop('Укажите фамилию и имя сотрудника');
    if (!form.symbol.trim()) return stop('Укажите табельный номер (логин)');
    if ('positionCode' in changes && !form.primary) return stop('Выберите основную должность');
    if (legacy && (!isOwner || form.symbol.trim().toLowerCase() === live.symbol.trim().toLowerCase() || password.trim().length < 8)) {
      return stop('Перенос начального профиля требует нового логина и нового пароля длиной не менее 8 символов.');
    }
    if (!dirty) { onClose(); return; }
    setBusy(true);
    let profileSaved = false;
    try {
      if (Object.keys(changes).length || password) {
        const res = await dataService.saveEmployee(live.id, { ...changes, ...(legacy && password.trim() ? { password: password.trim() } : {}) }, live.version);
        profileSaved = true;
        if (res.user) { const next = { ...live, ...res.user } as User; setLive(next); setForm(cardForm(next)); }
        setPassword('');
      }
      if (projectDiff.length) {
        await dataService.saveUserProjects(live.id, {
          add: projectDiff.filter((p) => picked[p.id]).map((p) => p.id),
          remove: projectDiff.filter((p) => !picked[p.id]).map((p) => p.id),
        });
      }
      addToast('Карточка сотрудника сохранена', 'success');
      onClose();
      await onChanged();
    } catch (err: any) {
      if (profileSaved) {
        // Профиль уже записан: говорим это прямо, а список проектов перечитываем
        setTab('projects'); setProjects(null);
        setError(`Профиль сохранён, а доступ к проектам нет. ${err?.message || ''}`.trim());
        void onChanged();
      } else {
        if (projectDiff.length && !Object.keys(changes).length) setProjects(null);
        refuse(err, 'Не удалось сохранить изменения');
      }
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!await openConfirm(`Удалить профиль «${live.name}»?`, 'Удаляют только профиль, заведённый по ошибке. Действие необратимо.', { confirmLabel: 'Удалить профиль', tone: 'danger' })) return;
    setBusy(true); setError(''); setConflict(null);
    try {
      await dataService.deleteUser(live.id);
      addToast('Профиль удалён', 'success');
      onClose();
      await onChanged();
    } catch (err: any) {
      setError(err.message || 'Не удалось удалить профиль');
    } finally {
      setBusy(false);
    }
  };

  const close = async () => {
    if (dirty && !await openConfirm('Закрыть карточку без сохранения?', 'Внесённые изменения пропадут.', { confirmLabel: 'Закрыть', tone: 'danger' })) return;
    onClose();
  };

  const state = employeeState(live);
  const closed = live.isActive === false;

  return (
    <Dialog title="Управление доступом" width="max-w-2xl" onClose={() => { void close(); }} busy={busy}
      footer={<>
        {!live.lastLoginAt && !legacy && <Btn size="lg" tone="danger" disabled={busy} onClick={remove} className="mr-auto" title="Для профиля, заведённого по ошибке">Удалить профиль</Btn>}
        <Btn size="lg" disabled={busy} onClick={() => { void close(); }}>Отмена</Btn>
        <Btn size="lg" tone="primary" type="submit" form="user-edit-form" disabled={busy}>{busy ? 'Сохранение…' : 'Сохранить'}</Btn>
      </>}>
      <div className="flex flex-wrap items-center gap-2 mb-3" data-employee-state={state.kind}>
        <span className="mr-auto min-w-0">
          <span className="text-slate-900 dark:text-white">{live.name}</span> <span className="code text-slate-400">{live.symbol}</span>
          <span className="block mt-0.5"><Status tone={state.tone}>{state.label}</Status></span>
        </span>
        {!legacy && <>
          <Btn size="sm" disabled={busy || closed} onClick={resetPassword} title={closed ? 'Сначала откройте вход' : undefined}>Сбросить пароль</Btn>
          {closed
            ? <Btn size="sm" disabled={busy} onClick={() => setStatus('active')}>{live.dismissedAt ? 'Вернуть на работу' : 'Включить'}</Btn>
            : <Btn size="sm" disabled={busy} onClick={() => setStatus('disabled')}>Отключить</Btn>}
          {!live.dismissedAt && <Btn size="sm" tone="danger" disabled={busy} onClick={() => setStatus('dismissed')}>Уволить</Btn>}
        </>}
      </div>
      {isOwner && legacy && <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 mb-3 text-sm text-amber-950 dark:border-amber-700 dark:bg-amber-950/30 dark:text-amber-100">
        Перенос начального профиля: задайте личный логин и новый пароль (не менее 8 символов). Профиль сохранит прежний ID, файлы и историю; все прежние входы будут отозваны.
      </div>}
      {conflict && <ConflictNotice message={conflict.message} changes={conflict.changes} className="mb-3" />}
      {error && <p className="fx-error mb-3" role="alert">{error}</p>}
      <Tabs label="Карточка сотрудника" value={tab} onChange={setTab} tabs={[{ value: 'profile', label: 'Профиль' }, { value: 'rights', label: 'Права' }, { value: 'projects', label: 'Проекты' }]} />
      {/* Высота общая для вкладок: переключение не двигает окно и кнопки */}
      <form id="user-edit-form" onSubmit={save} noValidate className="min-h-[28rem] pt-3">
        {tab === 'profile' && <div className="space-y-3">
          <NameFields value={form} onChange={({ lastName, firstName, middleName, gender, birthDate }) => set({ lastName, firstName, middleName, gender, birthDate })} disabled={busy} />
          <Field label="Табельный номер (логин)" hint={legacy ? 'Укажите новый личный логин, отличный от прежнего.' : 'Логин для входа: уникальный, без символа @.'}>
            <Input value={form.symbol} onChange={(e) => set({ symbol: e.target.value })} disabled={busy} className="code" />
          </Field>
          {legacy && <Field label="Новый пароль (обязательно)">
            <Input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} disabled={busy} placeholder="Не менее 8 символов" />
          </Field>}
          <PositionFields positions={positions} value={form} onChange={({ primary, extras, level }) => set({ primary, extras, level })} canSetLevel={isOwner} disabled={busy} />
          <Field label="Подразделение" hint={mayManage ? undefined : 'Переводит администратор с правом управления сотрудниками.'}>
            <DepartmentPicker value={form.dept} onChange={(dept) => set({ dept })} departments={departments} emptyLabel="Без подразделения" disabled={busy || !mayManage} ariaLabel="Подразделение сотрудника" />
          </Field>
          <Field label="Доступ действует до">
            <Input type="date" value={form.validUntil} onChange={(e) => set({ validUntil: e.target.value })} disabled={busy} />
            <span className="flex flex-wrap gap-1 mt-1.5">
              <Btn size="sm" disabled={busy} onClick={() => set({ validUntil: presetDate(30) })}>+30 дней</Btn>
              <Btn size="sm" disabled={busy} onClick={() => set({ validUntil: presetDate(90) })}>+90 дней</Btn>
              <Btn size="sm" disabled={busy} onClick={() => set({ validUntil: presetDate(365) })}>+1 год</Btn>
              <Btn size="sm" disabled={busy} onClick={() => set({ validUntil: '' })}>Бессрочно</Btn>
            </span>
          </Field>
        </div>}
        {tab === 'rights' && <PermissionRows level={form.level} isOwner={isOwner} perms={form.perms} positionPerms={positionPerms} disabled={busy}
          setPerms={(update) => setForm((prev) => ({ ...prev, perms: update(prev.perms) }))} />}
        {tab === 'projects' && <UserProjects reply={projects} error={projectsError} picked={picked} allAccess={form.level === 'ADMIN'} disabled={busy}
          onPick={(id, on) => setPicked((prev) => ({ ...prev, [id]: on }))} />}
      </form>
      {issued && <CredentialsDialog title="Новый временный пароль" credentials={issued} onClose={() => setIssued(null)} />}
    </Dialog>
  );
}
