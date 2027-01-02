'use client';

import { useCallback, useEffect, useState } from 'react';
import type { ComponentProps, ReactNode } from 'react';
import Link from 'next/link';
import { AppShell } from '../app-shell';
import { Badge as UiBadge, DataTable, EmptyState, PageHeader, PanelSkeleton, StatCard, Tabs } from '../ui';
import { api as apiFetch, errorMessage, formatDateTime, formatMoney } from '../../lib/api';
import { PlanEditModal } from './plan-edit-modal';

type BadgeTone = NonNullable<ComponentProps<typeof UiBadge>['tone']>;
const BADGE_TONES: Record<string, BadgeTone> = { success: 'green', danger: 'red', warning: 'amber' };
function Badge({ tone = 'neutral', children }: { tone?: string; children: ReactNode }) {
  return <UiBadge tone={BADGE_TONES[tone] ?? (tone as BadgeTone)}>{children}</UiBadge>;
}

function api<T>(path: string, options: Omit<RequestInit, 'body'> & { body?: unknown } = {}): Promise<T> {
  const { body, ...rest } = options;
  return apiFetch<T>(path, { ...rest, body: body === undefined ? undefined : JSON.stringify(body) });
}

const TABS = [
  { key: 'overview', label: 'Visão geral' },
  { key: 'site', label: 'Gestão do site' },
  { key: 'plans', label: 'Planos e publicação' },
  { key: 'modules', label: 'Catálogo de módulos', href: '/commercial?tab=modules' },
  { key: 'customers', label: 'Clientes e assinaturas', href: '/commercial?tab=billing' },
  { key: 'proposals', label: 'Propostas' },
  { key: 'contracts', label: 'Contratos', href: '/contracts' },
  { key: 'payments', label: 'Checkouts e pagamentos' },
  { key: 'gateways', label: 'Integrações financeiras' },
  { key: 'marketing', label: 'Marketing' },
  { key: 'leads', label: 'Leads e funil' },
  { key: 'coupons', label: 'Cupons', href: '/commercial?tab=coupons' },
  { key: 'media', label: 'Mídia' },
  { key: 'content', label: 'Conteúdo' },
  { key: 'settings', label: 'Configurações' },
  { key: 'reports', label: 'Relatórios' },
] as const;
type TabKey = (typeof TABS)[number]['key'];

function useLoad<T>(path: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const load = useCallback(async () => {
    if (!path) { setLoading(false); return; }
    setLoading(true); setError('');
    try { setData(await api<T>(path)); } catch (cause) { setError(errorMessage(cause, 'Falha ao carregar dados.')); }
    finally { setLoading(false); }
  }, [path]);
  useEffect(() => { load(); }, [load]);
  return { data, error, loading, reload: load, setData };
}

function Notice({ error, success }: { error?: string; success?: string }) {
  if (!error && !success) return null;
  return <p role={error ? 'alert' : 'status'} className={`mb-4 rounded-xl border px-4 py-3 text-sm ${error ? 'border-red-300 bg-red-50 text-red-800' : 'border-emerald-300 bg-emerald-50 text-emerald-800'}`}>{error || success}</p>;
}

function OverviewTab() {
  const { data, error, loading, reload } = useLoad<{ metrics: Record<string, number>; pages: Record<string, number>; checkoutsPending: number; leadsNew: number; proposalsOpen: number; providers: { provider: string; name: string; environment: string; status: string; lastTestOk: boolean | null }[] }>('/site-admin/overview');
  if (loading) return <PanelSkeleton lines={6} />;
  if (error) return <div><Notice error={error} /><button className="rm-btn-secondary rounded-lg border px-4 py-2 text-sm" onClick={reload}>Tentar novamente</button></div>;
  const m = data?.metrics ?? {};
  const providers = data?.providers ?? [];
  const providersReady = providers.filter(item => ['CONFIGURED', 'CONNECTED'].includes(item.status)).length;
  return <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
    <StatCard label="Páginas publicadas" value={data?.pages?.ACTIVE ?? 0} icon="🌐" />
    <StatCard label="Leads novos" value={data?.leadsNew ?? 0} icon="👤" />
    <StatCard label="Propostas abertas" value={data?.proposalsOpen ?? 0} icon="📄" />
    <StatCard label="Checkouts pendentes" value={data?.checkoutsPending ?? 0} icon="💳" />
    <StatCard label="Contratações (mês)" value={m.provisionedThisMonth ?? 0} icon="🏪" />
    <StatCard label="Receita confirmada (mês)" value={formatMoney(m.revenueThisMonth ?? 0)} icon="💰" />
    <StatCard label="Checkouts (mês)" value={m.checkoutsThisMonth ?? 0} icon="🧾" />
    <StatCard label="Provedores prontos" value={`${providersReady} / ${providers.length}`} hint="Demais aguardam credenciais/homologação" icon="🏦" />
  </div>;
}

function SiteTab() {
  const { data, error, loading, reload } = useLoad<{ items: any[] }>('/site-admin/pages');
  const [selected, setSelected] = useState<any>(null);
  const [form, setForm] = useState({ title: '', headline: '', subheadline: '', seoTitle: '', seoDescription: '', draftContent: '' });
  const [feedback, setFeedback] = useState<{ error?: string; success?: string }>({});
  const [newPage, setNewPage] = useState({ slug: '', kind: 'CUSTOM', title: '' });
  const create = async (event: React.FormEvent) => {
    event.preventDefault(); setFeedback({});
    try {
      await api('/site-admin/pages', { method: 'POST', body: { slug: newPage.slug, kind: newPage.kind, title: newPage.title } });
      setNewPage({ slug: '', kind: 'CUSTOM', title: '' }); setFeedback({ success: 'Página criada como rascunho.' }); await reload();
    } catch (cause) { setFeedback({ error: errorMessage(cause, 'Falha ao criar página.') }); }
  };
  const open = (page: any) => { setSelected(page); setForm({ title: page.title ?? '', headline: page.headline ?? '', subheadline: page.subheadline ?? '', seoTitle: page.seoTitle ?? '', seoDescription: page.seoDescription ?? '', draftContent: JSON.stringify(page.draftContent ?? { sections: [] }, null, 2) }); setFeedback({}); };
  const save = async (event: React.FormEvent) => {
    event.preventDefault(); setFeedback({});
    try {
      const draftContent = JSON.parse(form.draftContent || '{}');
      await api(`/site-admin/pages/${selected.id}`, { method: 'PUT', body: { title: form.title, headline: form.headline || null, subheadline: form.subheadline || null, seoTitle: form.seoTitle || null, seoDescription: form.seoDescription || null, draftContent } });
      setFeedback({ success: 'Rascunho salvo. Publique para atualizar o site.' }); await reload();
    } catch (cause) { setFeedback({ error: cause instanceof SyntaxError ? 'JSON do conteúdo inválido.' : errorMessage(cause, 'Falha ao salvar.') }); }
  };
  const action = async (id: string, verb: 'publish' | 'unpublish') => {
    setFeedback({});
    try { await api(`/site-admin/pages/${id}/${verb}`, { method: 'POST' }); setFeedback({ success: verb === 'publish' ? 'Página publicada.' : 'Página despublicada.' }); await reload(); }
    catch (cause) { setFeedback({ error: errorMessage(cause, 'Falha na ação.') }); }
  };
  if (loading) return <PanelSkeleton lines={6} />;
  return <div className="grid gap-4">
    <Notice {...feedback} />
    {error && <Notice error={error} />}
    <form onSubmit={create} className="rounded-2xl border border-slate-200 bg-white p-4">
      <h3 className="font-semibold">Nova página</h3>
      <div className="mt-3 grid gap-3 sm:grid-cols-4">
        <label className="text-sm">Título<input required minLength={2} className="mt-1 w-full rounded-lg border px-3 py-2" value={newPage.title} onChange={e => setNewPage({ ...newPage, title: e.target.value })} /></label>
        <label className="text-sm">Slug<input required pattern="[a-z0-9]+(?:-[a-z0-9]+)*(?:/[a-z0-9]+(?:-[a-z0-9]+)*)?" placeholder="ex: sobre-nos" className="mt-1 w-full rounded-lg border px-3 py-2" value={newPage.slug} onChange={e => setNewPage({ ...newPage, slug: e.target.value })} /></label>
        <label className="text-sm">Tipo<select className="mt-1 w-full rounded-lg border px-3 py-2" value={newPage.kind} onChange={e => setNewPage({ ...newPage, kind: e.target.value })}><option value="CUSTOM">Página institucional</option><option value="LANDING">Landing</option><option value="LEGAL">Legal</option></select></label>
        <div className="flex items-end"><button type="submit" className="w-full rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white">Criar página</button></div>
      </div>
    </form>
    <DataTable columns={[{ label: 'Página' }, { label: 'Tipo' }, { label: 'Status' }, { label: 'Atualizada' }, { label: 'Ações' }]}>
      {(data?.items ?? []).map(page => <tr key={page.id} className="border-t border-slate-100">
        <td className="px-3 py-2"><p className="font-medium">{page.title}</p><p className="text-xs text-slate-500">/{page.slug}</p></td>
        <td className="px-3 py-2 text-xs">{page.kind}</td>
        <td className="px-3 py-2"><Badge tone={page.status === 'ACTIVE' ? 'success' : 'neutral'}>{page.status === 'ACTIVE' ? 'Publicada' : 'Rascunho'}</Badge>{page.dirty && <span className="ml-1 text-xs text-amber-600">alterada</span>}</td>
        <td className="px-3 py-2 text-xs">{formatDateTime(page.updatedAt)}</td>
        <td className="px-3 py-2"><div className="flex flex-wrap gap-1.5">
          <button type="button" onClick={() => open(page)} className="rounded-lg border px-2.5 py-1.5 text-xs font-medium">Editar</button>
          {page.status !== 'ACTIVE' && <button type="button" onClick={() => action(page.id, 'publish')} className="rounded-lg bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-white">Publicar</button>}
          {page.status === 'ACTIVE' && <button type="button" onClick={() => action(page.id, 'unpublish')} className="rounded-lg border px-2.5 py-1.5 text-xs font-medium">Despublicar</button>}
        </div></td>
      </tr>)}
    </DataTable>
    {!data?.items?.length && !error && <EmptyState title="Nenhuma página cadastrada" hint="As páginas padrão são criadas no primeiro acesso." />}
    {selected && <form onSubmit={save} className="rounded-2xl border border-slate-200 bg-white p-4">
      <h3 className="font-semibold">Editar página /{selected.slug}</h3>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <label className="text-sm">Título<input className="mt-1 w-full rounded-lg border px-3 py-2" value={form.title} onChange={e => setForm({ ...form, title: e.target.value })} /></label>
        <label className="text-sm">SEO título<input className="mt-1 w-full rounded-lg border px-3 py-2" value={form.seoTitle} onChange={e => setForm({ ...form, seoTitle: e.target.value })} /></label>
        <label className="text-sm sm:col-span-2">Headline<input className="mt-1 w-full rounded-lg border px-3 py-2" value={form.headline} onChange={e => setForm({ ...form, headline: e.target.value })} /></label>
        <label className="text-sm sm:col-span-2">Subheadline<input className="mt-1 w-full rounded-lg border px-3 py-2" value={form.subheadline} onChange={e => setForm({ ...form, subheadline: e.target.value })} /></label>
        <label className="text-sm sm:col-span-2">Descrição SEO<input className="mt-1 w-full rounded-lg border px-3 py-2" value={form.seoDescription} onChange={e => setForm({ ...form, seoDescription: e.target.value })} /></label>
        <label className="text-sm sm:col-span-2">Conteúdo (JSON de seções)<textarea rows={10} className="mt-1 w-full rounded-lg border px-3 py-2 font-mono text-xs" value={form.draftContent} onChange={e => setForm({ ...form, draftContent: e.target.value })} /></label>
      </div>
      <div className="mt-3 flex gap-2"><button type="submit" className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white">Salvar rascunho</button><button type="button" onClick={() => setSelected(null)} className="rounded-lg border px-4 py-2 text-sm">Fechar</button></div>
      {selected.publishedContent && <details className="mt-3 text-xs text-slate-600"><summary className="cursor-pointer">Ver conteúdo publicado</summary><pre className="mt-2 max-h-60 overflow-auto rounded bg-slate-50 p-2">{JSON.stringify(selected.publishedContent, null, 2)}</pre></details>}
    </form>}
  </div>;
}

function PlansTab() {
  const { data, error, loading, reload } = useLoad<{ items: any[] }>('/site-admin/plans/publication');
  const [feedback, setFeedback] = useState<{ error?: string; success?: string }>({});
  const [editing, setEditing] = useState<{ id: string; name: string; published: boolean; view?: 'form' | 'history' } | null>(null);
  const act = async (path: string, message: string) => {
    setFeedback({});
    try { await api(path, { method: 'POST' }); setFeedback({ success: message }); await reload(); } catch (cause) { setFeedback({ error: errorMessage(cause, 'Falha na ação.') }); }
  };
  if (loading) return <PanelSkeleton lines={5} />;
  const actions = (plan: any, wrap: boolean) => (
    <div className={`flex items-center gap-1.5 ${wrap ? 'flex-wrap' : 'flex-nowrap'}`}>
      <button type="button" onClick={() => act(`/site-admin/plans/${plan.id}/publish`, `${plan.name} publicado no site.`)} className="rm-plan-btn rm-plan-btn-publish">Publicar no site</button>
      {plan.publishedVersion && <button type="button" onClick={() => act(`/site-admin/plans/${plan.id}/unpublish`, `${plan.name} removido do site.`)} className="rm-plan-btn rm-plan-btn-unpublish">Despublicar</button>}
      <button type="button" onClick={() => { setFeedback({}); setEditing({ id: plan.id, name: plan.name, published: Boolean(plan.publishedVersion), view: 'form' }); }} className="rm-plan-btn rm-plan-btn-edit">EDITAR</button>
      <button type="button" onClick={() => { setFeedback({}); setEditing({ id: plan.id, name: plan.name, published: Boolean(plan.publishedVersion), view: 'history' }); }} className="rm-plan-btn rm-plan-btn-ghost">Histórico</button>
    </div>
  );
  return <div className="grid gap-4">
    <Notice {...feedback} />{error && <Notice error={error} />}
    <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-sm text-slate-600">Publique a versão atual do plano para o site comercial. Use <strong>Editar</strong> para alterar preços, módulos, funcionalidades e limites de cada plano. O catálogo completo fica em <Link href="/plans" className="font-medium text-brand-700 underline">Planos e preços</Link>.</p><button type="button" onClick={() => act('/site-admin/plans/seed-initial', 'Planos iniciais verificados/criados.')} className="rounded-lg border px-3 py-2 text-xs font-medium">Criar planos iniciais ausentes</button></div>
    <div className="hidden lg:block">
      <DataTable columns={[{ label: 'Plano' }, { label: 'Versão publicada' }, { label: 'Status' }, { label: 'Ações' }]}>
        {(data?.items ?? []).map(plan => <tr key={plan.id} className="border-t border-slate-100">
          <td className="px-3 py-2"><p className="font-medium">{plan.name}</p><p className="text-xs text-slate-500">{plan.moduleCount} módulos · {plan.priceCount} preços</p></td>
          <td className="px-3 py-2 text-xs">{plan.publishedVersion ? `v${plan.publishedVersion} · ${formatDateTime(plan.publishedAt)}` : 'Não publicado'}</td>
          <td className="px-3 py-2"><Badge tone={plan.publishedVersion ? 'success' : 'neutral'}>{plan.publishedVersion ? 'Publicado' : 'Rascunho'}</Badge>{plan.dirty && <span className="mt-1 block text-xs text-amber-600">mudanças não publicadas</span>}</td>
          <td className="px-3 py-2">{actions(plan, false)}</td>
        </tr>)}
      </DataTable>
    </div>
    <div className="grid gap-3 lg:hidden">
      {(data?.items ?? []).map(plan => <article key={plan.id} className="rounded-2xl border border-brand-500/40 bg-white p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div><p className="font-semibold">{plan.name}</p><p className="text-xs text-slate-500">{plan.moduleCount} módulos · {plan.priceCount} preços</p></div>
          <Badge tone={plan.publishedVersion ? 'success' : 'neutral'}>{plan.publishedVersion ? 'Publicado' : 'Rascunho'}</Badge>
        </div>
        <p className="mt-2 text-xs text-slate-500">{plan.publishedVersion ? `v${plan.publishedVersion} · ${formatDateTime(plan.publishedAt)}` : 'Não publicado'}</p>
        {plan.dirty && <p className="mt-1 text-xs text-amber-600">mudanças não publicadas</p>}
        <div className="mt-3">{actions(plan, true)}</div>
      </article>)}
    </div>
    {editing && <PlanEditModal
      key={`${editing.id}-${editing.view ?? 'form'}`}
      planId={editing.id}
      planName={editing.name}
      published={editing.published}
      initialView={editing.view}
      onSaved={message => { setFeedback({ success: message }); }}
      onClose={() => { setEditing(null); void reload(); }}
    />}
  </div>;
}

function ProposalsTab() {
  const { data, error, loading, reload } = useLoad<{ items: any[] }>('/site-admin/proposals');
  const plans = useLoad<{ items: any[] }>('/site-admin/plans/publication');
  const [form, setForm] = useState({ planId: '', billingPeriod: 'MONTHLY', company: '', contactName: '', email: '', phone: '', discount: '0', validUntil: '', notes: '' });
  const [feedback, setFeedback] = useState<{ error?: string; success?: string }>({});
  const [link, setLink] = useState('');
  const create = async (event: React.FormEvent) => {
    event.preventDefault(); setFeedback({});
    try {
      const result = await api<{ proposal: any }>('/site-admin/proposals', { method: 'POST', body: { planId: form.planId, billingPeriod: form.billingPeriod, company: form.company, contactName: form.contactName, email: form.email, phone: form.phone, discount: Number(form.discount) || 0, ...(form.validUntil ? { validUntil: new Date(form.validUntil).toISOString() } : {}), ...(form.notes.trim() ? { notes: form.notes.trim() } : {}) } });
      setLink(result.proposal.link); setFeedback({ success: `Proposta criada: ${result.proposal.link}` }); await reload();
    } catch (cause) { setFeedback({ error: errorMessage(cause, 'Falha ao criar proposta.') }); }
  };
  const send = async (id: string) => { try { const result = await api<{ proposal: any }>(`/site-admin/proposals/${id}/send`, { method: 'POST' }); setLink(result.proposal.link); setFeedback({ success: 'Proposta marcada como enviada.' }); await reload(); } catch (cause) { setFeedback({ error: errorMessage(cause, 'Falha ao enviar.') }); } };
  const setStatus = async (id: string, status: 'ACCEPTED' | 'REJECTED' | 'CANCELLED') => { setFeedback({}); try { await api(`/site-admin/proposals/${id}`, { method: 'PATCH', body: { status } }); setFeedback({ success: status === 'ACCEPTED' ? 'Proposta aprovada.' : status === 'REJECTED' ? 'Proposta recusada.' : 'Proposta cancelada.' }); await reload(); } catch (cause) { setFeedback({ error: errorMessage(cause, 'Falha ao atualizar status.') }); } };
  return <div className="grid gap-4">
    <Notice {...feedback} />{error && <Notice error={error} />}
    <form onSubmit={create} className="rounded-2xl border border-slate-200 bg-white p-4">
      <h3 className="font-semibold">Nova proposta</h3>
      <div className="mt-3 grid gap-3 sm:grid-cols-3">
        <label className="text-sm">Plano<select required className="mt-1 w-full rounded-lg border px-3 py-2" value={form.planId} onChange={e => setForm({ ...form, planId: e.target.value })}><option value="">Selecione</option>{(plans.data?.items ?? []).map(plan => <option key={plan.id} value={plan.id}>{plan.name}</option>)}</select></label>
        <label className="text-sm">Período<select className="mt-1 w-full rounded-lg border px-3 py-2" value={form.billingPeriod} onChange={e => setForm({ ...form, billingPeriod: e.target.value })}><option value="MONTHLY">Mensal</option><option value="ANNUAL">Anual</option></select></label>
        <label className="text-sm">Desconto (R$)<input type="number" min="0" step="0.01" className="mt-1 w-full rounded-lg border px-3 py-2" value={form.discount} onChange={e => setForm({ ...form, discount: e.target.value })} /></label>
        <label className="text-sm">Empresa<input required className="mt-1 w-full rounded-lg border px-3 py-2" value={form.company} onChange={e => setForm({ ...form, company: e.target.value })} /></label>
        <label className="text-sm">Contato<input required className="mt-1 w-full rounded-lg border px-3 py-2" value={form.contactName} onChange={e => setForm({ ...form, contactName: e.target.value })} /></label>
        <label className="text-sm">E-mail<input required type="email" className="mt-1 w-full rounded-lg border px-3 py-2" value={form.email} onChange={e => setForm({ ...form, email: e.target.value })} /></label>
        <label className="text-sm">Telefone<input required className="mt-1 w-full rounded-lg border px-3 py-2" value={form.phone} onChange={e => setForm({ ...form, phone: e.target.value })} /></label>
        <label className="text-sm">Validade<input type="date" className="mt-1 w-full rounded-lg border px-3 py-2" value={form.validUntil} onChange={e => setForm({ ...form, validUntil: e.target.value })} /></label>
        <label className="text-sm">Observações<input className="mt-1 w-full rounded-lg border px-3 py-2" value={form.notes} onChange={e => setForm({ ...form, notes: e.target.value })} /></label>
      </div>
      <button type="submit" className="mt-3 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white">Criar proposta</button>
    </form>
    {link && <p className="text-xs">Link público: <a className="break-all text-brand-700 underline" href={link} target="_blank" rel="noreferrer">{link}</a></p>}
    {loading ? <PanelSkeleton /> : <DataTable columns={[{ label: 'Proposta' }, { label: 'Empresa' }, { label: 'Plano' }, { label: 'Status' }, { label: 'Ações' }]}>
      {(data?.items ?? []).map(item => <tr key={item.id} className="border-t border-slate-100">
        <td className="px-3 py-2 text-xs font-mono">{item.number}</td><td className="px-3 py-2">{item.company}<p className="text-xs text-slate-500">{item.contactName} · {item.email}</p></td>
        <td className="px-3 py-2 text-xs">{item.plan?.name} · {item.billingPeriod === 'ANNUAL' ? 'Anual' : 'Mensal'}</td><td className="px-3 py-2"><Badge tone={item.status === 'ACCEPTED' || item.status === 'CONVERTED' ? 'success' : item.status === 'REJECTED' || item.status === 'CANCELLED' || item.status === 'EXPIRED' ? 'danger' : 'neutral'}>{item.status}</Badge></td>
        <td className="px-3 py-2"><div className="flex flex-wrap gap-1.5"><button type="button" onClick={() => send(item.id)} className="rounded-lg bg-slate-900 px-2.5 py-1.5 text-xs text-white">Enviar</button><a href={item.link} target="_blank" rel="noreferrer" className="rounded-lg border px-2.5 py-1.5 text-xs">Abrir link</a>{['DRAFT', 'SENT', 'VIEWED', 'NEGOTIATION'].includes(item.status) && <><button type="button" onClick={() => setStatus(item.id, 'ACCEPTED')} className="rounded-lg border px-2.5 py-1.5 text-xs">Aprovar</button><button type="button" onClick={() => setStatus(item.id, 'REJECTED')} className="rounded-lg border px-2.5 py-1.5 text-xs">Recusar</button><button type="button" onClick={() => setStatus(item.id, 'CANCELLED')} className="rounded-lg border px-2.5 py-1.5 text-xs">Cancelar</button></>}</div></td>
      </tr>)}
    </DataTable>}
    {!loading && !data?.items?.length && !error && <EmptyState title="Nenhuma proposta ainda" hint="Crie a primeira proposta no formulário acima." />}
  </div>;
}

function PaymentsTab() {
  const { data, error, loading, reload } = useLoad<{ items: any[]; total: number }>('/site-admin/checkouts');
  const [feedback, setFeedback] = useState<{ error?: string; success?: string }>({});
  const act = async (path: string, message: string) => { setFeedback({}); try { await api(path, { method: 'POST' }); setFeedback({ success: message }); await reload(); } catch (cause) { setFeedback({ error: errorMessage(cause, 'Falha na ação.') }); } };
  if (loading) return <PanelSkeleton lines={5} />;
  return <div className="grid gap-4">
    <Notice {...feedback} />{error && <Notice error={error} />}
    <DataTable columns={[{ label: 'Protocolo' }, { label: 'Empresa' }, { label: 'Valor' }, { label: 'Status' }, { label: 'Criado' }, { label: 'Ações' }]}>
      {(data?.items ?? []).map(item => <tr key={item.id} className="border-t border-slate-100">
        <td className="px-3 py-2 font-mono text-xs">{item.protocol}</td><td className="px-3 py-2">{item.company}<p className="text-xs text-slate-500">{item.email}</p></td>
        <td className="px-3 py-2 tabular-nums">{formatMoney(item.totalDue)}</td><td className="px-3 py-2"><Badge tone={item.status === 'PROVISIONED' ? 'success' : item.status === 'FAILED' ? 'danger' : 'neutral'}>{item.status}</Badge>{item.lastError && <p className="mt-1 max-w-xs text-xs text-red-600">{item.lastError}</p>}</td>
        <td className="px-3 py-2 text-xs">{formatDateTime(item.createdAt)}</td>
        <td className="px-3 py-2"><div className="flex flex-wrap gap-1.5">{item.status === 'AWAITING_PROVIDER' || item.status === 'PENDING_PAYMENT' ? <button type="button" onClick={() => act(`/site-admin/checkouts/${item.id}/reconcile`, 'Cobrança consultada no provedor.')} className="rounded-lg border px-2.5 py-1.5 text-xs">Conciliar</button> : null}{item.status === 'FAILED' || (item.status === 'PAID') ? <button type="button" onClick={() => act(`/site-admin/checkouts/${item.id}/retry-provision`, 'Provisionamento reprocessado.')} className="rounded-lg bg-slate-900 px-2.5 py-1.5 text-xs text-white">Reprocessar liberação</button> : null}</div></td>
      </tr>)}
    </DataTable>
    {!data?.items?.length && !error && <EmptyState title="Nenhum checkout registrado" hint="As contratações feitas no site aparecem aqui." />}
  </div>;
}

function GatewaysTab() {
  const { data, error, loading, reload } = useLoad<{ providers: any[]; catalog: any[]; methods: any[] }>('/site-admin/payment-providers');
  const logs = useLoad<{ items: any[] }>('/site-admin/payment-logs');
  const [selected, setSelected] = useState<any>(null);
  const [form, setForm] = useState<{ enabled: boolean; apiKey: string; webhookToken: string; publicKey: string }>({ enabled: false, apiKey: '', webhookToken: '', publicKey: '' });
  const [feedback, setFeedback] = useState<{ error?: string; success?: string }>({});
  const pick = (provider: any) => { setSelected(provider); setForm({ enabled: Boolean(provider.enabled), apiKey: '', webhookToken: '', publicKey: provider.publicKey ?? '' }); setFeedback({}); };
  const save = async (event: React.FormEvent) => {
    event.preventDefault(); setFeedback({});
    try {
      await api(`/site-admin/payment-providers/${selected.provider}/${selected.environment}`, { method: 'PUT', body: { enabled: form.enabled, publicKey: form.publicKey || null, ...(form.apiKey || form.webhookToken ? { credentials: form.apiKey ? { apiKey: form.apiKey } : {}, webhookToken: form.webhookToken || null } : {}) } });
      setFeedback({ success: 'Configuração salva com credenciais protegidas.' }); await reload();
    } catch (cause) { setFeedback({ error: errorMessage(cause, 'Falha ao salvar.') }); }
  };
  const test = async () => {
    setFeedback({});
    try { const result = await api<any>(`/site-admin/payment-providers/${selected.provider}/${selected.environment}/test`, { method: 'POST' }); setFeedback(result.ok ? { success: 'Conexão validada com o provedor.' } : { error: result.message || 'Teste retornou falha.' }); await reload(); }
    catch (cause) { setFeedback({ error: errorMessage(cause, 'Falha no teste.') }); }
  };
  if (loading) return <PanelSkeleton lines={6} />;
  return <div className="grid gap-4">
    <Notice {...feedback} />{error && <Notice error={error} />}
    <p className="text-sm text-slate-600">Somente provedores homologados podem ser ativados. Credenciais são armazenadas cifradas e nunca são exibidas por completo.</p>
    <div className="grid gap-3 md:grid-cols-2">{(data?.providers ?? []).map(provider => <div key={`${provider.provider}-${provider.environment}`} className="rounded-2xl border border-slate-200 bg-white p-4">
      <div className="flex items-start justify-between gap-2"><div><p className="font-semibold">{provider.name || provider.provider}</p><p className="text-xs text-slate-500">{provider.environment === 'PRODUCTION' ? 'Produção' : 'Sandbox'}</p></div><Badge tone={['CONFIGURED', 'CONNECTED'].includes(provider.status) ? 'success' : provider.status === 'ERROR' ? 'danger' : provider.status === 'PENDING_HOMOLOGATION' || provider.status === 'PENDING_CREDENTIALS' ? 'warning' : 'neutral'}>{['CONFIGURED', 'CONNECTED'].includes(provider.status) ? 'Configurado' : provider.status === 'PENDING_HOMOLOGATION' ? 'Aguarda homologação' : provider.status === 'PENDING_CREDENTIALS' ? 'Aguardando credenciais' : provider.status === 'ERROR' ? 'Falha de conexão' : provider.status}</Badge></div>
      {provider.lastTestMessage && !provider.lastTestOk && <p className="mt-2 text-xs text-slate-500">{provider.lastTestMessage}</p>}
      <button type="button" onClick={() => pick(provider)} className="mt-3 rounded-lg border px-3 py-1.5 text-xs font-medium">Configurar</button>
    </div>)}</div>
    {selected && <form onSubmit={save} className="rounded-2xl border border-slate-200 bg-white p-4">
      <h3 className="font-semibold">Configurar {selected.name || selected.provider} · {selected.environment}</h3>
      <p className="mt-1 text-xs text-slate-500">Campos secretos vazios mantêm o valor já salvo.</p>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <label className="text-sm">API Key<input type="password" autoComplete="off" className="mt-1 w-full rounded-lg border px-3 py-2" value={form.apiKey} onChange={e => setForm({ ...form, apiKey: e.target.value })} placeholder="Manter credencial atual" /></label>
        <label className="text-sm">Chave de atualização automática<input type="password" autoComplete="off" className="mt-1 w-full rounded-lg border px-3 py-2" value={form.webhookToken} onChange={e => setForm({ ...form, webhookToken: e.target.value })} placeholder="Chave para validar as atualizações automáticas" /></label>
        <label className="text-sm">Chave pública<input className="mt-1 w-full rounded-lg border px-3 py-2" value={form.publicKey} onChange={e => setForm({ ...form, publicKey: e.target.value })} /></label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="h-4 w-4" checked={form.enabled} onChange={e => setForm({ ...form, enabled: e.target.checked })} />Habilitar cobrança neste ambiente</label>
      </div>
      <div className="mt-3 flex flex-wrap gap-2"><button type="submit" className="rounded-lg bg-slate-900 px-4 py-2 text-sm text-white">Salvar configuração</button><button type="button" onClick={test} disabled={!selected.enabled} className="rounded-lg border px-4 py-2 text-sm disabled:opacity-50">Testar conexão</button><button type="button" onClick={() => setSelected(null)} className="rounded-lg border px-4 py-2 text-sm">Fechar</button></div>
    </form>}
    <details className="rounded-2xl border border-slate-200 bg-white p-4"><summary className="cursor-pointer text-sm font-semibold">Logs recentes do provedor ({logs.data?.items?.length ?? 0})</summary><div className="mt-3 grid gap-2 text-xs">{(logs.data?.items ?? []).map(item => <div key={item.id} className="rounded-lg border border-slate-100 p-2"><span className="font-mono">{item.provider}</span> · {item.action} · {item.outcome} · {formatDateTime(item.createdAt)}{item.error && <p className="text-red-600">{item.error}</p>}</div>)}</div></details>
  </div>;
}

function LeadsTab() {
  const { data, error, loading, reload } = useLoad<{ items: any[]; stages: { key: string; label: string; count: number }[]; total: number }>('/site-admin/leads');
  const [stage, setStage] = useState('');
  const [feedback, setFeedback] = useState<{ error?: string; success?: string }>({});
  const move = async (id: string, next: string) => { setFeedback({}); try { await api(`/site-admin/leads/${id}`, { method: 'PATCH', body: { stage: next } }); await reload(); } catch (cause) { setFeedback({ error: errorMessage(cause, 'Falha ao mover lead.') }); } };
  return <div className="grid gap-4">
    <Notice {...feedback} />{error && <Notice error={error} />}
    <div className="flex flex-wrap gap-2">{(data?.stages ?? []).map(item => <span key={item.key} className="rounded-full border border-slate-200 bg-white px-3 py-1 text-xs">{item.label}: <strong>{item.count}</strong></span>)}</div>
    <label className="text-sm">Filtrar por etapa<select className="ml-2 rounded-lg border px-2 py-1.5" value={stage} onChange={e => setStage(e.target.value)}><option value="">Todas</option>{(data?.stages ?? []).map(item => <option key={item.key} value={item.key}>{item.label}</option>)}</select></label>
    {loading ? <PanelSkeleton /> : <DataTable columns={[{ label: 'Lead' }, { label: 'Contato' }, { label: 'Origem' }, { label: 'Etapa' }, { label: 'Criado' }]}>
      {(data?.items ?? []).filter(item => !stage || item.stage === stage).map(item => <tr key={item.id} className="border-t border-slate-100">
        <td className="px-3 py-2"><p className="font-medium">{item.name}</p><p className="text-xs text-slate-500">{item.company || '—'} {item.city ? `· ${item.city}` : ''}</p></td>
        <td className="px-3 py-2 text-xs">{item.email}<br />{item.phone}</td>
        <td className="px-3 py-2 text-xs">{item.source || 'site'}{item.planInterest ? ` · ${item.planInterest}` : ''}</td>
        <td className="px-3 py-2"><select aria-label={`Etapa de ${item.name}`} className="rounded-lg border px-2 py-1 text-xs" value={item.stage} onChange={e => move(item.id, e.target.value)}>{(data?.stages ?? []).map(option => <option key={option.key} value={option.key}>{option.label}</option>)}</select></td>
        <td className="px-3 py-2 text-xs">{formatDateTime(item.createdAt)}</td>
      </tr>)}
    </DataTable>}
    {!loading && !data?.items?.length && !error && <EmptyState title="Nenhum lead recebido" hint="Formulários do site comercial alimentam este funil." />}
  </div>;
}

function MarketingTab() {
  const { data, error, loading, reload } = useLoad<{ campaigns: any[]; contents: any[]; budget: { monthlyPlanned: number; spent: number; cap: number } }>('/site-admin/marketing/overview');
  const [form, setForm] = useState({ name: '', channel: 'INSTAGRAM', objective: '', budgetMonthly: '' });
  const [content, setContent] = useState({ title: '', kind: 'POST', channel: 'INSTAGRAM', body: '' });
  const [feedback, setFeedback] = useState<{ error?: string; success?: string }>({});
  const createCampaign = async (event: React.FormEvent) => {
    event.preventDefault(); setFeedback({});
    try { await api('/site-admin/marketing/campaigns', { method: 'POST', body: { name: form.name, channel: form.channel, objective: form.objective || null, budgetMonthly: form.budgetMonthly ? Number(form.budgetMonthly) : null } }); setFeedback({ success: 'Campanha criada.' }); setForm({ name: '', channel: 'INSTAGRAM', objective: '', budgetMonthly: '' }); await reload(); }
    catch (cause) { setFeedback({ error: errorMessage(cause, 'Falha ao criar campanha.') }); }
  };
  const createContent = async (event: React.FormEvent) => {
    event.preventDefault(); setFeedback({});
    try { await api('/site-admin/marketing/contents', { method: 'POST', body: { title: content.title, kind: content.kind, channel: content.channel, body: content.body } }); setFeedback({ success: 'Conteúdo salvo.' }); setContent({ title: '', kind: 'POST', channel: 'INSTAGRAM', body: '' }); await reload(); }
    catch (cause) { setFeedback({ error: errorMessage(cause, 'Falha ao salvar conteúdo.') }); }
  };
  if (loading) return <PanelSkeleton lines={6} />;
  return <div className="grid gap-4">
    <Notice {...feedback} />{error && <Notice error={error} />}
    <div className="grid gap-4 sm:grid-cols-3"><StatCard label="Campanhas" value={data?.campaigns?.length ?? 0} icon="📣" /><StatCard label="Orçamento mensal" value={formatMoney(data?.budget.monthlyPlanned ?? 0)} hint={`Teto: ${formatMoney(data?.budget.cap ?? 0)}`} icon="🎯" /><StatCard label="Conteúdos" value={data?.contents?.length ?? 0} icon="✍️" /></div>
    <div className="grid gap-4 lg:grid-cols-2">
      <form onSubmit={createCampaign} className="rounded-2xl border border-slate-200 bg-white p-4"><h3 className="font-semibold">Nova campanha</h3><div className="mt-3 grid gap-2"><input required placeholder="Nome da campanha" className="rounded-lg border px-3 py-2 text-sm" value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} /><div className="grid grid-cols-2 gap-2"><select className="rounded-lg border px-3 py-2 text-sm" value={form.channel} onChange={e => setForm({ ...form, channel: e.target.value })}>{['INSTAGRAM', 'FACEBOOK', 'GOOGLE', 'WHATSAPP', 'EMAIL', 'SITE'].map(item => <option key={item} value={item}>{item}</option>)}</select><input type="number" min="0" step="0.01" placeholder="Orçamento mensal" className="rounded-lg border px-3 py-2 text-sm" value={form.budgetMonthly} onChange={e => setForm({ ...form, budgetMonthly: e.target.value })} /></div><input placeholder="Objetivo" className="rounded-lg border px-3 py-2 text-sm" value={form.objective} onChange={e => setForm({ ...form, objective: e.target.value })} /><button type="submit" className="rounded-lg bg-slate-900 px-4 py-2 text-sm text-white">Criar campanha</button></div></form>
      <form onSubmit={createContent} className="rounded-2xl border border-slate-200 bg-white p-4"><h3 className="font-semibold">Novo conteúdo</h3><div className="mt-3 grid gap-2"><input required placeholder="Título" className="rounded-lg border px-3 py-2 text-sm" value={content.title} onChange={e => setContent({ ...content, title: e.target.value })} /><div className="grid grid-cols-2 gap-2"><select className="rounded-lg border px-3 py-2 text-sm" value={content.kind} onChange={e => setContent({ ...content, kind: e.target.value })}>{['POST', 'ARTICLE', 'AD_COPY', 'LANDING', 'EMAIL', 'WHATSAPP', 'SCRIPT'].map(item => <option key={item} value={item}>{item}</option>)}</select><select className="rounded-lg border px-3 py-2 text-sm" value={content.channel} onChange={e => setContent({ ...content, channel: e.target.value })}>{['INSTAGRAM', 'FACEBOOK', 'GOOGLE', 'WHATSAPP', 'EMAIL', 'BLOG'].map(item => <option key={item} value={item}>{item}</option>)}</select></div><textarea required rows={3} placeholder="Texto do conteúdo" className="rounded-lg border px-3 py-2 text-sm" value={content.body} onChange={e => setContent({ ...content, body: e.target.value })} /><button type="submit" className="rounded-lg bg-slate-900 px-4 py-2 text-sm text-white">Salvar conteúdo</button></div></form>
    </div>
    <DataTable columns={[{ label: 'Campanha' }, { label: 'Canal' }, { label: 'Orçamento' }, { label: 'Status' }]}>{(data?.campaigns ?? []).map(item => <tr key={item.id} className="border-t border-slate-100"><td className="px-3 py-2 font-medium">{item.name}</td><td className="px-3 py-2 text-xs">{item.channel}</td><td className="px-3 py-2 tabular-nums">{formatMoney(item.budgetMonthly ?? 0)}</td><td className="px-3 py-2"><Badge>{item.status}</Badge></td></tr>)}</DataTable>
  </div>;
}

function MediaTab() {
  const { data, error, loading, reload } = useLoad<{ items: any[] }>('/site-admin/media');
  const [form, setForm] = useState({ filename: '', mime: 'image/png', alt: '', title: '', dataBase64: '' });
  const [feedback, setFeedback] = useState<{ error?: string; success?: string }>({});
  const upload = async (event: React.FormEvent) => {
    event.preventDefault(); setFeedback({});
    try { await api('/site-admin/media', { method: 'POST', body: form }); setFeedback({ success: 'Arquivo enviado.' }); setForm({ filename: '', mime: 'image/png', alt: '', title: '', dataBase64: '' }); await reload(); }
    catch (cause) { setFeedback({ error: errorMessage(cause, 'Falha no envio.') }); }
  };
  const onFile = (file: File | undefined) => { if (!file) return; const reader = new FileReader(); reader.onload = () => setForm(current => ({ ...current, filename: file.name, mime: file.type, dataBase64: String(reader.result) })); reader.readAsDataURL(file); };
  return <div className="grid gap-4">
    <Notice {...feedback} />{error && <Notice error={error} />}
    <form onSubmit={upload} className="rounded-2xl border border-slate-200 bg-white p-4"><h3 className="font-semibold">Enviar imagem (até 600 KB)</h3><div className="mt-3 grid gap-3 sm:grid-cols-2"><label className="text-sm">Arquivo<input type="file" accept="image/*" className="mt-1 block w-full text-sm" onChange={e => onFile(e.target.files?.[0])} /></label><label className="text-sm">Texto alternativo (acessibilidade)<input required className="mt-1 w-full rounded-lg border px-3 py-2" value={form.alt} onChange={e => setForm({ ...form, alt: e.target.value })} /></label></div><button type="submit" disabled={!form.dataBase64} className="mt-3 rounded-lg bg-slate-900 px-4 py-2 text-sm text-white disabled:opacity-50">Enviar mídia</button></form>
    {loading ? <PanelSkeleton /> : <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{(data?.items ?? []).map(item => <div key={item.id} className="rounded-xl border border-slate-200 bg-white p-3"><img src={`/api-proxy/site/media/${item.id}`} alt={item.alt} className="h-32 w-full rounded-lg object-cover" /><p className="mt-2 truncate text-xs font-medium">{item.filename}</p><p className="text-xs text-slate-500">{item.alt}</p></div>)}</div>}
    {!loading && !data?.items?.length && !error && <EmptyState title="Nenhuma mídia enviada" hint="Envie imagens para usar nas páginas do site." />}
  </div>;
}

function SettingsTab() {
  const { data, error, loading, reload } = useLoad<{ settings: Record<string, Record<string, unknown>> }>('/site-admin/settings');
  const [labels, setLabels] = useState('');
  const [saving, setSaving] = useState('');
  const [feedback, setFeedback] = useState<{ error?: string; success?: string }>({});
  const save = async (key: string, value: Record<string, unknown>) => {
    setSaving(key); setFeedback({});
    try { await api(`/site-admin/settings/${key}`, { method: 'PUT', body: value }); setFeedback({ success: `Configurações de ${key} salvas.` }); await reload(); } catch (cause) { setFeedback({ error: errorMessage(cause, 'Falha ao salvar.') }); }
    finally { setSaving(''); }
  };
  if (loading) return <PanelSkeleton lines={6} />;
  const general = (data?.settings?.general ?? {}) as any;
  const seo = (data?.settings?.seo ?? {}) as any;
  if (labels === '' && general.socialLinks) setLabels(JSON.stringify(general.socialLinks ?? {}, null, 2));
  return <div className="grid gap-4">
    <Notice {...feedback} />{error && <Notice error={error} />}
    <div className="grid gap-4 lg:grid-cols-2">
      <div className="rounded-2xl border border-slate-200 bg-white p-4"><h3 className="font-semibold">Identidade e contato</h3><div className="mt-3 grid gap-2 text-sm"><label>Nome do site<input className="mt-1 w-full rounded-lg border px-3 py-2" defaultValue={general.siteName ?? ''} onBlur={e => save('general', { ...general, siteName: e.target.value })} /></label><label>E-mail de contato<input className="mt-1 w-full rounded-lg border px-3 py-2" defaultValue={general.contactEmail ?? ''} onBlur={e => save('general', { ...general, contactEmail: e.target.value })} /></label><label>WhatsApp comercial<input className="mt-1 w-full rounded-lg border px-3 py-2" defaultValue={general.salesWhatsapp ?? ''} onBlur={e => save('general', { ...general, salesWhatsapp: e.target.value })} /></label><label>Redes sociais (JSON)<textarea rows={3} className="mt-1 w-full rounded-lg border px-3 py-2 font-mono text-xs" value={labels} onChange={e => setLabels(e.target.value)} onBlur={() => { try { save('general', { ...general, socialLinks: JSON.parse(labels || '{}') }); } catch { setFeedback({ error: 'JSON de redes sociais inválido.' }); } }} /></label></div></div>
      <div className="rounded-2xl border border-slate-200 bg-white p-4"><h3 className="font-semibold">SEO</h3><div className="mt-3 grid gap-2 text-sm"><label>Título padrão<input className="mt-1 w-full rounded-lg border px-3 py-2" defaultValue={seo.title ?? ''} onBlur={e => save('seo', { ...seo, title: e.target.value })} /></label><label>Descrição padrão<textarea rows={3} className="mt-1 w-full rounded-lg border px-3 py-2" defaultValue={seo.description ?? ''} onBlur={e => save('seo', { ...seo, description: e.target.value })} /></label><label>URL canônica<input className="mt-1 w-full rounded-lg border px-3 py-2" defaultValue={seo.canonicalUrl ?? ''} onBlur={e => save('seo', { ...seo, canonicalUrl: e.target.value })} /></label><label>Palavras-chave<input className="mt-1 w-full rounded-lg border px-3 py-2" defaultValue={Array.isArray(seo.keywords) ? seo.keywords.join(', ') : ''} onBlur={e => save('seo', { ...seo, keywords: e.target.value.split(',').map(item => item.trim()).filter(Boolean) })} /></label></div></div>
    </div>
    {saving && <p className="text-xs text-slate-500">Salvando {saving}…</p>}
    <details className="rounded-2xl border border-slate-200 bg-white p-4"><summary className="cursor-pointer text-sm font-semibold">Outras seções (analytics, checkout, marketing)</summary><div className="mt-3 grid gap-3">{(['analytics', 'checkout', 'marketing'] as const).map(key => <div key={key}><p className="text-xs font-semibold uppercase text-slate-500">{key}</p><pre className="mt-1 overflow-auto rounded bg-slate-50 p-2 text-xs">{JSON.stringify(data?.settings?.[key] ?? {}, null, 2)}</pre></div>)}</div></details>
  </div>;
}

function ReportsTab() {
  const { data, error, loading, reload } = useLoad<{ metrics: Record<string, number>; series: any[] }>('/site-admin/reports');
  if (loading) return <PanelSkeleton lines={6} />;
  if (error) return <div><Notice error={error} /><button type="button" onClick={reload} className="rounded-lg border px-3 py-2 text-sm">Tentar novamente</button></div>;
  return <div className="grid gap-4">
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"><StatCard label="Checkouts no mês" value={data?.metrics?.checkoutsThisMonth ?? 0} icon="🧾" /><StatCard label="Contratações no mês" value={data?.metrics?.provisionedThisMonth ?? 0} icon="🏪" /><StatCard label="Receita confirmada (mês)" value={formatMoney(data?.metrics?.revenueThisMonth ?? 0)} icon="💰" /><StatCard label="Conversão" value={`${data?.metrics?.conversionRate ?? 0}%`} icon="📈" /></div>
    <DataTable columns={[{ label: 'Período' }, { label: 'Checkouts' }, { label: 'Contratações' }, { label: 'Receita' }]}>{(data?.series ?? []).map(row => <tr key={row.month} className="border-t border-slate-100"><td className="px-3 py-2 text-xs font-mono">{row.month}</td><td className="px-3 py-2 tabular-nums">{row.checkouts}</td><td className="px-3 py-2 tabular-nums">{row.provisioned}</td><td className="px-3 py-2 tabular-nums">{formatMoney(row.paid ?? 0)}</td></tr>)}</DataTable>
  </div>;
}

function ContentTab() {
  return <div className="rounded-2xl border border-slate-200 bg-white p-5 text-sm text-slate-700">
    <p className="font-semibold text-slate-900">Conteúdo institucional, FAQ e páginas de segmento</p>
    <p className="mt-2">Todo o conteúdo textual do site é editado na aba <strong>Gestão do site</strong>, com rascunho, publicação e histórico de versões. As imagens ficam na aba <strong>Mídia</strong>.</p>
    <p className="mt-2">A página de planos e os segmentos são gerados a partir das mesmas páginas e planos publicados.</p>
  </div>;
}

function ExistingTab({ href, title, description }: { href: string; title: string; description: string }) {
  return <div className="rounded-2xl border border-slate-200 bg-white p-5 text-sm text-slate-700"><p className="font-semibold text-slate-900">{title}</p><p className="mt-2">{description}</p><p className="mt-3">Módulo já existente, sem tela duplicada: <Link href={href} className="font-medium text-brand-700 underline">abrir {title}</Link>.</p></div>;
}

export function CommercialSiteConsole() {
  const [tab, setTab] = useState<TabKey>('overview');
  useEffect(() => {
    const initial = new URLSearchParams(window.location.search).get('tab');
    if (initial && TABS.some(item => item.key === initial)) setTab(initial as TabKey);
  }, []);
  const changeTab = (next: TabKey) => {
    setTab(next);
    const url = new URL(window.location.href);
    url.searchParams.set('tab', next);
    window.history.replaceState(null, '', url.toString());
  };
  return <AppShell title="Gestão Comercial e do Site">
    <PageHeader title="Gestão Comercial e do Site" subtitle="Site comercial, planos publicados, propostas, checkouts, provedores de pagamento, leads e marketing em um único painel." />
    <Tabs tabs={TABS.map(({ key, label }) => ({ key, label }))} value={tab} onChange={changeTab} label="Áreas comerciais" wrap />
    {tab === 'overview' && <OverviewTab />}
    {tab === 'site' && <SiteTab />}
    {tab === 'plans' && <PlansTab />}
    {tab === 'modules' && <ExistingTab href="/commercial?tab=modules" title="Catálogo de módulos" description="O catálogo de módulos vinculado às permissões reais do sistema fica em Gestão comercial." />}
    {tab === 'customers' && <ExistingTab href="/commercial?tab=billing" title="Clientes e assinaturas" description="Assinaturas, faturas e cobrança por cliente ficam em Gestão comercial › Cobrança." />}
    {tab === 'proposals' && <ProposalsTab />}
    {tab === 'contracts' && <ExistingTab href="/contracts" title="Contratos" description="Geração, assinatura e histórico dos contratos gerados inclusive pelas contratações on-line ficam em Gestão de contratos." />}
    {tab === 'payments' && <PaymentsTab />}
    {tab === 'gateways' && <GatewaysTab />}
    {tab === 'marketing' && <MarketingTab />}
    {tab === 'leads' && <LeadsTab />}
    {tab === 'coupons' && <ExistingTab href="/commercial?tab=coupons" title="Cupons" description="Cupons e campanhas promocionais ficam em Gestão comercial." />}
    {tab === 'media' && <MediaTab />}
    {tab === 'content' && <ContentTab />}
    {tab === 'settings' && <SettingsTab />}
    {tab === 'reports' && <ReportsTab />}
  </AppShell>;
}
