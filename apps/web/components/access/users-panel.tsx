'use client';

import { useState } from 'react';
import { api, type Employee, type ListResponse, type Unit, formatDateTime, storedUser } from '../../lib/api';
import { useAutoLoad } from '../../lib/use-auto-load';
import { accessErrorMessage, coupleAssignment, relativeTime, roleLabels, statusLabels, type Assignment } from '../../lib/access-ui';
import type { AccessGroup, ManagedUser } from '../../lib/types-access';
import { buttonClass, Field, Notice, panelClass, secondaryButtonClass, Select } from '../app-shell';
import { Badge, EmptyState, PanelSkeleton } from '../ui';
import { GroupChip, StatusBadge } from './common';

type Props = {
  groups: AccessGroup[];
  units: Unit[];
  can: (permission: string) => boolean;
  canSeeGroups: boolean;
  // Whether the signed-in user holds every permission (only they may hand out the Administrador group).
  fullAccess: boolean;
  onOpenUser: (userId: string) => void;
  onChanged: () => Promise<void>;
};

const emptyForm = { name: '', username: '', email: '', password: '', role: 'WAITER', groupId: '', unitId: '', employeeId: '', commissionPercent: '0', status: 'ACTIVE' };
type Flash = { text: string; kind: 'error' | 'success' };
const PAGE = 50;

// Accounts of the restaurant: who they are, which group and profile they have, where they work, how recently they signed in and whether they carry individual exceptions.
export function UsersPanel({ groups, units, can, canSeeGroups, fullAccess, onOpenUser, onChanged }: Props) {
  const [items, setItems] = useState<ManagedUser[] | null>(null); const [total, setTotal] = useState(0); const [page, setPage] = useState(1);
  const [filters, setFilters] = useState({ search: '', status: '', groupId: '' }); const [applied, setApplied] = useState(filters);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [form, setForm] = useState(emptyForm); const [editing, setEditing] = useState<ManagedUser | null>(null); const [formOpen, setFormOpen] = useState(false);
  const [busy, setBusy] = useState(false); const [flash, setFlash] = useState<Flash | null>(null);
  const me = storedUser().id;
  const ok = (text: string) => setFlash({ text, kind: 'success' });
  const fail = (error: unknown, fallback: string) => setFlash({ text: accessErrorMessage(error, fallback), kind: 'error' });
  const canRegister = can('users:register'); const canEdit = can('users:edit'); const canDelete = can('users:delete'); const canPermissions = can('access.assignments:query');

  const assignable = groups.filter(group => group.active && (!group.fullAccess || fullAccess));
  const groupName = (id: string) => groups.find(group => group.id === id)?.name ?? '';

  async function load(nextPage = page, nextFilters = applied) {
    try {
      const query = new URLSearchParams({ page: String(nextPage), pageSize: String(PAGE), ...(nextFilters.search ? { search: nextFilters.search } : {}), ...(nextFilters.status ? { status: nextFilters.status } : {}), ...(nextFilters.groupId ? { groupId: nextFilters.groupId } : {}) });
      const result = await api<ListResponse<ManagedUser>>(`/users?${query}`);
      setItems(result.items); setTotal(result.total); setPage(nextPage);
    } catch (error) { fail(error, 'Erro ao carregar os usuários'); setItems(current => current ?? []); }
  }
  useAutoLoad(async () => {
    await load(1);
    if (can('employees:query')) { try { setEmployees((await api<ListResponse<Employee>>('/employees?page=1&pageSize=100')).items); } catch { /* the link to an employee is optional */ } }
  });

  function search(event: React.FormEvent) { event.preventDefault(); setApplied(filters); void load(1, filters); }

  function startCreate() {
    const standard = groups.find(group => group.systemKey === 'WAITER');
    setEditing(null); setForm({ ...emptyForm, groupId: standard?.id ?? '' }); setFormOpen(true); setFlash(null);
  }
  function startEdit(user: ManagedUser) {
    const groupId = user.permissionGroupId ?? groups.find(group => group.systemKey === user.role)?.id ?? '';
    setEditing(user); setFormOpen(true); setFlash(null);
    setForm({ name: user.name, username: user.username ?? '', email: user.email, password: '', role: user.role, groupId, unitId: user.unitId ?? '', employeeId: user.employeeId ?? '', commissionPercent: String(Number(user.commissionPercent ?? 0)), status: user.status });
  }
  function closeForm() { setEditing(null); setForm(emptyForm); setFormOpen(false); }
  const couple = (change: Partial<Assignment>) => setForm(current => ({ ...current, ...coupleAssignment(groups, { role: current.role, groupId: current.groupId }, change) }));
  const isSelf = Boolean(editing && editing.id === me);

  async function save(event: React.FormEvent) {
    event.preventDefault(); setFlash(null);
    if (!form.groupId && groups.length > 0 && canSeeGroups) { setFlash({ text: 'Escolha o grupo de permissões do usuário.', kind: 'error' }); return; }
    setBusy(true);
    try {
      const access = canSeeGroups && form.groupId ? { role: form.role, permissionGroupId: form.groupId } : { role: form.role };
      if (editing) {
        const unitChanged = form.unitId !== (editing.unitId ?? ''); const employeeChanged = form.employeeId !== (editing.employeeId ?? '');
        const profileChanged = form.role !== editing.role || (canSeeGroups && form.groupId !== (editing.permissionGroupId ?? groups.find(group => group.systemKey === editing.role)?.id ?? ''));
        const body = { name: form.name, username: form.username || undefined, status: form.status, commissionPercent: Number(form.commissionPercent) || 0, ...(profileChanged && !isSelf ? access : {}), ...(unitChanged ? { unitId: form.unitId || null } : {}), ...(employeeChanged ? { employeeId: form.employeeId || null } : {}), ...(form.password ? { password: form.password } : {}) };
        await api(`/users/${editing.id}`, { method: 'PATCH', body: JSON.stringify(isSelf ? { name: body.name, username: body.username, commissionPercent: body.commissionPercent, ...(form.password ? { password: form.password } : {}) } : body) });
        ok(form.password ? 'Usuário atualizado e senha redefinida.' : 'Usuário atualizado.');
      } else {
        await api('/users', { method: 'POST', body: JSON.stringify({ name: form.name, username: form.username || undefined, email: form.email, password: form.password, ...access, unitId: form.unitId || undefined, employeeId: form.employeeId || undefined, commissionPercent: Number(form.commissionPercent) || 0 }) });
        ok('Usuário criado.');
      }
      closeForm(); await load(); await onChanged();
    } catch (error) { fail(error, 'Erro ao salvar o usuário'); } finally { setBusy(false); }
  }

  async function setStatus(user: ManagedUser, status: 'ACTIVE' | 'INACTIVE') {
    if (status === 'INACTIVE' && !window.confirm(`Desativar ${user.name}? A pessoa deixa de conseguir entrar no sistema.`)) return;
    setBusy(true); setFlash(null);
    try { await api(`/users/${user.id}`, { method: 'PATCH', body: JSON.stringify({ status }) }); ok(status === 'ACTIVE' ? `${user.name} foi reativado.` : `${user.name} foi desativado.`); await load(); await onChanged(); }
    catch (error) { fail(error, 'Não foi possível alterar a situação'); } finally { setBusy(false); }
  }
  async function remove(user: ManagedUser) {
    if (!window.confirm(`Excluir ${user.name}? Só é possível quando a pessoa não tem registros no sistema; caso contrário, desative a conta.`)) return;
    setBusy(true); setFlash(null);
    try { await api(`/users/${user.id}`, { method: 'DELETE' }); ok('Usuário excluído.'); await load(); await onChanged(); }
    catch (error) { fail(error, 'Não foi possível excluir o usuário'); } finally { setBusy(false); }
  }

  const pages = Math.max(1, Math.ceil(total / PAGE));
  const formGroups = [...assignable, ...groups.filter(group => group.id === form.groupId && !assignable.some(item => item.id === group.id))];

  return <div>
    {flash && <Notice message={flash.text} kind={flash.kind} />}
    <div className="mb-4 flex flex-wrap items-end gap-3 rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
      <form onSubmit={search} className="flex min-w-0 flex-1 flex-wrap items-end gap-3">
        <label className="min-w-0 flex-1 basis-52 text-sm font-medium text-slate-700">Buscar<input type="search" value={filters.search} onChange={event => setFilters({ ...filters, search: event.target.value })} placeholder="Nome, e-mail ou usuário" className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-slate-900 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/15" /></label>
        <div className="min-w-[9rem] flex-1 sm:flex-none"><Select label="Situação" value={filters.status} onChange={event => setFilters({ ...filters, status: event.target.value })}><option value="">Todas</option>{Object.entries(statusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</Select></div>
        {canSeeGroups && <div className="min-w-[9rem] flex-1 sm:flex-none"><Select label="Grupo" value={filters.groupId} onChange={event => setFilters({ ...filters, groupId: event.target.value })}><option value="">Todos</option>{groups.map(group => <option key={group.id} value={group.id}>{group.name}</option>)}</Select></div>}
        <button className={secondaryButtonClass}>Filtrar</button>
      </form>
      {canRegister && <button type="button" className={buttonClass} onClick={startCreate}>+ Novo usuário</button>}
    </div>

    {formOpen && <section className={`${panelClass} mb-4`} aria-label={editing ? `Editar ${editing.name}` : 'Novo usuário'}>
      <h2 className="mb-4 text-lg font-semibold">{editing ? `Editar ${editing.name}` : 'Novo usuário'}</h2>
      <form onSubmit={save} className="grid gap-4 md:grid-cols-3">
        <Field label="Nome" required minLength={2} maxLength={160} value={form.name} onChange={event => setForm({ ...form, name: event.target.value })} />
        <Field label="Nome de usuário (opcional)" maxLength={32} pattern="[A-Za-z0-9._-]{3,32}" value={form.username} onChange={event => setForm({ ...form, username: event.target.value })} />
        <Field label="E-mail" type="email" required disabled={!!editing} value={form.email} onChange={event => setForm({ ...form, email: event.target.value })} />
        <Field label={editing ? 'Nova senha (deixe em branco para manter)' : 'Senha (mín. 10 caracteres)'} type="password" autoComplete="new-password" required={!editing} minLength={10} maxLength={200} value={form.password} onChange={event => setForm({ ...form, password: event.target.value })} />
        {canSeeGroups && <Select label="Grupo de permissões" required disabled={isSelf} value={form.groupId} onChange={event => couple({ groupId: event.target.value })}><option value="">Selecione…</option>{formGroups.map(group => <option key={group.id} value={group.id}>{group.name}{group.systemKey ? ' (padrão)' : ''}{group.active ? '' : ' — inativo'}</option>)}</Select>}
        <Select label="Perfil" disabled={isSelf} value={form.role} onChange={event => couple({ role: event.target.value })}>{Object.entries(roleLabels).filter(([value]) => value !== 'ADMIN' || fullAccess || form.role === 'ADMIN').map(([value, label]) => <option key={value} value={value}>{label}</option>)}</Select>
        <Select label="Unidade" disabled={isSelf} value={form.unitId} onChange={event => setForm({ ...form, unitId: event.target.value })}><option value="">Todas as unidades</option>{units.map(unit => <option key={unit.id} value={unit.id}>{unit.name}</option>)}</Select>
        {can('employees:query') && <Select label="Funcionário vinculado (opcional)" value={form.employeeId} onChange={event => setForm({ ...form, employeeId: event.target.value })}><option value="">Sem vínculo</option>{form.employeeId && !employees.some(employee => employee.id === form.employeeId) && <option value={form.employeeId}>Funcionário selecionado</option>}{employees.map(employee => <option key={employee.id} value={employee.id}>{employee.fullName}</option>)}</Select>}
        <Field label="Comissão (%)" type="number" min="0" max="100" step="0.01" value={form.commissionPercent} onChange={event => setForm({ ...form, commissionPercent: event.target.value })} />
        {editing && <Select label="Situação" disabled={isSelf} value={form.status} onChange={event => setForm({ ...form, status: event.target.value })}>{Object.entries(statusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</Select>}
        {isSelf && <p className="text-xs text-slate-500 md:col-span-3">Você não pode alterar o seu próprio grupo, perfil, unidade ou situação.</p>}
        {form.role === 'ADMIN' && <p className="rounded-xl border border-brand-300 bg-brand-50 px-3 py-2 text-xs text-slate-700 md:col-span-3">O perfil Administrador pertence ao grupo {groupName(form.groupId) || 'Administrador'} e tem acesso completo ao restaurante.</p>}
        <div className="flex flex-wrap items-end gap-2 md:col-span-3"><button className={buttonClass} disabled={busy}>{busy ? 'Salvando…' : editing ? 'Salvar usuário' : 'Criar usuário'}</button><button type="button" className={secondaryButtonClass} onClick={closeForm} disabled={busy}>Cancelar</button></div>
      </form>
    </section>}

    {items === null ? <PanelSkeleton lines={5} label="Carregando usuários…" /> : items.length === 0
      ? <EmptyState icon="👤" title="Nenhum usuário encontrado" hint="Ajuste os filtros ou cadastre um novo usuário." />
      : <ul className="grid gap-3 md:grid-cols-2 2xl:grid-cols-3" aria-label="Usuários">
        {items.map(user => {
          const self = user.id === me;
          const group = user.permissionGroup ?? groups.find(item => item.systemKey === user.role) ?? null;
          return <li key={user.id}><article className={`flex h-full flex-col justify-between gap-3 rounded-2xl border bg-white p-4 shadow-sm ${user.status === 'ACTIVE' ? 'border-slate-200' : 'border-slate-200 bg-slate-50'}`}>
            <div className="min-w-0">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <h3 className="min-w-0 truncate text-base font-bold text-slate-900">{user.name}{self && <span className="ml-2 text-xs font-semibold text-brand-700">(você)</span>}</h3>
                <StatusBadge status={user.status} />
              </div>
              <p className="truncate text-xs text-slate-500">{user.username ? `@${user.username} · ` : ''}{user.email}</p>
              <div className="mt-3 flex flex-wrap items-center gap-2"><GroupChip group={group} /><Badge tone="neutral">{roleLabels[user.role] ?? user.role}</Badge>{user.overrideCount > 0 && <Badge tone="gold">{user.overrideCount} exceç{user.overrideCount === 1 ? 'ão' : 'ões'}</Badge>}</div>
              <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1 text-xs text-slate-600">
                <div><dt className="text-slate-400">Unidade</dt><dd className="truncate font-medium">{user.unitId ? units.find(unit => unit.id === user.unitId)?.name ?? 'Unidade' : 'Todas as unidades'}</dd></div>
                <div><dt className="text-slate-400">Último acesso</dt><dd className="font-medium" title={user.lastAccessAt ? formatDateTime(user.lastAccessAt) : undefined}>{relativeTime(user.lastAccessAt)}</dd></div>
                <div><dt className="text-slate-400">Cadastrado em</dt><dd className="font-medium">{formatDateTime(user.createdAt).split(',')[0]}</dd></div>
              </dl>
            </div>
            <div className="flex flex-wrap gap-2">
              {canEdit && <button type="button" className={secondaryButtonClass} onClick={() => startEdit(user)}>Editar</button>}
              {canPermissions && <button type="button" className={secondaryButtonClass} onClick={() => onOpenUser(user.id)}>Permissões</button>}
              {canEdit && !self && (user.status === 'ACTIVE'
                ? <button type="button" className={secondaryButtonClass} onClick={() => void setStatus(user, 'INACTIVE')} disabled={busy}>Desativar</button>
                : <button type="button" className={secondaryButtonClass} onClick={() => void setStatus(user, 'ACTIVE')} disabled={busy}>Reativar</button>)}
              {canDelete && !self && <button type="button" className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm font-medium text-red-700 hover:bg-red-100 disabled:opacity-50" onClick={() => void remove(user)} disabled={busy}>Excluir</button>}
            </div>
          </article></li>;
        })}
      </ul>}
    {total > PAGE && <div className="mt-4 flex items-center justify-center gap-3 text-sm text-slate-600">
      <button type="button" className={secondaryButtonClass} disabled={page <= 1} onClick={() => void load(page - 1)}>‹ Anterior</button>
      <span>Página {page} de {pages} · {total} usuários</span>
      <button type="button" className={secondaryButtonClass} disabled={page >= pages} onClick={() => void load(page + 1)}>Próxima ›</button>
    </div>}
  </div>;
}
