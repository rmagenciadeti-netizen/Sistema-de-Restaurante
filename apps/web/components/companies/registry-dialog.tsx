'use client';

import { useEffect, useState } from 'react';
import { api, ApiError, errorMessage } from '../../lib/api';
import { isValidCnpj, maskCnpj } from '../../lib/cnpj';
import { applyLookup, identityPatch, maskCpf, maskPhone, maskZip, registryPayload, registryToForm, validateRegistry, type RegistryForm } from '../../lib/contracts';
import type { Cnae, CnpjLookup, RegistryView } from '../../lib/types-contracts';
import { buttonClass, Field, Notice, secondaryButtonClass, Select } from '../app-shell';
import { Badge, PanelSkeleton, Tabs } from '../ui';
import { Modal } from '../contracts/dialogs';
import { CommercialTermsTab } from './commercial-terms-tab';
import { DocumentsTab } from './documents-tab';

export type RegistryTab = 'company' | 'address' | 'legal' | 'finance' | 'terms' | 'documents';
export const registryTabs: { key: RegistryTab; label: string }[] = [
  { key: 'company', label: 'Dados da empresa' }, { key: 'address', label: 'Endereço' }, { key: 'legal', label: 'Responsável legal' }, { key: 'finance', label: 'Responsável financeiro' },
  { key: 'terms', label: 'Condições comerciais' }, { key: 'documents', label: 'Contratos e documentos' },
];
const tabOf: Partial<Record<keyof RegistryForm, RegistryTab>> = {
  name: 'company', slug: 'company', cnpj: 'company', openedAt: 'company', email: 'company', phone: 'company', whatsapp: 'company', zip: 'address', state: 'address',
  repCpf: 'legal', repEmail: 'legal', repPhone: 'legal', repWhatsapp: 'legal', finEmail: 'finance', finPhone: 'finance', finWhatsapp: 'finance',
};
type TenantIdentity = { tenant: { id: string; name: string; slug: string; plan: string } };
type Errors = Partial<Record<keyof RegistryForm, string>>;
export const registryTabFrom = (value: string | null): RegistryTab => registryTabs.find(item => item.key === value)?.key ?? 'company';

// Complete company registry (RM Painel Admin): Receita Federal data with the PESQUISAR CNPJ button, address, legal and finance responsibles, commercial conditions and the company's contracts.
export function CompanyRegistryDialog({ tenantId, initialTab = 'company', onClose, onSaved }: { tenantId: string; initialTab?: RegistryTab; onClose: () => void; onSaved: (message: string) => void }) {
  const [tab, setTab] = useState<RegistryTab>(initialTab);
  const [form, setForm] = useState<RegistryForm | null>(null); const [original, setOriginal] = useState<{ name: string; slug: string; plan: string } | null>(null); const [view, setView] = useState<RegistryView | null>(null);
  const [errors, setErrors] = useState<Errors>({}); const [notice, setNotice] = useState<{ kind: 'success' | 'error'; text: string } | null>(null); const [busy, setBusy] = useState(false); const [looking, setLooking] = useState(false);
  const [lookup, setLookup] = useState<CnpjLookup | null>(null); const [newCnae, setNewCnae] = useState<Cnae>({ code: '', description: '' }); const [dirty, setDirty] = useState(false);

  useEffect(() => {
    let active = true;
    Promise.all([api<TenantIdentity>(`/tenants/${tenantId}`), api<{ registry: RegistryView }>(`/company-registry/${tenantId}`)]).then(([identity, registry]) => {
      if (!active) return;
      const values = registryToForm(registry.registry, identity.tenant);
      setForm(values); setOriginal({ name: values.name, slug: values.slug, plan: values.plan }); setView(registry.registry);
    }).catch(cause => { if (active) setNotice({ kind: 'error', text: errorMessage(cause, 'Erro ao carregar o cadastro da empresa.') }); });
    return () => { active = false; };
  }, [tenantId]);

  const set = <K extends keyof RegistryForm>(key: K, value: RegistryForm[K]) => { setForm(current => (current ? { ...current, [key]: value } : current)); setErrors(current => ({ ...current, [key]: undefined })); setDirty(true); };
  const input = (key: Exclude<keyof RegistryForm, 'secondaryCnaes'>, label: string, extra: React.InputHTMLAttributes<HTMLInputElement> & { mask?: (value: string) => string } = {}) => {
    const { mask, ...rest } = extra;
    return <div><Field label={label} value={String(form?.[key] ?? '')} onChange={event => set(key, (mask ? mask(event.target.value) : event.target.value) as never)} aria-invalid={Boolean(errors[key])} {...rest} />{errors[key] && <p className="mt-1 text-xs text-red-600">{errors[key]}</p>}</div>;
  };

  async function searchCnpj() {
    if (!form) return;
    if (!isValidCnpj(form.cnpj)) { setErrors(current => ({ ...current, cnpj: 'CNPJ inválido.' })); setNotice({ kind: 'error', text: 'Informe um CNPJ válido para pesquisar.' }); return; }
    setLooking(true); setNotice(null);
    try {
      const result = await api<CnpjLookup>('/company-registry/cnpj-lookup', { method: 'POST', body: JSON.stringify({ cnpj: form.cnpj }) });
      setLookup(result); setForm(current => (current ? applyLookup(current, result) : current)); setErrors({}); setDirty(true);
      setNotice({ kind: result.registrationStatus && result.registrationStatus !== 'ATIVA' ? 'error' : 'success', text: `Dados carregados da Receita Federal (${result.sources.join(' + ')}). Situação cadastral: ${result.registrationStatus || 'não informada'}. Confira os campos, edite o que for preciso e salve.` });
    } catch (cause) {
      const text = errorMessage(cause, 'Não foi possível consultar o CNPJ.');
      const manual = cause instanceof ApiError && cause.payload.manual === true;
      setNotice({ kind: 'error', text: manual && !/manualmente/i.test(text) ? `${text} Você pode preencher os dados manualmente.` : text });
    } finally { setLooking(false); }
  }

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!form || !original) return;
    const found = validateRegistry(form); setErrors(found);
    const first = (Object.keys(found) as (keyof RegistryForm)[])[0];
    if (first) { setTab(tabOf[first] ?? 'company'); setNotice({ kind: 'error', text: 'Corrija os campos destacados.' }); return; }
    setBusy(true); setNotice(null);
    try {
      const result = await api<{ changedFields: string[] }>(`/company-registry/${tenantId}`, { method: 'PUT', body: JSON.stringify(registryPayload(form)) });
      const identity = identityPatch(form, original);
      if (Object.keys(identity).length > 0) {
        try { await api(`/tenants/${tenantId}`, { method: 'PATCH', body: JSON.stringify(identity) }); }
        catch (cause) { setNotice({ kind: 'error', text: `Cadastro salvo, mas o nome, o endereço da loja ou o plano não foi alterado: ${errorMessage(cause, 'erro desconhecido')}` }); setBusy(false); return; }
      }
      onSaved(`Cadastro da empresa salvo (${result.changedFields.length + Object.keys(identity).length} campo(s) atualizado(s)).`);
    } catch (cause) { setNotice({ kind: 'error', text: errorMessage(cause, 'Erro ao salvar o cadastro.') }); setBusy(false); }
  }

  const stateRegistrations = lookup?.stateRegistrations ?? [];
  const body = !form ? (notice ? null : <PanelSkeleton lines={8} label="Carregando o cadastro…" />) : <>
    {tab === 'company' && <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
      <div className="md:col-span-2 xl:col-span-3"><div className="flex flex-wrap items-end gap-2"><div className="min-w-60 flex-1">{input('cnpj', 'CNPJ', { inputMode: 'text', placeholder: '00.000.000/0000-00', mask: maskCnpj, autoComplete: 'off' })}</div>
        <button type="button" className={`${buttonClass} mb-0.5 uppercase tracking-wide`} disabled={looking || !form.cnpj} onClick={() => void searchCnpj()}>{looking ? 'Pesquisando…' : '🔎 Pesquisar CNPJ'}</button></div>
        <p className="mt-1 text-xs text-slate-500">Consulta os dados cadastrais públicos da Receita Federal por serviço de consulta integrado. Os campos são preenchidos e continuam editáveis; se a consulta falhar, preencha manualmente.{view?.lookup.checkedAt ? ` Última consulta: ${new Date(view.lookup.checkedAt).toLocaleString('pt-BR')} (${view.lookup.source}).` : ''}</p></div>
      {input('legalName', 'Razão social')}{input('tradeName', 'Nome fantasia')}
      <div>{input('stateRegistration', 'Inscrição estadual')}{stateRegistrations.length > 1 && <p className="mt-1 text-xs text-slate-500">Encontradas: {stateRegistrations.map(item => <button key={item.number} type="button" className="mr-2 font-semibold text-brand-700 underline" onClick={() => set('stateRegistration', item.number)}>{item.state} {item.number}</button>)}</p>}</div>
      {input('municipalRegistration', 'Inscrição municipal')}{input('legalNature', 'Natureza jurídica')}{input('companySize', 'Porte da empresa')}
      {input('openedAt', 'Data de abertura', { type: 'date' })}
      <div>{input('registrationStatus', 'Situação cadastral')}{form.registrationStatus && form.registrationStatus !== 'ATIVA' && <p className="mt-1"><Badge tone="red">Atenção: situação {form.registrationStatus}</Badge></p>}</div>
      {input('activity', 'Atividade (resumo)')}
      {input('mainCnaeCode', 'CNAE principal — código', { placeholder: '0000-0/00' })}
      <div className="md:col-span-2">{input('mainCnaeDescription', 'CNAE principal — descrição')}</div>
      <div className="md:col-span-2 xl:col-span-3"><p className="text-sm font-medium text-slate-700">CNAEs secundários ({form.secondaryCnaes.length})</p>
        <ul className="mt-1 max-h-40 space-y-1 overflow-y-auto rounded-xl border border-slate-200 p-2 text-xs">{form.secondaryCnaes.length === 0 && <li className="text-slate-500">Nenhum CNAE secundário.</li>}
          {form.secondaryCnaes.map((item, index) => <li key={`${item.code}-${index}`} className="flex items-start justify-between gap-2"><span><strong>{item.code}</strong> {item.description}</span><button type="button" aria-label={`Remover CNAE ${item.code}`} className="font-semibold text-red-700" onClick={() => set('secondaryCnaes', form.secondaryCnaes.filter((_, i) => i !== index))}>remover</button></li>)}</ul>
        <div className="mt-2 flex flex-wrap items-end gap-2"><div className="w-36"><Field label="Código" value={newCnae.code} placeholder="0000-0/00" onChange={event => setNewCnae({ ...newCnae, code: event.target.value })} /></div><div className="min-w-48 flex-1"><Field label="Descrição" value={newCnae.description} onChange={event => setNewCnae({ ...newCnae, description: event.target.value })} /></div>
          <button type="button" className={secondaryButtonClass} disabled={!newCnae.code.trim()} onClick={() => { set('secondaryCnaes', [...form.secondaryCnaes, { code: newCnae.code.trim(), description: newCnae.description.trim() }]); setNewCnae({ code: '', description: '' }); }}>Adicionar CNAE</button></div></div>
      {input('email', 'E-mail da empresa', { type: 'email' })}{input('phone', 'Telefone', { mask: maskPhone })}{input('whatsapp', 'WhatsApp', { mask: maskPhone })}
      <div className="md:col-span-2 xl:col-span-3 mt-2 rounded-xl border border-slate-200 bg-slate-50 p-3"><p className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-600">Identificação no sistema</p>
        <div className="grid gap-3 md:grid-cols-3">{input('name', 'Nome da empresa (exibição)', { required: true })}{input('slug', 'Slug (endereço da loja)', { required: true })}
          <Select label="Plano (cadastro)" value={form.plan} onChange={event => set('plan', event.target.value)}><option value="BASIC">Básico</option><option value="PRO">Profissional</option><option value="PREMIUM">Premium</option><option value="ENTERPRISE">Enterprise</option></Select></div>
        <p className="mt-1 text-xs text-slate-500">Alterar o slug muda o endereço público da loja. Plano comercial, valores e módulos são editados em Clientes e assinaturas.</p></div>
    </div>}
    {tab === 'address' && <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
      {input('zip', 'CEP', { inputMode: 'numeric', mask: maskZip, placeholder: '00000-000' })}<div className="md:col-span-2">{input('street', 'Logradouro')}</div>{input('number', 'Número')}
      {input('complement', 'Complemento')}{input('district', 'Bairro')}{input('city', 'Cidade')}{input('state', 'Estado (UF)', { maxLength: 2, mask: value => value.toUpperCase() })}{input('country', 'País')}
    </div>}
    {tab === 'legal' && <div className="space-y-3"><div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
      <div className="md:col-span-2">{input('repName', 'Nome completo')}</div>
      <div>{input('repCpf', 'CPF', { inputMode: 'numeric', mask: maskCpf, placeholder: view?.legalRep.hasCpf ? `Cadastrado: ${view.legalRep.cpfMasked} — digite para substituir` : '000.000.000-00', autoComplete: 'off' })}</div>
      <div>{input('repRg', 'RG (quando necessário)', { placeholder: view?.legalRep.hasRg ? `Cadastrado: ${view.legalRep.rgMasked} — digite para substituir` : '', autoComplete: 'off' })}</div>
      {input('repRole', 'Cargo')}{input('repEmail', 'E-mail', { type: 'email' })}{input('repPhone', 'Telefone', { mask: maskPhone })}{input('repWhatsapp', 'WhatsApp', { mask: maskPhone })}</div>
      <p className="text-xs text-slate-500">O responsável legal é quem assina o contrato: o contrato é enviado para o e-mail dele e a assinatura confirma o nome completo e o CPF. CPF e RG ficam criptografados e nunca são exibidos por inteiro.</p></div>}
    {tab === 'finance' && <div className="grid gap-3 md:grid-cols-2"><div className="md:col-span-2">{input('finName', 'Nome completo')}</div>{input('finEmail', 'E-mail financeiro', { type: 'email' })}{input('finPhone', 'Telefone', { mask: maskPhone })}{input('finWhatsapp', 'WhatsApp', { mask: maskPhone })}</div>}
    {tab === 'terms' && <CommercialTermsTab tenantId={tenantId} />}
    {tab === 'documents' && <DocumentsTab tenantId={tenantId} onClose={onClose} />}
  </>;

  const editable = tab !== 'terms' && tab !== 'documents';
  return <Modal wide title={`Cadastro da empresa${original ? ` — ${original.name}` : ''}`} onClose={() => { if (!dirty || window.confirm('Há alterações não salvas. Fechar mesmo assim?')) onClose(); }}
    footer={editable ? <><button type="button" className={secondaryButtonClass} onClick={onClose} disabled={busy}>Fechar</button><button type="submit" form="registry-form" className={buttonClass} disabled={busy || !form}>{busy ? 'Salvando…' : 'Salvar cadastro'}</button></> : <button type="button" className={buttonClass} onClick={onClose}>Fechar</button>}>
    <Tabs wrap tabs={registryTabs} value={tab} onChange={setTab} label="Seções do cadastro" />
    {notice && <Notice message={notice.text} kind={notice.kind} />}
    {editable ? <form id="registry-form" onSubmit={save}>{body}</form> : body}
  </Modal>;
}

