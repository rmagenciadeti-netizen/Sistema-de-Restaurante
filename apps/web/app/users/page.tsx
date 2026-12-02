'use client';

import { Suspense, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { api, type ListResponse, type Unit } from '../../lib/api';
import { canOpen } from '../../lib/access';
import { accessErrorMessage } from '../../lib/access-ui';
import type { AccessGroup, CatalogResponse } from '../../lib/types-access';
import { useAutoLoad } from '../../lib/use-auto-load';
import { useAccess, useCan } from '../../lib/use-access';
import { AppShell, Notice } from '../../components/app-shell';
import { PageHeader, Tabs } from '../../components/ui';
import { GroupsPanel } from '../../components/access/groups-panel';
import { HistoryPanel } from '../../components/access/history-panel';
import { UserAccessPanel } from '../../components/access/user-access-panel';
import { UsersPanel } from '../../components/access/users-panel';

type TabKey = 'users' | 'groups' | 'history';
const tabs: { key: TabKey; label: string }[] = [{ key: 'users', label: 'Usuários e funcionários' }, { key: 'groups', label: 'Grupos e perfis de permissões' }, { key: 'history', label: 'Histórico de permissões' }];
const isTab = (value: string | null): value is TabKey => tabs.some(tab => tab.key === value);

function UsersContent() {
  const params = useSearchParams();
  const initial = params.get('tab');
  const initialGroup = params.get('group');
  const access = useAccess();
  const can = useCan();
  // Only the tabs the user's group may open are offered (the screen itself is guarded by the same permissions).
  const visibleTabs = tabs.filter(tab => canOpen(access, tab.key === 'users' ? '/users' : `/users?tab=${tab.key}`));
  // The tab is derived, never frozen: what the person picked, else what the address asks for, else the first one they may open (a permission taken away also takes the tab away).
  const [picked, setPicked] = useState<TabKey | null>(null);
  // The address is the source of truth when it changes from outside (menu links such as "Cadastros de usuários"): the tab follows it without remounting the screen.
  const [seen, setSeen] = useState(initial);
  if (seen !== initial) { setSeen(initial); setPicked(null); }
  const wanted: TabKey = picked ?? (isTab(initial) ? initial : 'users');
  const tab = visibleTabs.some(item => item.key === wanted) ? wanted : (visibleTabs[0]?.key ?? 'users');
  const [groups, setGroups] = useState<AccessGroup[]>([]);
  const [units, setUnits] = useState<Unit[]>([]);
  const [catalog, setCatalog] = useState<CatalogResponse | null>(null);
  const [openUser, setOpenUser] = useState<string | null>(null);
  const [error, setError] = useState('');
  const canSeeGroups = can('access.groups:query');

  async function loadGroups() {
    if (!canSeeGroups) return;
    try { setGroups((await api<{ items: AccessGroup[] }>('/access/groups')).items); setError(''); } catch (cause) { setError(accessErrorMessage(cause, 'Não foi possível carregar os grupos')); }
  }
  async function loadCatalog() {
    if (catalog || !canSeeGroups) return;
    try { setCatalog(await api<CatalogResponse>('/access/catalog')); } catch (cause) { setError(accessErrorMessage(cause, 'Não foi possível carregar o catálogo de permissões')); }
  }
  useAutoLoad(async () => {
    await loadGroups();
    try { setUnits((await api<ListResponse<Unit>>('/units')).items); } catch { /* the unit choice is optional */ }
  });

  function changeTab(next: TabKey) {
    setPicked(next); setOpenUser(null);
    const url = new URL(window.location.href);
    if (next === 'users') url.searchParams.delete('tab'); else url.searchParams.set('tab', next);
    url.searchParams.delete('group');
    window.history.replaceState(null, '', url);
  }
  function showUser(id: string) {
    void loadCatalog(); setPicked('users'); setOpenUser(id);
    const url = new URL(window.location.href);
    url.searchParams.delete('tab'); url.searchParams.delete('group');
    window.history.replaceState(null, '', url);
  }

  return <AppShell title="Usuários e permissões">
    <PageHeader title="Usuários e permissões" subtitle="Cadastre usuários, organize-os em grupos e defina o que cada um pode ver e fazer, tela por tela e ação por ação. As mudanças valem na hora, até para quem está com o sistema aberto." />
    {error && <Notice message={error} />}
    {visibleTabs.length > 1 && <Tabs<TabKey> label="Seções de usuários e permissões" wrap tabs={visibleTabs} value={tab} onChange={changeTab} />}
    {tab === 'users' && (openUser
      ? <UserAccessPanel key={openUser} userId={openUser} catalog={catalog} groups={groups} can={can} onBack={() => setOpenUser(null)} onChanged={loadGroups} />
      : <UsersPanel groups={groups} units={units} can={can} canSeeGroups={canSeeGroups} fullAccess={Boolean(access?.fullAccess)} onOpenUser={showUser} onChanged={loadGroups} />)}
    {tab === 'groups' && <GroupsPanel groups={groups} units={units} can={can} onGroupsChanged={loadGroups} onOpenUser={showUser} initialGroupId={initialGroup} />}
    {tab === 'history' && <HistoryPanel canListUsers={can('users:query')} />}
  </AppShell>;
}

export default function UsersPage() {
  return <Suspense fallback={null}><UsersContent /></Suspense>;
}
