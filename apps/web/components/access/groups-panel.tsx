'use client';

import { useCallback, useEffect, useState } from 'react';
import { api, ApiError, formatDateTime, type Unit } from '../../lib/api';
import { holds } from '../../lib/access';
import { useAutoLoad } from '../../lib/use-auto-load';
import { useAccess } from '../../lib/use-access';
import { accessErrorMessage, createBodyOf, diffSets, emptyGroupValues, errorCode, patchOf, relativeTime, roleLabels, sameSet, unitScopeLabels, valuesOf } from '../../lib/access-ui';
import type { AccessGroup, AccessGroupDetail, CatalogResponse, GroupMember } from '../../lib/types-access';
import { buttonClass, Notice, panelClass, secondaryButtonClass, Select } from '../app-shell';
import { Badge, DataTable, EmptyState, PanelSkeleton, Tabs } from '../ui';
import { GroupAvatar, SaveBar, StatusBadge } from './common';
import { GroupForm } from './group-form';
import { PermissionTree } from './permission-tree';
import { TransferDialog } from './transfer-dialog';

type Section = 'permissions' | 'details' | 'members';
type Flash = { text: string; kind: 'error' | 'success' };
type Transfer = { kind: 'delete' | 'deactivate'; users: number; patch?: Record<string, unknown> };

type Props = {
  groups: AccessGroup[];
  units: Unit[];
  can: (permission: string) => boolean;
  onGroupsChanged: () => Promise<void>;
  onOpenUser: (userId: string) => void;
  initialGroupId?: string | null;
};

// Groups and permission profiles: the list of groups (9 standard + custom), the hierarchical permission editor, the group data and unit reach, and its members.
export function GroupsPanel({ groups, units, can, onGroupsChanged, onOpenUser, initialGroupId = null }: Props) {
  const access = useAccess();
  const [catalog, setCatalog] = useState<CatalogResponse | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(initialGroupId);
  const [detail, setDetail] = useState<AccessGroupDetail | null>(null);
  const [draft, setDraft] = useState<Set<string>>(() => new Set());
  const [section, setSection] = useState<Section>('permissions');
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [flash, setFlash] = useState<Flash | null>(null);
  const [conflict, setConflict] = useState(false);
  const [members, setMembers] = useState<GroupMember[] | null>(null);
  const [copySource, setCopySource] = useState('');
  const [transfer, setTransfer] = useState<Transfer | null>(null);
  const [transferError, setTransferError] = useState('');

  const canRegister = can('access.groups:register'); const canEdit = can('access.groups:edit'); const canDelete = can('access.groups:delete');
  const ok = (text: string) => setFlash({ text, kind: 'success' });
  const fail = (error: unknown, fallback: string) => { setFlash({ text: accessErrorMessage(error, fallback), kind: 'error' }); setConflict(errorCode(error) === 'GROUP_CHANGED'); };
  // Nobody grants more than they hold: permissions the signed-in user lacks are shown locked.
  const locked = useCallback((key: string) => !holds(access, key), [access]);
  const saved = detail ? new Set(detail.permissions) : null;
  const dirty = Boolean(saved && !sameSet(draft, saved));
  const change = saved ? diffSets(saved, draft) : { added: [], removed: [] };

  useAutoLoad(async () => {
    try { setCatalog(await api<CatalogResponse>('/access/catalog')); } catch (error) { fail(error, 'Não foi possível carregar o catálogo de permissões'); }
    if (initialGroupId) await loadDetail(initialGroupId);
  });
  // Leaving the page with unsaved permission changes asks for confirmation.
  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  async function loadDetail(id: string) {
    try {
      const result = await api<AccessGroupDetail>(`/access/groups/${id}`);
      setDetail(result); setDraft(new Set(result.permissions)); setConflict(false);
    } catch (error) { fail(error, 'Não foi possível abrir o grupo'); setSelectedId(null); setDetail(null); }
  }
  const discardOk = () => !dirty || window.confirm('Há alterações de permissões não salvas neste grupo. Descartar e continuar?');
  async function open(id: string) {
    if (id === selectedId && !creating) return;
    if (!discardOk()) return;
    setCreating(false); setSelectedId(id); setSection('permissions'); setMembers(null); setFlash(null); setCopySource('');
    await loadDetail(id);
  }
  function startCreate() {
    if (!discardOk()) return;
    setCreating(true); setSelectedId(null); setDetail(null); setFlash(null);
  }
  function back() { if (!discardOk()) return; setSelectedId(null); setDetail(null); setCreating(false); }

  async function changed(message: string, id: string | null = detail?.id ?? null) {
    ok(message);
    await onGroupsChanged();
    if (id) await loadDetail(id);
  }

  async function savePermissions() {
    if (!detail) return;
    setBusy(true); setFlash(null);
    try {
      const result = await api<{ added: number; removed: number; group: AccessGroupDetail }>(`/access/groups/${detail.id}/permissions`, { method: 'PUT', body: JSON.stringify({ permissions: Array.from(draft), expectedVersion: detail.version }) });
      setDetail(result.group); setDraft(new Set(result.group.permissions)); setConflict(false);
      ok(`Permissões salvas: ${result.added} liberada${result.added === 1 ? '' : 's'} e ${result.removed} retirada${result.removed === 1 ? '' : 's'}. Quem está usando o sistema recebe a mudança na hora.`);
      await onGroupsChanged();
    } catch (error) { fail(error, 'Não foi possível salvar as permissões'); } finally { setBusy(false); }
  }

  async function saveDetails(values: ReturnType<typeof valuesOf>) {
    if (!detail) return;
    const patch = patchOf(detail, values);
    if (Object.keys(patch).length === 0) { ok('Nenhuma alteração nos dados do grupo.'); return; }
    if (patch.active === false && detail.userCount > 0) { setTransfer({ kind: 'deactivate', users: detail.userCount, patch }); setTransferError(''); return; }
    setBusy(true); setFlash(null);
    try {
      const result = await api<AccessGroupDetail>(`/access/groups/${detail.id}`, { method: 'PATCH', body: JSON.stringify(patch) });
      setDetail(result); setDraft(current => (dirty ? current : new Set(result.permissions)));
      ok('Dados do grupo salvos.'); await onGroupsChanged();
    } catch (error) {
      if (errorCode(error) === 'GROUP_HAS_USERS' && error instanceof ApiError) { setTransfer({ kind: 'deactivate', users: Number(error.payload.users) || detail.userCount, patch }); setTransferError(''); }
      else fail(error, 'Não foi possível salvar o grupo');
    } finally { setBusy(false); }
  }

  async function createGroup(values: ReturnType<typeof valuesOf>) {
    setBusy(true); setFlash(null);
    try {
      const result = await api<AccessGroupDetail>('/access/groups', { method: 'POST', body: JSON.stringify(createBodyOf(values)) });
      setCreating(false); setSelectedId(result.id); setDetail(result); setDraft(new Set(result.permissions)); setSection('permissions'); setMembers(null);
      ok(values.copyFromGroupId ? 'Grupo criado com as permissões copiadas. Ajuste o que for preciso e salve.' : 'Grupo criado. Marque as permissões que ele terá e salve.');
      await onGroupsChanged();
    } catch (error) { fail(error, 'Não foi possível criar o grupo'); } finally { setBusy(false); }
  }

  async function duplicate() {
    if (!detail || !discardOk()) return;
    setBusy(true); setFlash(null);
    try {
      const result = await api<AccessGroupDetail>(`/access/groups/${detail.id}/duplicate`, { method: 'POST', body: JSON.stringify({}) });
      setSelectedId(result.id); setDetail(result); setDraft(new Set(result.permissions)); setSection('permissions'); setMembers(null);
      ok(`Grupo duplicado como “${result.name}”.`); await onGroupsChanged();
    } catch (error) { fail(error, 'Não foi possível duplicar o grupo'); } finally { setBusy(false); }
  }

  async function confirmTransfer(targetGroupId: string) {
    if (!detail || !transfer) return;
    setBusy(true); setTransferError('');
    try {
      if (transfer.kind === 'delete') {
        const result = await api<{ deleted: boolean; transferred: number }>(`/access/groups/${detail.id}?transferToGroupId=${targetGroupId}`, { method: 'DELETE' });
        setTransfer(null); setSelectedId(null); setDetail(null); setCreating(false);
        ok(`Grupo excluído; ${result.transferred} usuário${result.transferred === 1 ? '' : 's'} transferido${result.transferred === 1 ? '' : 's'}.`); await onGroupsChanged();
      } else {
        const result = await api<AccessGroupDetail>(`/access/groups/${detail.id}`, { method: 'PATCH', body: JSON.stringify({ ...transfer.patch, transferToGroupId: targetGroupId }) });
        setTransfer(null); setDetail(result); setDraft(new Set(result.permissions)); setMembers(null);
        ok('Grupo desativado e usuários transferidos.'); await onGroupsChanged();
      }
    } catch (error) { setTransferError(accessErrorMessage(error, 'Não foi possível concluir')); } finally { setBusy(false); }
  }

  async function remove() {
    if (!detail) return;
    if (detail.userCount > 0) { setTransfer({ kind: 'delete', users: detail.userCount }); setTransferError(''); return; }
    if (!window.confirm(`Excluir o grupo “${detail.name}”? Esta ação não pode ser desfeita.`)) return;
    setBusy(true); setFlash(null);
    try {
      await api(`/access/groups/${detail.id}`, { method: 'DELETE' });
      setSelectedId(null); setDetail(null); ok('Grupo excluído.'); await onGroupsChanged();
    } catch (error) {
      if (errorCode(error) === 'GROUP_HAS_USERS' && error instanceof ApiError) { setTransfer({ kind: 'delete', users: Number(error.payload.users) || 1 }); setTransferError(''); }
      else fail(error, 'Não foi possível excluir o grupo');
    } finally { setBusy(false); }
  }

  // "Restaurar padrão" and "Copiar de outro grupo" load a set of permissions into the editor; nothing changes until the person saves.
  function restoreDefaults() {
    if (!detail?.defaultPermissions) return;
    setDraft(new Set(detail.defaultPermissions.filter(key => !locked(key))));
    setFlash({ text: 'Configuração padrão carregada no editor. Revise e clique em “Salvar alterações” para aplicar.', kind: 'success' });
  }
  async function copyIntoDraft() {
    if (!copySource) return;
    try {
      const source = await api<AccessGroupDetail>(`/access/groups/${copySource}`);
      const usable = source.permissions.filter(key => !locked(key));
      setDraft(new Set(usable));
      const skipped = source.permissions.length - usable.length;
      setFlash({ text: `Permissões de “${source.name}” carregadas no editor${skipped > 0 ? ` (${skipped} não copiada${skipped === 1 ? '' : 's'} porque você não as possui)` : ''}. Revise e salve para aplicar.`, kind: 'success' });
    } catch (error) { fail(error, 'Não foi possível copiar as permissões'); }
  }

  async function showMembers() {
    setSection('members');
    if (!detail || members) return;
    try { setMembers((await api<{ items: GroupMember[] }>(`/access/groups/${detail.id}/users`)).items); } catch (error) { fail(error, 'Não foi possível listar os usuários do grupo'); setMembers([]); }
  }

  const editorEditable = Boolean(detail && canEdit && detail.editable && !detail.fullAccess);
  const modifiedFromDefault = Boolean(detail?.defaultPermissions && !detail.fullAccess && !sameSet(new Set(detail.permissions), new Set(detail.defaultPermissions)));
  const showingEditor = creating || detail !== null;
  const otherGroups = groups.filter(group => group.id !== detail?.id);

  return <div>
    {flash && <Notice message={flash.text} kind={flash.kind} />}
    {conflict && <div className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">Outra pessoa alterou este grupo enquanto você editava.<button type="button" className={secondaryButtonClass} onClick={() => detail && void loadDetail(detail.id)}>Recarregar o grupo</button></div>}
    <div className="grid gap-4 lg:grid-cols-[320px,minmax(0,1fr)] lg:items-start">
      <aside aria-label="Grupos de permissões" className={`${showingEditor ? 'hidden lg:block' : ''}`}>
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="text-base font-bold text-slate-900">Grupos ({groups.length})</h2>
          {canRegister && <button type="button" className={buttonClass} onClick={startCreate}>+ Novo grupo</button>}
        </div>
        {groups.length === 0 && <EmptyState icon="👥" title="Nenhum grupo encontrado" hint="Os grupos padrão são criados automaticamente para o restaurante." />}
        <ul className="space-y-2">
          {groups.map(group => <li key={group.id}>
            <button type="button" onClick={() => void open(group.id)} aria-current={group.id === selectedId ? 'true' : undefined} className={`flex w-full items-start gap-3 rounded-2xl border p-3 text-left transition ${group.id === selectedId ? 'border-brand-500 bg-neutral-950 text-white shadow-[0_0_18px_rgb(var(--b-500)/0.25)]' : 'border-slate-200 bg-white hover:border-brand-400'} ${group.active ? '' : 'opacity-70'}`}>
              <GroupAvatar color={group.color} icon={group.icon} />
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-1.5"><span className="truncate text-sm font-bold">{group.name}</span><Badge tone={group.systemKey ? 'gold' : 'blue'}>{group.systemKey ? 'Padrão' : 'Personalizado'}</Badge>{!group.active && <Badge tone="red">Inativo</Badge>}</span>
                <span className={`mt-1 block text-xs ${group.id === selectedId ? 'text-neutral-300' : 'text-slate-500'}`}>{group.userCount} usuário{group.userCount === 1 ? '' : 's'} · {group.fullAccess ? 'acesso total' : `${group.permissionCount} permissões`}</span>
                <span className={`block text-[11px] ${group.id === selectedId ? 'text-neutral-400' : 'text-slate-400'}`}>{unitScopeLabels[group.unitScope]}</span>
              </span>
            </button>
          </li>)}
        </ul>
      </aside>

      <section className="min-w-0">
        {!showingEditor && <div className="hidden lg:block"><EmptyState icon="🛡️" title="Escolha um grupo para ver e editar as permissões" hint="Cada grupo define o que seus usuários podem ver e fazer, tela por tela e ação por ação." /></div>}

        {creating && <div className={panelClass}>
          <button type="button" onClick={back} className="mb-3 text-sm font-semibold text-brand-700 lg:hidden">‹ Voltar aos grupos</button>
          <h2 className="mb-4 text-lg font-bold text-slate-900">Novo grupo de permissões</h2>
          <GroupForm mode="create" initial={emptyGroupValues} group={null} groups={groups} units={units} saving={busy} onSubmit={values => void createGroup(values)} onCancel={back} />
        </div>}

        {detail && !creating && <div>
          <button type="button" onClick={back} className="mb-3 text-sm font-semibold text-brand-700 lg:hidden">‹ Voltar aos grupos</button>
          <header className="rm-gold-card mb-4 flex flex-wrap items-center gap-3 bg-neutral-950/90 p-4 text-white">
            <GroupAvatar color={detail.color} icon={detail.icon} size="lg" />
            <div className="min-w-0 flex-1">
              <h2 className="flex flex-wrap items-center gap-2 text-lg font-bold"><span className="truncate">{detail.name}</span><Badge tone={detail.systemKey ? 'gold' : 'blue'}>{detail.systemKey ? 'Padrão' : 'Personalizado'}</Badge>{!detail.active && <Badge tone="red">Inativo</Badge>}{detail.fullAccess && <Badge tone="green">Acesso total</Badge>}{modifiedFromDefault && <Badge tone="amber">Modificado do padrão</Badge>}</h2>
              <p className="mt-1 text-sm text-neutral-300">{detail.description ?? 'Sem descrição.'}</p>
              <p className="mt-1 text-xs text-neutral-400">Perfil base: {roleLabels[detail.baseRole] ?? detail.baseRole} · {unitScopeLabels[detail.unitScope]} · {detail.userCount} usuário{detail.userCount === 1 ? '' : 's'} · alterado {relativeTime(detail.updatedAt)}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              {canRegister && <button type="button" className={`${secondaryButtonClass} !bg-transparent !text-neutral-100 !border-white/25 hover:!bg-white/10`} onClick={() => void duplicate()} disabled={busy}>Duplicar</button>}
              {canDelete && !detail.systemKey && detail.editable && <button type="button" className="rounded-xl border border-red-400/60 px-3 py-2 text-sm font-medium text-red-300 hover:bg-white/10 disabled:opacity-50" onClick={() => void remove()} disabled={busy}>Excluir</button>}
            </div>
          </header>

          <Tabs<Section> label="Seções do grupo" wrap value={section} onChange={next => (next === 'members' ? void showMembers() : setSection(next))} tabs={[{ key: 'permissions', label: dirty ? 'Permissões •' : 'Permissões' }, { key: 'details', label: 'Dados e unidades' }, { key: 'members', label: `Usuários (${detail.userCount})` }]} />

          {section === 'permissions' && <div>
            {detail.fullAccess && <Notice message="O grupo Administrador tem acesso completo — inclusive às funcionalidades que forem criadas no futuro — e não pode ser reduzido." kind="success" />}
            {!detail.fullAccess && !editorEditable && <Notice message={canEdit ? 'Você pode apenas consultar este grupo: ele tem permissões iguais ou superiores às suas.' : 'Seu perfil pode apenas consultar as permissões dos grupos.'} />}
            {editorEditable && <div className="mb-3 flex flex-wrap items-end gap-3 rounded-2xl border border-slate-200 bg-white p-3">
              <div className="min-w-0 flex-1 basis-56"><Select label="Copiar permissões de outro grupo" value={copySource} onChange={event => setCopySource(event.target.value)}><option value="">Selecione um grupo…</option>{otherGroups.map(group => <option key={group.id} value={group.id}>{group.name}</option>)}</Select></div>
              <button type="button" className={secondaryButtonClass} disabled={!copySource} onClick={() => void copyIntoDraft()}>Carregar no editor</button>
              {detail.defaultPermissions && <button type="button" className={secondaryButtonClass} onClick={restoreDefaults}>Restaurar padrão</button>}
              <button type="button" className={secondaryButtonClass} onClick={() => void loadDetail(detail.id)} disabled={busy}>Descartar e recarregar</button>
            </div>}
            {!catalog ? <PanelSkeleton lines={6} label="Carregando permissões…" /> : <PermissionTree key={detail.id} catalog={catalog} selected={draft} baseline={saved ?? draft} onChange={setDraft} readOnly={!editorEditable} locked={locked} />}
            <SaveBar visible={editorEditable && dirty} busy={busy} onSave={() => void savePermissions()} onDiscard={() => saved && setDraft(new Set(saved))}
              summary={<><strong>{change.added.length}</strong> permiss{change.added.length === 1 ? 'ão' : 'ões'} a liberar · <strong>{change.removed.length}</strong> a retirar. As mudanças valem para todos os usuários do grupo assim que você salvar.</>} />
          </div>}

          {section === 'details' && <div className={panelClass}>
            <GroupForm key={`${detail.id}:${detail.version}`} mode="edit" initial={valuesOf(detail)} group={detail} groups={groups} units={units} saving={busy} readOnly={!canEdit || (!detail.editable && !detail.fullAccess)} onSubmit={values => void saveDetails(values)} />
            <p className="mt-4 text-xs text-slate-500">Criado em {formatDateTime(detail.createdAt)} · atualizado em {formatDateTime(detail.updatedAt)}.</p>
          </div>}

          {section === 'members' && <div>
            {members === null ? <PanelSkeleton lines={4} label="Carregando usuários…" /> : members.length === 0
              ? <EmptyState icon="👤" title="Nenhum usuário neste grupo" hint="Atribua o grupo a um usuário na aba “Usuários e funcionários”." />
              : <DataTable columns={[{ label: 'Usuário' }, { label: 'Perfil' }, { label: 'Situação' }, { label: 'Último acesso' }, { label: '', className: 'text-right' }]}>
                {members.map(member => <tr key={member.id}>
                  <td><span className="font-semibold">{member.name}</span><span className="block text-xs text-slate-500">{member.username ?? member.email}</span></td>
                  <td>{roleLabels[member.role] ?? member.role}</td><td><StatusBadge status={member.status} /></td><td className="text-xs text-slate-600">{relativeTime(member.lastAccessAt)}</td>
                  <td className="text-right">{can('access.assignments:query') && <button type="button" className={secondaryButtonClass} onClick={() => onOpenUser(member.id)}>Ver permissões</button>}</td>
                </tr>)}
              </DataTable>}
          </div>}
        </div>}
      </section>
    </div>
    {transfer && detail && <TransferDialog title={transfer.kind === 'delete' ? `Excluir “${detail.name}”` : `Desativar “${detail.name}”`} action={transfer.kind === 'delete' ? 'excluir o grupo' : 'desativar o grupo'} users={transfer.users} groups={groups} excludeId={detail.id}
      confirmLabel={transfer.kind === 'delete' ? 'Excluir e transferir' : 'Desativar e transferir'} busy={busy} error={transferError} onConfirm={target => void confirmTransfer(target)} onCancel={() => setTransfer(null)} />}
  </div>;
}
