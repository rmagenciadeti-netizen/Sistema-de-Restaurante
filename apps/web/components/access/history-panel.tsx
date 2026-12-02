'use client';

import { useState } from 'react';
import { api, formatDateTime, type ListResponse } from '../../lib/api';
import { permissionLabel } from '../../lib/access';
import { useAutoLoad } from '../../lib/use-auto-load';
import { accessErrorMessage, historyActionLabels, historyFieldLabels, historyValue } from '../../lib/access-ui';
import type { HistoryItem, ManagedUser } from '../../lib/types-access';
import { Notice, secondaryButtonClass, Select } from '../app-shell';
import { Badge, DataTable, EmptyState, PanelSkeleton } from '../ui';

const PAGE = 50;
type Filters = { targetType: string; action: string; actorUserId: string; from: string; to: string };
const none: Filters = { targetType: '', action: '', actorUserId: '', from: '', to: '' };

// Who gave or took away each access, when, and from which value to which: the audit trail of groups, users and exceptions.
export function HistoryPanel({ canListUsers }: { canListUsers: boolean }) {
  const [items, setItems] = useState<HistoryItem[] | null>(null); const [total, setTotal] = useState(0); const [page, setPage] = useState(1);
  const [filters, setFilters] = useState<Filters>(none); const [applied, setApplied] = useState<Filters>(none);
  const [people, setPeople] = useState<ManagedUser[]>([]);
  const [error, setError] = useState('');

  async function load(nextPage: number, current: Filters) {
    try {
      const query = new URLSearchParams({ page: String(nextPage), pageSize: String(PAGE), ...(current.targetType ? { targetType: current.targetType } : {}), ...(current.action ? { action: current.action } : {}), ...(current.actorUserId ? { actorUserId: current.actorUserId } : {}),
        ...(current.from ? { from: new Date(`${current.from}T00:00:00`).toISOString() } : {}), ...(current.to ? { to: new Date(`${current.to}T23:59:59.999`).toISOString() } : {}) });
      const result = await api<ListResponse<HistoryItem>>(`/access/history?${query}`);
      setItems(result.items); setTotal(result.total); setPage(nextPage); setError('');
    } catch (cause) { setError(accessErrorMessage(cause, 'Não foi possível carregar o histórico')); setItems(current => current ?? []); }
  }
  useAutoLoad(async () => {
    await load(1, none);
    if (canListUsers) { try { setPeople((await api<ListResponse<ManagedUser>>('/users?pageSize=200')).items); } catch { /* the actor filter is optional */ } }
  });

  function apply(event: React.FormEvent) { event.preventDefault(); setApplied(filters); void load(1, filters); }
  function clear() { setFilters(none); setApplied(none); void load(1, none); }
  const pages = Math.max(1, Math.ceil(total / PAGE));
  const filtered = JSON.stringify(applied) !== JSON.stringify(none);

  return <div>
    {error && <Notice message={error} />}
    <form onSubmit={apply} className="mb-4 flex flex-wrap items-end gap-3 rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
      <div className="min-w-[9rem] flex-1 sm:flex-none"><Select label="Alvo" value={filters.targetType} onChange={event => setFilters({ ...filters, targetType: event.target.value })}><option value="">Grupos e usuários</option><option value="GROUP">Grupos</option><option value="USER">Usuários</option></Select></div>
      <div className="min-w-[9rem] flex-1 sm:flex-none"><Select label="Tipo de alteração" value={filters.action} onChange={event => setFilters({ ...filters, action: event.target.value })}><option value="">Todas</option>{Object.entries(historyActionLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</Select></div>
      {people.length > 0 && <div className="min-w-[9rem] flex-1 sm:flex-none"><Select label="Quem alterou" value={filters.actorUserId} onChange={event => setFilters({ ...filters, actorUserId: event.target.value })}><option value="">Qualquer pessoa</option>{people.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}</Select></div>}
      <label className="text-sm font-medium text-slate-700">De<input type="date" value={filters.from} max={filters.to || undefined} onChange={event => setFilters({ ...filters, from: event.target.value })} className="mt-1 block rounded-xl border border-slate-300 bg-white px-3 py-2 text-slate-900 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/15" /></label>
      <label className="text-sm font-medium text-slate-700">Até<input type="date" value={filters.to} min={filters.from || undefined} onChange={event => setFilters({ ...filters, to: event.target.value })} className="mt-1 block rounded-xl border border-slate-300 bg-white px-3 py-2 text-slate-900 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/15" /></label>
      <button className={secondaryButtonClass}>Filtrar</button>
      {filtered && <button type="button" className={secondaryButtonClass} onClick={clear}>Limpar filtros</button>}
    </form>

    {items === null ? <PanelSkeleton lines={6} label="Carregando histórico…" /> : items.length === 0
      ? <EmptyState icon="🕘" title={filtered ? 'Nada encontrado com esses filtros' : 'Ainda não há alterações de permissões'} hint="Toda mudança de grupo, permissão, exceção ou acesso de usuário fica registrada aqui, com quem fez e quando." />
      : <>
        <div className="hidden md:block"><DataTable columns={[{ label: 'Quando' }, { label: 'Quem alterou' }, { label: 'Alvo' }, { label: 'O que mudou' }, { label: 'De → Para' }, { label: 'Origem' }]} footer={`${total} registro${total === 1 ? '' : 's'}`}>
          {items.map(item => <tr key={item.id}>
            <td className="whitespace-nowrap text-xs text-slate-600">{formatDateTime(item.createdAt)}</td>
            <td className="font-medium">{item.actorName ?? 'Sistema'}</td>
            <td><Badge tone={item.targetType === 'GROUP' ? 'blue' : 'gold'}>{item.targetType === 'GROUP' ? 'Grupo' : 'Usuário'}</Badge><span className="ml-1.5 font-medium">{item.targetName ?? '—'}</span></td>
            <td><span className="font-medium">{historyActionLabels[item.action] ?? item.action}</span>{(item.permissionKey || item.field) && <span className="block text-xs text-slate-500">{item.permissionKey ? item.permissionLabel ?? permissionLabel(item.permissionKey) : historyFieldLabels[item.field ?? ''] ?? item.field}</span>}</td>
            <td className="text-xs"><span className="text-slate-500">{historyValue(item.previousValue)}</span> <span aria-hidden="true">→</span><span className="sr-only">para</span> <span className="font-semibold text-slate-800">{historyValue(item.newValue)}</span></td>
            <td className="text-xs text-slate-500">{item.source ?? '—'}{item.ip ? <span className="block text-slate-400">{item.ip.replace(/^::ffff:/, '')}</span> : null}</td>
          </tr>)}
        </DataTable></div>
        <ul className="space-y-2 md:hidden" aria-label="Histórico de permissões">
          {items.map(item => <li key={item.id} className="rounded-2xl border border-slate-200 bg-white p-3 text-sm shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2"><span className="font-semibold text-slate-900">{historyActionLabels[item.action] ?? item.action}</span><span className="text-xs text-slate-500">{formatDateTime(item.createdAt)}</span></div>
            <p className="mt-1 text-xs text-slate-600"><Badge tone={item.targetType === 'GROUP' ? 'blue' : 'gold'}>{item.targetType === 'GROUP' ? 'Grupo' : 'Usuário'}</Badge> <strong>{item.targetName ?? '—'}</strong> · por {item.actorName ?? 'Sistema'}</p>
            {(item.permissionKey || item.field) && <p className="mt-1 text-xs text-slate-500">{item.permissionKey ? item.permissionLabel ?? permissionLabel(item.permissionKey) : historyFieldLabels[item.field ?? ''] ?? item.field}</p>}
            <p className="mt-1 text-xs"><span className="text-slate-500">{historyValue(item.previousValue)}</span> → <span className="font-semibold text-slate-800">{historyValue(item.newValue)}</span></p>
          </li>)}
        </ul>
        <div className="mt-4 flex items-center justify-center gap-3 text-sm text-slate-600">
          <button type="button" className={secondaryButtonClass} disabled={page <= 1} onClick={() => void load(page - 1, applied)}>‹ Anterior</button>
          <span>Página {page} de {pages}</span>
          <button type="button" className={secondaryButtonClass} disabled={page >= pages} onClick={() => void load(page + 1, applied)}>Próxima ›</button>
        </div>
      </>}
  </div>;
}
