'use client';

import Link from './nav-link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { api, isAdminApp, logout, selectedUnit, unitStorageKey, userStorageKey, type ListResponse, type Unit } from '../lib/api';
import { alwaysVisibleHrefs, flows, hrefAllowed, hrefVisible, menuGroups, moduleIcon, moduleLabel, pathOf, topTabs, type MenuGroup } from '../lib/menu-catalog';
import { BrandMark } from './brand-mark';
import { useBrand } from '../lib/use-brand';
import { headerBrand } from '../lib/tenant-display';
import { NotificationBell } from './notification-bell';
import { AlertCenter } from './alert-center';
import { GuideHelp } from './guide-help';
import { UnitSwitcher } from './access/unit-switcher';
import { isStoreOpen } from '../lib/settings';
import { canOpen, holds, roams } from '../lib/access';
import { MASTER_ACCESS } from '../lib/use-access';
import { groupHasActiveRoute, isGroupExpanded, parseOpenGroups, sidebarGroupsKey, toggleOpenGroup } from '../lib/sidebar-groups';
import { patchShellHours, resetShellProfile, useShellProfile } from '../lib/shell-profile';
import type { AccessSummary } from '../lib/types-access';

export { flows, moduleIcon, moduleLabel };

type Me = { id?: string; name?: string; role?: string; unitId?: string | null; enabledModules?: string[] | null; tenant?: { name?: string; slug?: string; license?: { status: string; validUntil: string | null } | null } | null };
// Paths that appear in the menu both with and without a query string (e.g. /reports, /history) highlight only the matching entry.
const groupsWithQuery = new Set(menuGroups.flatMap(group => group.items).filter(item => item.href.includes('?')).map(item => pathOf(item.href)));

function Chevron({ open }: { open: boolean }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" className={`h-4 w-4 transition ${open ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" strokeWidth="2"><path d="m6 9 6 6 6-6" /></svg>;
}
const MenuIcon = () => <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2"><path d="M4 6h16M4 12h16M4 18h16" /></svg>;
// Open sidebar groups are remembered per user so each session keeps the same sections expanded.
const sidebarGroupsKey = (userId?: string) => `rm_sidebar_open_groups:${userId || 'anon'}`;

function licenseNote(license?: { status: string; validUntil: string | null } | null) {
  if (!license) return null;
  if (license.status !== 'ACTIVE') return { text: 'Licença inativa', tone: 'text-red-300' };
  if (!license.validUntil) return { text: 'Licença ativa', tone: 'text-emerald-300' };
  const date = new Date(license.validUntil);
  const days = Math.ceil((date.getTime() - Date.now()) / 86_400_000);
  return { text: `Licença expira em ${date.toLocaleDateString('pt-BR')}`, tone: days <= 15 ? 'text-amber-300' : 'text-emerald-300' };
}

// Nome e endereço da unidade exibidos no cabeçalho (como nas referências visuais), silencioso quando o perfil não lista unidades.
function HeaderUnitMeta() {
  const [unit, setUnit] = useState<Unit | null>(null);
  useEffect(() => {
    let alive = true;
    api<ListResponse<Unit>>('/units').then(result => {
      if (!alive) return;
      const chosen = selectedUnit();
      const list = result.items ?? [];
      setUnit(list.find(item => item.id === chosen) ?? list[0] ?? null);
    }).catch(() => undefined);
    return () => { alive = false; };
  }, []);
  if (!unit) return null;
  return (
    <div className="hidden min-w-0 xl:block" data-testid="header-unit">
      <p className="max-w-44 truncate text-[13px] font-semibold text-white">{unit.name}</p>
      {unit.address && <p className="max-w-56 truncate text-[10px] text-brand-300/80">📍 {unit.address}</p>}
    </div>
  );
}

export function AppShell({ title, children }: { title: string; children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [user, setUser] = useState<Me | null>(null);
  const masterMode = isAdminApp;
  // Shared, cached profile (licensed modules, permitted AI specialists, hidden menu entries, store hours): the menu is built once from the last known data and refined silently, never rebuilt from an empty state.
  const profile = useShellProfile(!masterMode && user !== null && user.role !== 'MASTER_ADMIN');
  const brandVisual = useBrand();
  const master = masterMode || user?.role === 'MASTER_ADMIN';
  const menuReady = master || profile.ready;
  const aiDomains = profile.aiDomains;
  // The Master user works outside the restaurant permission groups.
  const access: AccessSummary | null = profile.access ?? (master ? MASTER_ACCESS : null);
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  // null = user never chose; then only the active group starts open. Any toggle is saved per user and respected as-is.
  const [openGroups, setOpenGroups] = useState<string[] | null>(() => isAdminApp ? [] : null);
  useEffect(() => {
    if (isAdminApp || !user?.id) return;
    try { setOpenGroups(parseOpenGroups(localStorage.getItem(sidebarGroupsKey(user.id)))); }
    catch { setOpenGroups(null); }
  }, [user?.id]);
  const [query, setQuery] = useState('');
  const [statusError, setStatusError] = useState('');
  const [search, setSearch] = useState('');

  useEffect(() => { setSearch(window.location.search); }, [pathname]);

  useLayoutEffect(() => {
    let stored: Me = {};
    try { stored = JSON.parse(localStorage.getItem(userStorageKey) ?? '{}'); } catch { /* keep empty */ }
    if (isAdminApp && stored.role && stored.role !== 'MASTER_ADMIN') { router.replace('/login'); return; }
    setUser(stored);
    // The session lives in an HttpOnly cookie: the API is the only authority on whether it is still valid (401 -> /login).
    void api<Me>('/auth/me').then(me => {
      if (!me?.id) return;
      setUser(me);
      try { localStorage.setItem(userStorageKey, JSON.stringify(me)); } catch { /* storage unavailable */ }
    }).catch(() => undefined);
  }, [router]);

  useLayoutEffect(() => { if (profile.sidebarLayout === 'COMPACT') setCollapsed(true); }, [profile.sidebarLayout]);
  const hidden = useMemo(() => new Set(profile.menuHidden ?? []), [profile.menuHidden]);
  const groups = useMemo<MenuGroup[]>(() => menuGroups.map(group => ({
    ...group,
    items: group.items.filter(item => (masterMode ? item.masterOnly || item.href === '/dashboard' : !item.masterOnly) && (masterMode || alwaysVisibleHrefs.includes(item.href) || !hidden.has(item.href)) && (masterMode || hrefVisible(item.href, { enabledModules: profile.enabledModules, access, aiDomains }))),
  })).filter(group => group.items.length > 0), [masterMode, hidden, profile.enabledModules, access, aiDomains]);

  const needle = query.trim().toLowerCase();
  const visibleGroups = useMemo(() => needle ? groups.map(group => ({ ...group, items: group.items.filter(item => item.label.toLowerCase().includes(needle)) })).filter(group => group.items.length > 0) : groups, [groups, needle]);
  const activeGroup = groups.find(group => group.items.some(item => pathOf(item.href) === pathname))?.title;
  const expanded = (title: string) => isGroupExpanded({ title, activeGroup, openGroups, searchActive: Boolean(needle) });
  const toggleGroup = (title: string) => setOpenGroups(current => {
    const next = toggleOpenGroup(current, title, activeGroup);
    if (!isAdminApp && user?.id) {
      try { localStorage.setItem(sidebarGroupsKey(user.id), JSON.stringify(next)); } catch { /* storage unavailable */ }
    }
    return next;
  });

  function signOut() {
    resetShellProfile();
    void logout();
  }

  const open = profile.hours ? isStoreOpen(profile.hours) : null;
  const canToggleStore = holds(access, 'settings.company:configure');
  async function toggleStore() {
    if (!profile.hours || !canToggleStore) return;
    setStatusError('');
    const mode = open ? 'CLOSED' : 'OPEN';
    try {
      await api(`/settings/hours`, { method: 'PUT', body: JSON.stringify({ ...profile.hours, mode }) });
      patchShellHours({ ...profile.hours, mode });
    } catch { setStatusError('Não foi possível alterar o status da loja'); }
  }

  const related = masterMode ? [] : flows.filter(flow => flow.hrefs.includes(pathname)).map(flow => ({ ...flow, hrefs: flow.hrefs.filter(href => href === pathname || canOpen(access, href)) })).filter(flow => flow.hrefs.length > 1);
  const initials = user?.name?.trim().split(/\s+/).slice(0, 2).map(part => part[0]).join('').toUpperCase() || 'RM';
  // Cabeçalho: "RM + nome fantasia" do próprio estabelecimento (nunca CNPJ/razão social) — ver lib/tenant-display.ts.
  const brand = headerBrand({ master: masterMode, tradeName: profile.tradeName, tenantName: profile.tenant?.name, legalName: profile.legalName });
  const license = licenseNote(profile.tenant?.license);

  return (
    <div className="rm-canvas min-h-screen print:bg-white print:text-black">
      <header className="sticky top-0 z-40 flex min-h-16 items-center gap-2 border-b border-brand-500/50 rm-chrome px-3 text-white shadow-[0_4px_24px_rgb(var(--b-500)/0.15)] sm:gap-3 sm:px-4 print:hidden">
        <button type="button" className="grid h-10 w-10 shrink-0 place-items-center rounded-lg border border-white/15 text-brand-300 hover:bg-white/10 md:hidden" onClick={() => { setCollapsed(false); setMobileOpen(value => !value); }} aria-label={mobileOpen ? 'Fechar menu' : 'Abrir menu'} aria-expanded={mobileOpen}><MenuIcon /></button>
        <button type="button" className="hidden h-10 w-10 shrink-0 place-items-center rounded-lg border border-white/15 text-brand-300 hover:bg-white/10 md:grid" onClick={() => setCollapsed(value => !value)} aria-label={collapsed ? 'Expandir menu' : 'Recolher menu'} aria-expanded={!collapsed}><MenuIcon /></button>
        <Link href="/dashboard" className="flex min-w-0 shrink-0 items-center gap-2.5 font-semibold" title={brand}>
          <BrandMark identity={brandVisual.identity} customUrl={brandVisual.customUrl} variant="mark" className="h-10 w-11 shrink-0" alt="Marca do estabelecimento" />
          <span className="hidden max-w-36 truncate text-sm min-[420px]:inline sm:max-w-56 lg:max-w-64" data-testid="header-brand">{brand}</span>
        </Link>
        {!masterMode && <HeaderUnitMeta />}
        {!masterMode && <nav aria-label="Acesso rápido" className="hidden min-w-0 flex-1 items-center gap-1 overflow-x-auto sm:flex">
          {!menuReady && [0, 1, 2].map(index => <span key={index} aria-hidden="true" className="rm-skeleton h-11 w-16 shrink-0 sm:w-20" />)}
          {menuReady && topTabs.filter(item => hrefVisible(item.href, { enabledModules: profile.enabledModules, access, aiDomains })).map(item => <Link key={item.href} href={item.href} aria-current={pathname === item.href ? 'page' : undefined} className={`flex shrink-0 flex-col items-center gap-0.5 rounded-lg border px-3 py-1.5 text-[11px] font-semibold leading-tight transition sm:px-4 ${pathname === item.href ? 'rm-nav-active border-brand-400 text-brand-300' : 'border-transparent text-neutral-200 hover:border-brand-500/40 hover:bg-white/10'}`}>
            <span aria-hidden="true" className="text-lg leading-none">{item.icon}</span>{item.label}
            <span className={`h-0.5 w-6 rounded-full ${pathname === item.href ? 'bg-brand-400' : 'bg-transparent'}`} />
          </Link>)}
        </nav>}
        {masterMode && <p className="min-w-0 flex-1 truncate text-xs uppercase tracking-[0.22em] text-brand-300">Central de administração</p>}
        <div className="ml-auto flex shrink-0 items-center gap-2">
          {!masterMode && roams(access, user?.unitId) && <UnitSwitcher unitIds={access!.units.unitIds} />}
          {!masterMode && open === null && <span aria-hidden="true" className="rm-skeleton hidden h-8 w-24 rounded-full sm:block" />}
          {!masterMode && open !== null && <button type="button" onClick={() => void toggleStore()} disabled={!canToggleStore} title={canToggleStore ? 'Alternar loja aberta/fechada' : 'Seu perfil não pode alterar o status da loja'} className={`hidden items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-semibold sm:flex ${open ? 'border-emerald-400/40 bg-emerald-500/10 text-emerald-300' : 'border-red-400/40 bg-red-500/10 text-red-300'} ${canToggleStore ? 'hover:brightness-125' : 'cursor-default'}`}>
            <span className={`rm-pulse h-2 w-2 rounded-full ${open ? 'bg-emerald-400 text-emerald-400' : 'bg-red-400 text-red-400'}`} />{open ? 'Aberto' : 'Fechado'}
          </button>}
          {!masterMode && <Link href="/cash" className="hidden rounded-lg border border-white/15 px-3 py-2 text-xs font-medium text-neutral-100 hover:bg-white/10 md:block">💳 Caixa</Link>}
          {!masterMode && <GuideHelp />}
          {!masterMode && <NotificationBell />}
          <div className="relative">
            <button type="button" onClick={() => setProfileOpen(value => !value)} aria-expanded={profileOpen} aria-haspopup="menu" className="flex items-center gap-2 rounded-full border border-white/15 py-1 pl-1 pr-3 text-xs font-semibold hover:bg-white/10">
              <span className="grid h-8 w-8 place-items-center rounded-full bg-brand-500 text-xs font-bold text-neutral-950">{initials}</span>
              <span className="hidden max-w-28 truncate sm:block">{user?.name ?? 'Perfil'}</span>
            </button>
            {profileOpen && <div role="menu" className="absolute right-0 mt-2 w-60 overflow-hidden rounded-xl border rm-chrome-menu text-sm text-neutral-100 shadow-2xl">
              <div className="border-b border-white/10 px-4 py-3"><p className="truncate font-semibold">{user?.name ?? 'Usuário'}</p><p className="mt-0.5 text-[10px] uppercase tracking-wider text-neutral-400">{profile.access?.group?.name ?? user?.role ?? ''}</p></div>
              <Link role="menuitem" href="/settings?tab=appearance" onClick={() => setProfileOpen(false)} className="block px-4 py-2.5 hover:bg-white/10">🎨 Aparência e personalização</Link>
              <Link role="menuitem" href="/change-password" onClick={() => setProfileOpen(false)} className="block px-4 py-2.5 hover:bg-white/10">Alterar senha</Link>
              {!masterMode && <Link role="menuitem" href="/downloads" onClick={() => setProfileOpen(false)} className="block px-4 py-2.5 hover:bg-white/10">Downloads e ajuda</Link>}
              <button role="menuitem" type="button" onClick={signOut} className="block w-full px-4 py-2.5 text-left text-red-300 hover:bg-white/10">Sair da conta</button>
            </div>}
          </div>
        </div>
      </header>
      {mobileOpen && <button type="button" aria-label="Fechar menu" onClick={() => setMobileOpen(false)} className="fixed inset-0 top-16 z-30 bg-black/60 md:hidden" />}
      <div className="flex flex-col md:flex-row">
        <aside className={`${mobileOpen ? 'block' : 'hidden'} print:hidden fixed bottom-0 left-0 top-16 z-40 w-[min(320px,88vw)] shrink-0 overflow-y-auto border-r border-brand-500/30 rm-chrome p-3 text-neutral-200 shadow-2xl md:sticky md:top-16 md:z-auto md:block md:h-[calc(100vh-4rem)] md:w-[268px] md:shadow-none ${collapsed ? 'md:w-[72px] md:px-2' : ''}`}>
          {!collapsed && <label className="sr-only" htmlFor="menu-search">Buscar no menu</label>}
          {!collapsed && <input id="menu-search" type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Buscar no menu…" className="mb-3 w-full rounded-lg border border-white/10 bg-black/20 px-3 py-2 text-xs text-white outline-none placeholder:text-neutral-500 focus:border-brand-500" />}
          <nav aria-label="Menu principal" className="space-y-1">
            {!menuReady && <div role="status" aria-label="Carregando menu" className="space-y-2 px-1 py-1">{[0, 1, 2, 3, 4, 5, 6, 7].map(index => <span key={index} className="rm-skeleton block h-9" style={{ opacity: 1 - index * 0.1 }} />)}</div>}
            {menuReady && visibleGroups.map(group => {
              const single = group.items.length === 1 && group.title === 'Início';
              const isOpen = expanded(group.title) || collapsed;
              const hasActive = groupHasActiveRoute(group.items, pathname ?? '', pathOf);
              return <section key={group.title}>
                {single
                  ? <Link href={group.items[0].href} onClick={() => setMobileOpen(false)} title={collapsed ? group.items[0].label : undefined} aria-current={pathname === group.items[0].href ? 'page' : undefined} className={`flex items-center gap-3 rounded-lg px-3 py-2.5 text-[13px] font-semibold transition ${collapsed ? 'md:justify-center md:px-2' : ''} ${pathname === group.items[0].href ? 'rm-nav-active font-bold text-brand-300' : 'text-neutral-100 hover:bg-white/[0.07]'}`}><span aria-hidden="true" className="w-5 text-center text-base">{group.icon}</span>{!collapsed && <span>{group.items[0].label}</span>}</Link>
                  : <>
                    {!collapsed && <button type="button" onClick={() => toggleGroup(group.title)} aria-expanded={isOpen} aria-current={hasActive ? 'true' : undefined} className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-[13px] font-semibold transition hover:bg-white/[0.07] ${hasActive ? 'bg-white/[0.06] text-brand-200' : 'text-neutral-100'}`}><span aria-hidden="true" className="w-5 text-center text-base">{group.icon}</span><span className="min-w-0 flex-1 truncate">{group.title}</span>{hasActive && <span aria-label="Contém a página atual" title="Contém a página atual" className="h-1.5 w-1.5 shrink-0 rounded-full bg-brand-300" />}<Chevron open={isOpen} /></button>}
                    {isOpen && <div className={`${collapsed ? '' : 'ml-4 border-l border-white/10 pl-2'} space-y-0.5 pb-1`}>
                      {group.items.map(link => {
                        const current = pathOf(link.href) === pathname && (!link.href.includes('?') ? !search || !groupsWithQuery.has(pathOf(link.href)) : search === link.href.slice(link.href.indexOf('?')));
                        return <Link key={link.href} href={link.href} title={collapsed ? link.label : undefined} aria-label={collapsed ? link.label : undefined} onClick={() => setMobileOpen(false)} aria-current={current ? 'page' : undefined} className={`flex items-center gap-2.5 rounded-lg px-3 py-2 text-[13px] transition ${collapsed ? 'md:justify-center md:px-2' : ''} ${current ? 'rm-nav-active font-semibold text-brand-300' : 'text-neutral-300 hover:bg-white/[0.07] hover:text-white'}`}><span aria-hidden="true" className="w-5 shrink-0 text-center text-sm">{link.icon}</span>{!collapsed && <span className="min-w-0 flex-1">{link.label}</span>}</Link>;
                      })}
                    </div>}
                  </>}
              </section>;
            })}
            {menuReady && visibleGroups.length === 0 && <p className="px-3 py-4 text-xs text-neutral-500">Nenhum item encontrado.</p>}
          </nav>
          {!collapsed && <div className="mt-6 rounded-xl border border-brand-500/40 rm-chrome-card p-4 text-center">
            <BrandMark identity={brandVisual.identity} customUrl={brandVisual.customUrl} variant="full" className="mx-auto h-16 w-20 text-white" alt="Marca do estabelecimento" />
            <p className="mt-1 text-[10px] uppercase tracking-[0.22em] text-neutral-500">Tecnologia que impulsiona seu negócio</p>
            {license && <p className={`mt-3 text-xs ${license.tone}`}>{license.text}</p>}
          </div>}
        </aside>
        <main aria-hidden={mobileOpen ? true : undefined} className={`min-w-0 flex-1 p-3 sm:p-5 md:p-6 md:pr-48 print:p-0 print:pr-0 ${mobileOpen ? 'max-md:invisible' : ''} ${pathname === '/pdv' ? 'rm-lite' : ''}`}>
          <div className="mb-4 flex flex-wrap items-center gap-2 text-xs text-slate-500 print:hidden">
            <Link href="/dashboard" className="font-semibold text-brand-700 hover:text-brand-500">🏠 Início</Link><span aria-hidden="true">/</span>
            <span className="text-base font-bold tracking-tight rm-title">{title}</span>
            {statusError && <span role="status" className="ml-auto text-red-700">{statusError}</span>}
          </div>
          <h1 className="sr-only">{title}</h1>
          {related.map(flow => <nav key={flow.title} aria-label={`Atalhos: ${flow.title}`} className="mb-4 flex flex-wrap items-center gap-2 rounded-xl border border-brand-500/40 bg-neutral-950 px-4 py-3 shadow-sm print:hidden">
            <span className="mr-2 text-[10px] font-semibold uppercase tracking-wider text-brand-300">{flow.title}</span>
            {flow.hrefs.map((href, index) => <span key={href} className="flex items-center gap-2">
              {index > 0 && <span aria-hidden="true" className="text-brand-400/60">›</span>}
              <Link href={href} aria-current={pathname === href ? 'page' : undefined} className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${pathname === href ? 'rm-btn-gold text-neutral-950' : 'text-neutral-200 hover:bg-white/10 hover:text-brand-300'}`}><span aria-hidden="true">{moduleIcon(href)}</span>{moduleLabel(href)}</Link>
            </span>)}
          </nav>)}
          {children}
          <footer className="mt-8 print:hidden"><div className="rm-gold-line" /><p className="mt-3 flex flex-wrap items-center justify-center gap-x-3 text-center text-xs rm-muted"><BrandMark identity={brandVisual.identity} customUrl={brandVisual.customUrl} variant="mark" className="h-6 w-7" alt="Marca do estabelecimento" /><span>RM Agência de TI · Tecnologia que impulsiona seu negócio</span></p></footer>
        </main>
      </div>
      {/* Central Global de Atendimento e Alertas: presente em todas as telas autenticadas do RM Restaurant, em qualquer módulo aberto. */}
      {!masterMode && <AlertCenter />}
    </div>
  );
}

export function Notice({ message, kind = 'error' }: { message: string; kind?: 'error' | 'success' }) {
  return <div role="status" className={`mb-4 rounded-xl border px-4 py-3 text-sm ${kind === 'error' ? 'border-red-200 bg-red-50 text-red-800' : 'border-emerald-200 bg-emerald-50 text-emerald-800'}`}>{message}</div>;
}

export function Field({ label, ...props }: React.InputHTMLAttributes<HTMLInputElement> & { label: string }) {
  return <label className="block text-sm font-medium text-slate-700">{label}<input {...props} className={`mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-500/15 ${props.className ?? ''}`} /></label>;
}

export const inputClass = 'mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-slate-900 outline-none transition focus:border-brand-500 focus:ring-2 focus:ring-brand-500/15';
export const secondaryButtonClass = 'rm-btn rm-btn-ghost rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 shadow-sm hover:border-brand-400 hover:bg-brand-50 hover:text-brand-700 disabled:opacity-50';

export function Select({ label, children, ...props }: React.SelectHTMLAttributes<HTMLSelectElement> & { label: string }) {
  return <label className="block text-sm text-slate-700">{label}<select {...props} className={`${inputClass} ${props.className ?? ''}`}>{children}</select></label>;
}

export function Check({ label, ...props }: React.InputHTMLAttributes<HTMLInputElement> & { label: string }) {
  return <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" {...props} className="h-4 w-4 accent-brand-600" />{label}</label>;
}

export const panelClass = 'rm-surface rm-glass rounded-2xl border border-brand-500/40 bg-white p-5 sm:p-6';
export const buttonClass = 'rm-btn rm-btn-gold rounded-xl bg-brand-500 px-4 py-2.5 text-sm font-semibold text-neutral-950 disabled:cursor-not-allowed disabled:opacity-50';
