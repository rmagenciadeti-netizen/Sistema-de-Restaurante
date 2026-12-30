'use client';

import { useEffect, useLayoutEffect, useSyncExternalStore } from 'react';
import { api, ApiError, onAccessVersion, selectedUnit, selectUnit, userStorageKey } from './api';
import type { SettingsResponse, TenantSettings } from './settings';
import type { AccessSummary } from './types-access';
import type { BrandIdentity } from './settings-helpers';
import { brandIdentityOf } from './settings-helpers';

// What the shell (top bar, side menu, dashboard tiles) needs to know about the signed-in profile: licensed modules, permissions, permitted AI specialists, hidden menu entries, store hours.
// One shared store per browser session, so moving between screens never resets it and the menu is never rebuilt from "nothing" on every page:
//   1. the last known profile (localStorage, per user) is applied before the first paint;
//   2. the API answers are applied silently on top (stale-while-revalidate);
//   3. a transient failure keeps what was known instead of replacing it with an empty/reduced version.
// Until there is either a cached or a fresh profile, `ready` is false and the UI shows placeholders, never a partial or temporary menu.
export type ShellTenant = { name?: string; slug?: string; license?: { status: string; validUntil: string | null } | null } | null | undefined;
export type ShellProfile = {
  ready: boolean;
  tenant: ShellTenant;
  // Nome fantasia do PRÓPRIO estabelecimento (settings.company.tradeName) — o cabeçalho mostra "RM + nome fantasia";
  // legalName/document ficam só para nunca confundir razão social/CNPJ com nome fantasia (escopo mestre, Parte E).
  tradeName: string | null;
  legalName: string | null;
  document: string | null;
  // undefined = not known yet, null = unrestricted (company without a licence row), array = contracted modules.
  enabledModules: string[] | null | undefined;
  // null = not known yet; the API decides (licence AND permission).
  aiDomains: string[] | null;
  menuHidden: string[] | null;
  sidebarLayout: string | null;
  hours: TenantSettings['hours'] | null;
  // Global visual identity (settings.branding.identity): CROWN (default), CHEF (original chef hat), ROBOT or CUSTOM (own upload).
  brandIdentity: BrandIdentity | null;
  // Which uploaded picture the CUSTOM identity shows: the dedicated identity upload (CUSTOM_LOGO) or the store logo (LOGO).
  brandLogoKind: 'CUSTOM_LOGO' | 'LOGO' | null;
  // The user's permissions and units (group + individual exceptions). null = not known yet: screens wait for it instead of guessing. The API enforces them on every request.
  access: AccessSummary | null;
};
export const EMPTY_PROFILE: ShellProfile = { ready: false, tenant: undefined, tradeName: null, legalName: null, document: null, enabledModules: undefined, aiDomains: null, menuHidden: null, sidebarLayout: null, hours: null, brandIdentity: null, brandLogoKind: null, access: null };

type Persisted = Pick<ShellProfile, 'tenant' | 'tradeName' | 'legalName' | 'document' | 'enabledModules' | 'aiDomains' | 'menuHidden' | 'sidebarLayout' | 'hours' | 'brandIdentity' | 'brandLogoKind' | 'access'>;
const cleanText = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null);
const CACHE_PREFIX = 'rm_shell_profile:';

let state: ShellProfile = EMPTY_PROFILE;
let cacheKey: string | null = null;
let inflight: Promise<void> | null = null;
let loadedAt = 0;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach(listener => listener());
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export const subscribeShellProfile = subscribe;

function currentKey(): string | null {
  try {
    const user = JSON.parse(localStorage.getItem(userStorageKey) ?? 'null') as { id?: string } | null;
    return user?.id ? `${CACHE_PREFIX}${userStorageKey}:${user.id}` : null;
  } catch { return null; }
}

function set(patch: Partial<ShellProfile>) {
  state = { ...state, ...patch };
  if (cacheKey) {
    const { tenant, tradeName, legalName, document: doc, enabledModules, aiDomains, menuHidden, sidebarLayout, hours, brandIdentity, brandLogoKind, access } = state;
    const data: Persisted = { tenant, tradeName, legalName, document: doc, enabledModules, aiDomains, menuHidden, sidebarLayout, hours, brandIdentity, brandLogoKind, access };
    try { localStorage.setItem(cacheKey, JSON.stringify(data)); } catch { /* storage unavailable */ }
  }
  emit();
}

// Applies the last known profile of the signed-in user (synchronously, before paint). Another user/session starts from scratch.
export function hydrateShellProfile() {
  const key = currentKey();
  if (key === cacheKey && cacheKey !== null) return;
  cacheKey = key; state = EMPTY_PROFILE;
  if (key) {
    try {
      const raw = JSON.parse(localStorage.getItem(key) ?? 'null') as Partial<Persisted> | null;
      // A cache written before permissions existed is incomplete: wait for the fresh profile instead of showing a menu without them.
      if (raw && typeof raw === 'object') state = { ...EMPTY_PROFILE, ...raw, access: raw.access ?? null, ready: Boolean(raw.access) };
    } catch { /* ignore a corrupted cache */ }
  }
  emit();
}

export function resetShellProfile() {
  if (cacheKey) { try { localStorage.removeItem(cacheKey); } catch { /* ignore */ } }
  cacheKey = null; state = EMPTY_PROFILE; loadedAt = 0; emit();
}

// A 4xx answer is a definitive "no"; anything else (network, 5xx) is transient and must not change what is shown.
const definitive = (error: unknown) => error instanceof ApiError && error.status >= 400 && error.status < 500;
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
async function withRetry<T>(call: () => Promise<T>): Promise<{ ok: true; value: T } | { ok: false; definitive: boolean }> {
  for (let attempt = 0; attempt < 3; attempt++) {
    try { return { ok: true, value: await call() }; }
    catch (error) { if (definitive(error)) return { ok: false, definitive: true }; if (attempt < 2) await sleep(1200 * (attempt + 1)); }
  }
  return { ok: false, definitive: false };
}

async function load() {
  const [me, ai, settings] = await Promise.all([
    withRetry(() => api<{ user: { name?: string; role?: string; tenant?: ShellTenant; enabledModules?: string[] | null; unitId?: string | null; access?: AccessSummary | null } }>('/auth/me')),
    withRetry(() => api<{ available: { key: string }[] }>('/ai/domains')),
    withRetry(() => api<SettingsResponse>('/settings')),
  ]);
  const patch: Partial<ShellProfile> = {};
  if (me.ok) {
    if (me.value.user?.tenant) patch.tenant = me.value.user.tenant; patch.enabledModules = me.value.user?.enabledModules ?? null;
    if (me.value.user?.access) patch.access = me.value.user.access;
    forgetUnavailableUnit(me.value.user?.unitId, patch.access ?? state.access);
    refreshStoredUser(me.value.user);
  }
  else if (state.enabledModules === undefined) patch.enabledModules = null; // same as before: with no answer the menu is not restricted (the API enforces modules on every request)
  if (ai.ok) patch.aiDomains = ai.value.available.map(item => item.key);
  else if (ai.definitive) patch.aiDomains = [];
  if (settings.ok) { const s = settings.value.settings; const company = s.company; patch.menuHidden = s.menuLayout.hidden; patch.sidebarLayout = company?.sidebarLayout; patch.hours = s.hours; patch.tradeName = cleanText(company?.tradeName); patch.legalName = cleanText(company?.legalName); patch.document = cleanText(company?.document); patch.brandIdentity = brandIdentityOf(s.branding, settings.value.storeImages); patch.brandLogoKind = patch.brandIdentity === 'CUSTOM' ? (settings.value.storeImages?.CUSTOM_LOGO ? 'CUSTOM_LOGO' : 'LOGO') : null; }
  else if (state.menuHidden === null) patch.menuHidden = [];
  set({ ...patch, ready: true });
  if (me.ok || ai.ok || settings.ok) loadedAt = Date.now();
}

// The user stored at sign-in keeps the role, name and unit that screens read (storedUser); an administrator may have changed them since.
function refreshStoredUser(fresh: { name?: string; role?: string; unitId?: string | null } | undefined) {
  if (!fresh) return;
  try {
    const stored = JSON.parse(localStorage.getItem(userStorageKey) ?? 'null') as Record<string, unknown> | null;
    if (!stored || typeof stored !== 'object') return;
    const next = { ...stored, ...(fresh.name !== undefined ? { name: fresh.name } : {}), ...(fresh.role !== undefined ? { role: fresh.role } : {}), ...(fresh.unitId !== undefined ? { unitId: fresh.unitId } : {}) };
    if (JSON.stringify(next) !== JSON.stringify(stored)) localStorage.setItem(userStorageKey, JSON.stringify(next));
  } catch { /* storage unavailable or corrupted */ }
}

// The unit a roaming user picked is only valid while their group still operates in it; anything else goes back to the default unit.
function forgetUnavailableUnit(homeUnitId: string | null | undefined, access: AccessSummary | null) {
  const chosen = selectedUnit();
  if (chosen && (!access || homeUnitId || access.units.scope !== 'SELECTED_UNITS' || !access.units.unitIds.includes(chosen))) selectUnit(null);
}

// Always revalidates in the background; concurrent callers share one round of requests.
export function refreshShellProfile(): Promise<void> {
  if (!inflight) inflight = load().finally(() => { inflight = null; });
  return inflight;
}

// Moving between screens must not repeat the same three requests every time: the profile is re-checked at most once per minute (and when the tab becomes visible again).
// The API enforces licence and role on every call; this data only shapes the menu.
export function refreshShellProfileIfStale(maxAgeMs = 60_000): Promise<void> {
  if (!state.ready || Date.now() - loadedAt >= maxAgeMs) return refreshShellProfile();
  return Promise.resolve();
}

// An administrator changed the user's permissions: every answer carries the version, so the open session picks the change up on its next request (once per version at a time).
let announced = { version: 0, at: 0 };
onAccessVersion(version => {
  if (!state.access || version === state.access.version) return;
  const now = Date.now();
  if (announced.version === version && now - announced.at < 5_000) return;
  announced = { version, at: now };
  void refreshShellProfile();
});

export const getShellProfile = () => state;
export function patchShellHours(hours: TenantSettings['hours']) { set({ hours }); }
// Depois de salvar "Dados da empresa" (PUT /settings/company) o cabeçalho reflete o novo nome fantasia na hora, sem recarregar.
export function patchShellCompany(company: { tradeName?: string | null; legalName?: string | null; document?: string | null }) {
  const patch: Partial<ShellProfile> = {};
  if (company.tradeName !== undefined) patch.tradeName = cleanText(company.tradeName);
  if (company.legalName !== undefined) patch.legalName = cleanText(company.legalName);
  if (company.document !== undefined) patch.document = cleanText(company.document);
  set(patch);
}

export function useShellProfile(enabled = true): ShellProfile {
  const snapshot = useSyncExternalStore(subscribe, () => state, () => EMPTY_PROFILE);
  useLayoutEffect(() => { if (enabled) hydrateShellProfile(); }, [enabled]);
  useEffect(() => {
    if (!enabled) return undefined;
    void refreshShellProfileIfStale();
    const onVisible = () => { if (document.visibilityState === 'visible') void refreshShellProfileIfStale(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [enabled]);
  return snapshot;
}
