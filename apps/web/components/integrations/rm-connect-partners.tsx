'use client';

import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { api, errorMessage, formatDateTime } from '../../lib/api';
import { useAutoLoad } from '../../lib/use-auto-load';
import { providerBrandTile } from '../../lib/marketplace-credentials';
import { BrandMark } from './brand-mark';
import { Badge } from '../ui';

// RM Connect — the partners catalog with categories, filters and a management page per partner: establishment
// setup, credentials, connection test, the structured integration test suite, the official "request the
// integration" channel and the homologation flow with its protocol. The status is derived from real facts by the
// API; the card always says what is missing, who provides it and what unblocks it.

type Status = 'NOT_CONFIGURED' | 'AWAITING_DATA' | 'AWAITING_CREDENTIALS' | 'CONFIGURED' | 'TEST_PENDING' | 'ERROR' | 'CONNECTION_VALIDATED' | 'HOMOLOGATION_REQUESTED' | 'IN_PARTNER_ANALYSIS' | 'AWAITING_EXTERNAL_APPROVAL' | 'HOMOLOGATED' | 'PRODUCTION_RELEASED' | 'OPERATIONAL' | 'DEGRADED' | 'REJECTED' | 'SUSPENDED';
type CatalogItem = {
  provider: string; label: string; category: 'MARKETPLACE' | 'DELIVERY_HUB'; mode: 'DIRECT' | 'BRIDGE' | 'PENDING_PARTNER';
  site: string | null; docs: string | null; note: string; capabilities: string[];
  requestChannel: { portal: string | null; requirements: string[] };
  status: Status; statusLabel: string; missing: { what: string; who: string; action: string }[];
  credentialsUpdatedAt: string | null; lastTestAt: string | null; lastTestOk: boolean | null; lastTestMessage: string | null; missingRequiredCount: number;
};
type SuiteCheck = { key: string; label: string; ok: boolean | null; detail: string };
type Setup = {
  item: { id: string; cnpj: string | null; legalName: string | null; tradeName: string | null; stateRegistration: string | null; address: string | null; phone: string | null; email: string | null; contactName: string | null; unitId: string | null; storeCode: string | null; notes: string | null; protocol: string | null; requestedAt: string | null; externalStatus: string | null; externalProtocol: string | null; externalNote: string | null } | null;
  status: { status: Status; statusLabel: string; missing: { what: string; who: string; action: string }[] };
  credentialsUpdatedAt: string | null;
  lastTest: { at: string | null; ok: boolean | null; message: string | null };
  testSuite: { ranAt: string; checks: SuiteCheck[] } | null;
};

const STATUS_TONE: Record<Status, 'green' | 'amber' | 'slate' | 'red'> = {
  OPERATIONAL: 'green', PRODUCTION_RELEASED: 'green', HOMOLOGATED: 'green', CONNECTION_VALIDATED: 'green',
  TEST_PENDING: 'amber', HOMOLOGATION_REQUESTED: 'amber', IN_PARTNER_ANALYSIS: 'amber', AWAITING_EXTERNAL_APPROVAL: 'amber', AWAITING_DATA: 'amber', AWAITING_CREDENTIALS: 'amber', CONFIGURED: 'amber', DEGRADED: 'amber',
  NOT_CONFIGURED: 'slate', SUSPENDED: 'slate',
  ERROR: 'red', REJECTED: 'red',
};
const MODE_LABEL: Record<string, string> = { DIRECT: 'Integração direta (RM ⇄ parceiro)', BRIDGE: 'Entrada pelo RM Connect Bridge', PENDING_PARTNER: 'Homologação depende do fornecedor' };
const CAPABILITY_LABEL: Record<string, string> = { 'receive-orders': 'Receber pedidos', 'send-status': 'Enviar status', 'sync-menu': 'Sincronizar cardápio', 'request-delivery': 'Despachar entregas', 'track-delivery': 'Rastrear entregas' };
const emptyEstablishment = { cnpj: '', legalName: '', tradeName: '', stateRegistration: '', address: '', phone: '', email: '', contactName: '', unitId: '', storeCode: '', notes: '' };

export function RmConnectPartnersPanel() {
  const partnerParam = useSearchParams().get('partner');
  const [items, setItems] = useState<CatalogItem[] | null>(null);
  const [category, setCategory] = useState<'ALL' | 'MARKETPLACE' | 'DELIVERY_HUB'>('ALL');
  const [needle, setNeedle] = useState('');
  // Deep link support: alerts from the RM Central de Comando carry ?partner=<slug> and the management page of that
  // partner opens right away.
  const [openProvider, setOpenProvider] = useState<string | null>(partnerParam);

  const load = useCallback(async () => {
    try { setItems((await api<{ items: CatalogItem[] }>('/rm-connect/catalog')).items); }
    catch { setItems([]); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const visible = (items ?? [])
    .filter(item => category === 'ALL' || item.category === category)
    .filter(item => !needle || item.label.toLowerCase().includes(needle.toLowerCase()) || item.provider.includes(needle.toLowerCase()));

  return <section id="rm-connect" className="mt-8 rounded-3xl bg-[#14130e]/80 p-6 ring-1 ring-brand-500/25 backdrop-blur-sm">
    <h2 className="text-lg font-semibold text-white">RM Connect · catálogo de parceiros</h2>
    <p className="mt-1 text-sm text-slate-400">Cada parceiro tem identidade, credenciais próprias, teste de conexão e fluxo de homologação com protocolo. O status é derivado de dados reais — nada é marcado como homologado sem o retorno do parceiro.</p>

    <div className="mt-4 flex flex-wrap items-center gap-2">
      {([['ALL', 'Todos'], ['MARKETPLACE', 'Marketplaces e canais de pedido'], ['DELIVERY_HUB', 'Hubs e gerenciadores de entrega']] as const).map(([value, label]) => (
        <button key={value} type="button" onClick={() => setCategory(value)} className={`rounded-lg px-3 py-1.5 text-xs font-black uppercase tracking-wider ${category === value ? 'bg-brand-500 text-black' : 'bg-white/5 text-slate-300 ring-1 ring-white/10 hover:bg-white/10'}`}>{label}</button>
      ))}
      <input value={needle} onChange={event => setNeedle(event.target.value)} placeholder="Buscar parceiro…" className="ml-auto w-48 rounded-lg border border-white/10 bg-black/40 px-3 py-1.5 text-sm text-white placeholder:text-slate-500 focus:border-brand-500 focus:outline-none" />
    </div>

    {!items ? <p className="mt-4 text-sm text-slate-400">Carregando catálogo…</p> : <>
      <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {visible.map(item => <PartnerCard key={item.provider} item={item} open={openProvider === item.provider} onToggle={() => setOpenProvider(current => (current === item.provider ? null : item.provider))} onDone={load} />)}
        {visible.length === 0 && <p className="text-sm text-slate-400">Nenhum parceiro neste filtro.</p>}
      </div>
      <div className="mt-4 rounded-2xl border border-white/10 bg-white/5 p-4 text-xs text-slate-400">
        <p className="font-bold text-slate-300">Outras categorias centralizadas no RM Connect (sem duplicar telas):</p>
        <p className="mt-1">Adquirentes e TEF (Stone, Cielo, Getnet, Rede, PagBank, InfinitePay, SumUp) → aba <a href="/integrations?tab=tef" className="font-bold text-brand-300 hover:underline">TEF</a>, com credenciais, teste e homologação próprios. Bancos e Open Finance → <a href="/banking" className="font-bold text-brand-300 hover:underline">RM Conexão Bancária</a>. Pagamentos/PIX → aba <a href="/integrations?tab=payments" className="font-bold text-brand-300 hover:underline">Integração PIX</a>.</p>
      </div>
    </>}
  </section>;
}

function PartnerCard({ item, open, onToggle, onDone }: { item: CatalogItem; open: boolean; onToggle: () => void; onDone: () => void | Promise<void> }) {
  const tile = providerBrandTile(item.provider);
  return <div className="rounded-2xl border border-white/10 bg-white/5 p-4">
    <div className="flex items-start justify-between gap-2">
      <div className="flex items-center gap-3">
        <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-xl ring-1 ring-black/20" style={{ background: tile.bg }}>
          {tile.logo ? <img src={tile.logo} alt={item.label} className="h-[58%] w-[76%] object-contain" />
            : <span className="max-w-full truncate px-1 text-center text-[10px] font-black uppercase leading-tight" style={{ color: tile.wordmark?.color ?? '#1E293B' }}>{tile.wordmark?.main ?? item.label}</span>}
        </span>
        <div className="min-w-0">
          <h3 className="truncate font-bold text-white">{item.label}</h3>
          <p className="text-[10px] text-slate-400">{item.category === 'MARKETPLACE' ? 'Marketplace/canal de pedido' : 'Hub de entregas'} · {MODE_LABEL[item.mode]}</p>
        </div>
      </div>
      <Badge tone={STATUS_TONE[item.status]}>{item.statusLabel}</Badge>
    </div>
    <p className="mt-2 text-[11px] leading-snug text-slate-400">{item.note}</p>
    <div className="mt-2 flex flex-wrap gap-1">{item.capabilities.map(capability => <span key={capability} className="rounded-full bg-white/5 px-2 py-0.5 text-[9px] font-bold text-slate-300">{CAPABILITY_LABEL[capability] ?? capability}</span>)}</div>
    {item.missing.length > 0 && <ul className="mt-2 space-y-0.5">{item.missing.slice(0, 2).map(entry => <li key={entry.what} className="text-[10px] text-amber-300/80">⚠ {entry.what} — {entry.who}</li>)}</ul>}
    <button type="button" onClick={onToggle} className="mt-3 w-full rounded-lg bg-brand-500 px-3 py-1.5 text-xs font-black text-black hover:brightness-110">{open ? 'Fechar gerenciamento' : 'Gerenciar parceiro'}</button>
    {open && <PartnerManager item={item} onDone={onDone} />}
  </div>;
}

function PartnerManager({ item, onDone }: { item: CatalogItem; onDone: () => void | Promise<void> }) {
  const provider = item.provider;
  const [setup, setSetup] = useState<Setup | null>(null);
  const [form, setForm] = useState(emptyEstablishment);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; kind: 'success' | 'error' } | null>(null);

  const load = useCallback(async () => {
    try {
      const result = await api<Setup>(`/rm-connect/${provider}/setup`);
      setSetup(result);
      setForm(result.item ? {
        cnpj: result.item.cnpj ?? '', legalName: result.item.legalName ?? '', tradeName: result.item.tradeName ?? '', stateRegistration: result.item.stateRegistration ?? '',
        address: result.item.address ?? '', phone: result.item.phone ?? '', email: result.item.email ?? '', contactName: result.item.contactName ?? '',
        unitId: result.item.unitId ?? '', storeCode: result.item.storeCode ?? '', notes: result.item.notes ?? '',
      } : emptyEstablishment);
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

  async function run(action: 'test' | 'request-homologation' | 'test-suite') {
    setBusy(true); setNotice(null);
    try {
      const result = await api<{ message?: string; protocol?: string; checks?: SuiteCheck[] }>(`/rm-connect/${provider}/${action}`, { method: 'POST', body: '{}' });
      const text = action === 'test' ? (result.message ?? 'Teste executado.')
        : action === 'test-suite' ? `Teste de integração executado: ${(result.checks ?? []).filter(check => check.ok === true).length}/${(result.checks ?? []).length} etapa(s) aprovadas. Veja o resultado abaixo.`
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

  const field = (key: keyof typeof emptyEstablishment, label: string, span = '') => (
    <label className={`text-[11px] font-bold text-slate-300 ${span}`}><span className="mb-1 block">{label}</span>
      <input value={form[key]} onChange={event => setForm({ ...form, [key]: event.target.value })} className="w-full rounded-lg border border-white/10 bg-black/40 px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:border-brand-500 focus:outline-none" />
    </label>
  );

  return <div className="mt-4 space-y-3 rounded-xl bg-black/40 p-3 ring-1 ring-white/10">
    {notice && <div className="rounded-lg border p-2 text-[11px]"><span className={notice.kind === 'success' ? 'text-emerald-300' : 'text-red-300'}>{notice.text}</span></div>}

    <div className="rounded-lg bg-white/5 p-2 text-[11px] text-slate-300">
      <p className="font-bold text-slate-200">Fluxo de homologação</p>
      <p className="mt-0.5">Estado: <span className="font-black text-brand-300">{setup?.status.statusLabel ?? '—'}</span></p>
      <ul className="mt-1 space-y-0.5">{(setup?.status.missing ?? []).map(entry => <li key={entry.what} className="text-amber-300/80">⚠ {entry.what} · quem fornece: {entry.who} · {entry.action}</li>)}</ul>
      {setup?.item?.protocol && <p className="mt-1 text-slate-400">Protocolo interno: <code className="rounded bg-black/40 px-1 text-brand-300">{setup.item.protocol}</code>{setup.item.externalProtocol ? ` · protocolo do parceiro: ${setup.item.externalProtocol}` : ''}</p>}
      {setup?.lastTest.at && <p className="mt-0.5 text-slate-400">Último teste: {formatDateTime(setup.lastTest.at)} — {setup.lastTest.ok ? '✓' : '✖'} {setup.lastTest.message}</p>}
      {setup?.credentialsUpdatedAt && <p className="text-slate-500">Credenciais salvas em {formatDateTime(setup.credentialsUpdatedAt)} · gerencie em <a href="#marketplace-credentials" className="font-bold text-brand-300 hover:underline">Credenciais de saída</a> (abaixo).</p>}
    </div>

    {setup?.testSuite && (
      <div className="rounded-lg bg-white/5 p-2 text-[11px] text-slate-300">
        <p className="font-bold text-slate-200">Último &quot;Testar integração&quot;: {formatDateTime(setup.testSuite.ranAt)}</p>
        <ul className="mt-1 space-y-0.5">
          {setup.testSuite.checks.map(check => (
            <li key={check.key}>
              <span className={check.ok === true ? 'text-emerald-300' : check.ok === false ? 'text-red-300' : 'text-slate-400'}>{check.ok === true ? '✓' : check.ok === false ? '✖' : '—'}</span>
              {' '}<span className="font-bold">{check.label}</span> — <span className="text-slate-400">{check.detail}</span>
            </li>
          ))}
        </ul>
      </div>
    )}

    <div className="rounded-lg border border-brand-500/25 bg-brand-500/5 p-2 text-[11px] text-slate-300">
      <p className="font-bold text-brand-200">Solicitar integração ao parceiro</p>
      {item.requestChannel.portal
        ? <p className="mt-0.5">Canal oficial: <a href={item.requestChannel.portal} target="_blank" rel="noopener noreferrer" className="font-bold text-brand-300 hover:underline">{item.requestChannel.portal}</a></p>
        : <p className="mt-0.5 text-slate-400">Portal público de solicitação ainda não identificado — use o canal comercial do fornecedor e registre o protocolo aqui.</p>}
      <ul className="mt-1 list-disc space-y-0.5 pl-4 text-slate-300">{item.requestChannel.requirements.map(requirement => <li key={requirement}>{requirement}</li>)}</ul>
      {item.docs && <p className="mt-1 text-slate-400">Documentação oficial: <a href={item.docs} target="_blank" rel="noopener noreferrer" className="font-bold text-brand-300 hover:underline">{item.docs}</a></p>}
    </div>

    <div className="flex flex-wrap gap-2">
      <button type="button" className="rounded-lg bg-brand-500 px-3 py-1.5 text-[11px] font-black text-black hover:brightness-110 disabled:opacity-50" disabled={busy} onClick={() => void run('test')}>Testar conexão</button>
      <button type="button" className="rounded-lg bg-brand-500 px-3 py-1.5 text-[11px] font-black text-black hover:brightness-110 disabled:opacity-50" disabled={busy} onClick={() => void run('test-suite')}>Testar integração</button>
      <button type="button" className="rounded-lg border border-brand-400/40 bg-brand-500/10 px-3 py-1.5 text-[11px] font-black text-brand-200 hover:bg-brand-500/20 disabled:opacity-50" disabled={busy} onClick={() => void run('request-homologation')}>Solicitar homologação</button>
      <button type="button" className="rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-[11px] font-bold text-slate-300 hover:bg-white/10 disabled:opacity-50" disabled={busy} onClick={() => void recordExternal('IN_ANALYSIS')}>Parceiro em análise</button>
      <button type="button" className="rounded-lg border border-emerald-400/30 bg-emerald-400/10 px-3 py-1.5 text-[11px] font-bold text-emerald-300 hover:bg-emerald-400/20 disabled:opacity-50" disabled={busy} onClick={() => void recordExternal('APPROVED')}>Registrar aprovação do parceiro</button>
      <button type="button" className="rounded-lg border border-red-400/30 bg-red-400/10 px-3 py-1.5 text-[11px] font-bold text-red-300 hover:bg-red-400/20 disabled:opacity-50" disabled={busy} onClick={() => void recordExternal('REJECTED')}>Registrar reprovação</button>
    </div>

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
      <div className="md:col-span-3 flex justify-end">
        <button type="submit" disabled={busy} className="rounded-lg bg-brand-500 px-4 py-1.5 text-[11px] font-black text-black hover:brightness-110 disabled:opacity-50">{busy ? 'Salvando…' : 'Salvar estabelecimento'}</button>
      </div>
    </form>
  </div>;
}
