'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, errorMessage } from '../../lib/api';
import { useAutoLoad } from '../../lib/use-auto-load';
import { BANK_INSTITUTIONS } from '../../lib/banking';
import { InstitutionMark } from './institution-mark';
import { CredentialFileField, type CredentialFileMeta } from './credential-file-field';

// Central de Credenciamento Bancário: cada instituição do catálogo único tem o seu próprio formulário, com os
// serviços e campos de credencial daquela instituição (nunca misturados). Os valores são selados no servidor e
// nunca voltam para a tela — a API devolve só as chaves configuradas, o que falta e o resultado do último teste
// real de conexão. Nada é exibido como homologado sem esse teste aceito pela instituição.

type EnvironmentKey = 'HOMOLOGATION' | 'PRODUCTION';
type FieldDef = {
  key: string; label: string; type: 'text' | 'password' | 'url' | 'textarea' | 'file'; required: boolean; secret: boolean;
  maxLength: number; placeholder: string | null; help: string | null; defaultValue: string | null;
  defaultValueByEnvironment: Partial<Record<EnvironmentKey, string>> | null;
  accept: string[] | null; maxBytes: number | null; fileKind: string | null;
  group: string | null; example: string | null; requiredIn: EnvironmentKey[] | null;
};
type EnvironmentStatus = {
  environment: EnvironmentKey; configured: boolean; configuredKeys: string[]; missingRequired: string[];
  status: 'NOT_CONFIGURED' | 'INCOMPLETE' | 'NOT_TESTED' | 'TEST_OK' | 'TEST_FAILED';
  credentialsUpdatedAt: string | null; lastTestAt: string | null; lastTestOk: boolean | null; lastTestMessage: string | null; lastTestLatencyMs: number | null;
  files: CredentialFileMeta[];
};
type ServiceView = {
  key: string; label: string; description: string; auth: 'OAUTH2' | 'BEARER' | 'API_KEY'; grantType: string | null;
  headerName: string | null; docsUrl: string | null;
  fields: FieldDef[]; environments: Record<EnvironmentKey, EnvironmentStatus>;
  selectedAccount: { externalAccountId: string; accountLabel: string | null } | null;
};
type BankResearch = {
  portal: string | null; authentication: string; credentials: string[]; products: string[]; certificates: string;
  webhooks: string; environments: string; openPoints: string | null; sources: { label: string; url: string }[];
};
type OpenFinanceView = { status: string; consentId: string | null; accounts: { id: string; name: string }[] } | null;
type InstitutionView = {
  institution: string; label: string; documentation: string | null; officialSite: string | null;
  research: BankResearch | null; services: ServiceView[]; openFinance: OpenFinanceView;
};

const STATUS_LABEL: Record<EnvironmentStatus['status'], string> = {
  NOT_CONFIGURED: 'Não configurado', INCOMPLETE: 'Incompleto', NOT_TESTED: 'Aguardando teste',
  TEST_OK: 'Teste aceito pela instituição', TEST_FAILED: 'Teste recusado pela instituição',
};
const STATUS_TONE: Record<EnvironmentStatus['status'], string> = {
  NOT_CONFIGURED: 'bg-white/10 text-amber-100/60', INCOMPLETE: 'bg-amber-500/20 text-amber-200',
  NOT_TESTED: 'bg-sky-500/20 text-sky-200', TEST_OK: 'bg-emerald-500/20 text-emerald-200', TEST_FAILED: 'bg-red-500/20 text-red-300',
};
const ENV_LABEL: Record<EnvironmentKey, string> = { HOMOLOGATION: 'Homologação', PRODUCTION: 'Produção' };
const CONNECTION_STATUS: Record<string, string> = {
  AWAITING_DIRECTORY: 'Aguardando credenciamento Open Finance', CONSENT_PENDING: 'Consentimento pendente',
  ACTIVE: 'Consentimento ativo', EXPIRED: 'Autorização expirada', REVOKED: 'Revogada',
};
const FIELD_GROUP_LABEL: Record<string, string> = {
  credenciamento: 'Identificação e credenciamento', certificado: 'Certificado digital',
  aplicativo: 'Aplicativo e permissões', conta: 'Conta e convênio', endpoints: 'Endpoints', webhook: 'Webhook',
};
const FIELD_GROUP_ORDER = ['credenciamento', 'aplicativo', 'certificado', 'conta', 'endpoints', 'webhook'];
const sectionTitle = 'text-sm font-bold uppercase tracking-wider text-amber-400';
const panel = 'rounded-2xl border border-amber-500/15 bg-[#12100c]/90 shadow-lg shadow-black/40';
const inputClass = 'w-full rounded-lg border border-amber-500/20 bg-black/50 px-3 py-2 text-sm text-amber-50 placeholder:text-amber-100/30 focus:border-amber-400 focus:outline-none';
const primaryButton = 'rounded-lg bg-gradient-to-b from-amber-400 to-amber-500 px-4 py-2 text-xs font-black text-black transition-transform hover:scale-[1.03] disabled:opacity-50';
const ghostButton = 'rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs font-bold text-amber-200 hover:bg-amber-500/20 disabled:opacity-50';
const dangerButton = 'rounded-lg border border-red-400/30 bg-red-400/10 px-3 py-2 text-xs font-bold text-red-300 hover:bg-red-400/20 disabled:opacity-50';
const fieldLabel = 'text-[11px] font-bold text-amber-100/70';

function authSummary(service: ServiceView) {
  if (service.auth === 'OAUTH2') return `OAuth2 ${service.grantType === 'password' ? '(usuário/senha + cliente)' : '(client credentials)'}${service.fields.some(field => field.key === 'certificatePfx') ? ' com certificado A1 (mTLS)' : ''}`;
  if (service.auth === 'API_KEY') return `Token no header ${service.headerName ?? 'x-api-key'}`;
  return 'Bearer token (Authorization)';
}

function groupFields(fields: FieldDef[]) {
  const groups: { key: string; label: string; fields: FieldDef[] }[] = [];
  for (const field of fields) {
    const key = field.group ?? 'credenciamento';
    let group = groups.find(item => item.key === key);
    if (!group) { group = { key, label: FIELD_GROUP_LABEL[key] ?? key, fields: [] }; groups.push(group); }
    group.fields.push(field);
  }
  return groups.sort((a, b) => FIELD_GROUP_ORDER.indexOf(a.key) - FIELD_GROUP_ORDER.indexOf(b.key));
}

export function BankCredentialingPanel({ initialInstitution = null, initialEnvironment = 'HOMOLOGATION', focusNonce = 0 }: { initialInstitution?: string | null; initialEnvironment?: EnvironmentKey; focusNonce?: number } = {}) {
  const [institution, setInstitution] = useState(initialInstitution ?? 'cresol');
  const [environment, setEnvironment] = useState<EnvironmentKey>(initialEnvironment);
  const [serviceKey, setServiceKey] = useState('');
  const [view, setView] = useState<InstitutionView | null>(null);
  const [overview, setOverview] = useState<InstitutionView[]>([]);
  const [form, setForm] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; kind: 'success' | 'error' } | null>(null);
  const [revealed, setRevealed] = useState<Record<string, boolean>>({});

  const load = useCallback(async (slug: string) => {
    try {
      const data = await api<InstitutionView>(`/rm-connect/bank-credentials/${slug}`);
      setView(data);
      setServiceKey(current => data.services.some(service => service.key === current) ? current : data.services[0]?.key ?? '');
      setForm({});
    } catch (error) { setNotice({ text: errorMessage(error, 'Erro ao carregar o credenciamento da instituição'), kind: 'error' }); }
  }, []);
  const loadOverview = useCallback(async () => {
    try {
      const data = await api<{ items: InstitutionView[] }>('/rm-connect/bank-credentials');
      setOverview(data.items);
    } catch { /* o resumo central não bloqueia o formulário da instituição */ }
  }, []);
  useAutoLoad(() => { void loadOverview(); return load(institution); });
  useEffect(() => { setNotice(null); void load(institution); }, [institution, load]);
  useEffect(() => {
    if (focusNonce === 0) return;
    if (initialInstitution) setInstitution(initialInstitution);
    setEnvironment(initialEnvironment);
    setForm({});
    const target = initialInstitution ? 'credenciamento-bancario' : 'central-credenciais';
    document.getElementById(target)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [initialInstitution, initialEnvironment, focusNonce]);

  const service = useMemo(() => view?.services.find(item => item.key === serviceKey) ?? null, [view, serviceKey]);
  const status = service?.environments[environment] ?? null;
  const catalogItem = BANK_INSTITUTIONS.find(item => item.slug === institution);

  useEffect(() => {
    if (!service) return;
    setForm(previous => {
      const next = { ...previous };
      for (const field of service.fields) {
        if (field.secret || next[field.key] !== undefined) continue;
        const suggested = field.defaultValueByEnvironment?.[environment] ?? field.defaultValue;
        if (suggested) next[field.key] = suggested;
      }
      return next;
    });
  }, [service, environment]);

  function isRequired(field: FieldDef) {
    return field.required && (!field.requiredIn || field.requiredIn.includes(environment));
  }

  function fieldPlaceholder(field: FieldDef) {
    if (field.secret && status?.configuredKeys.includes(field.key)) return 'Configurado — deixe em branco para manter';
    if (field.placeholder) return field.placeholder;
    return field.defaultValueByEnvironment?.[environment] ?? field.defaultValue ?? '';
  }

  function openInstitution(slug: string) {
    setInstitution(slug);
    setForm({});
    requestAnimationFrame(() => document.getElementById('credenciamento-form')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  }

  async function save(event: React.FormEvent) {
    event.preventDefault(); if (!service) return;
    const payload: Record<string, string> = {};
    for (const [key, value] of Object.entries(form)) { if (value.trim() !== '') payload[key] = value; }
    if (Object.keys(payload).length === 0) { setNotice({ text: 'Preencha ao menos um campo para salvar as credenciais.', kind: 'error' }); return; }
    setBusy(true); setNotice(null);
    try {
      const result = await api<{ missingRequired: string[] }>(`/rm-connect/bank-credentials/${institution}/${service.key}`, { method: 'PUT', body: JSON.stringify({ environment, credentials: payload }) });
      setForm({});
      await Promise.all([load(institution), loadOverview()]);
      setNotice({ text: result.missingRequired.length > 0 ? `Credenciais salvas (seladas). Ainda faltam campos obrigatórios: ${result.missingRequired.join(', ')}.` : 'Credenciais salvas (seladas). Rode o teste de conexão para validar com a instituição.', kind: 'success' });
    } catch (error) { setNotice({ text: errorMessage(error, 'Erro ao salvar as credenciais'), kind: 'error' }); }
    finally { setBusy(false); }
  }

  async function testConnection() {
    if (!service) return;
    setBusy(true); setNotice(null);
    try {
      const result = await api<{ ok: boolean; message: string; latencyMs: number }>(`/rm-connect/bank-credentials/${institution}/${service.key}/test`, { method: 'POST', body: JSON.stringify({ environment }) });
      await Promise.all([load(institution), loadOverview()]);
      setNotice({ text: result.ok ? `Teste aceito em ${result.latencyMs} ms: ${result.message}` : `Teste recusado: ${result.message}`, kind: result.ok ? 'success' : 'error' });
    } catch (error) { setNotice({ text: errorMessage(error, 'Erro ao testar a conexão'), kind: 'error' }); }
    finally { setBusy(false); }
  }

  async function clearCredentials() {
    if (!service || !window.confirm(`Limpar as credenciais de ${service.label} (${ENV_LABEL[environment]})?`)) return;
    setBusy(true); setNotice(null);
    try {
      await api(`/rm-connect/bank-credentials/${institution}/${service.key}?environment=${environment}`, { method: 'DELETE' });
      setForm({}); await Promise.all([load(institution), loadOverview()]);
      setNotice({ text: 'Credenciais removidas deste ambiente.', kind: 'success' });
    } catch (error) { setNotice({ text: errorMessage(error, 'Erro ao limpar as credenciais'), kind: 'error' }); }
    finally { setBusy(false); }
  }

  return <section id="credenciamento-bancario" aria-label="Credenciamento bancário por instituição" className={`${panel} mt-6 scroll-mt-20 p-5`}>
    <h2 className={sectionTitle}>Credenciamento bancário por instituição</h2>
    <p className="mt-1 text-[11px] leading-snug text-amber-100/50">Cada instituição tem o seu próprio formulário, com credenciais separadas por serviço e por ambiente (homologação e produção). Os valores ficam selados no servidor e nunca são exibidos de volta; o teste de conexão faz uma chamada real de autenticação à instituição e só marca &quot;Teste aceito&quot; com essa evidência. Alterar uma credencial invalida o teste anterior.</p>
    {notice && <div className="mt-3 rounded-xl border border-amber-500/20 bg-black/40 p-3 text-xs"><span className={notice.kind === 'success' ? 'text-emerald-300' : 'text-red-300'}>{notice.text}</span></div>}

    <div id="credenciamento-form" className="mt-4 flex flex-wrap items-end gap-3">
      <label className={`${fieldLabel} min-w-56 flex-1`}>Instituição (catálogo único)
        <select value={institution} onChange={event => setInstitution(event.target.value)} className={`${inputClass} mt-1`}>
          {BANK_INSTITUTIONS.map(item => <option key={item.slug} value={item.slug}>{item.label}</option>)}
        </select>
      </label>
      <div className="flex gap-1 rounded-lg border border-amber-500/20 bg-black/40 p-1" role="tablist" aria-label="Ambiente">
        {(Object.keys(ENV_LABEL) as EnvironmentKey[]).map(env => <button key={env} type="button" role="tab" aria-selected={environment === env} onClick={() => { setEnvironment(env); setForm({}); }} className={`rounded-md px-3 py-1.5 text-xs font-bold ${environment === env ? 'bg-amber-400 text-black' : 'text-amber-200 hover:bg-amber-500/10'}`}>{ENV_LABEL[env]}</button>)}
      </div>
    </div>

    {view && <div className="mt-4 flex flex-wrap items-start gap-3">
      {catalogItem && <InstitutionMark label={catalogItem.label} logo={catalogItem.logo} accent={catalogItem.accent} bg={catalogItem.markBg} size="md" />}
      <div className="min-w-0">
        <p className="text-sm font-black text-white">{view.label}</p>
        <div className="mt-0.5 flex flex-wrap gap-x-3 gap-y-1 text-[11px]">
          {view.documentation && <a href={view.documentation} target="_blank" rel="noreferrer" className="text-amber-300 underline underline-offset-2">Portal do desenvolvedor ↗</a>}
          {view.officialSite && <a href={view.officialSite} target="_blank" rel="noreferrer" className="text-amber-300 underline underline-offset-2">Site oficial ↗</a>}
        </div>
        {view.research && <details className="mt-2 rounded-xl border border-amber-500/15 bg-black/30 p-3 text-[11px] text-amber-100/65">
          <summary className="cursor-pointer font-bold text-amber-200">Requisitos oficiais, credenciais e fontes</summary>
          <ul className="mt-2 space-y-1.5">
            <li><span className="font-bold text-amber-100/80">Autenticação: </span>{view.research.authentication}</li>
            {view.research.credentials.length > 0 && <li><span className="font-bold text-amber-100/80">Credenciais e campos: </span>{view.research.credentials.join(' · ')}</li>}
            {view.research.products.length > 0 && <li><span className="font-bold text-amber-100/80">Produtos: </span>{view.research.products.join(' · ')}</li>}
            <li><span className="font-bold text-amber-100/80">Certificados: </span>{view.research.certificates}</li>
            <li><span className="font-bold text-amber-100/80">Webhooks: </span>{view.research.webhooks}</li>
            <li><span className="font-bold text-amber-100/80">Ambientes: </span>{view.research.environments}</li>
            {view.research.openPoints && <li><span className="font-bold text-amber-100/80">Pré-requisito externo: </span>{view.research.openPoints}</li>}
            <li><span className="font-bold text-amber-100/80">Fontes: </span>{view.research.sources.map((source, index) => <span key={source.url}>{index > 0 && ' · '}<a href={source.url} target="_blank" rel="noreferrer" className="text-amber-300 underline underline-offset-2">{source.label} ↗</a></span>)}</li>
          </ul>
        </details>}
      </div>
    </div>}

    {view && view.services.length === 0 && <p className="mt-4 rounded-xl bg-black/40 p-3 text-xs text-amber-100/60">Esta instituição não possui API PJ documentada no catálogo (limitação oficial da instituição). O cadastro manual de conta e a importação de extrato (OFX/CSV) continuam disponíveis.</p>}

    {view && view.services.length > 0 && <div className="mt-4 grid gap-4 lg:grid-cols-[240px_1fr]">
      <div className="space-y-1.5" role="tablist" aria-label="Serviços da instituição">
        {view.services.map(item => {
          const envStatus = item.environments[environment];
          return <button key={item.key} type="button" role="tab" aria-selected={serviceKey === item.key} onClick={() => { setServiceKey(item.key); setForm({}); }} className={`w-full rounded-xl p-3 text-left ring-1 transition-colors ${serviceKey === item.key ? 'bg-amber-500/15 ring-amber-400/50' : 'bg-black/40 ring-white/5 hover:bg-amber-500/10'}`}>
            <span className="block text-xs font-bold text-white">{item.label}</span>
            <span className={`mt-1 inline-block rounded-full px-2 py-0.5 text-[10px] font-bold ${STATUS_TONE[envStatus.status]}`}>{STATUS_LABEL[envStatus.status]}</span>
          </button>;
        })}
      </div>

      {service && status && <div className="min-w-0 rounded-xl bg-black/40 p-4 ring-1 ring-white/5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 className="text-sm font-black text-white">{service.label}</h3>
            <p className="mt-1 text-[11px] leading-snug text-amber-100/60">{service.description}</p>
            <p className="mt-1 text-[10px] text-amber-100/40">Autenticação: {authSummary(service)}</p>
            {service.docsUrl && <a href={service.docsUrl} target="_blank" rel="noreferrer" className="mt-1 inline-block text-[10px] text-amber-300 underline underline-offset-2">Documentação oficial do serviço ↗</a>}
          </div>
          <span className={`rounded-full px-2.5 py-1 text-[10px] font-bold ${STATUS_TONE[status.status]}`}>{STATUS_LABEL[status.status]}</span>
        </div>

        {status.configuredKeys.length > 0 && <p className="mt-2 break-words text-[11px] text-amber-100/70">Campos configurados: <span className="font-bold text-amber-200">{status.configuredKeys.join(', ')}</span></p>}
        {status.missingRequired.length > 0 && <p className="mt-1 break-words text-[11px] text-amber-300">Obrigatórios pendentes: {status.missingRequired.join(', ')}</p>}
        {status.credentialsUpdatedAt && <p className="mt-1 text-[10px] text-amber-100/45">Credenciais atualizadas em {new Date(status.credentialsUpdatedAt).toLocaleString('pt-BR')}.</p>}
        {status.lastTestAt && <p className={`mt-1 text-[11px] ${status.lastTestOk ? 'text-emerald-300' : 'text-red-300'}`}>Último teste em {new Date(status.lastTestAt).toLocaleString('pt-BR')}{status.lastTestLatencyMs !== null ? ` · ${status.lastTestLatencyMs} ms` : ''}: {status.lastTestMessage}</p>}

        <form onSubmit={save} className="mt-4 grid gap-3 sm:grid-cols-2">
          {groupFields(service.fields).map(group => <fieldset key={group.key} className="grid gap-3 sm:col-span-2 sm:grid-cols-2">
            <legend className="mb-1 text-[10px] font-black uppercase tracking-wider text-amber-300/80">{group.label}</legend>
            {group.fields.map(field => {
              if (field.type === 'file') {
                const existing = status.files.find(file => file.fieldKey === field.key) ?? null;
                return <CredentialFileField
                  key={`${institution}-${service.key}-${environment}-${field.key}`}
                  institution={institution} serviceKey={service.key} environment={environment} field={field}
                  existing={existing} password={form.certificatePassword ?? ''} disabled={busy}
                  onChanged={async () => { await Promise.all([load(institution), loadOverview()]); }}
                  onNotice={(text, kind) => setNotice({ text, kind })}
                />;
              }
              const configured = status.configuredKeys.includes(field.key);
              const value = form[field.key] ?? '';
              const isPassword = field.type === 'password';
              const showPassword = revealed[field.key] === true;
              const common = { id: `bank-cred-${institution}-${service.key}-${field.key}`, value, maxLength: field.maxLength, placeholder: fieldPlaceholder(field), onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setForm(current => ({ ...current, [field.key]: event.target.value })), className: `${inputClass} mt-1` };
              return <label key={field.key} className={`${fieldLabel} ${field.type === 'textarea' ? 'sm:col-span-2' : ''}`}>
                {field.label}{isRequired(field) && <span className="text-amber-400"> *</span>}{configured && <span className="ml-1 text-emerald-300">(configurado)</span>}
                {field.type === 'textarea'
                  ? <textarea {...common} rows={3} />
                  : isPassword
                    ? <span className="relative mt-1 block">
                        <input {...common} type={showPassword ? 'text' : 'password'} autoComplete="new-password" className={`${inputClass} pr-16`} />
                        <button type="button" onClick={() => setRevealed(current => ({ ...current, [field.key]: !showPassword }))}
                          aria-label={showPassword ? `Ocultar ${field.label}` : `Mostrar ${field.label}`} aria-pressed={showPassword}
                          className="absolute inset-y-0 right-1 my-1 rounded-md border border-amber-500/25 bg-amber-500/10 px-2 text-[10px] font-bold text-amber-200 hover:bg-amber-500/20">
                          {showPassword ? 'Ocultar' : 'Mostrar'}
                        </button>
                      </span>
                    : <input {...common} type={field.type === 'url' ? 'url' : 'text'} autoComplete="off" />}
                {field.help && <span className="mt-1 block text-[10px] font-normal text-amber-100/40">{field.help}</span>}
                {field.example && <span className="mt-0.5 block text-[10px] font-normal text-amber-100/30">Exemplo: {field.example}</span>}
              </label>;
            })}
          </fieldset>)}
          <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
            <button type="submit" disabled={busy} className={primaryButton}>{busy ? 'Salvando…' : 'Salvar credenciais'}</button>
            <button type="button" onClick={() => void testConnection()} disabled={busy || status.status === 'NOT_CONFIGURED' || status.missingRequired.length > 0} className={ghostButton}>{busy ? 'Testando…' : 'Testar conexão real'}</button>
            <button type="button" onClick={() => void clearCredentials()} disabled={busy || status.status === 'NOT_CONFIGURED'} className={dangerButton}>Limpar credenciais</button>
          </div>
        </form>

        {view.openFinance && <p className="mt-3 text-[11px] text-amber-100/50">Open Finance desta instituição: <b className="text-amber-200">{CONNECTION_STATUS[view.openFinance.status] ?? view.openFinance.status}</b> · {view.openFinance.accounts.length} conta(s) no consentimento. A conta usada por cada operação é escolhida no painel Open Finance abaixo.</p>}
      </div>}
    </div>}

    <div id="central-credenciais" className="mt-6 border-t border-amber-500/15 pt-4">
      <h3 className={sectionTitle}>Central de gerenciamento das credenciais · ambiente {ENV_LABEL[environment]}</h3>
      <p className="mt-1 text-[11px] leading-snug text-amber-100/50">Visão única de todas as instituições: serviços configurados, testes aceitos, pendências e atalho direto para o formulário de cada banco. Renovação: ao vencer ou trocar o certificado A1 (validade de até 1 ano pela ICP-Brasil), ao rotacionar Client Secret/tokens ou ao alterar convênio e conta, salve os novos valores e repita o teste real de conexão.</p>
      <div className="mt-3 overflow-x-auto rounded-xl border border-amber-500/15">
        <table className="w-full min-w-[640px] text-left text-[11px]">
          <thead className="bg-black/50 text-[10px] uppercase tracking-wider text-amber-100/50">
            <tr>
              <th scope="col" className="px-3 py-2">Instituição</th>
              <th scope="col" className="px-3 py-2">Serviços</th>
              <th scope="col" className="px-3 py-2">Configurados</th>
              <th scope="col" className="px-3 py-2">Teste aceito</th>
              <th scope="col" className="px-3 py-2">Pendentes</th>
              <th scope="col" className="px-3 py-2">Ações</th>
            </tr>
          </thead>
          <tbody>
            {(overview.length > 0 ? overview : view ? [view] : []).map(item => {
              const services = item.services;
              const envOf = (service: ServiceView) => service.environments[environment];
              const configured = services.filter(service => envOf(service).configured).length;
              const accepted = services.filter(service => envOf(service).status === 'TEST_OK').length;
              const pending = services.filter(service => envOf(service).missingRequired.length > 0).length;
              return <tr key={item.institution} className="border-t border-amber-500/10">
                <th scope="row" className="px-3 py-2 font-bold text-white">{item.label}</th>
                <td className="px-3 py-2 text-amber-100/70">{services.length > 0 ? services.map(service => service.label).join(', ') : 'Sem API PJ'}</td>
                <td className="px-3 py-2 tabular-nums text-amber-100/70">{configured}/{services.length}</td>
                <td className="px-3 py-2 tabular-nums text-emerald-300">{accepted}</td>
                <td className="px-3 py-2 tabular-nums text-amber-300">{pending}</td>
                <td className="px-3 py-2">
                  <div className="flex flex-wrap gap-1.5">
                    {services.length > 0 && <button type="button" onClick={() => openInstitution(item.institution)} className={ghostButton}>Gerenciar credenciais</button>}
                    {item.documentation && <a href={item.documentation} target="_blank" rel="noreferrer" className={ghostButton}>Portal ↗</a>}
                  </div>
                </td>
              </tr>;
            })}
          </tbody>
        </table>
      </div>
    </div>
  </section>;
}
