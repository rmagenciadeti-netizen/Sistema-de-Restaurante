'use client';

import { useCallback, useEffect, useState } from 'react';
import { api, errorMessage, formatDateTime } from '../../lib/api';
import { providerBrandFull, providerBrandTile, type ProviderTile } from '../../lib/marketplace-credentials';
import { Badge } from '../ui';

// RM Connect — the individual page of one partner (master scope §3.3). The tabs follow the REAL capabilities the
// catalog declares for the partner: a provider that does not offer logistics never shows a logistics tab, and a
// hub without a confirmed API says exactly what depends on it. Every number is real: poller counters, webhook log
// entries and the audit trail of the homologation flow. Nothing here pretends to be connected.

export type PartnerStatus =
  | 'NOT_CONFIGURED' | 'AWAITING_DATA' | 'AWAITING_CREDENTIALS' | 'CONFIGURED' | 'TEST_PENDING'
  | 'ERROR' | 'CONNECTION_VALIDATED' | 'HOMOLOGATION_REQUESTED' | 'IN_PARTNER_ANALYSIS'
  | 'AWAITING_EXTERNAL_APPROVAL' | 'HOMOLOGATED' | 'PRODUCTION_RELEASED' | 'OPERATIONAL'
  | 'DEGRADED' | 'REJECTED' | 'SUSPENDED';

export type PartnerCatalogItem = {
  provider: string; label: string; category: 'MARKETPLACE' | 'DELIVERY_HUB'; mode: 'DIRECT' | 'BRIDGE' | 'PENDING_PARTNER';
  site: string | null; docs: string | null; note: string; capabilities: string[];
  requestChannel: { portal: string | null; requirements: string[] };
  status: PartnerStatus; statusLabel: string;
  missing: { what: string; who: string; action: string }[];
  credentialsUpdatedAt: string | null; lastTestAt: string | null; lastTestOk: boolean | null; lastTestMessage: string | null;
  missingRequiredCount: number;
};

type SuiteCheck = { key: string; label: string; ok: boolean | null; detail: string };
type Setup = {
  item: Record<string, string | null> | null;
  status: { status: PartnerStatus; statusLabel: string; missing: { what: string; who: string; action: string }[] };
  credentialsUpdatedAt: string | null;
  lastTest: { at: string | null; ok: boolean | null; message: string | null };
  testSuite: { ranAt: string; checks: SuiteCheck[] } | null;
};
type PollRun = { unitId: string | null; lastStartedAt: string | null; lastFinishedAt: string | null; lastStatus: string | null; lastError: string | null; eventsReceived: number; ordersCreated: number; duplicates: number; failed: number; consecutiveFailures: number; totalCreated: number };
type AuditEntry = { id: string; action: string; createdAt: string; actor: { name: string | null } | null };
type WebhookEntry = { id: string; event: string; status: number; duration: number; createdAt: string };
type History = { provider: string; audit: AuditEntry[]; pollRuns: PollRun[]; webhooks: WebhookEntry[] };

type Tab = 'overview' | 'setup' | 'credentials' | 'catalog' | 'orders' | 'webhooks' | 'logistics' | 'tests' | 'homologation' | 'history' | 'docs';

const STATUS_TONE: Record<PartnerStatus, 'green' | 'amber' | 'slate' | 'red'> = {
  OPERATIONAL: 'green', PRODUCTION_RELEASED: 'green', HOMOLOGATED: 'green', CONNECTION_VALIDATED: 'green',
  TEST_PENDING: 'amber', HOMOLOGATION_REQUESTED: 'amber', IN_PARTNER_ANALYSIS: 'amber', AWAITING_EXTERNAL_APPROVAL: 'amber', AWAITING_DATA: 'amber', AWAITING_CREDENTIALS: 'amber', CONFIGURED: 'amber', DEGRADED: 'amber',
  NOT_CONFIGURED: 'slate', SUSPENDED: 'slate',
  ERROR: 'red', REJECTED: 'red',
};
const MODE_LABEL: Record<string, string> = { DIRECT: 'Integração direta (RM ⇄ parceiro)', BRIDGE: 'Entrada pelo RM Connect Bridge', PENDING_PARTNER: 'Homologação depende do fornecedor' };
const CAPABILITY_LABEL: Record<string, string> = { 'receive-orders': 'Receber pedidos', 'send-status': 'Enviar status', 'sync-menu': 'Sincronizar cardápio', 'sync-availability': 'Sincronizar disponibilidade', 'quote-delivery': 'Cotar entregas', 'request-delivery': 'Despachar entregas', 'track-delivery': 'Rastrear entregas' };
const AUDIT_LABEL: Record<string, string> = {
  PARTNER_TEST_SUITE_RAN: 'Teste de integração executado',
  PARTNER_HOMOLOGATION_REQUESTED: 'Homologação solicitada',
  PARTNER_EXTERNAL_STATUS_RECORDED: 'Retorno do parceiro registrado',
  PARTNER_SETUP_SUSPENDED: 'Fluxo suspenso',
};
const EMPTY_SETUP_FORM = { cnpj: '', legalName: '', tradeName: '', stateRegistration: '', address: '', phone: '', email: '', contactName: '', unitId: '', storeCode: '', notes: '' };

function Wordmark({ tile, label }: { tile: ProviderTile; label: string }) {
  const word = tile.wordmark;
  return <span className="max-w-full truncate px-1 text-center text-[10px] font-black uppercase leading-tight" style={{ color: word?.color ?? '#1E293B' }}>{word?.main ?? label}</span>;
}

export function PartnerDetail({ item, onClose, onDone }: { item: PartnerCatalogItem; onClose: () => void; onDone: () => void | Promise<void> }) {
  const tile = providerBrandTile(item.provider);
  const brand = providerBrandFull(item.provider);
  // Tabs follow real capabilities: no logistics tab for a provider that does not offer it, no catalog tab for a
  // partner without menu sync. Webhooks stay visible because the RM Connect Bridge validates them for every BRIDGE
  // partner (the test suite proves the token).
  const tabs: { key: Tab; label: string }[] = [
    { key: 'overview', label: 'Visão geral' },
    { key: 'setup', label: 'Configuração' },
    { key: 'credentials', label: 'Credenciais' },
    ...(item.capabilities.includes('sync-menu') ? [{ key: 'catalog' as Tab, label: 'Catálogo' }] : []),
    ...(item.capabilities.includes('receive-orders') ? [{ key: 'orders' as Tab, label: 'Pedidos' }] : []),
    { key: 'webhooks', label: 'Webhooks' },
    ...(item.capabilities.some(capability => ['quote-delivery', 'request-delivery', 'track-delivery'].includes(capability)) ? [{ key: 'logistics' as Tab, label: 'Logística' }] : []),
    { key: 'tests', label: 'Testes' },
    { key: 'homologation', label: 'Homologação' },
    { key: 'history', label: 'Histórico' },
    { key: 'docs', label: 'Documentação' },
  ];
  const [tab, setTab] = useState<Tab>('overview');

  return <div className="mt-4 overflow-hidden rounded-2xl border border-brand-500/30 bg-black/50">
    <div className="flex flex-wrap items-center gap-3 border-b border-white/10 bg-white/5 p-4">
      <span className="inline-flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-xl ring-1 ring-black/20" style={{ background: tile.bg }}>
        {tile.logo
          ? tile.art
            // eslint-disable-next-line @next/next/no-img-element -- official full-colour brand artwork served from /public
            ? <img src={tile.logo} alt={brand.label} className="h-full w-full object-cover" style={{ clipPath: 'inset(0 round 22%)' }} />
            // eslint-disable-next-line @next/next/no-img-element -- official brand SVG asset served from /public (already carries the official colour)
            : <img src={tile.logo} alt={brand.label} className="h-[58%] w-[76%] object-contain" />
          : <Wordmark tile={tile} label={brand.label} />}
      </span>
      <div className="min-w-0 flex-1">
        <h3 className="truncate text-base font-bold text-white">{item.label}</h3>
        <p className="truncate text-[11px] text-slate-400">{item.category === 'MARKETPLACE' ? 'Marketplace/canal de pedido' : 'Hub de entregas'} · {MODE_LABEL[item.mode]}</p>
      </div>
      <Badge tone={STATUS_TONE[item.status]}>{item.statusLabel}</Badge>
      <button type="button" onClick={onClose} className="rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-bold text-slate-300 hover:bg-white/10">Fechar</button>
    </div>
    <nav className="flex flex-wrap gap-1 border-b border-white/10 bg-black/30 px-3 py-2" aria-label="Seções do parceiro">
      {tabs.map(entry => (
        <button key={entry.key} type="button" onClick={() => setTab(entry.key)}
          className={`rounded-lg px-3 py-1.5 text-[11px] font-black uppercase tracking-wider transition-colors ${tab === entry.key ? 'bg-brand-500 text-black' : 'text-slate-300 hover:bg-white/10'}`}>
          {entry.label}
        </button>
      ))}
    </nav>
    <div className="p-4">
      {tab === 'overview' && <OverviewTab item={item} onOpen={setTab} />}
      {(tab === 'setup' || tab === 'credentials' || tab === 'webhooks' || tab === 'tests' || tab === 'homologation' || tab === 'logistics') && <SetupTab item={item} tab={tab} onDone={onDone} />}
      {tab === 'catalog' && <CapabilityNote capability="sync-menu" label="Catálogo" />}
      {tab === 'orders' && <OrdersTab item={item} />}
      {tab === 'history' && <HistoryTab item={item} />}
      {tab === 'docs' && <DocsTab item={item} />}
    </div>
  </div>;
}

// ---- Visão geral ----
function OverviewTab({ item, onOpen }: { item: PartnerCatalogItem; onOpen: (tab: Tab) => void }) {
  const [history, setHistory] = useState<History | null>(null);
  const [overview, setOverview] = useState<{ ordersBySource: { source: string; orders: number }[]; lastSync: { at: string | null; status: string | null; provider: string | null; consecutiveFailures: number } | null } | null>(null);
  useEffect(() => {
    let stale = false;
    api<History>(`/rm-connect/${item.provider}/history`).then(data => { if (!stale) setHistory(data); }).catch(() => { if (!stale) setHistory({ provider: item.provider, audit: [], pollRuns: [], webhooks: [] }); });
    api<{ ordersBySource: { source: string; orders: number }[]; lastSync: { at: string | null; status: string | null; provider: string | null; consecutiveFailures: number } | null }>('/rm-connect/overview?days=30').then(data => { if (!stale) setOverview(data); }).catch(() => { /* a visão geral segue sem o contador */ });
    return () => { stale = true; };
  }, [item.provider]);
  const orders = overview?.ordersBySource.find(row => row.source === item.provider)?.orders ?? 0;
  const lastRun = history?.pollRuns[0] ?? null;
  return <div className="space-y-3">
    <p className="text-[12px] leading-snug text-slate-300">{item.note}</p>
    <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
      <Metric label="Estado da conexão" value={item.statusLabel} />
      <Metric label="Credenciais" value={item.credentialsUpdatedAt ? `Atualizadas em ${formatDateTime(item.credentialsUpdatedAt)}` : 'Não cadastradas'} tone={item.credentialsUpdatedAt ? 'green' : 'amber'} />
      <Metric label="Último teste" value={item.lastTestAt ? `${item.lastTestOk === true ? '✓' : '✖'} ${formatDateTime(item.lastTestAt)}` : 'Nunca executado'} tone={item.lastTestOk === true ? 'green' : item.lastTestOk === false ? 'red' : 'slate'} />
      <Metric label="Pedidos recebidos (30 dias)" value={String(orders)} tone={orders > 0 ? 'green' : 'slate'} />
    </div>
    <div className="flex flex-wrap gap-1">{item.capabilities.map(capability => <span key={capability} className="rounded-full bg-white/5 px-2 py-0.5 text-[9px] font-bold text-slate-300">{CAPABILITY_LABEL[capability] ?? capability}</span>)}</div>
    {item.missing.length > 0 && <ul className="space-y-1">{item.missing.map(entry => <li key={entry.what} className="rounded-lg bg-amber-500/10 p-2 text-[11px] text-amber-200">⚠ <b>{entry.what}</b> · quem fornece: {entry.who} · {entry.action}</li>)}</ul>}
    <div className="flex flex-wrap gap-2">
      <button type="button" onClick={() => onOpen('setup')} className="rounded-lg bg-brand-500 px-3 py-1.5 text-[11px] font-black text-black hover:brightness-110">Configurar</button>
      <button type="button" onClick={() => onOpen('tests')} className="rounded-lg border border-brand-400/40 bg-brand-500/10 px-3 py-1.5 text-[11px] font-black text-brand-200 hover:bg-brand-500/20">Testar integração</button>
      <button type="button" onClick={() => onOpen('homologation')} className="rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-[11px] font-bold text-slate-300 hover:bg-white/10">Homologação</button>
    </div>
    {lastRun && <p className="rounded-lg bg-white/5 p-2 text-[11px] text-slate-400">Último ciclo de integração: {formatDateTime(lastRun.lastFinishedAt)} — {lastRun.lastStatus ?? 'sem status'}{lastRun.consecutiveFailures > 0 ? ` · ${lastRun.consecutiveFailures} falha(s) seguida(s)` : ''}{lastRun.totalCreated > 0 ? ` · ${lastRun.totalCreated} pedido(s) criado(s) desde o início` : ''}</p>}
  </div>;
}

function Metric({ label, value, tone = 'slate' }: { label: string; value: string; tone?: 'green' | 'amber' | 'red' | 'slate' }) {
  const tones = { green: 'text-emerald-300', amber: 'text-amber-300', red: 'text-red-300', slate: 'text-slate-300' } as const;
  return <div className="rounded-xl bg-white/5 p-3 ring-1 ring-white/10">
    <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">{label}</p>
    <p className={`mt-1 text-xs font-black ${tones[tone]}`}>{value}</p>
  </div>;
}

// ---- Honest note for capabilities the partner declares but no API implements yet (logística, catálogo) ----
function CapabilityNote({ capability, label }: { capability: string | null; label: string }) {
  return <div className="rounded-xl border border-white/10 bg-white/5 p-4 text-[12px] leading-snug text-slate-300">
    <p className="font-bold text-white">{label}</p>
    {capability
      ? <p className="mt-1">O parceiro declara <b>{CAPABILITY_LABEL[capability] ?? capability}</b>, mas nenhuma API oficial implementada sincroniza {capability === 'sync-menu' ? 'o cardápio' : 'este recurso'} hoje — nada é simulado. A sincronização entra em operação quando o credenciamento liberar o ambiente do parceiro (acompanhe na aba Homologação).</p>
      : <p className="mt-1">Este parceiro não declara esta capacidade no catálogo do RM Connect — a aba só existe quando o recurso é real.</p>}
  </div>;
}

// ---- Configuração / Credenciais / Webhooks / Testes / Homologação / Logística (one setup load, several tabs) ----
function SetupTab({ item, tab, onDone }: { item: PartnerCatalogItem; tab: Tab; onDone: () => void | Promise<void> }) {
  const provider = item.provider;
  const [setup, setSetup] = useState<Setup | null>(null);
  const [form, setForm] = useState(EMPTY_SETUP_FORM);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; kind: 'success' | 'error' } | null>(null);

  const load = useCallback(async () => {
    try {
      const result = await api<Setup>(`/rm-connect/${provider}/setup`);
      setSetup(result);
      const row = result.item as Record<string, string | null> | null;
      setForm(row ? { cnpj: row.cnpj ?? '', legalName: row.legalName ?? '', tradeName: row.tradeName ?? '', stateRegistration: row.stateRegistration ?? '', address: row.address ?? '', phone: row.phone ?? '', email: row.email ?? '', contactName: row.contactName ?? '', unitId: row.unitId ?? '', storeCode: row.storeCode ?? '', notes: row.notes ?? '' } : EMPTY_SETUP_FORM);
    } catch (error) { setNotice({ text: errorMessage(error, 'Erro ao carregar o parceiro'), kind: 'error' }); }
  }, [provider]);
  useEffect(() => { void load(); }, [load]);

  async function save(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setNotice(null);
    try {
      await api(`/rm-connect/${provider}/setup`, { method: 'PUT', body: JSON.stringify({ ...form, cnpj: form.cnpj || null, storeCode: form.storeCode || null }) });
      setNotice({ text: 'Estabelecimento salvo.', kind: 'success' });
      await load(); await onDone();
    } catch (error) { setNotice({ text: errorMessage(error, 'Erro ao salvar o estabelecimento'), kind: 'error' }); }
    finally { setBusy(false); }
  }

  async function run(action: 'test' | 'request-homologation' | 'test-suite' | 'keeta-poll' | 'rappi-poll') {
    setBusy(true); setNotice(null);
    const path = action === 'keeta-poll' || action === 'rappi-poll'
      ? `/integrations/marketplace/${provider}/poll`
      : `/rm-connect/${provider}/${action}`;
    try {
      const result = await api<{ message?: string; protocol?: string; checks?: SuiteCheck[] }>(path, { method: 'POST', body: '{}' });
      const text = action === 'test' ? (result.message ?? 'Teste executado.')
        : action === 'test-suite' ? `Teste de integração executado: ${(result.checks ?? []).filter(check => check.ok === true).length}/${(result.checks ?? []).length} etapa(s) aprovadas. Veja o resultado na aba Testes.`
        : action === 'keeta-poll' || action === 'rappi-poll' ? 'Ciclo manual executado pelo mesmo código do worker — o resultado aparece na aba Histórico.'
        : `Homologação solicitada. Protocolo ${result.protocol} — registre-o no contato do parceiro.`;
      setNotice({ text, kind: 'success' });
      await load(); await onDone();
    } catch (error) { setNotice({ text: errorMessage(error, 'Erro na ação'), kind: 'error' }); }
    finally { setBusy(false); }
  }

  async function recordExternal(externalStatus: 'IN_ANALYSIS' | 'APPROVED' | 'REJECTED') {
    setBusy(true); setNotice(null);
    try {
      const externalProtocol = window.prompt(`Protocolo informado pelo parceiro (${externalStatus.toLowerCase()}):`) ?? '';
      const externalNote = window.prompt('Observação/evidência (opcional):') ?? '';
      await api(`/rm-connect/${provider}/setup/external`, { method: 'POST', body: JSON.stringify({ externalStatus, externalProtocol: externalProtocol || undefined, externalNote: externalNote || undefined }) });
      setNotice({ text: 'Retorno do parceiro registrado como fato externo.', kind: 'success' });
      await load(); await onDone();
    } catch (error) { setNotice({ text: errorMessage(error, 'Erro ao registrar o retorno'), kind: 'error' }); }
    finally { setBusy(false); }
  }

  const field = (key: keyof typeof EMPTY_SETUP_FORM, label: string, span = '') => (
    <label className={`text-[11px] font-bold text-slate-300 ${span}`}><span className="mb-1 block">{label}</span>
      <input value={form[key]} onChange={event => setForm({ ...form, [key]: event.target.value })} className="w-full rounded-lg border border-white/10 bg-black/40 px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:border-brand-500 focus:outline-none" />
    </label>
  );
  const card = (title: string, children: React.ReactNode) => <div className="rounded-xl bg-white/5 p-3 text-[11px] text-slate-300 ring-1 ring-white/10">{children}</div>;

  return <div className="space-y-3">
    {notice && <div className={`rounded-lg border p-2 text-[11px] font-bold ${notice.kind === 'success' ? 'border-emerald-400/30 bg-emerald-400/10 text-emerald-300' : 'border-red-400/30 bg-red-400/10 text-red-300'}`} role="status">{notice.text}</div>}
    {tab === 'setup' && <>
      <form onSubmit={save} className="grid gap-2 md:grid-cols-3">
        {field('cnpj', 'CNPJ do estabelecimento')}
        {field('legalName', 'Razão social')}
        {field('tradeName', 'Nome fantasia')}
        {field('stateRegistration', 'Inscrição estadual')}
        {field('storeCode', 'Código da loja no parceiro', 'md:col-span-2')}
        {field('contactName', 'Responsável')}
        {field('phone', 'Telefone')}
        {field('email', 'E-mail')}
        {field('address', 'Endereço', 'md:col-span-3')}
        {field('notes', 'Observações', 'md:col-span-3')}
        <div className="md:col-span-3 flex justify-end">
          <button type="submit" disabled={busy} className="rounded-lg bg-brand-500 px-4 py-1.5 text-[11px] font-black text-black hover:brightness-110 disabled:opacity-50">{busy ? 'Salvando…' : 'Salvar estabelecimento'}</button>
        </div>
      </form>
      <div className="rounded-lg border border-brand-500/25 bg-brand-500/5 p-3 text-[11px] text-slate-300">
        <p className="font-bold text-brand-200">Solicitar integração ao parceiro</p>
        {item.requestChannel.portal
          ? <p className="mt-0.5">Canal oficial: <a href={item.requestChannel.portal} target="_blank" rel="noopener noreferrer" className="font-bold text-brand-300 hover:underline">{item.requestChannel.portal}</a></p>
          : <p className="mt-0.5 text-slate-400">Portal público de solicitação ainda não identificado — use o canal comercial do fornecedor e registre o protocolo na aba Homologação.</p>}
        <ul className="mt-1 list-disc space-y-0.5 pl-4">{item.requestChannel.requirements.map(requirement => <li key={requirement}>{requirement}</li>)}</ul>
        {item.docs && <p className="mt-1 text-slate-400">Documentação oficial: <a href={item.docs} target="_blank" rel="noopener noreferrer" className="font-bold text-brand-300 hover:underline">{item.docs}</a></p>}
      </div>
    </>}
    {tab === 'credentials' && card('Credenciais do parceiro', <>
      <p>O RM armazena as credenciais de cada parceiro lacradas com AES-256-GCM — os valores nunca voltam pela API. Gerencie em <a href="#marketplace-credentials" className="font-bold text-brand-300 hover:underline">Credenciais de saída</a> (painel abaixo desta lista).</p>
      <p className="mt-1">Estado: {setup?.credentialsUpdatedAt ? `atualizadas em ${formatDateTime(setup.credentialsUpdatedAt)}` : 'nenhuma credencial cadastrada'}{item.missingRequiredCount > 0 ? ` · faltam ${item.missingRequiredCount} campo(s) obrigatório(s)` : ''}</p>
    </>)}
    {tab === 'webhooks' && card('Webhooks', <>
      <p>Pedidos de parceiros BRIDGE entram por <code className="text-brand-300">POST /inbound/{provider}/orders</code> (com a chave Bearer da integração) e eventos da ponte por webhook assinado com <code className="text-brand-300">RM_CONNECT_WEBHOOK_TOKEN</code>. Sem o token configurado no ambiente, a ponte recusa todo evento (guarda fail-closed).</p>
      <p className="mt-1">Os recebimentos reais ficam na aba Histórico (webhooks do parceiro) e o guia de envio na aba Documentação.</p>
    </>)}
    {tab === 'tests' && card('Testes', <>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="rounded-lg bg-brand-500 px-3 py-1.5 text-[11px] font-black text-black hover:brightness-110 disabled:opacity-50" disabled={busy} onClick={() => void run('test')}>Testar conexão</button>
        <button type="button" className="rounded-lg bg-brand-500 px-3 py-1.5 text-[11px] font-black text-black hover:brightness-110 disabled:opacity-50" disabled={busy} onClick={() => void run('test-suite')}>Testar integração (suíte)</button>
        {(provider === 'keeta' || provider === 'rappi') && <button type="button" className="rounded-lg border border-brand-400/40 bg-brand-500/10 px-3 py-1.5 text-[11px] font-black text-brand-200 hover:bg-brand-500/20 disabled:opacity-50" disabled={busy} onClick={() => void run(provider === 'keeta' ? 'keeta-poll' : 'rappi-poll')}>{provider === 'keeta' ? 'Consultar eventos da KEETA agora' : 'Consultar pedidos do Rappi agora'}</button>}
      </div>
      {(provider === 'keeta' || provider === 'rappi') && <p className="mt-1 text-slate-400">O ciclo manual usa exatamente o mesmo código do worker agendado (lease por empresa+loja, acknowledgment dos eventos processados, backoff após falhas) e o resultado fica na aba Histórico.</p>}
      {setup?.lastTest.at && <p className="mt-2">Último teste de conexão: {formatDateTime(setup.lastTest.at)} — {setup.lastTest.ok ? '✓' : '✖'} {setup.lastTest.message}</p>}
      {setup?.testSuite && <>
        <p className="mt-2 font-bold text-slate-200">Última suíte: {formatDateTime(setup.testSuite.ranAt)}</p>
        <ul className="mt-1 space-y-0.5">
          {setup.testSuite.checks.map(check => (
            <li key={check.key}>
              <span className={check.ok === true ? 'text-emerald-300' : check.ok === false ? 'text-red-300' : 'text-slate-400'}>{check.ok === true ? '✓' : check.ok === false ? '✖' : '—'}</span>
              {' '}<span className="font-bold">{check.label}</span> — <span className="text-slate-400">{check.detail}</span>
            </li>
          ))}
        </ul>
      </>}
    </>)}
    {tab === 'homologation' && card('Homologação', <>
      <p>Estado: <span className="font-black text-brand-300">{setup?.status.statusLabel ?? '—'}</span></p>
      <ul className="mt-1 space-y-0.5">{(setup?.status.missing ?? []).map(entry => <li key={entry.what} className="text-amber-300/80">⚠ {entry.what} · quem fornece: {entry.who} · {entry.action}</li>)}</ul>
      {setup?.item?.protocol ? <p className="mt-1">Protocolo interno: <code className="rounded bg-black/40 px-1 text-brand-300">{setup.item.protocol}</code>{setup.item.externalProtocol ? ` · protocolo do parceiro: ${setup.item.externalProtocol}` : ''}{setup.item.requestedAt ? ` · solicitada em ${formatDateTime(setup.item.requestedAt)}` : ''}</p> : null}
      {setup?.item?.externalNote ? <p className="mt-1 text-slate-400">Evidência registrada: {setup.item.externalNote}</p> : null}
      <div className="mt-2 flex flex-wrap gap-2">
        <button type="button" className="rounded-lg border border-brand-400/40 bg-brand-500/10 px-3 py-1.5 text-[11px] font-black text-brand-200 hover:bg-brand-500/20 disabled:opacity-50" disabled={busy} onClick={() => void run('request-homologation')}>Solicitar homologação</button>
        <button type="button" className="rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-[11px] font-bold text-slate-300 hover:bg-white/10 disabled:opacity-50" disabled={busy} onClick={() => void recordExternal('IN_ANALYSIS')}>Parceiro em análise</button>
        <button type="button" className="rounded-lg border border-emerald-400/30 bg-emerald-400/10 px-3 py-1.5 text-[11px] font-bold text-emerald-300 hover:bg-emerald-400/20 disabled:opacity-50" disabled={busy} onClick={() => void recordExternal('APPROVED')}>Registrar aprovação do parceiro</button>
        <button type="button" className="rounded-lg border border-red-400/30 bg-red-400/10 px-3 py-1.5 text-[11px] font-bold text-red-300 hover:bg-red-400/20 disabled:opacity-50" disabled={busy} onClick={() => void recordExternal('REJECTED')}>Registrar reprovação</button>
      </div>
    </>)}
    {tab === 'logistics' && card('Logística', <>
      <p>Capacidades declaradas pelo parceiro: {item.capabilities.filter(capability => ['quote-delivery', 'request-delivery', 'track-delivery'].includes(capability)).map(capability => CAPABILITY_LABEL[capability]).join(' · ') || '—'}.</p>
      <p className="mt-1">Nenhuma cotação, despacho ou rastreamento é simulado: a operação logística entra no ar somente quando o fornecedor liberar a API e a homologação for concluída (acompanhe na aba Homologação e registre o contrato na aba Configuração).</p>
    </>)}
  </div>;
}

// ---- Pedidos recebidos do parceiro: contadores reais dos ciclos + pedidos externos registrados no período ----
function OrdersTab({ item }: { item: PartnerCatalogItem }) {
  const [history, setHistory] = useState<History | null>(null);
  const [overview, setOverview] = useState<{ ordersBySource: { source: string; orders: number }[] } | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let stale = false;
    api<History>(`/rm-connect/${item.provider}/history`).then(data => { if (!stale) setHistory(data); }).catch(() => { if (!stale) { setHistory({ provider: item.provider, audit: [], pollRuns: [], webhooks: [] }); setFailed(true); } });
    api<{ ordersBySource: { source: string; orders: number }[] }>('/rm-connect/overview?days=30').then(data => { if (!stale) setOverview(data); }).catch(() => { /* segue com os ciclos apenas */ });
    return () => { stale = true; };
  }, [item.provider]);
  const received = overview?.ordersBySource.find(row => row.source === item.provider)?.orders ?? null;
  return <div className="space-y-2 text-[12px] text-slate-300">
    {failed && <p className="rounded-lg border border-amber-400/30 bg-amber-400/10 p-2 text-amber-200">Histórico de ciclos indisponível neste momento.</p>}
    <div className="grid gap-2 sm:grid-cols-3">
      <Metric label="Pedidos externos (30 dias)" value={received === null ? 'Indisponível' : String(received)} tone={received && received > 0 ? 'green' : 'slate'} />
      <Metric label="Total criado pelos ciclos" value={String((history?.pollRuns ?? []).reduce((sum, run) => sum + run.totalCreated, 0))} />
      <Metric label="Duplicados evitados" value={String((history?.pollRuns ?? []).reduce((sum, run) => sum + run.duplicates, 0))} />
    </div>
    {(history?.pollRuns ?? []).length === 0
      ? <p className="rounded-lg bg-white/5 p-3 text-[11px] text-slate-400">Nenhum ciclo de integração executado ainda. Para parceiros BRIDGE, os pedidos entram pela ponte (POST /inbound) e aparecem aqui pelo RM Connect após o credenciamento do canal.</p>
      : <ul className="space-y-1">
        {(history?.pollRuns ?? []).map((run, index) => <li key={index} className="rounded-lg bg-white/5 p-2 text-[11px]">
          <span className="font-bold text-white">{formatDateTime(run.lastFinishedAt)}</span> — {run.lastStatus ?? 'sem status'} · {run.eventsReceived} evento(s), {run.ordersCreated} pedido(s), {run.duplicates} duplicado(s), {run.failed} falha(s)
          {run.lastError ? <span className="text-red-300"> · último erro: {run.lastError}</span> : null}
        </li>)}
      </ul>}
  </div>;
}

// ---- Histórico real: auditoria do fluxo + ciclos + webhooks ----
function HistoryTab({ item }: { item: PartnerCatalogItem }) {
  const [history, setHistory] = useState<History | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let stale = false;
    api<History>(`/rm-connect/${item.provider}/history`).then(data => { if (!stale) setHistory(data); }).catch(() => { if (!stale) setFailed(true); });
    return () => { stale = true; };
  }, [item.provider]);
  if (failed) return <p className="rounded-lg border border-amber-400/30 bg-amber-400/10 p-3 text-[12px] text-amber-200">Histórico indisponível neste momento — tente atualizar a página.</p>;
  if (!history) return <p className="text-[12px] text-slate-400">Carregando histórico…</p>;
  const audit = history.audit ?? [];
  return <div className="space-y-3 text-[12px] text-slate-300">
    <div>
      <p className="font-bold text-white">Fluxo do parceiro (auditoria)</p>
      {audit.length === 0 ? <p className="mt-1 text-[11px] text-slate-400">Nada registrado ainda — as ações de configuração, teste e homologação aparecem aqui.</p> : <ul className="mt-1 space-y-1">
        {audit.map(entry => <li key={entry.id} className="rounded-lg bg-white/5 p-2 text-[11px]">
          <span className="font-bold text-white">{AUDIT_LABEL[entry.action] ?? entry.action}</span> · {formatDateTime(entry.createdAt)}{entry.actor?.name ? ` · por ${entry.actor.name}` : ''}
        </li>)}
      </ul>}
    </div>
    <div>
      <p className="font-bold text-white">Webhooks recebidos do parceiro</p>
      {(history.webhooks ?? []).length === 0 ? <p className="mt-1 text-[11px] text-slate-400">Nenhum webhook recebido desta origem ainda.</p> : <ul className="mt-1 space-y-1">
        {history.webhooks.map(entry => <li key={entry.id} className="flex flex-wrap items-center gap-2 rounded-lg bg-white/5 p-2 text-[11px]">
          <span className={`rounded px-1.5 py-0.5 font-black ${entry.status < 400 ? 'bg-emerald-500/20 text-emerald-300' : 'bg-red-500/20 text-red-300'}`}>{entry.status}</span>
          <span className="font-bold text-white">{entry.event}</span>
          <span className="text-slate-400">{formatDateTime(entry.createdAt)} · {entry.duration} ms</span>
        </li>)}
      </ul>}
    </div>
  </div>;
}

// ---- Documentação: links oficiais + guia técnico de envio ----
function DocsTab({ item }: { item: PartnerCatalogItem }) {
  return <div className="space-y-2 text-[12px] text-slate-300">
    {item.site ? <p>Site oficial: <a href={item.site} target="_blank" rel="noopener noreferrer" className="font-bold text-brand-300 hover:underline">{item.site}</a></p> : <p className="text-slate-400">Site oficial não informado no catálogo.</p>}
    {item.docs ? <p>Documentação técnica: <a href={item.docs} target="_blank" rel="noopener noreferrer" className="font-bold text-brand-300 hover:underline">{item.docs}</a></p> : <p className="text-slate-400">Documentação de API ainda não publicada pelo parceiro (pendência registrada em docs/RM-INTEGRACOES).</p>}
    <p>Guia de envio de pedidos (ponte RM Connect): aba “APIs e ponte” desta tela, seção “Documentação da ponte de entrada”, com o endpoint <code className="text-brand-300">POST /inbound/{item.provider}/orders</code> e a chave Bearer da integração.</p>
    <p>Requisitos de credenciamento: aba Configuração → “Solicitar integração ao parceiro”.</p>
  </div>;
}

