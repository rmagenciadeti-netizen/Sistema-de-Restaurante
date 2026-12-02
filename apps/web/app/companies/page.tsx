'use client';

import Link from '../../components/nav-link';
import { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { api, ApiError, Tenant, errorMessage } from '../../lib/api';
import { isValidCnpj, maskCnpj } from '../../lib/cnpj';
import { applyLookup, emptyRegistryForm, registryPayload, slugify, type RegistryForm } from '../../lib/contracts';
import type { CnpjLookup } from '../../lib/types-contracts';
import { AppShell, buttonClass, Field, Notice, panelClass, secondaryButtonClass, Select } from '../../components/app-shell';
import { CompanyRegistryDialog, registryTabFrom, type RegistryTab } from '../../components/companies/registry-dialog';

const emptyCreate = { name: '', slug: '', plan: 'BASIC', commercialPlanId: '', adminName: '', adminEmail: '', adminPassword: '', unitName: 'Matriz' };

function CompaniesContent({ editParam, tabParam }: { editParam: string | null; tabParam: string | null }) {
  const [items, setItems] = useState<Tenant[]>([]);
  const [plans, setPlans] = useState<{ id: string; name: string; key: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<{ id: string; tab: RegistryTab } | null>(editParam ? { id: editParam, tab: registryTabFrom(tabParam) } : null);
  const [message, setMessage] = useState('');
  const [success, setSuccess] = useState(false);
  const [form, setForm] = useState(emptyCreate);
  const [cnpj, setCnpj] = useState('');
  const [draft, setDraft] = useState<RegistryForm | null>(null);
  const [looking, setLooking] = useState(false);
  async function load() { try { const result = await api<{ items: Tenant[] }>('/tenants'); setItems(result.items); } catch (e) { setSuccess(false); setMessage(errorMessage(e, 'Erro ao carregar empresas')); } }
  useEffect(() => {
    let active = true;
    Promise.all([api<{ items: Tenant[] }>('/tenants'), api<{ items: { id: string; name: string; key: string; status: string }[] }>('/plans')])
      .then(([companies, commercialPlans]) => { if (active) { setItems(companies.items); setPlans(commercialPlans.items.filter(plan => plan.status === 'ACTIVE')); } })
      .catch(e => { if (active) { setSuccess(false); setMessage(errorMessage(e, 'Erro ao carregar empresas e planos comerciais')); } });
    return () => { active = false; };
  }, []);
  // PESQUISAR CNPJ on the creation form: public Receita Federal data fills the registry draft and the name; everything stays editable afterwards.
  async function searchCnpj() {
    if (!isValidCnpj(cnpj)) { setSuccess(false); setMessage('Informe um CNPJ válido para pesquisar.'); return; }
    setLooking(true); setMessage('');
    try {
      const result = await api<CnpjLookup>('/company-registry/cnpj-lookup', { method: 'POST', body: JSON.stringify({ cnpj }) });
      const next = applyLookup({ ...emptyRegistryForm, name: form.name, slug: form.slug, plan: form.plan }, result);
      setDraft(next); setCnpj(next.cnpj); setForm(current => ({ ...current, name: current.name || next.name, slug: current.slug || next.slug }));
      setSuccess(result.registrationStatus === '' || result.registrationStatus === 'ATIVA');
      setMessage(`Dados carregados da Receita Federal: ${result.legalName} — situação ${result.registrationStatus || 'não informada'}. Confira o nome e a identificação abaixo; o restante do cadastro será salvo e poderá ser editado em seguida.`);
    } catch (e) {
      const text = errorMessage(e, 'Não foi possível consultar o CNPJ.');
      setSuccess(false); setMessage(e instanceof ApiError && e.payload.manual === true && !/manualmente/i.test(text) ? `${text} Você pode cadastrar a empresa e preencher os dados manualmente.` : text);
    } finally { setLooking(false); }
  }

  async function create(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setMessage('');
    try {
      const { commercialPlanId, ...values } = form;
      const created = await api<{ tenant: { id: string } }>('/tenants', {
        method: 'POST', headers: { 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify({ ...values, ...(commercialPlanId ? { commercialPlanId } : {}) }),
      });
      let note = '';
      if (cnpj.trim()) {
        // The registry is saved right after the company exists; a duplicated CNPJ must not undo the creation.
        try { await api(`/company-registry/${created.tenant.id}`, { method: 'PUT', body: JSON.stringify(registryPayload({ ...(draft ?? emptyRegistryForm), name: form.name, slug: form.slug, plan: form.plan, cnpj })) }); }
        catch (e) { note = ` O CNPJ não foi gravado: ${errorMessage(e, 'erro desconhecido')}`; }
      }
      setSuccess(!note); setMessage(`Empresa provisionada. ${commercialPlanId ? 'A licença comercial foi criada como pendente e precisa ser liberada em Clientes e assinaturas. ' : ''}Complete o cadastro (responsáveis e condições comerciais).${note}`);
      setForm(emptyCreate); setCnpj(''); setDraft(null); await load();
      setEditing({ id: created.tenant.id, tab: 'company' });
    }
    catch (e) { setSuccess(false); setMessage(errorMessage(e, 'Erro ao cadastrar empresa')); }
    finally { setBusy(false); }
  }
  async function changeStatus(id: string, status: string) { try { await api(`/tenants/${id}/status`, { method: 'PATCH', body: JSON.stringify({ status }) }); await load(); } catch (e) { setSuccess(false); setMessage(errorMessage(e, 'Falha ao atualizar status')); } }
  return <AppShell title="Empresas e unidades">
    {message && <Notice message={message} kind={success ? 'success' : 'error'} />}
    <section className={`${panelClass} mb-6`}><h2 className="mb-4 text-lg font-semibold">Cadastrar empresa</h2><form onSubmit={create} className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
      <div className="md:col-span-2 xl:col-span-3"><div className="flex flex-wrap items-end gap-2"><div className="min-w-60 flex-1"><Field label="CNPJ (opcional — preenche o cadastro pela Receita Federal)" inputMode="text" placeholder="00.000.000/0000-00" value={cnpj} onChange={e => { setCnpj(maskCnpj(e.target.value)); setDraft(null); }} autoComplete="off" /></div>
        <button type="button" className={`${buttonClass} mb-0.5 uppercase tracking-wide`} disabled={looking || !cnpj} onClick={() => void searchCnpj()}>{looking ? 'Pesquisando…' : '🔎 Pesquisar CNPJ'}</button></div></div>
      <Field label="Nome da empresa" required value={form.name} onChange={e => setForm({ ...form, name: e.target.value, slug: form.slug || slugify(e.target.value) })} />
      <Field label="Slug" required value={form.slug} onChange={e => setForm({ ...form, slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-') })} />
      <label className="text-sm text-slate-300">Plano<select className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2" value={form.plan} onChange={e => setForm({ ...form, plan: e.target.value })}><option value="BASIC">Básico</option><option value="PRO">Profissional</option><option value="PREMIUM">Premium</option><option value="ENTERPRISE">Enterprise</option></select></label>
      <Select label="Plano comercial (opcional)" value={form.commercialPlanId} onChange={e => setForm({ ...form, commercialPlanId: e.target.value })}><option value="">Não vincular</option>{plans.map(plan => <option key={plan.id} value={plan.id}>{plan.name}</option>)}</Select>
      <Field label="Nome do administrador" required value={form.adminName} onChange={e => setForm({ ...form, adminName: e.target.value })} />
      <Field label="E-mail do administrador" type="email" required value={form.adminEmail} onChange={e => setForm({ ...form, adminEmail: e.target.value })} />
      <Field label="Senha inicial (mín. 12 caracteres)" type="password" minLength={12} required value={form.adminPassword} onChange={e => setForm({ ...form, adminPassword: e.target.value })} />
      <Field label="Unidade inicial" required value={form.unitName} onChange={e => setForm({ ...form, unitName: e.target.value })} />
      <div className="flex items-end"><button className={buttonClass} disabled={busy}>{busy ? 'Provisionando...' : 'Criar empresa'}</button></div>
    </form></section>
    <section className={panelClass}><h2 className="mb-4 text-lg font-semibold">Empresas cadastradas ({items.length})</h2><div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead className="text-slate-400"><tr><th className="p-3">Empresa</th><th className="p-3">Plano</th><th className="p-3">Unidades</th><th className="p-3">Usuários</th><th className="p-3">Status</th><th className="p-3">Ação</th><th className="p-3">Dados</th><th className="p-3">Cadastro</th></tr></thead><tbody>{items.map(item => <tr key={item.id} className="border-t border-slate-800"><td className="p-3"><div className="font-medium">{item.name}</div><div className="text-xs text-slate-500">{item.slug}</div>{item.company?.document && <div className="text-xs text-slate-500">CNPJ {item.company.document}</div>}{item.company?.legalName && <div className="text-xs text-slate-500">{item.company.legalName}</div>}</td><td className="p-3">{item.plan}</td><td className="p-3">{item._count?.units ?? '—'}</td><td className="p-3">{item._count?.users ?? '—'}</td><td className="p-3">{item.status}</td><td className="p-3"><select aria-label={`Status de ${item.name}`} className="rounded border border-slate-700 bg-slate-950 p-2" value={item.status} onChange={e => void changeStatus(item.id, e.target.value)}><option value="TRIAL">Teste</option><option value="ACTIVE">Ativa</option><option value="SUSPENDED">Suspensa</option><option value="BLOCKED">Bloqueada</option></select></td><td className="p-3"><Link className="text-brand-600 underline" href={`/migrations?tenantId=${item.id}`}>Migração de Dados</Link></td><td className="p-3"><div className="flex flex-wrap gap-2"><button type="button" className={secondaryButtonClass} aria-label={`Editar ${item.name}`} onClick={() => setEditing({ id: item.id, tab: 'company' })}>Editar</button><button type="button" className={secondaryButtonClass} aria-label={`Contratos e documentos de ${item.name}`} onClick={() => setEditing({ id: item.id, tab: 'documents' })}>Contratos</button></div></td></tr>)}</tbody></table>{items.length === 0 && <p className="p-4 text-slate-400">Nenhuma empresa cadastrada.</p>}</div></section>
  {editing && <CompanyRegistryDialog key={`${editing.id}:${editing.tab}`} tenantId={editing.id} initialTab={editing.tab} onClose={() => setEditing(null)} onSaved={text => { setEditing(null); setSuccess(true); setMessage(text); void load(); }} />}
  </AppShell>;
}

// ?edit=<id>[&tab=...] opens the registry of one company (the contract screens use it to point at what is missing).
function CompaniesRoute() {
  const params = useSearchParams();
  return <CompaniesContent key={`${params.get('edit') ?? ''}:${params.get('tab') ?? ''}`} editParam={params.get('edit')} tabParam={params.get('tab')} />;
}

export default function CompaniesPage() { return <Suspense fallback={null}><CompaniesRoute /></Suspense>; }
