import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ALWAYS_CHECK_KEYS, DEFAULT_PORTAL_SETTINGS, INTERNAL_FOLDER_NAME, isInternalFolderName, validateSettings,
  type AlwaysCheckKey, type FolderTemplateItem, type LimitsMode, type PortalSettings, type SettingsError, type VerificationMode,
} from '@veza/core';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import SectionShell from '../../components/settings/SectionShell';
import { Seg, SettingRow } from '../../components/ui';
import { useToastStore } from '../../store/toastStore';

const ALWAYS_CHECK_LABELS: Record<AlwaysCheckKey, string> = {
  pressurization: 'Подпор воздуха', custom: 'Нестандартное исполнение',
  largeUnit: 'Крупная установка (выше порога расхода)', estimatedInput: 'Подбор по оценочным данным', autoWarn: 'Предупреждения автопроверки',
};

const cloneSettings = (s: PortalSettings): PortalSettings => JSON.parse(JSON.stringify(s)) as PortalSettings;

export default function DesignerPortalSettings() {
  const addToast = useToastStore((s) => s.addToast);
  const [saved, setSaved] = useState<PortalSettings>(() => cloneSettings(DEFAULT_PORTAL_SETTINGS));
  const [draft, setDraft] = useState<PortalSettings>(() => cloneSettings(DEFAULT_PORTAL_SETTINGS));
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [offlineMsg, setOfflineMsg] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [newFolder, setNewFolder] = useState('');
  const dirty = useMemo(() => JSON.stringify(draft) !== JSON.stringify(saved), [draft, saved]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/portal/settings', { credentials: 'include' });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; settings?: PortalSettings; code?: string; message?: string };
      if (res.status === 503 || data.code === 'PORTAL_OFFLINE') { setOfflineMsg(data.message || 'Нет связи с кабинетом проектировщика.'); return; }
      if (res.ok && data.ok && data.settings) { setSaved(cloneSettings(data.settings)); setDraft(cloneSettings(data.settings)); setOfflineMsg(null); setErrors({}); }
    } catch { setOfflineMsg('Нет связи с сервером.'); } finally { setLoading(false); }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const toErrMap = (list: readonly SettingsError[]) => Object.fromEntries(list.map((e) => [e.path, e.message]));

  const handleSave = async () => {
    const check = validateSettings(draft);
    if (!check.ok) { setErrors(toErrMap(((check as any).errors ?? []))); return; }
    setSaving(true); setErrors({});
    try {
      const res = await fetch('/api/portal/settings', { method: 'PUT', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(check.settings) });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; settings?: PortalSettings; errors?: SettingsError[]; message?: string };
      if (!res.ok || !data.ok || !data.settings) { setErrors(((data as any).errors ?? []) ? toErrMap(((data as any).errors ?? [])) : { '': data.message || 'Ошибка сохранения.' }); return; }
      setSaved(cloneSettings(data.settings)); setDraft(cloneSettings(data.settings));
      addToast('Настройки кабинета проектировщика сохранены', 'success');
    } finally { setSaving(false); }
  };

  const moveFolder = (from: number, to: number) => {
    if (to < 0 || to >= draft.files.folderTemplate.length) return;
    setDraft((prev) => {
      const list: FolderTemplateItem[] = [...prev.files.folderTemplate];
      const [it] = list.splice(from, 1);
      if (it) list.splice(to, 0, it);
      return { ...prev, files: { folderTemplate: list } };
    });
  };

  const readOnly = loading || saving || Boolean(offlineMsg);
  const numInput = 'w-28 px-2 py-1 text-xs rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-right tabular-nums';

  return (
    <SectionShell title="Кабинет проектировщика" desc="Политика проверки, лимиты, сроки SLA и шаблон папок. Уже отправленные заявки живут по своему снимку настроек.">
      {offlineMsg && <div className="mb-3 px-3 py-2 rounded border border-amber-300 bg-amber-50 text-xs text-amber-800">{offlineMsg}</div>}
      {errors[''] && <p className="text-xs text-[var(--flux-bad-text)] mb-2">{errors['']}</p>}

      <div className="fx-set-group">
        <h3 className="fx-group-title">Лимиты</h3>
        <SettingRow title="Режим ограничения" desc="На проектировщика или на организацию.">
          <Seg label="Режим ограничения" value={draft.limits.mode} onChange={(mode) => setDraft((p) => ({ ...p, limits: { ...p.limits, mode: mode as LimitsMode } }))}
            options={[{ value: 'designer', label: 'На проектировщика' }, { value: 'organization', label: 'На организацию' }]} />
        </SettingRow>
        <SettingRow title="Активных заявок на проектировщика" desc="От 1 до 50.">
          <input type="number" className={numInput} disabled={readOnly} value={draft.limits.designerActiveRequests} onChange={(e) => setDraft((p) => ({ ...p, limits: { ...p.limits, designerActiveRequests: Number(e.target.value) } }))} />
        </SettingRow>
        {errors['limits.designerActiveRequests'] && <p className="text-xs text-[var(--flux-bad-text)]">{errors['limits.designerActiveRequests']}</p>}
      </div>

      <div className="fx-set-group">
        <h3 className="fx-group-title">Политика проверки</h3>
        <SettingRow title="Режим проверки" desc="Полная или по риску.">
          <Seg label="Режим проверки" value={draft.verification.mode} onChange={(mode) => setDraft((p) => ({ ...p, verification: { ...p.verification, mode: mode as VerificationMode } }))}
            options={[{ value: 'full', label: 'Полная (full)' }, { value: 'risk', label: 'По риску (risk)' }]} />
        </SettingRow>
        <div className="py-2 space-y-1">
          {ALWAYS_CHECK_KEYS.map((key) => (
            <label key={key} className="flex items-center gap-2 text-xs">
              <input type="checkbox" disabled={readOnly} checked={draft.verification.alwaysCheck.includes(key)}
                onChange={() => setDraft((p) => ({ ...p, verification: { ...p.verification, alwaysCheck: p.verification.alwaysCheck.includes(key) ? p.verification.alwaysCheck.filter((k) => k !== key) : [...p.verification.alwaysCheck, key] } }))} />
              <span>{ALWAYS_CHECK_LABELS[key]}</span>
            </label>
          ))}
        </div>
      </div>

      <div className="fx-set-group">
        <h3 className="fx-group-title">Шаблон папки проекта</h3>
        <div className="space-y-1.5 py-2">
          {draft.files.folderTemplate.map((item, idx) => {
            const locked = isInternalFolderName(item.name);
            return (
              <div key={`${item.name}-${idx}`} className="flex items-center gap-2 px-2 py-1 rounded border border-slate-200 dark:border-slate-800 text-xs">
                <span className="flex-1 truncate">{item.name}</span>
                {locked && <span className="text-[11px] text-slate-500">обязательная внутренняя</span>}
                <button type="button" disabled={readOnly || idx === 0} onClick={() => moveFolder(idx, idx - 1)}><ArrowUp className="w-3.5 h-3.5" /></button>
                <button type="button" disabled={readOnly || idx === draft.files.folderTemplate.length - 1} onClick={() => moveFolder(idx, idx + 1)}><ArrowDown className="w-3.5 h-3.5" /></button>
                <button type="button" disabled={readOnly || locked} title={locked ? `Папку «${INTERNAL_FOLDER_NAME}» удалить нельзя` : 'Удалить'} onClick={() => setDraft((p) => ({ ...p, files: { folderTemplate: p.files.folderTemplate.filter((_, i) => i !== idx) } }))}><Trash2 className="w-3.5 h-3.5" /></button>
              </div>
            );
          })}
          <div className="flex gap-2 pt-1">
            <input value={newFolder} disabled={readOnly} onChange={(e) => setNewFolder(e.target.value)} placeholder="Новая папка…" className="flex-1 px-2 py-1 text-xs rounded border dark:bg-slate-900 dark:border-slate-700" />
            <button type="button" disabled={readOnly || !newFolder.trim()} onClick={() => { setDraft((p) => ({ ...p, files: { folderTemplate: [...p.files.folderTemplate, { name: newFolder.trim() }] } })); setNewFolder(''); }} className="inline-flex items-center gap-1 px-2.5 py-1 text-xs rounded border dark:border-slate-700"><Plus className="w-3.5 h-3.5" />Добавить</button>
          </div>
        </div>
      </div>

      <div className="flex items-center justify-between pt-4 border-t border-slate-200 dark:border-slate-800 text-xs">
        <span className="text-slate-500">Изменения применяются к новым заявкам; уже отправленные сохраняют свой снимок.</span>
        <div className="flex gap-2">
          <button type="button" disabled={!dirty || readOnly} onClick={() => { setDraft(cloneSettings(saved)); setErrors({}); }} className="px-3 py-1.5 rounded border dark:border-slate-700 disabled:opacity-40">Сбросить</button>
          <button type="button" disabled={!dirty || readOnly} onClick={() => void handleSave()} className="fx-btn fx-btn-primary fx-btn-sm font-medium disabled:opacity-40">{saving ? 'Сохранение…' : 'Сохранить'}</button>
        </div>
      </div>
    </SectionShell>
  );
}
