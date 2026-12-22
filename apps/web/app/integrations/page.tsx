'use client';

import { Suspense, useEffect, useState, type ReactNode } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { API_BASE, api, errorMessage, formatDateTime, Integration, ListResponse, storedUser, Unit } from '../../lib/api';
import { useAutoLoad } from '../../lib/use-auto-load';
import { AppShell, buttonClass } from '../../components/app-shell';
import { Badge, PanelSkeleton, Tabs } from '../../components/ui';
import { BrandMark } from '../../components/integrations/brand-mark';
// Dark counterparts of the shared controls — the Central runs on the dark chrome of the reference design while
// every other module keeps the shared light panels untouched. Aliased to the names the page already used.
import { DarkField as Field, DarkNotice as Notice, DarkSelect as Select, darkPanel as panelClass, darkSecondaryButton as secondaryButtonClass } from '../../components/integrations/dark-controls';
import { providerBrandFull } from '../../lib/marketplace-credentials';
import dynamic from 'next/dynamic';

const TefPanel = dynamic(() => import('../../components/tef/tef-panel').then(module => module.TefPanel), { loading: () => <PanelSkeleton lines={5} /> });
const MarketplaceCredentialsPanel = dynamic(() => import('../../components/integrations/marketplace-credentials').then(module => module.MarketplaceCredentialsPanel), { loading: () => <PanelSkeleton lines={5} /> });
const RmConnectPartnersPanel = dynamic(() => import('../../components/integrations/rm-connect-partners').then(module => module.RmConnectPartnersPanel), { loading: () => <PanelSkeleton lines={5} /> });
const ChargesPanel = dynamic(() => import('../../components/integrations/charges-panel').then(module => module.ChargesPanel), { loading: () => <PanelSkeleton lines={5} /> });
const IfoodPartnerPanel = dynamic(() => import('../../components/integrations/ifood-partner').then(module => module.IfoodPartnerPanel), { loading: () => <PanelSkeleton lines={5} /> });

interface IntegrationStats {
  total: number;
  connected: number;
  disconnected: number;
  paused: number;
  failed: number;
  pending: number;
  ordersReceived: number;
  ordersSent: number;
  lastSync: string | null;
}

// Marketplace partner card (reference layout): the partner's own brand colour as the tile with the official logo
// (or honest wordmark) and the status pill that mirrors the REAL partner flow state from /rm-connect/catalog
// (derivePartnerStatus) — "Operacional" only when the integration really is; partners without accreditation stay
// in their honest waiting state and never pretend to be connectable. The primary action opens the individual
// partner page (?partner=<slug> deep link), where configuration, connection test and the accreditation request
// live (master scope §3.2/§3.3).
type CatalogStatusKey = 'OPERATIONAL' | 'PRODUCTION_RELEASED' | 'HOMOLOGATED' | 'CONNECTION_VALIDATED' | 'TEST_PENDING' | 'HOMOLOGATION_REQUESTED' | 'IN_PARTNER_ANALYSIS' | 'AWAITING_EXTERNAL_APPROVAL' | 'AWAITING_DATA' | 'AWAITING_CREDENTIALS' | 'CONFIGURED' | 'DEGRADED' | 'NOT_CONFIGURED' | 'SUSPENDED' | 'ERROR' | 'REJECTED';

const STATUS_PILL: Record<CatalogStatusKey, string> = {
  OPERATIONAL: 'bg-emerald-500 text-white', PRODUCTION_RELEASED: 'bg-emerald-500 text-white', HOMOLOGATED: 'bg-emerald-500 text-white', CONNECTION_VALIDATED: 'bg-emerald-500 text-white',
  CONFIGURED: 'bg-amber-400 text-black', TEST_PENDING: 'bg-amber-400 text-black', HOMOLOGATION_REQUESTED: 'bg-amber-400 text-black', IN_PARTNER_ANALYSIS: 'bg-amber-400 text-black', AWAITING_EXTERNAL_APPROVAL: 'bg-amber-400 text-black', AWAITING_DATA: 'bg-amber-400 text-black', AWAITING_CREDENTIALS: 'bg-amber-400 text-black', DEGRADED: 'bg-amber-400 text-black',
  NOT_CONFIGURED: 'bg-slate-600 text-white', SUSPENDED: 'bg-slate-600 text-white',
  ERROR: 'bg-red-500 text-white', REJECTED: 'bg-red-500 text-white',
};
const STATUS_DOT: Record<CatalogStatusKey, string> = {
  OPERATIONAL: 'bg-white', PRODUCTION_RELEASED: 'bg-white', HOMOLOGATED: 'bg-white', CONNECTION_VALIDATED: 'bg-white',
  CONFIGURED: 'bg-black/70', TEST_PENDING: 'bg-black/70', HOMOLOGATION_REQUESTED: 'bg-black/70', IN_PARTNER_ANALYSIS: 'bg-black/70', AWAITING_EXTERNAL_APPROVAL: 'bg-black/70', AWAITING_DATA: 'bg-black/70', AWAITING_CREDENTIALS: 'bg-black/70', DEGRADED: 'bg-black/70',
  NOT_CONFIGURED: 'bg-white/80', SUSPENDED: 'bg-white/80',
  ERROR: 'bg-white', REJECTED: 'bg-white',
};

const MarketplaceCard = ({ provider, name, statusLabel, statusKey, orders, note, onPrimary }: { provider: string, name: string, statusLabel: string, statusKey: CatalogStatusKey, orders?: number, note?: string, onPrimary: () => void }) => (
  <div className="group flex min-w-0 flex-col">
    <button
      type="button"
      onClick={onPrimary}
      title={`${name} — abrir a página do parceiro (configuração, testes e homologação)`}
      aria-label={`${name} — abrir a página do parceiro`}
      className="block w-full overflow-hidden rounded-2xl ring-1 ring-white/10 transition-all duration-200 hover:-translate-y-0.5 hover:ring-brand-500/70 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400"
    >
      <BrandMark provider={provider} size="card" />
    </button>
    <div className="mt-2 flex items-center justify-between gap-2">
      <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider ${STATUS_PILL[statusKey]}`}>
        <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${STATUS_DOT[statusKey]}`} />{statusLabel}
      </span>
      <span className="shrink-0 text-[10px] text-slate-500">{orders !== undefined ? `${orders} pedido(s)` : 'Sem pedidos'}</span>
    </div>
    {note && <p className="mt-1 line-clamp-2 text-[10px] leading-snug text-slate-500" title={note}>{note}</p>}
  </div>
);

// §3.2: the showcase grid mirrors the real catalog (the same source the partner cards below use) — one card per
// marketplace partner, the real flow state, the real order counter and a real action. Nothing is hardcoded and no
// window.alert stands in for a missing flow.
type CatalogCardItem = { provider: string; label: string; category: 'MARKETPLACE' | 'DELIVERY_HUB'; status: CatalogStatusKey; statusLabel: string; note: string };

function CatalogMarketplaceGrid({ ordersBySource, onOpenPartner }: { ordersBySource: { source: string; orders: number }[] | null; onOpenPartner: (provider: string) => void }) {
  const [items, setItems] = useState<CatalogCardItem[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let stale = false;
    api<{ items: CatalogCardItem[] }>('/rm-connect/catalog')
      .then(data => { if (!stale) setItems(data.items.filter(item => item.category === 'MARKETPLACE')); })
      .catch(() => { if (!stale) setFailed(true); });
    return () => { stale = true; };
  }, []);
  if (failed) return <p className="rounded-xl border border-amber-400/30 bg-amber-400/10 p-3 text-[11px] font-bold text-amber-200">⚠️ Catálogo de parceiros indisponível neste momento — o catálogo completo segue abaixo, com filtros e ações reais.</p>;
  if (!items) return <div className="grid gap-4 sm:grid-cols-2">{Array.from({ length: 4 }, (_, index) => <div key={index} className="h-36 animate-pulse rounded-2xl bg-white/5 ring-1 ring-white/10" />)}</div>;
  return <div className="grid gap-4 sm:grid-cols-2">
    {items.map(item => (
      <MarketplaceCard
        key={item.provider}
        provider={item.provider}
        name={item.label}
        statusLabel={item.statusLabel}
        statusKey={item.status}
        orders={ordersBySource?.find(row => row.source === item.provider)?.orders}
        note={item.note}
        onPrimary={() => onOpenPartner(item.provider)}
      />
    ))}
  </div>;
}

const SectionHeader = ({ icon, title, subtitle, action, onAction }: { icon: string, title: string, subtitle: string, action: string, onAction: () => void }) => (
  <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
    <div className="flex min-w-0 items-center gap-3">
      <span className="text-2xl">{icon}</span>
      <div className="min-w-0">
        <h2 className="text-xl font-bold text-white">{title}</h2>
        <p className="truncate text-xs text-slate-400">{subtitle}</p>
      </div>
    </div>
    <button onClick={onAction} className="shrink-0 rounded-lg border border-brand-500/40 bg-brand-500/10 px-3 py-1 text-xs font-bold text-brand-300 transition hover:bg-brand-500/20">{action}</button>
  </div>
);

const scrollTo = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });

const ApiGlyph = ({ children }: { children: ReactNode }) => (
  <svg aria-hidden="true" viewBox="0 0 24 24" className="h-8 w-8" fill="none" stroke="white" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{children}</svg>
);

// Vertical API tiles of the reference design: colourful gradient tile with the glyph and the title inside, action pill below.
const ApiCard = ({ title, description, icon, action, tone, onAction }: { title: string, description: string, icon: ReactNode, action: string, tone: string, onAction: () => void }) => (
  <div className="flex min-w-0 flex-col gap-2">
    <button
      type="button"
      onClick={onAction}
      title={description}
      className={`flex h-24 w-full flex-col items-center justify-center gap-1.5 overflow-hidden rounded-2xl ring-1 ring-white/10 transition-all duration-200 hover:-translate-y-0.5 hover:ring-white/30 focus:outline-none focus-visible:ring-2 focus-visible:ring-white/60 sm:h-28 ${tone}`}
    >
      {icon}
      <span className="px-2 text-center text-[11px] font-bold text-white">{title}</span>
    </button>
    <button onClick={onAction} className="mx-auto rounded-full bg-white/90 px-3.5 py-1 text-[11px] font-bold text-neutral-900 transition hover:bg-white">
      {action}
    </button>
  </div>
);


type PosDevice = { id: string; provider: string; name: string; serial: string; unitId: string | null; active: boolean; unit?: { name: string } | null };
// Header indicators of the RM Connect screen (master scope §3.1): connected channels, partner totals, failing
// integrations, partners awaiting accreditation, orders received per channel and the last sync — all from
// /rm-connect/overview, which aggregates the same real sources the catalog and the worker use.
type PartnerOverview = {
  partners: { total: number; connected: number; operational: number; awaitingCredentials: number; awaitingExternal: number; failing: number; notConfigured: number };
  ordersBySource: { source: string; orders: number }[];
  ordersTotal: number;
  lastSync: { at: string | null; status: string | null; provider: string | null; consecutiveFailures: number } | null;
  webhook: { total7d: number; failed7d: number };
  inbound: { active: number };
};

const example = `{
  "externalId": "PEDIDO-123",
  "customer": { "name": "Maria Silva", "phone": "11999998888" },
  "address": "Rua das Flores, 100 - Centro",
  "deliveryFee": 6.5,
  "items": [
    { "code": "PROD-001", "quantity": 2, "notes": "sem cebola" }
  ]
}`;

function IntegrationsContent() {
  const router = useRouter();
  const initialTab = useSearchParams().get('tab');
  // §3.2/§3.3: every marketplace card opens the partner's individual page (the catalog panel reads ?partner=),
  // scrolling to it; §3.6: the "Hubs de entrega" bottom card opens the catalog pre-filtered to delivery hubs.
  const openPartner = (provider: string) => {
    router.replace(`/integrations?tab=marketplaces&partner=${provider}`, { scroll: false });
    window.setTimeout(() => scrollTo('rm-connect'), 80);
  };
  const openHubs = () => {
    setTab('marketplaces');
    router.replace('/integrations?tab=marketplaces&category=hubs', { scroll: false });
    window.setTimeout(() => scrollTo('rm-connect'), 80);
  };
  const [items, setItems] = useState<Integration[]>([]); 
  const [units, setUnits] = useState<Unit[]>([]);
  const [form, setForm] = useState({ provider: '', name: '', unitId: '' });
  const [created, setCreated] = useState<{ provider: string; name: string; key: string } | null>(null);
  const [origin, setOrigin] = useState('');
  const [tab, setTab] = useState<'marketplaces' | 'api' | 'payments' | 'pos' | 'tef'>(initialTab === 'api' || initialTab === 'payments' || initialTab === 'pos' || initialTab === 'tef' ? initialTab : 'marketplaces');
  const [pos, setPos] = useState<PosDevice[]>([]); 
  const [posProviders, setPosProviders] = useState<{ items: string[]; adapters: string[] }>({ items: [], adapters: [] });
  const [posForm, setPosForm] = useState({ provider: 'Stone', name: '', serial: '', unitId: '' });
  const [providers, setProviders] = useState<{ payment: string[]; fiscal: string[]; email: string[] } | null>(null);
  const [partnerOverview, setPartnerOverview] = useState<PartnerOverview | null>(null);
  const [stats, setStats] = useState<IntegrationStats>({
    total: 0, connected: 0, disconnected: 0, paused: 0, failed: 0, pending: 0, ordersReceived: 0, ordersSent: 0, lastSync: null
  });
  const [notice, setNotice] = useState<{ text: string; kind: 'error' | 'success' } | null>(null);
  const ok = (text: string) => setNotice({ text, kind: 'success' });
  const fail = (e: unknown, fallback: string) => setNotice({ text: errorMessage(e, fallback), kind: 'error' });

  async function load() {
    try {
      const [list, unitList] = await Promise.all([api<ListResponse<Integration>>('/integrations'), api<ListResponse<Unit>>('/units')]);
      setItems(list.items); setUnits(unitList.items);
      api<PartnerOverview>('/rm-connect/overview?days=30').then(setPartnerOverview).catch(() => setPartnerOverview(null));
      setProviders(await api<{ payment: string[]; fiscal: string[]; email: string[] }>('/integrations/providers').catch(() => null));
      setOrigin(window.location.origin);
      const [devices, kinds] = await Promise.all([api<ListResponse<PosDevice>>('/integrations/pos').catch(() => null), api<{ items: string[]; adapters: string[] }>('/integrations/pos/providers').catch(() => null)]);
      if (devices) setPos(devices.items); 
      if (kinds) { setPosProviders(kinds); setPosForm(current => ({ ...current, provider: kinds.items.includes(current.provider) ? current.provider : kinds.items[0] ?? '', unitId: current.unitId || (storedUser().unitId ?? unitList.items[0]?.id ?? '') })); }
      const own = storedUser().unitId; setForm(current => current.unitId ? current : { ...current, unitId: own ?? unitList.items[0]?.id ?? '' });
      
      setStats({
        total: list.items.length,
        connected: list.items.filter(i => i.active).length,
        disconnected: list.items.filter(i => !i.active).length,
        paused: 0, failed: 0, pending: 0, ordersReceived: 0, ordersSent: 0,
        lastSync: list.items[0]?.lastUsedAt || null
      });
    } catch (e) { fail(e, 'Erro ao carregar integrações'); }
  }
  useAutoLoad(load);

  async function create(event: React.FormEvent) {
    event.preventDefault(); setNotice(null);
    try {
      const result = await api<Integration & { key: string }>('/integrations', { method: 'POST', body: JSON.stringify({ provider: form.provider.trim().toLowerCase(), name: form.name, unitId: form.unitId }) });
      setCreated({ provider: result.provider, name: result.name, key: result.key }); setForm({ ...form, provider: '', name: '' }); await load();
    } catch (e) { fail(e, 'Erro ao criar integração'); }
  }
  async function createPos(event: React.FormEvent) {
    event.preventDefault(); setNotice(null);
    try { await api('/integrations/pos', { method: 'POST', body: JSON.stringify(posForm) }); setPosForm({ ...posForm, name: '', serial: '' }); ok('Maquininha cadastrada.'); await load(); } catch (e) { fail(e, 'Erro ao cadastrar maquininha'); }
  }
  async function togglePos(device: PosDevice) {
    try { await api(`/integrations/pos/${device.id}`, { method: 'PATCH', body: JSON.stringify({ active: !device.active }) }); await load(); } catch (e) { fail(e, 'Erro ao atualizar maquininha'); }
  }
  async function removePos(device: PosDevice) {
    if (!window.confirm(`Excluir a maquininha ${device.name} (${device.serial})?`)) return;
    try { await api(`/integrations/pos/${device.id}`, { method: 'DELETE' }); ok('Maquininha excluída.'); await load(); } catch (e) { fail(e, 'Erro ao excluir maquininha'); }
  }
  async function toggle(item: Integration) {
    try { await api(`/integrations/${item.id}`, { method: 'PATCH', body: JSON.stringify({ active: !item.active }) }); await load(); } catch (e) { fail(e, 'Erro ao atualizar integração'); }
  }
  async function copy(text: string, label: string) {
    try { await navigator.clipboard.writeText(text); ok(`${label} copiado.`); } catch { setNotice({ text: 'Não foi possível copiar; selecione o texto manualmente.', kind: 'error' }); }
  }
  const inboundUrl = (provider: string) => `${origin}${API_BASE}/inbound/${provider}/orders`;
  const unitName = (id?: string | null) => units.find(unit => unit.id === id)?.name ?? '—';

  const providerRow = (label: string, hint: string, names: string[] | undefined) => <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 bg-white/5 px-4 py-3"><div><p className="font-semibold text-white">{label}</p><p className="text-xs text-slate-400">{hint}</p></div><div className="flex flex-wrap gap-2">{names && names.length > 0 ? names.map(name => <Badge key={name} tone="green">{name}</Badge>) : <Badge tone="amber">Nenhum adaptador registrado</Badge>}</div></div>;

  return <AppShell title="RM Connect">
    <div className="min-h-screen bg-[#0a0a0b] p-4 text-slate-200 lg:p-8">
      {/* Header — RM Central de Integrações (referência: painel escuro com aro dourado, RM Connect e chips das marcas) */}
      <div className="mb-8 flex flex-wrap items-center justify-between gap-6 rounded-3xl border border-brand-500/25 bg-gradient-to-br from-[#1c1a13] via-[#14130e]/95 to-black/85 p-5 shadow-[0_0_44px_rgb(var(--b-500)/0.1)] sm:p-6">
        <div className="flex items-center gap-4">
          <div className="grid h-16 w-16 shrink-0 place-items-center rounded-2xl border-2 border-brand-400/70 bg-black/60 text-brand-300 shadow-[0_0_26px_rgb(var(--b-500)/0.35)]">
            <svg aria-hidden="true" viewBox="0 0 24 24" className="h-7 w-7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" /><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" /></svg>
          </div>
          <div>
            <h1 className="text-3xl font-black tracking-tight text-white lg:text-4xl">Integrações</h1>
            <p className="text-slate-300">Conecte seu restaurante aos principais canais de vendas e parceiros.</p>
          </div>
        </div>
        
        <div className="flex flex-col items-end gap-2">
          <div className="shrink-0 text-right">
            <p className="text-2xl font-black tracking-tight lg:text-3xl"><span className="text-white">RM</span> <span className="text-brand-400">Connect</span></p>
            <p className="whitespace-nowrap text-[9px] uppercase tracking-[0.14em] text-slate-400">Mais vendas. Mais agilidade. Mais resultado.</p>
          </div>
          <div className="relative hidden shrink-0 md:block" aria-hidden="true">
            {/* eslint-disable-next-line @next/next/no-img-element -- decorative project asset from /public/store-models */}
            <img src="/store-models/hamburguer.jpg" alt="" className="h-28 w-44 rounded-2xl object-cover ring-1 ring-white/15" />
            <span className="absolute -left-5 -top-4 drop-shadow-lg"><BrandMark provider="ifood" size="md" /></span>
            <span className="absolute -right-3 top-2 drop-shadow-lg"><BrandMark provider="99food" size="md" /></span>
            <span className="absolute -bottom-4 left-6 drop-shadow-lg"><BrandMark provider="rappi" size="md" /></span>
            <span className="absolute -bottom-5 right-8 drop-shadow-lg"><BrandMark provider="99food" size="md" /></span>
          </div>
          <div className="flex items-center gap-1.5 md:hidden">
            {['ifood', 'rappi', 'delivery-much', '99food'].map(slug => <BrandMark key={slug} provider={slug} size="sm" />)}
          </div>
        </div>
      </div>

      {/* Stats Grid — real indicators of the RM Connect screen (connected channels, partner flow states, orders
           received per channel, webhook health and the last sync). The overview failing degrades this block only. */}
      <div className="mb-8 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
        {[
          { label: 'Canais conectados', value: partnerOverview ? partnerOverview.partners.connected : null, hint: partnerOverview ? `de ${partnerOverview.partners.total} parceiros` : 'indicadores indisponíveis', color: 'text-emerald-400' },
          { label: 'Aguardando credenciamento', value: partnerOverview ? partnerOverview.partners.awaitingExternal : null, hint: partnerOverview ? `+ ${partnerOverview.partners.awaitingCredentials} sem credenciais` : null, color: 'text-amber-400' },
          { label: 'Falhas', value: partnerOverview ? partnerOverview.partners.failing : null, hint: partnerOverview?.webhook ? `${partnerOverview.webhook.failed7d} webhook(s) com erro em 7 dias` : null, color: 'text-red-400' },
          { label: 'Pedidos Recebidos (30 dias)', value: partnerOverview ? partnerOverview.ordersTotal : null, hint: partnerOverview && partnerOverview.ordersBySource.length > 0 ? partnerOverview.ordersBySource.slice(0, 2).map(row => `${providerBrandFull(row.source).label}: ${row.orders}`).join(' · ') : 'nenhum pedido externo no período', color: 'text-brand-400' },
          { label: 'Canais de entrada ativos', value: partnerOverview ? partnerOverview.inbound.active : null, hint: 'integrações de entrada ativas', color: 'text-blue-400' },
          { label: 'Última Sincronização', value: partnerOverview?.lastSync?.at ? new Date(partnerOverview.lastSync.at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '--:--', hint: partnerOverview?.lastSync ? `${partnerOverview.lastSync.status ?? 'sem status'}${partnerOverview.lastSync.consecutiveFailures > 0 ? ` · ${partnerOverview.lastSync.consecutiveFailures} falha(s)` : ''}` : 'sem ciclo registrado', color: 'text-slate-400' },
        ].map((stat, i) => (
          <div key={i} className="rounded-xl bg-white/5 p-3 ring-1 ring-white/10">
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">{stat.label}</p>
            <p className={`mt-1 text-xl font-black ${stat.color}`}>{stat.value ?? '—'}</p>
            {stat.hint && <p className="mt-0.5 line-clamp-2 text-[10px] text-slate-500">{stat.hint}</p>}
          </div>
        ))}
      </div>

      <Tabs 
        label="Integrações" 
        value={tab} 
        onChange={setTab} 
        tabs={[
          { key: 'marketplaces', label: 'Marketplace' }, 
          { key: 'api', label: 'APIs e ponte' }, 
          { key: 'payments', label: 'PIX e fiscal' }, 
          { key: 'pos', label: 'POS (maquininhas)' }, 
          { key: 'tef', label: 'TEF' }
        ]} 
      />

      {notice && <div className="my-4"><Notice message={notice.text} kind={notice.kind} /></div>}
      {tab === 'payments' && <section className="mt-8 rounded-3xl bg-[#14130e]/80 p-6 ring-1 ring-brand-500/25 backdrop-blur-sm">
        <h2 className="text-lg font-semibold text-white">Provedores registrados neste ambiente</h2>
        <p className="mt-1 mb-4 text-sm text-slate-400">PIX, maquininhas e emissão fiscal dependem de um adaptador certificado do provedor, com credenciais e homologação próprias.</p>
        <div className="grid gap-3">
          {providerRow('Pagamentos (PIX e cartão)', 'Cobranças online e webhooks assinados', providers?.payment)}
          {providerRow('Documentos fiscais (NFC-e/NF-e)', 'Emissão, cancelamento e consulta', providers?.fiscal)}
          {providerRow('E-mail transacional', 'Recuperação de senha e avisos', providers?.email)}
        </div>
        <div className="mt-6 rounded-2xl border border-white/10 bg-black/30 p-4">
          <p className="mb-3 text-xs font-bold uppercase tracking-wider text-slate-400">Adquirentes e adiantamentos</p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {['cielo', 'stone', 'rede', 'getnet', 'pagbank', 'mercadopago', 'infinitepay', 'sumup'].map(slug => {
              const registered = providers?.payment?.includes(slug) ?? false;
              return <div key={slug} className="flex min-w-0 items-center gap-2 rounded-xl bg-white/5 p-2 ring-1 ring-white/5">
                <BrandMark provider={slug} size="sm" />
                <div className="min-w-0">
                  <p className="truncate text-[11px] font-bold text-white">{providerBrandFull(slug).label}</p>
                  <p className={registered ? 'text-[10px] font-bold text-emerald-300' : 'text-[10px] text-amber-300'}>{registered ? 'Adaptador registrado' : 'A validar'}</p>
                </div>
              </div>;
            })}
          </div>
          <p className="mt-3 text-[10px] text-slate-500">&quot;A validar&quot; = aguardando credenciamento, credenciais e homologação do parceiro. Nenhuma conexão é simulada.</p>
        </div>
        <ChargesPanel />
      </section>}
      {tab === 'tef' && <div className="mt-8"><TefPanel /></div>}
      {tab === 'pos' && <section className="mt-8 rounded-3xl bg-[#14130e]/80 p-6 ring-1 ring-brand-500/25 backdrop-blur-sm">
        <h2 className="text-lg font-semibold text-white">Integradora POS</h2>
        <p className="mt-1 mb-4 text-sm text-slate-400">Cadastre as maquininhas de cada unidade. O cadastro organiza os equipamentos; cobrar pela maquininha exige o adaptador do provedor.</p>
        <form onSubmit={createPos} className="mb-6 grid gap-4 md:grid-cols-5">
          <Select label="Tipo" value={posForm.provider} onChange={e => setPosForm({ ...posForm, provider: e.target.value })}>{posProviders.items.map(name => <option key={name} value={name}>{name}</option>)}</Select>
          <Field label="Dispositivo" required value={posForm.name} onChange={e => setPosForm({ ...posForm, name: e.target.value })} />
          <Field label="Série" required value={posForm.serial} onChange={e => setPosForm({ ...posForm, serial: e.target.value })} />
          <Select label="Unidade" required value={posForm.unitId} onChange={e => setPosForm({ ...posForm, unitId: e.target.value })}><option value="">Selecione</option>{units.map(unit => <option key={unit.id} value={unit.id}>{unit.name}</option>)}</Select>
          <div className="flex items-end"><button className={buttonClass}>Adicionar</button></div>
        </form>
      </section>}
      {/* §2: Marketplace e Integrações via API são áreas separadas — a ponte de entrada (APIs) tem a própria aba. */}
      {tab === 'marketplaces' && (
        <div className="mt-8">
          <section className="rounded-3xl bg-[#14130e]/80 p-6 ring-1 ring-brand-500/25 backdrop-blur-sm">
            <SectionHeader icon="🛍️" title="Marketplaces" subtitle="Receba pedidos dos principais aplicativos de delivery." action="Ver todos →" onAction={() => scrollTo('marketplace-credentials')} />

            <CatalogMarketplaceGrid ordersBySource={partnerOverview?.ordersBySource ?? null} onOpenPartner={openPartner} />

            <div className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-brand-500/20 bg-black/40 p-4">
              <div className="flex items-center gap-3">
                <span aria-hidden="true" className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-brand-500/40 bg-brand-500/10 text-sm">⚡</span>
                <p className="text-[11px] text-slate-300">Pedidos integrados automaticamente com o seu sistema.</p>
              </div>
              <button onClick={() => scrollTo('marketplace-credentials')} className="rounded-lg border border-brand-500/50 bg-black/40 px-3 py-1.5 text-[10px] font-bold text-white transition hover:bg-brand-500/15">
                <span aria-hidden="true">⚙️</span> Gerenciar conexões
              </button>
            </div>
          </section>
        </div>
      )}
      {(tab === 'marketplaces' || tab === 'api') && (
        <div className="mt-8 grid gap-4 md:grid-cols-2 xl:grid-cols-5">
          <button onClick={() => setTab('payments')} className="group flex items-center gap-4 rounded-2xl border border-brand-500/35 bg-[#14130e]/80 p-5 text-left transition-all hover:border-brand-400 hover:bg-[#1c1a13]">
            <span aria-hidden="true" className="grid h-12 w-12 shrink-0 place-items-center rounded-xl border border-brand-500/40 bg-brand-500/10 text-2xl">📱</span>
            <span className="min-w-0">
              <span className="block text-sm font-bold text-white">PIX e Fiscal</span>
              <span className="mt-0.5 block text-[11px] text-slate-400">Cobranças online e emissão de documentos fiscais.</span>
            </span>
            <span aria-hidden="true" className="ml-auto text-brand-400 transition-transform group-hover:translate-x-1">→</span>
          </button>
          <button onClick={() => setTab('pos')} className="group flex items-center gap-4 rounded-2xl border border-brand-500/35 bg-[#14130e]/80 p-5 text-left transition-all hover:border-brand-400 hover:bg-[#1c1a13]">
            <span aria-hidden="true" className="grid h-12 w-12 shrink-0 place-items-center rounded-xl border border-brand-500/40 bg-brand-500/10 text-2xl">🏧</span>
            <span className="min-w-0">
              <span className="block text-sm font-bold text-white">POS — Máquinas de Cartão</span>
              <span className="mt-0.5 block text-[11px] text-slate-400">Cadastre as maquininhas de cada unidade.</span>
            </span>
            <span aria-hidden="true" className="ml-auto text-brand-400 transition-transform group-hover:translate-x-1">→</span>
          </button>
          <button onClick={() => setTab('tef')} className="group flex items-center gap-4 rounded-2xl border border-brand-500/35 bg-[#14130e]/80 p-5 text-left transition-all hover:border-brand-400 hover:bg-[#1c1a13]">
            <span aria-hidden="true" className="grid h-12 w-12 shrink-0 place-items-center rounded-xl border border-brand-500/40 bg-brand-500/10 text-2xl">💳</span>
            <span className="min-w-0">
              <span className="block text-sm font-bold text-white">TEF</span>
              <span className="mt-0.5 block text-[11px] text-slate-400">Transações eletrônicas do sistema com o terminal bancário.</span>
            </span>
            <span aria-hidden="true" className="ml-auto text-brand-400 transition-transform group-hover:translate-x-1">→</span>
          </button>
          <button onClick={() => setTab('payments')} className="group flex items-center gap-4 rounded-2xl border border-brand-500/35 bg-[#14130e]/80 p-5 text-left transition-all hover:border-brand-400 hover:bg-[#1c1a13]">
            <span aria-hidden="true" className="grid h-12 w-12 shrink-0 place-items-center rounded-xl border border-brand-500/40 bg-brand-500/10 text-2xl">🏬</span>
            <span className="min-w-0">
              <span className="block text-sm font-bold text-white">Adquirentes</span>
              <span className="mt-0.5 block text-[11px] text-slate-400">Stone, Cielo, Rede, Getnet, PagBank e afins — adaptadores e credenciais.</span>
            </span>
            <span aria-hidden="true" className="ml-auto text-brand-400 transition-transform group-hover:translate-x-1">→</span>
          </button>
          <button onClick={openHubs} className="group flex items-center gap-4 rounded-2xl border border-brand-500/35 bg-[#14130e]/80 p-5 text-left transition-all hover:border-brand-400 hover:bg-[#1c1a13]">
            <span aria-hidden="true" className="grid h-12 w-12 shrink-0 place-items-center rounded-xl border border-brand-500/40 bg-brand-500/10 text-2xl">🚚</span>
            <span className="min-w-0">
              <span className="block text-sm font-bold text-white">Hubs de entrega</span>
              <span className="mt-0.5 block text-[11px] text-slate-400">Delivery Manager, Helpness, Primavera, MT, Nova e Happy.</span>
            </span>
            <span aria-hidden="true" className="ml-auto text-brand-400 transition-transform group-hover:translate-x-1">→</span>
          </button>
        </div>
      )}
      {tab === 'marketplaces' && <RmConnectPartnersPanel />}
      {tab === 'marketplaces' && <IfoodPartnerPanel />}
      {tab === 'marketplaces' && <MarketplaceCredentialsPanel />}

      {/* §2: área de Integrações via API — ponte de entrada com chave própria, chaves cadastradas e a documentação
           técnica. §4: o antigo bloco solto de documentação de envio que ficava no rodapé da tela inteira agora vive
           AQUI, na aba da ponte, como documentação do endpoint real (nenhum endpoint foi removido). */}
      {tab === 'api' && (
        <div className="mt-8">
          <section className="rounded-3xl bg-[#14130e]/80 p-6 ring-1 ring-brand-500/25 backdrop-blur-sm">
            <SectionHeader icon="⚡" title="APIs e ponte de entrada" subtitle="Integrações técnicas e conexões externas." action="Documentação →" onAction={() => scrollTo('ponte-documentacao')} />

            <div className="grid gap-3 sm:grid-cols-3">
              <ApiCard
                title="API de Conexão"
                description="Crie a integração de entrada e receba pedidos no seu endpoint."
                tone="bg-gradient-to-br from-indigo-500 via-blue-600 to-blue-700"
                icon={<ApiGlyph><path d="M7 18a4.5 4.5 0 1 1 .64-8.95A6 6 0 0 1 19 11.5a3.75 3.75 0 0 1-1.25 6.5H7Z" /><path d="M9.5 13.5h5M9.5 16h5" /></ApiGlyph>}
                action="Configurar conexão"
                onAction={() => scrollTo('nova-integracao')}
              />
              <ApiCard
                title="Webhooks de entrada"
                description="URL oficial de entrada com chave Bearer por provedor."
                tone="bg-gradient-to-br from-sky-500 via-blue-500 to-indigo-600"
                icon={<ApiGlyph><path d="M9 17H7A5 5 0 0 1 7 7h2" /><path d="M15 7h2a5 5 0 1 1 0 10h-2" /><path d="M8 12h8" /></ApiGlyph>}
                action="Configurar"
                onAction={() => scrollTo('ponte-documentacao')}
              />
              <ApiCard
                title="Documentação"
                description="Guia técnico: payload, idempotência e produtos desconhecidos."
                tone="bg-gradient-to-br from-emerald-500 via-green-600 to-emerald-700"
                icon={<ApiGlyph><path d="M14 2H7a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7Z" /><path d="M14 2v5h5" /><path d="M9 13h6M9 17h4" /></ApiGlyph>}
                action="Acessar"
                onAction={() => scrollTo('ponte-documentacao')}
              />
            </div>

            <div className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-brand-500/20 bg-black/40 p-4">
              <p className="text-[11px] text-slate-300">Gerencie chaves, tokens e consulte o histórico de requisições.</p>
              <button onClick={() => scrollTo('nova-integracao')} className="rounded-lg bg-brand-500 px-4 py-1.5 text-[10px] font-black text-black shadow-lg shadow-brand-500/20 hover:scale-105 transition-transform">
                Acessar APIs ›
              </button>
            </div>
          </section>

          <section id="nova-integracao" className={`${panelClass} mt-8 mb-6 scroll-mt-24`}><h2 className="mb-4 text-lg font-semibold">Nova integração</h2>
      <form onSubmit={create} className="grid gap-4 md:grid-cols-4">
        <Field label="Provedor (slug, ex.: ifood)" required pattern="[a-z0-9\-]{2,30}" title="2 a 30 caracteres: letras minúsculas, números e hífen" value={form.provider} onChange={e => setForm({ ...form, provider: e.target.value })} />
        <Field label="Nome" required minLength={2} maxLength={100} value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} />
        <Select label="Unidade que recebe os pedidos" required value={form.unitId} onChange={e => setForm({ ...form, unitId: e.target.value })}><option value="">Selecione</option>{units.map(unit => <option key={unit.id} value={unit.id}>{unit.name}</option>)}</Select>
        <div className="flex items-end"><button className={buttonClass}>Criar integração</button></div>
      </form></section>

          <section className={`${panelClass} mb-6`}><h2 className="mb-4 text-lg font-semibold">Integrações ({items.length})</h2><div className="grid gap-3 md:grid-cols-2">{items.map(item => <article key={item.id} className="rounded-lg border border-white/10 bg-white/[0.03] p-4"><div className="flex items-start justify-between gap-3"><div><h3 className="font-semibold">{item.name} <span className="text-xs font-normal text-slate-400">({item.provider})</span> <span className={`text-xs ${item.active ? 'text-emerald-300' : 'text-red-300'}`}>{item.active ? 'ativa' : 'inativa'}</span></h3><p className="mt-1 text-sm text-slate-400">Unidade: {unitName(item.unitId)} · último uso: {formatDateTime(item.lastUsedAt)}</p><p className="mt-1 break-all text-xs text-slate-500">POST {inboundUrl(item.provider)}</p></div><button className={secondaryButtonClass} onClick={() => void toggle(item)}>{item.active ? 'Desativar' : 'Ativar'}</button></div></article>)}</div>{items.length === 0 && <p className="text-slate-400">Nenhuma integração cadastrada.</p>}</section>

          <section id="ponte-documentacao" className={`${panelClass} scroll-mt-24`}><h2 className="mb-2 text-lg font-semibold">Documentação da ponte de entrada (RM Connect Bridge)</h2>
            <p className="text-sm text-slate-300">A loja integrada (ERP/parceiro) chama <code className="text-blue-300">POST {origin}{API_BASE}/inbound/&lt;provedor&gt;/orders</code> com <code className="text-blue-300">Authorization: Bearer &lt;chave&gt;</code>. A chave é criada em “Nova integração” acima e aparece uma única vez.</p>
            <pre className="mt-3 overflow-x-auto rounded-lg bg-slate-950 p-4 text-xs text-slate-200">{example}</pre>
            <p className="mt-3 text-xs text-slate-400">A entrada é idempotente por <code>externalId</code> (reenvio não duplica o pedido); produtos desconhecidos são registrados para conferência em vez de rejeitar o pedido inteiro. Os marketplaces com API oficial (iFood, KEETA, Rappi) não usam esta ponte: entram pelos adaptadores próprios e webhooks.</p>
          </section>
        </div>
      )}
    </div>
  </AppShell>;
}

export default function IntegrationsPage() {
  return <Suspense fallback={null}><IntegrationsContent /></Suspense>;
}
