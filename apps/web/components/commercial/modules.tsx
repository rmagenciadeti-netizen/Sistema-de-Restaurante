'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, errorMessage, formatMoney } from '../../lib/api';
import { buttonClass, Check, Field, Notice, panelClass, secondaryButtonClass, Select } from '../app-shell';
import { Badge, DataTable, EmptyState, textareaClass } from '../ui';
import { fromDateInput, MultiPick, num, ReasonDialog, Section, statusLabels, statusTone, toDateInput, type ModuleRow } from './common';

const billingLabels = { MONTHLY: 'Mensal', ANNUAL: 'Anual', ONE_TIME: 'Valor único', FREE: 'Gratuito' } as const;
const blank = () => ({ key: '', name: '', description: '', category: 'Geral', icon: '', billing: 'MONTHLY' as ModuleRow['billing'], monthlyPrice: '0', annualPrice: '0', oneTimePrice: '0', promoPrice: '', promoStartsAt: '', promoEndsAt: '', standalone: true, dependsOn: [] as string[], status: 'ACTIVE' as ModuleRow['status'] });
type Pending = { module: ModuleRow; action: 'BLOCK' | 'UNBLOCK' | 'ACTIVATE' | 'DEACTIVATE' | 'ARCHIVE' };
const actionText = { BLOCK: 'Bloquear globalmente', UNBLOCK: 'Desbloquear', ACTIVATE: 'Ativar', DEACTIVATE: 'Desativar', ARCHIVE: 'Arquivar' };
const homologationLabels: Record<string, string> = { IN_DEVELOPMENT: 'Em desenvolvimento', AWAITING_HOMOLOGATION: 'Aguardando homologação', IN_REVIEW: 'Em análise', APPROVED: 'Aprovado', REJECTED: 'Rejeitado', PUBLISHED: 'Publicado', SUSPENDED: 'Suspenso' };
const featureCount = (value: unknown) => Array.isArray(value) ? value.length : value ? 1 : 0;

type ModuleClientRow = {
  id: string; tenantId: string; moduleKey: string; source: string; blocked: boolean; free: boolean; startsAt: string | null; endsAt: string | null;
  tenant: { id: string; name: string; status: string; license: { status: string; validUntil: string | null } | null };
};

function ModuleClients({ module, onClose }: { module: ModuleRow; onClose: () => void }) {
  const [rows, setRows] = useState<ModuleClientRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [pending, setPending] = useState<{ row: ModuleClientRow; action: 'BLOCK' | 'UNBLOCK' } | null>(null);
  const load = useCallback(async () => {
    try { setLoading(true); setRows((await api<{ items: ModuleClientRow[] }>(`/commercial/modules/${module.id}/clients`)).items); setError(''); } catch (cause) { setError(errorMessage(cause, 'Falha ao carregar os clientes do módulo')); } finally { setLoading(false); }
  }, [module.id]);
  useEffect(() => { void load(); }, [load]);
  async function confirm(reason: string) {
    if (!pending) return;
    try {
      await api(`/commercial/tenants/${pending.row.tenantId}/addons`, { method: 'PUT', body: JSON.stringify({ moduleKey: pending.row.moduleKey, action: pending.action, reason }) });
      setPending(null); await load();
    } catch (cause) { setError(errorMessage(cause, 'Falha ao alterar o acesso do cliente')); setPending(null); }
  }
  return <div role="dialog" aria-modal="true" aria-label={`Clientes do módulo ${module.name}`} className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4">
    <div className="max-h-[85vh] w-full max-w-2xl space-y-3 overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl">
      <div className="flex items-center justify-between gap-2"><h3 className="text-lg font-bold text-slate-900">Clientes — {module.name}</h3><button type="button" className={secondaryButtonClass} onClick={onClose}>Fechar</button></div>
      <p className="text-xs text-slate-500">Suspenda ou reative o acesso deste módulo para um cliente específico. Toda ação exige motivo e fica registrada na auditoria; nenhum dado é apagado.</p>
      {error && <Notice message={error} kind="error" />}
      {loading ? <p className="text-sm text-slate-500">Carregando...</p> : rows.length === 0 ? <EmptyState title="Nenhum cliente utiliza este módulo" /> : <DataTable columns={[{ label: 'Cliente' }, { label: 'Situação' }, { label: 'Origem' }, { label: 'Ações' }]}>
        {rows.map(row => <tr key={row.id} className="border-t border-slate-100">
          <td><strong>{row.tenant.name}</strong><div className="text-xs text-slate-500">Licença: {row.tenant.license ? (statusLabels[row.tenant.license.status] ?? row.tenant.license.status) : 'sem licença'}</div></td>
          <td>{row.blocked ? <Badge tone="red">Suspenso</Badge> : <Badge tone="green">Ativo</Badge>}</td>
          <td className="text-xs">{row.source === 'ADDON' ? 'Contratação avulsa' : row.source === 'OVERRIDE' ? 'Liberação manual' : 'Plano'}</td>
          <td>{row.blocked ? <button type="button" className={secondaryButtonClass} onClick={() => setPending({ row, action: 'UNBLOCK' })}>Reativar</button> : <button type="button" className={secondaryButtonClass} onClick={() => setPending({ row, action: 'BLOCK' })}>Suspender</button>}</td>
        </tr>)}
      </DataTable>}
    </div>
    {pending && <ReasonDialog title={`${pending.action === 'BLOCK' ? 'Suspender acesso' : 'Reativar acesso'}: ${pending.row.tenant.name}`} danger={pending.action === 'BLOCK'} onCancel={() => setPending(null)} onConfirm={confirm}>
      {pending.action === 'BLOCK' && <p className="text-sm text-red-700">O módulo deixa de funcionar para este cliente imediatamente. Nenhum dado é apagado.</p>}
    </ReasonDialog>}
  </div>;
}

export function ModuleCatalog() {
  const [items, setItems] = useState<ModuleRow[]>([]);
  const [form, setForm] = useState(blank);
  const [editing, setEditing] = useState<ModuleRow | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [clients, setClients] = useState<ModuleRow | null>(null);
  const [query, setQuery] = useState('');
  const [message, setMessage] = useState('');
  const [success, setSuccess] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try { setItems((await api<{ items: ModuleRow[] }>('/commercial/modules')).items); } catch (cause) { setSuccess(false); setMessage(errorMessage(cause, 'Falha ao carregar o catálogo')); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const visible = useMemo(() => items.filter(item => !query || `${item.name} ${item.key} ${item.category}`.toLowerCase().includes(query.toLowerCase())), [items, query]);
  const reset = () => { setEditing(null); setForm(blank()); };

  function edit(module: ModuleRow) {
    setEditing(module);
    setForm({ key: module.key, name: module.name, description: module.description ?? '', category: module.category, icon: module.icon ?? '', billing: module.billing, monthlyPrice: String(module.monthlyPrice), annualPrice: String(module.annualPrice), oneTimePrice: String(module.oneTimePrice), promoPrice: module.promoPrice === null ? '' : String(module.promoPrice), promoStartsAt: toDateInput(module.promoStartsAt), promoEndsAt: toDateInput(module.promoEndsAt), standalone: module.standalone, dependsOn: module.dependsOn, status: module.status });
  }
  async function save(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setMessage('');
    const body = { ...form, description: form.description || null, icon: form.icon || null, monthlyPrice: Number(form.monthlyPrice), annualPrice: Number(form.annualPrice), oneTimePrice: Number(form.oneTimePrice), promoPrice: num(form.promoPrice), promoStartsAt: fromDateInput(form.promoStartsAt), promoEndsAt: fromDateInput(form.promoEndsAt) };
    try {
      await api(editing ? `/commercial/modules/${editing.id}` : '/commercial/modules', { method: editing ? 'PUT' : 'POST', body: JSON.stringify(body) });
      setSuccess(true); setMessage('Módulo salvo.'); reset(); await load();
    } catch (cause) { setSuccess(false); setMessage(errorMessage(cause, 'Falha ao salvar o módulo')); } finally { setBusy(false); }
  }
  async function confirm(reason: string) {
    if (!pending) return;
    try {
      await api(`/commercial/modules/${pending.module.id}/state`, { method: 'PATCH', body: JSON.stringify({ action: pending.action, reason }) });
      setSuccess(true); setMessage(`${actionText[pending.action]}: ${pending.module.name}.`); setPending(null); await load();
    } catch (cause) { setSuccess(false); setMessage(errorMessage(cause, 'Falha ao alterar o módulo')); setPending(null); }
  }

  return <>
    {message && <Notice message={message} kind={success ? 'success' : 'error'} />}
    <form onSubmit={save} className={`${panelClass} mb-6 space-y-4`}>
      <div className="flex items-center justify-between"><h2 className="text-base font-bold">{editing ? `Editar módulo — ${editing.name}` : 'Novo módulo no catálogo'}</h2>{editing && <button type="button" className={secondaryButtonClass} onClick={reset}>Cancelar edição</button>}</div>
      <p className="text-xs text-slate-500">A chave técnica precisa corresponder a uma funcionalidade real do sistema. Módulos sem funcionalidade vinculada são exibidos como “não implementado” e não podem ser vendidos em planos nem contratados.</p>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <Field label="Chave técnica" required disabled={Boolean(editing)} value={form.key} onChange={event => setForm({ ...form, key: event.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, '-') })} />
        <Field label="Nome" required value={form.name} onChange={event => setForm({ ...form, name: event.target.value })} />
        <Field label="Categoria" required value={form.category} onChange={event => setForm({ ...form, category: event.target.value })} />
        <Field label="Ícone (emoji)" maxLength={8} value={form.icon} onChange={event => setForm({ ...form, icon: event.target.value })} />
        <Select label="Cobrança" value={form.billing} onChange={event => setForm({ ...form, billing: event.target.value as ModuleRow['billing'] })}>{Object.entries(billingLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</Select>
        <Field label="Valor mensal (R$)" type="number" min={0} step="0.01" value={form.monthlyPrice} onChange={event => setForm({ ...form, monthlyPrice: event.target.value })} />
        <Field label="Valor anual (R$)" type="number" min={0} step="0.01" value={form.annualPrice} onChange={event => setForm({ ...form, annualPrice: event.target.value })} />
        <Field label="Valor único (R$)" type="number" min={0} step="0.01" value={form.oneTimePrice} onChange={event => setForm({ ...form, oneTimePrice: event.target.value })} />
        <Field label="Preço promocional mensal (R$)" type="number" min={0} step="0.01" value={form.promoPrice} onChange={event => setForm({ ...form, promoPrice: event.target.value })} />
        <Field label="Promoção início" type="datetime-local" value={form.promoStartsAt} onChange={event => setForm({ ...form, promoStartsAt: event.target.value })} />
        <Field label="Promoção término" type="datetime-local" value={form.promoEndsAt} onChange={event => setForm({ ...form, promoEndsAt: event.target.value })} />
        <Select label="Situação" value={form.status} onChange={event => setForm({ ...form, status: event.target.value as ModuleRow['status'] })}>{['DRAFT', 'ACTIVE', 'INACTIVE', 'ARCHIVED'].map(value => <option key={value} value={value}>{statusLabels[value]}</option>)}</Select>
      </div>
      <label className="block text-sm font-medium text-slate-700">Descrição<textarea className={textareaClass} rows={2} maxLength={500} value={form.description} onChange={event => setForm({ ...form, description: event.target.value })} /></label>
      <Check label="Disponível para contratação avulsa" checked={form.standalone} onChange={event => setForm({ ...form, standalone: event.target.checked })} />
      <MultiPick label="Depende de outros módulos" options={items.filter(item => item.key !== form.key).map(item => ({ key: item.key, name: item.name }))} value={form.dependsOn} onChange={dependsOn => setForm({ ...form, dependsOn })} />
      <button className={buttonClass} disabled={busy}>{busy ? 'Salvando...' : editing ? 'Salvar módulo' : 'Criar módulo'}</button>
    </form>
    <Section title={`Catálogo de módulos (${visible.length})`} actions={<input type="search" placeholder="Buscar módulo…" value={query} onChange={event => setQuery(event.target.value)} className="rounded-xl border border-slate-300 px-3 py-2 text-sm" aria-label="Buscar módulo" />}>
      {visible.length === 0 ? <EmptyState title="Nenhum módulo encontrado" /> : <DataTable columns={[{ label: 'Módulo' }, { label: 'Situação' }, { label: 'Preço' }, { label: 'Planos' }, { label: 'Clientes' }, { label: 'Ações' }]}>
        {visible.map(module => <tr key={module.id} className="align-top">
          <td><strong>{module.icon} {module.name}</strong><div className="text-xs text-slate-500">{module.key} · {module.category}</div>{(module.dependsOn ?? []).length > 0 && <div className="text-xs text-slate-500">Depende: {(module.dependsOn ?? []).join(', ')}</div>}{(module.submodules ?? []).length > 0 && <div className="text-xs text-slate-500">Submódulos: {(module.submodules ?? []).map(item => item.name).join(', ')}</div>}{module.homologation && <div className="text-xs text-slate-500">Homologação: {module.homologation.version ? `v${module.homologation.version} · ` : ''}{homologationLabels[module.homologation.status] ?? module.homologation.status}{featureCount(module.homologation.features) > 0 ? ` · ${featureCount(module.homologation.features)} recurso(s)` : ''}</div>}</td>
          <td className="space-y-1"><Badge tone={statusTone(module.status)}>{statusLabels[module.status]}</Badge>{module.blocked && <Badge tone="red">Bloqueado</Badge>}{!module.featureLinked && <Badge tone="neutral">Não implementado</Badge>}</td>
          <td className="text-xs">{billingLabels[module.billing]}<div>{formatMoney(module.monthlyPrice)}/mês · {formatMoney(module.annualPrice)}/ano</div>{module.promoPrice !== null && <div className="text-brand-700">Promo {formatMoney(module.promoPrice)}</div>}</td>
          <td className="text-xs">{module.plans.length === 0 ? '—' : module.plans.map(plan => `${plan.name}${plan.optional ? ' (opcional)' : ''}`).join(', ')}</td>
          <td><button type="button" className="text-sm font-medium text-brand-700 underline disabled:no-underline disabled:opacity-60" disabled={module.tenants === 0} onClick={() => setClients(module)}>{module.tenants} cliente(s)</button></td>
          <td><div className="flex flex-wrap gap-1">
            <button type="button" className={secondaryButtonClass} onClick={() => edit(module)}>Editar</button>
            {module.featureLinked && <button type="button" className={secondaryButtonClass} onClick={() => setPending({ module, action: module.blocked ? 'UNBLOCK' : 'BLOCK' })}>{module.blocked ? 'Desbloquear' : 'Bloquear'}</button>}
            {module.status !== 'ACTIVE' && module.status !== 'ARCHIVED' && <button type="button" className={secondaryButtonClass} onClick={() => setPending({ module, action: 'ACTIVATE' })}>Ativar</button>}
            {module.status === 'ACTIVE' && <button type="button" className={secondaryButtonClass} onClick={() => setPending({ module, action: 'DEACTIVATE' })}>Desativar</button>}
            {module.status !== 'ARCHIVED' && <button type="button" className={secondaryButtonClass} onClick={() => setPending({ module, action: 'ARCHIVE' })}>Arquivar</button>}
          </div></td>
        </tr>)}
      </DataTable>}
    </Section>
    {clients && <ModuleClients module={clients} onClose={() => setClients(null)} />}
    {pending && <ReasonDialog title={`${actionText[pending.action]}: ${pending.module.name}`} danger={pending.action === 'BLOCK' || pending.action === 'ARCHIVE'} onCancel={() => setPending(null)} onConfirm={confirm}>
      {pending.action === 'BLOCK' && <p className="text-sm text-red-700">O bloqueio global impede o acesso de todos os clientes a este módulo imediatamente. Nenhum dado é apagado.</p>}
      {(pending.action === 'DEACTIVATE' || pending.action === 'ARCHIVE') && <p className="text-sm text-slate-600">O módulo deixa de ser oferecido para novas contratações; clientes atuais mantêm o acesso e o histórico.</p>}
    </ReasonDialog>}
  </>;
}
