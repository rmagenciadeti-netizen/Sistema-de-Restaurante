'use client';

import { useCallback, useMemo, useState } from 'react';
import { api, formatDateTime } from '../../lib/api';
import { holds, permissionLabel } from '../../lib/access';
import { useAutoLoad } from '../../lib/use-auto-load';
import { useAccess } from '../../lib/use-access';
import { accessErrorMessage, diffSets, effectiveSet, groupBaseline, overridesFor, relativeTime, roleLabels, sameSet } from '../../lib/access-ui';
import type { AccessGroup, CatalogResponse, UserPermissions } from '../../lib/types-access';
import { Notice, panelClass, secondaryButtonClass } from '../app-shell';
import { Badge, DataTable, PanelSkeleton, dangerButtonClass } from '../ui';
import { GroupChip, SaveBar, StatusBadge } from './common';
import { PermissionTree } from './permission-tree';

type Flash = { text: string; kind: 'error' | 'success' };
type Props = {
  userId: string;
  catalog: CatalogResponse | null;
  // Groups of the restaurant (for the colour and icon of the user's group).
  groups: AccessGroup[];
  can: (permission: string) => boolean;
  onBack: () => void;
  onChanged: () => Promise<void>;
};

// Effective permissions of one person (what the group gives plus individual exceptions), with the editor for those exceptions.
export function UserAccessPanel({ userId, catalog, groups, can, onBack, onChanged }: Props) {
  const access = useAccess();
  const [data, setData] = useState<UserPermissions | null>(null);
  const [draft, setDraft] = useState<Set<string>>(() => new Set());
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [flash, setFlash] = useState<Flash | null>(null);
  const ok = (text: string) => setFlash({ text, kind: 'success' });
  const fail = (error: unknown, fallback: string) => setFlash({ text: accessErrorMessage(error, fallback), kind: 'error' });
  const locked = useCallback((key: string) => !holds(access, key), [access]);

  const load = useCallback(async () => {
    try {
      const result = await api<UserPermissions>(`/access/users/${userId}/permissions`);
      setData(result); setDraft(effectiveSet(result.permissions)); setReason('');
    } catch (error) { fail(error, 'Não foi possível carregar as permissões do usuário'); }
  }, [userId]);
  useAutoLoad(load);

  const initial = useMemo(() => (data ? effectiveSet(data.permissions) : new Set<string>()), [data]);
  const groupSet = useMemo(() => (data ? groupBaseline(data.permissions) : new Set<string>()), [data]);
  const keys = useMemo(() => data?.permissions.map(item => item.key) ?? [], [data]);
  const dirty = data !== null && !sameSet(draft, initial);
  const change = diffSets(initial, draft);
  const editable = Boolean(data && data.editable && !data.fullAccess && can('access.assignments:edit'));
  const exceptionsAfter = data ? overridesFor(groupSet, draft, keys) : { grants: [], denies: [] };

  async function save() {
    if (!data) return;
    setBusy(true); setFlash(null);
    try {
      const result = await api<{ changed: number }>(`/access/users/${userId}/overrides`, { method: 'PUT', body: JSON.stringify({ ...exceptionsAfter, ...(reason.trim() ? { reason: reason.trim() } : {}) }) });
      ok(`Exceções salvas (${result.changed} alteraç${result.changed === 1 ? 'ão' : 'ões'}). Se a pessoa estiver usando o sistema, a mudança chega na hora.`);
      await load(); await onChanged();
    } catch (error) { fail(error, 'Não foi possível salvar as exceções'); } finally { setBusy(false); }
  }
  async function restore() {
    if (!data || !window.confirm(`Remover todas as exceções de ${data.user.name}? Ela volta a ter exatamente as permissões do grupo.`)) return;
    setBusy(true); setFlash(null);
    try { await api(`/access/users/${userId}/overrides`, { method: 'DELETE' }); ok('Exceções removidas: o usuário volta a herdar as permissões do grupo.'); await load(); await onChanged(); }
    catch (error) { fail(error, 'Não foi possível restaurar as permissões do grupo'); } finally { setBusy(false); }
  }
  async function revoke() {
    if (!data || !window.confirm(`Encerrar as sessões de ${data.user.name}? A pessoa precisará entrar de novo em todos os aparelhos.`)) return;
    setBusy(true); setFlash(null);
    try { await api(`/access/users/${userId}/revoke-sessions`, { method: 'POST' }); ok('Sessões encerradas.'); }
    catch (error) { fail(error, 'Não foi possível encerrar as sessões'); } finally { setBusy(false); }
  }

  return <div>
    <button type="button" onClick={() => { if (!dirty || window.confirm('Há exceções não salvas. Descartar e voltar?')) onBack(); }} className="mb-3 text-sm font-semibold text-brand-700">‹ Voltar aos usuários</button>
    {flash && <Notice message={flash.text} kind={flash.kind} />}
    {!data && !flash && <PanelSkeleton lines={5} label="Carregando permissões…" />}
    {data && <>
      <header className="rm-gold-card mb-4 flex flex-wrap items-center gap-3 bg-neutral-950/90 p-4 text-white">
        <div className="min-w-0 flex-1">
          <h2 className="flex flex-wrap items-center gap-2 text-lg font-bold"><span className="truncate">{data.user.name}</span><StatusBadge status={data.user.status} /></h2>
          <p className="mt-0.5 truncate text-sm text-neutral-300">{data.user.username ? `@${data.user.username} · ` : ''}{data.user.email}</p>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-neutral-300"><GroupChip group={data.group ? groups.find(item => item.id === data.group!.id) ?? { name: data.group.name } : null} /><span>Perfil: {roleLabels[data.user.role] ?? data.user.role}</span><span>· Último acesso: {relativeTime(data.user.lastAccessAt)}</span>{data.overrides.length > 0 && <Badge tone="gold">{data.overrides.length} exceç{data.overrides.length === 1 ? 'ão' : 'ões'}</Badge>}</div>
        </div>
        <div className="flex flex-wrap gap-2">
          {can('access.assignments:edit') && data.editable && data.overrides.length > 0 && <button type="button" className={`${secondaryButtonClass} !border-white/25 !bg-transparent !text-neutral-100 hover:!bg-white/10`} onClick={() => void restore()} disabled={busy}>Restaurar permissões do grupo</button>}
          {can('access.assignments:manage') && <button type="button" className={dangerButtonClass} onClick={() => void revoke()} disabled={busy}>Encerrar sessões</button>}
        </div>
      </header>

      {data.fullAccess && <Notice message="Este usuário está no grupo Administrador: tem acesso completo e não aceita exceções individuais." kind="success" />}
      {!data.fullAccess && !editable && <Notice message={can('access.assignments:edit') ? 'Você pode apenas consultar as permissões deste usuário: você não pode alterar a si mesmo nem quem tem permissões iguais ou superiores às suas.' : 'Seu perfil pode apenas consultar as permissões dos usuários.'} />}
      {data.group && !data.fullAccess && <p className="mb-3 text-xs text-slate-600">As permissões abaixo são as do grupo <strong>{data.group.name}</strong>. Marque ou desmarque para criar uma <strong>exceção só para este usuário</strong>; o grupo e os outros usuários não mudam.</p>}

      {catalog ? <PermissionTree catalog={catalog} selected={draft} baseline={initial} groupSet={data.fullAccess ? undefined : groupSet} onChange={setDraft} readOnly={!editable} locked={locked} /> : <PanelSkeleton lines={6} label="Carregando permissões…" />}

      {dirty && <section className={`${panelClass} mt-4`}>
        <label className="block text-sm font-medium text-slate-700">Motivo das exceções (opcional, fica no histórico)
          <textarea rows={2} maxLength={300} value={reason} onChange={event => setReason(event.target.value)} className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-slate-900 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/15" placeholder="Ex.: cobre o caixa nas sextas à noite." />
        </label>
      </section>}
      <SaveBar visible={editable && dirty} busy={busy} onSave={() => void save()} onDiscard={() => setDraft(new Set(initial))} saveLabel="Salvar exceções"
        summary={<><strong>{change.added.length}</strong> a liberar · <strong>{change.removed.length}</strong> a retirar. Ficam {exceptionsAfter.grants.length + exceptionsAfter.denies.length} exceç{exceptionsAfter.grants.length + exceptionsAfter.denies.length === 1 ? 'ão' : 'ões'} para este usuário.</>} />

      <section className="mt-6">
        <h3 className="mb-2 text-base font-bold text-slate-900">Exceções individuais atuais</h3>
        {data.overrides.length === 0 ? <p className="rounded-2xl border border-dashed border-slate-300 bg-white px-4 py-6 text-center text-sm text-slate-500">Nenhuma exceção: este usuário tem exatamente as permissões do grupo.</p>
          : <DataTable columns={[{ label: 'Permissão' }, { label: 'Exceção' }, { label: 'Motivo' }, { label: 'Quem e quando' }]}>
            {data.overrides.map(item => <tr key={item.permissionKey}>
              <td className="font-medium">{permissionLabel(item.permissionKey)}</td>
              <td><Badge tone={item.effect === 'GRANT' ? 'green' : 'red'}>{item.effect === 'GRANT' ? 'Liberada' : 'Retirada'}</Badge></td>
              <td className="text-xs text-slate-600">{item.reason ?? '—'}</td>
              <td className="text-xs text-slate-600">{item.createdBy ?? '—'}<span className="block text-slate-400">{formatDateTime(item.updatedAt)}</span></td>
            </tr>)}
          </DataTable>}
      </section>
    </>}
  </div>;
}
