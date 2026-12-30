'use client';

import { useState } from 'react';
import { api, errorMessage } from './api';
import { holds, settingsPermission } from './access';
import { saveErrorMessage } from './settings-helpers';
import { useAccess } from './use-access';
import type { SettingsResponse, SettingsSectionName, TenantSettings } from './settings';
import { useAutoLoad } from './use-auto-load';
import { patchShellCompany, refreshShellProfile } from './shell-profile';

export type Notice = { text: string; kind: 'error' | 'success' };

// Loads GET /settings once and keeps a editable draft; sections are saved one at a time with PUT /settings/:section.
export function useSettings() {
  const [saved, setSaved] = useState<TenantSettings | null>(null);
  const [draft, setDraft] = useState<TenantSettings | null>(null);
  const [hasAdminPassword, setHasAdminPassword] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [saving, setSaving] = useState(false);

  async function reload() {
    try {
      const result = await api<SettingsResponse>('/settings');
      setSaved(result.settings); setDraft(result.settings); setHasAdminPassword(result.hasAdminPassword);
    } catch (e) { setNotice({ text: errorMessage(e, 'Erro ao carregar as configurações'), kind: 'error' }); }
  }
  useAutoLoad(reload);

  const access = useAccess();
  // Each section is saved with its own permission (PUT /settings/:section); a section the catalog does not classify is changed only by the full-access group.
  const canEdit = (section: SettingsSectionName) => { const permission = settingsPermission(section); return permission ? holds(access, permission) : Boolean(access?.fullAccess); };
  const isDirty = (section: SettingsSectionName) => Boolean(saved && draft && JSON.stringify(saved[section]) !== JSON.stringify(draft[section]));
  function patch<S extends SettingsSectionName>(section: S, change: Partial<TenantSettings[S]>) {
    setDraft(current => (current ? { ...current, [section]: { ...current[section], ...change } } : current));
  }
  async function save<S extends SettingsSectionName>(section: S, successText: string) {
    if (!draft) return false;
    setSaving(true); setNotice(null);
    try {
      const result = await api<{ section: S; value: TenantSettings[S] }>(`/settings/${section}`, { method: 'PUT', body: JSON.stringify(draft[section]) });
      setSaved(current => (current ? { ...current, [section]: result.value } : current));
      setDraft(current => (current ? { ...current, [section]: result.value } : current));
      // Nome fantasia alterado em "Dados da empresa": o cabeçalho (RM + nome fantasia) atualiza sem recarregar a página.
      if (section === 'company') patchShellCompany(result.value as { tradeName?: string | null; legalName?: string | null; document?: string | null });
      // Identidade visual alterada em "Logotipos e identidade": cabeçalho, menu e telas trocam a marca na hora.
      if (section === 'branding') void refreshShellProfile();
      setNotice({ text: successText, kind: 'success' });
      return true;
    } catch (e) { setNotice({ text: saveErrorMessage(e, 'Erro ao salvar'), kind: 'error' }); return false; } finally { setSaving(false); }
  }
  return { draft, saved, hasAdminPassword, setHasAdminPassword, canEdit, notice, setNotice, saving, isDirty, patch, save, reload };
}
