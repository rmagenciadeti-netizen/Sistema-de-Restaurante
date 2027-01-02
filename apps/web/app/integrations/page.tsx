'use client';

import { Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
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
import { CentralHeader, GoldArrowCircle, IconTile, rmGhostButton, rmGoldPillButton, rmLinkPill, rmPanel, rmPanelTitle, RmIcon } from '../../components/rm-central';
import dynamic from 'next/dynamic';

const TefPanel = dynamic(() => import('../../components/tef/tef-panel').then(module => module.TefPanel), { loading: () => <PanelSkeleton lines={5} /> });
const MarketplaceCredentialsPanel = dynamic(() => import('../../components/integrations/marketplace-credentials').then(module => module.MarketplaceCredentialsPanel), { loading: () => <PanelSkeleton lines={5} /> });
const WebhooksPanel = dynamic(() => import('../../components/integrations/webhooks-panel').then(module => module.WebhooksPanel), { loading: () => <PanelSkeleton lines={5} /> });
const ApiCredentialsPanel = dynamic(() => import('../../components/integrations/api-credentials-panel').then(module => module.ApiCredentialsPanel), { loading: () => <PanelSkeleton lines={5} /> });
const RmConnectPartnersPanel = dynamic(() => import('../../components/integrations/rm-connect-partners').then(module => module.RmConnectPartnersPanel), { loading: () => <PanelSkeleton lines={5} /> });
const ChargesPanel = dynamic(() => import('../../components/integrations/charges-panel').then(module => module.ChargesPanel), { loading: () => <PanelSkeleton lines={5} /> });
const IfoodPartnerPanel = dynamic(() => import('../../components/integrations/ifood-partner').then(module => module.IfoodPartnerPanel), { loading: () => <PanelSkeleton lines={5} /> });

// Integrações / RM Connect — reprodução da referência visual nº 3 na área de conteúdo (a coluna esquerda/AppShell
// não é alterada): cabeçalho "Integrações" + banner RM Connect (imagem de destaque, marcas e brilho dourado),
// painel Marketplaces e painel APIs lado a lado (categorias separadas, nunca misturadas), faixa inferior
// PIX e Fiscal · POS — Máquinas · TEF. Cada cartão mostra o estado REAL do fluxo do parceiro (derivado pelo
// backend) e abre a página individual do parceiro (?partner=<slug>), onde configuração, credenciais, teste e
// homologação vivem. Os painéis detalhados que já existiam (catálogo completo com filtros, credenciais de saída,
// iFood, ponte de entrada e documentação, cobranças PIX, POS e TEF) continuam nas abas abaixo — nada foi removido.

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

type CatalogStatusKey = 'OPERATIONAL' | 'PRODUCTION_RELEASED' | 'HOMOLOGATED' | 'CONNECTION_VALIDATED' | 'TEST_PENDING' | 'HOMOLOGATION_REQUESTED' | 'IN_PARTNER_ANALYSIS' | 'AWAITING_EXTERNAL_APPROVAL' | 'AWAITING_DATA' | 'AWAITING_CREDENTIALS' | 'CONFIGURED' | 'DEGRADED' | 'NOT_CONFIGURED' | 'SUSPENDED' | 'ERROR' | 'REJECTED';
type CatalogCardItem = { provider: string; label: string; category: 'MARKETPLACE' | 'DELIVERY_HUB'; status: CatalogStatusKey; statusLabel: string; note: string };

// Estado REAL do parceiro (derivePartnerStatus no backend) → ação e cor do cartão. "Conectado" (verde) só para
// fluxos realmente operacionais/homologados; "Conectar/Configurar/Gerenciar" (dourado) abrem o fluxo real do
// parceiro; "Verificar" (vermelho) para falhas; nenhum parceiro aparece conectado sem o retorno do parceiro.
const CONNECTED_STATUSES: CatalogStatusKey[] = ['OPERATIONAL', 'PRODUCTION_RELEASED', 'HOMOLOGATED', 'CONNECTION_VALIDATED'];
type ActionTone = 'green' | 'gold' | 'slate' | 'red';
function partnerAction(status: CatalogStatusKey): { label: string; tone: ActionTone } {
  if (CONNECTED_STATUSES.includes(status)) return { label: 'Conectado', tone: 'green' };
  if (status === 'NOT_CONFIGURED') return { label: 'Conectar', tone: 'gold' };
  if (status === 'SUSPENDED') return { label: 'Gerenciar', tone: 'slate' };
  if (status === 'ERROR' || status === 'REJECTED' || status === 'DEGRADED') return { label: 'Verificar', tone: 'red' };
  if (status === 'AWAITING_CREDENTIALS' || status === 'AWAITING_DATA' || status === 'CONFIGURED') return { label: 'Configurar', tone: 'gold' };
  return { label: 'Gerenciar', tone: 'gold' };
}
const ACTION_TONE: Record<ActionTone, string> = {
  green: 'bg-emerald-500 text-white shadow-[0_4px_14px_rgba(16,185,129,0.3)]',
  gold: 'bg-gradient-to-b from-amber-300 to-amber-500 text-[#1a1206] shadow-[0_4px_14px_rgba(245,158,11,0.3)]',
  slate: 'bg-white/10 text-amber-100/70 ring-1 ring-white/15',
  red: 'bg-red-500/20 text-red-300 ring-1 ring-red-400/40',
};
// Ordem de apresentação da vitrine (a mesma da referência); os demais marketplaces aparecem no catálogo completo.
const OVERVIEW_ORDER = ['ifood', 'delivery-much', 'rappi', '99food', 'keeta', 'aiqfome'];

const scrollTo = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });

// Cartão da vitrine de marketplaces (referência nº 3): bloco da marca com o logotipo/wordmark oficial, nome,
// botão de ação com o tom do estado REAL e a legenda com o rótulo exato do backend + pedidos recebidos em 30 dias.
const PartnerOverviewCard = ({ item, orders, onOpen }: { item: CatalogCardItem; orders?: number; onOpen: () => void }) => {
  const action = partnerAction(item.status);
  return <button type="button" onClick={onOpen} title={`${item.label} — abrir configuração, credenciais, testes e homologação`}
    className="group flex min-w-0 flex-col gap-1.5 text-left focus:outline-none">
    <span className="block w-full overflow-hidden rounded-2xl ring-1 ring-amber-500/20 transition-all duration-200 group-hover:-translate-y-0.5 group-hover:ring-amber-400/70 group-focus-visible:ring-2 group-focus-visible:ring-amber-300">
      <BrandMark provider={item.provider} size="card" />
    </span>
    <span className="flex items-center justify-between gap-1">
      <span className="truncate text-[11px] font-bold text-white">{item.label}</span>
      <span className="shrink-0 text-[10px] text-amber-100/40">{orders !== undefined ? `${orders} pedido(s)` : 'sem pedidos'}</span>
    </span>
    <span className={`flex w-full items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-[11px] font-black uppercase tracking-wide ${ACTION_TONE[action.tone]}`}>
      {action.tone === 'green' && <span className="h-1.5 w-1.5 rounded-full bg-white" aria-hidden="true" />}{action.label}
    </span>
    <span className="block min-h-[13px] break-words text-[10px] leading-tight text-amber-100/45" title={item.statusLabel}>{item.statusLabel}</span>
  </button>;
};

const SectionHeader = ({ icon, title, subtitle, action, onAction }: { icon: string, title: string, subtitle: string, action: string, onAction: () => void }) => (
  <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
    <div className="flex min-w-0 items-center gap-3">
      <span className="text-2xl">{icon}</span>
      <div className="min-w-0">
        <h2 className="text-xl font-bold text-white">{title}</h2>
        <p className="truncate text-xs text-slate-400">{subtitle}</p>
      </div>
    </div>
    <button onClick={onAction} className={rmLinkPill}>{action}</button>
  </div>
);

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
      className={`flex min-h-[104px] w-full flex-col items-center justify-center gap-1.5 overflow-hidden rounded-2xl px-2 py-3 ring-1 ring-white/10 transition-all duration-200 hover:-translate-y-0.5 hover:ring-amber-300/60 focus:outline-none focus-visible:ring-2 focus-visible:ring-white/60 ${tone}`}
    >
      {icon}
      <span className="text-center text-[11px] font-bold leading-tight text-white">{title}</span>
    </button>
    <button type="button" onClick={onAction} className="mx-auto rounded-full bg-white/95 px-3.5 py-1 text-[11px] font-bold text-neutral-900 transition hover:bg-white">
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
  // Catálogo real do RM Connect (mesma fonte dos cartões completos): alimenta a vitrine Marketplaces do topo.
  const [catalogItems, setCatalogItems] = useState<CatalogCardItem[] | null>(null);
  const [catalogFailed, setCatalogFailed] = useState(false);
  const [stats, setStats] = useState<IntegrationStats>({
    total: 0, connected: 0, disconnected: 0, paused: 0, failed: 0, pending: 0, ordersReceived: 0, ordersSent: 0, lastSync: null
  });
  const [notice, setNotice] = useState<{ text: string; kind: 'error' | 'success' } | null>(null);
  const ok = (text: string) => setNotice({ text, kind: 'success' });
  const fail = (e: unknown, fallback: string) => setNotice({ text: errorMessage(e, fallback), kind: 'error' });

  useEffect(() => {
    let stale = false;
    api<{ items: CatalogCardItem[] }>('/rm-connect/catalog')
      .then(data => { if (!stale) setCatalogItems(data.items.filter(item => item.category === 'MARKETPLACE')); })
      .catch(() => { if (!stale) setCatalogFailed(true); });
    return () => { stale = true; };
  }, []);

  // Cada item do menu Conectividade aponta para /integrations?tab=… : navegar entre eles quando a página já
  // está montada não recria o componente, então a aba precisa acompanhar a URL (o acesso direto por URL
  // continua coberto pelo estado inicial). Ao trocar de aba com a página montada, a área correspondente é
  // levada à frente da tela; no primeiro carregamento a página permanece no topo.
  const lastDetailTab = useRef<string | null>(
    initialTab === 'api' || initialTab === 'payments' || initialTab === 'pos' || initialTab === 'tef' ? initialTab : null,
  );
  useEffect(() => {
    const detailTab = initialTab === 'api' || initialTab === 'payments' || initialTab === 'pos' || initialTab === 'tef' ? initialTab : null;
    if (!detailTab) { lastDetailTab.current = null; return; }
    setTab(detailTab);
    if (lastDetailTab.current === detailTab) return;
    lastDetailTab.current = detailTab;
    window.setTimeout(() => scrollTo('integrations-detail'), 80);
  }, [initialTab]);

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

  // Ações reais dos painéis da referência: abrem a aba dona do recurso e rolam até a seção correspondente (tudo já
  // existia na tela; nenhum botão decorativo).
  const openApiSection = (id: string) => { setTab('api'); window.setTimeout(() => scrollTo(id), 80); };
  const openTab = (key: 'payments' | 'pos' | 'tef') => { setTab(key); window.setTimeout(() => scrollTo('integrations-detail'), 80); };
  // Vitrine do topo: os 4 marketplaces da referência (na ordem dela) dentre os REAIS do catálogo.
  const overviewPartners = [...(catalogItems ?? [])].sort((a, b) => {
    const ia = OVERVIEW_ORDER.indexOf(a.provider); const ib = OVERVIEW_ORDER.indexOf(b.provider);
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
  }).slice(0, 4);

  return <AppShell title="Integrações">
    <div className="min-h-screen bg-[#0a0a0b] p-4 text-slate-200 lg:p-6">
      <CentralHeader icon="link" title="Integrações" subtitle="Conecte seu restaurante aos principais canais de vendas e parceiros.">
        {/* Banner RM Connect (referência nº 3): identidade preta e dourada, imagem de destaque e marcas dos parceiros */}
        <div className="relative flex w-full max-w-[560px] items-center justify-end gap-4 overflow-hidden rounded-2xl border border-amber-500/25 bg-gradient-to-r from-[#221708] via-[#140f08] to-black px-4 py-3">
          <span aria-hidden="true" className="pointer-events-none absolute -left-12 top-1/2 h-28 w-80 -translate-y-1/2 rotate-[-6deg] bg-[radial-gradient(ellipse_at_center,rgba(245,180,60,0.4),transparent_65%)] blur-xl" />
          <span aria-hidden="true" className="pointer-events-none absolute inset-x-4 bottom-0 h-px bg-gradient-to-r from-transparent via-amber-300/70 to-transparent" />
          <div className="relative z-10 min-w-0 text-right">
            <p className="whitespace-nowrap text-[26px] font-black italic leading-none tracking-tight lg:text-[30px]"><span className="text-amber-300">RM</span> <span className="text-white">Connect</span></p>
            <p className="mt-1.5 text-[9px] uppercase tracking-[0.14em] text-amber-100/55 sm:whitespace-nowrap">Mais vendas. Mais agilidade. Mais resultado.</p>
            <div className="mt-2 flex items-center justify-end gap-1.5 md:hidden">
              {['ifood', 'rappi', 'delivery-much', '99food'].map(slug => <BrandMark key={slug} provider={slug} size="sm" />)}
            </div>
          </div>
          <div className="relative hidden shrink-0 md:block" aria-hidden="true">
            {/* eslint-disable-next-line @next/next/no-img-element -- decorative project asset from /public/store-models */}
            <img src="/store-models/hamburguer.jpg" alt="" className="h-24 w-40 rotate-[-2deg] rounded-2xl object-cover shadow-[0_10px_30px_rgba(0,0,0,0.55)] ring-1 ring-amber-400/30" />
            <span className="absolute -left-5 -top-3 drop-shadow-lg"><BrandMark provider="ifood" size="md" /></span>
            <span className="absolute -right-3 top-0 drop-shadow-lg"><BrandMark provider="rappi" size="md" /></span>
            <span className="absolute -bottom-3 -left-2 drop-shadow-lg"><BrandMark provider="delivery-much" size="md" /></span>
            <span className="absolute -bottom-4 right-6 drop-shadow-lg"><BrandMark provider="99food" size="md" /></span>
          </div>
        </div>
      </CentralHeader>

      {/* PAINÉIS DA REFERÊNCIA Nº 3 — Marketplaces (esquerda) e APIs (direita): categorias separadas, cada uma no
          seu painel. As ações abrem as abas/seções reais que já existem logo abaixo (nada é decorativo). */}
      <div className="mb-4 grid gap-4 lg:grid-cols-12">
        <section aria-label="Marketplaces" className={`${rmPanel} flex flex-col p-4 lg:col-span-7`}>
          <div className="mb-3 flex items-start justify-between gap-3">
            <div className="flex min-w-0 items-start gap-3">
              <IconTile name="bag" size="sm" />
              <div className="min-w-0">
                <h2 className={rmPanelTitle}>Marketplaces</h2>
                <p className="text-[11px] text-amber-100/55">Receba pedidos dos principais aplicativos de delivery.</p>
              </div>
            </div>
            <button type="button" onClick={() => scrollTo('rm-connect')} className={rmLinkPill}>Ver todos →</button>
          </div>
          {catalogFailed
            ? <p className="rounded-xl border border-amber-400/30 bg-amber-400/10 p-3 text-[11px] font-bold text-amber-200">⚠️ Catálogo de parceiros indisponível neste momento — o catálogo completo segue abaixo, com filtros e ações reais.</p>
            : !catalogItems
              ? <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">{Array.from({ length: 4 }, (_, index) => <div key={index} className="h-36 animate-pulse rounded-2xl bg-white/5 ring-1 ring-white/10" />)}</div>
              : <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  {overviewPartners.map(item => <PartnerOverviewCard key={item.provider} item={item} orders={partnerOverview?.ordersBySource.find(row => row.source === item.provider)?.orders} onOpen={() => openPartner(item.provider)} />)}
                </div>}
          {catalogItems && catalogItems.length > overviewPartners.length && <p className="mt-2 text-[10px] text-amber-100/35">+ {catalogItems.length - overviewPartners.length} marketplace(s) no catálogo completo — “Ver todos” abre o catálogo com todos os parceiros, filtros e ações.</p>}
          <div className="mt-auto flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/20 bg-black/40 p-3 pt-3">
            <div className="flex items-center gap-2 text-[11px] text-amber-100/70">
              <IconTile name="lightning" size="sm" tone="dark" />
              <span>Pedidos integrados automaticamente com sua operação</span>
            </div>
            <button type="button" onClick={() => scrollTo('marketplace-credentials')} className={rmGhostButton}>
              <RmIcon name="gear" className="h-3.5 w-3.5" /> Gerenciar Conexões
            </button>
          </div>
        </section>
        <section aria-label="APIs" className={`${rmPanel} flex flex-col p-4 lg:col-span-5`}>
          <div className="mb-3 flex items-start justify-between gap-3">
            <div className="flex min-w-0 items-start gap-3">
              <IconTile name="code" size="sm" />
              <div className="min-w-0">
                <h2 className={rmPanelTitle}>APIs</h2>
                <p className="text-[11px] text-amber-100/55">Integrações técnicas e conexões externas.</p>
              </div>
            </div>
            <button type="button" onClick={() => openApiSection('ponte-documentacao')} className={rmLinkPill}>Ver todos →</button>
          </div>
          <div className="grid flex-1 grid-cols-1 gap-3 sm:grid-cols-3">
            <ApiCard
              title="Configurar conexão"
              description="Crie a integração de entrada e receba pedidos no endereço do seu sistema."
              tone="bg-gradient-to-br from-violet-500 via-purple-600 to-indigo-700"
              icon={<ApiGlyph><path d="M7 18a4.5 4.5 0 1 1 .64-8.95A6 6 0 0 1 19 11.5a3.75 3.75 0 0 1-1.25 6.5H7Z" /><path d="M9.5 13.5h5M9.5 16h5" /></ApiGlyph>}
              action="Configurar conexão"
              onAction={() => openApiSection('nova-integracao')}
            />
            <ApiCard
              title="Atualizações automáticas"
              description="Endereço oficial para receber novidades de cada parceiro, com chave de acesso própria."
              tone="bg-gradient-to-br from-sky-500 via-blue-500 to-indigo-600"
              icon={<ApiGlyph><circle cx="6" cy="17" r="2.2" /><circle cx="18" cy="17" r="2.2" /><circle cx="12" cy="6" r="2.2" /><path d="M10.4 7.8 7.2 14.8M13.6 7.8l3.2 7M8.2 17h7.6" /></ApiGlyph>}
              action="Configurar"
              onAction={() => openApiSection('ponte-documentacao')}
            />
            <ApiCard
              title="Documentação"
              description="Guia técnico: payload, idempotência e produtos desconhecidos."
              tone="bg-gradient-to-br from-emerald-500 via-green-600 to-emerald-700"
              icon={<ApiGlyph><path d="M14 2H7a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7Z" /><path d="M14 2v5h5" /><path d="M9 13h6M9 17h4" /></ApiGlyph>}
              action="Acessar"
              onAction={() => openApiSection('ponte-documentacao')}
            />
          </div>
          <div className="mt-auto flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/20 bg-black/40 p-3">
            <p className="flex items-center gap-2 text-[11px] text-amber-100/70"><RmIcon name="info" className="h-4 w-4 shrink-0 text-amber-300" />Gerencie chaves, tokens e conexões e visualize as integrações.</p>
            <button type="button" onClick={() => openApiSection('nova-integracao')} className={rmGoldPillButton}>Acessar APIs <RmIcon name="arrow-right" className="h-3.5 w-4" /></button>
          </div>
        </section>
      </div>
      {/* FAIXA INFERIOR — PIX e Fiscal · POS - Máquinas · TEF (referência nº 3) */}
      <section aria-label="PIX e Fiscal, POS e TEF" className="mb-3 grid gap-4 lg:grid-cols-3">
        <button type="button" onClick={() => openTab('payments')} className={`${rmPanel} group flex items-center gap-4 p-4 text-left transition-all duration-200 hover:-translate-y-0.5 hover:border-amber-400/55`}>
          <IconTile name="qr" />
          <span className="min-w-0 flex-1">
            <span className="block text-[15px] font-extrabold tracking-tight text-white">PIX e Fiscal</span>
            <span className="mt-0.5 block text-[11px] leading-snug text-amber-100/55">Configure e gerencie suas conexões fiscais e pagamentos.</span>
          </span>
          <GoldArrowCircle />
        </button>
        <button type="button" onClick={() => openTab('pos')} className={`${rmPanel} group flex items-center gap-4 p-4 text-left transition-all duration-200 hover:-translate-y-0.5 hover:border-amber-400/55`}>
          <IconTile name="pos" />
          <span className="min-w-0 flex-1">
            <span className="block text-[15px] font-extrabold tracking-tight text-white">POS - Máquinas</span>
            <span className="mt-0.5 block text-[11px] leading-snug text-amber-100/55">Integre suas máquinas de cartão e otimize seus recebimentos.</span>
          </span>
          <GoldArrowCircle />
        </button>
        <button type="button" onClick={() => openTab('tef')} className={`${rmPanel} group flex items-center gap-4 p-4 text-left transition-all duration-200 hover:-translate-y-0.5 hover:border-amber-400/55`}>
          <IconTile name="tef" />
          <span className="min-w-0 flex-1">
            <span className="block text-[15px] font-extrabold tracking-tight text-white">TEF</span>
            <span className="mt-0.5 block text-[11px] leading-snug text-amber-100/55">Conecte seu sistema ao terminal bancário.</span>
          </span>
          <GoldArrowCircle />
        </button>
      </section>
      <div className="mb-6 space-y-1.5 text-[10px] uppercase tracking-wider text-amber-100/40">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-bold">Também no RM Connect:</span>
          <button type="button" onClick={() => openTab('payments')} className={rmLinkPill}>Adquirentes</button>
          <button type="button" onClick={openHubs} className={rmLinkPill}>Hubs de entrega</button>
        </div>
        <p className="max-w-3xl normal-case tracking-normal text-amber-100/35">Adquirentes (Stone, Cielo, Rede, Getnet, PagBank e afins) e hubs de entrega (Delivery Manager, Helpness, Primavera, MT, Nova e Happy) ficam nas abas e no catálogo completo.</p>
      </div>
      {/* Indicadores reais do RM Connect (origem: /rm-connect/overview) — preservados */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xs font-black uppercase tracking-wider text-amber-300">Indicadores do RM Connect · dados reais</h2>
        <span className="text-[10px] uppercase tracking-wider text-amber-100/40">Canais conectados · credenciamento · falhas · pedidos · entrada · última sincronização</span>
      </div>
      <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {[
          { label: 'Canais conectados', value: partnerOverview ? partnerOverview.partners.connected : null, hint: partnerOverview ? `de ${partnerOverview.partners.total} parceiros` : 'indicadores indisponíveis', color: 'text-emerald-400' },
          { label: 'Aguardando credenciamento', value: partnerOverview ? partnerOverview.partners.awaitingExternal : null, hint: partnerOverview ? `+ ${partnerOverview.partners.awaitingCredentials} sem credenciais` : null, color: 'text-amber-400' },
          { label: 'Falhas', value: partnerOverview ? partnerOverview.partners.failing : null, hint: partnerOverview?.webhook ? `${partnerOverview.webhook.failed7d} atualização(ões) automática(s) com erro em 7 dias` : null, color: 'text-red-400' },
          { label: 'Pedidos Recebidos (30 dias)', value: partnerOverview ? partnerOverview.ordersTotal : null, hint: partnerOverview && partnerOverview.ordersBySource.length > 0 ? partnerOverview.ordersBySource.slice(0, 2).map(row => `${providerBrandFull(row.source).label}: ${row.orders}`).join(' · ') : 'nenhum pedido externo no período', color: 'text-amber-300' },
          { label: 'Canais de entrada ativos', value: partnerOverview ? partnerOverview.inbound.active : null, hint: 'integrações de entrada ativas', color: 'text-sky-400' },
          { label: 'Última Sincronização', value: partnerOverview?.lastSync?.at ? new Date(partnerOverview.lastSync.at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '--:--', hint: partnerOverview?.lastSync ? `${partnerOverview.lastSync.status ?? 'sem status'}${partnerOverview.lastSync.consecutiveFailures > 0 ? ` · ${partnerOverview.lastSync.consecutiveFailures} falha(s)` : ''}` : 'sem ciclo registrado', color: 'text-amber-100/60' },
        ].map((stat, i) => (
          <div key={i} className="rounded-xl border border-amber-500/15 bg-[#100f0b]/90 p-3">
            <p className="text-[10px] font-bold uppercase tracking-wider text-amber-100/45">{stat.label}</p>
            <p className={`mt-1 text-xl font-black ${stat.color}`}>{stat.value ?? '—'}</p>
            {stat.hint && <p className="mt-0.5 line-clamp-2 text-[10px] text-amber-100/40">{stat.hint}</p>}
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
      <div id="integrations-detail" className="scroll-mt-24">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-xs font-black uppercase tracking-wider text-amber-300">Detalhes · {tab === 'marketplaces' ? 'Marketplace' : tab === 'api' ? 'APIs e ponte de entrada' : tab === 'payments' ? 'PIX e fiscal' : tab === 'pos' ? 'POS (maquininhas)' : 'TEF'}</h2>
          <span className="text-[10px] uppercase tracking-wider text-amber-100/40">Cada aba é uma categoria separada — Marketplace, Atualizações automáticas, PIX/Fiscal, POS e TEF não se misturam</span>
        </div>
        {tab === 'payments' && <section className="mb-6 rounded-3xl bg-[#14130e]/80 p-6 ring-1 ring-brand-500/25 backdrop-blur-sm">
          <h2 className="text-lg font-semibold text-white">Provedores registrados neste ambiente</h2>
          <p className="mt-1 mb-4 text-sm text-slate-400">PIX, maquininhas e emissão fiscal dependem de um adaptador certificado do provedor, com credenciais e homologação próprias.</p>
          <div className="grid gap-3">
            {providerRow('Pagamentos (PIX e cartão)', 'Cobranças online e atualizações automáticas assinadas', providers?.payment)}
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
                    <p className="break-words text-[11px] font-bold leading-tight text-white">{providerBrandFull(slug).label}</p>
                    <p className={registered ? 'text-[10px] font-bold text-emerald-300' : 'text-[10px] text-amber-300'}>{registered ? 'Adaptador registrado' : 'A validar'}</p>
                  </div>
                </div>;
              })}
            </div>
            <p className="mt-3 text-[10px] text-slate-500">&quot;A validar&quot; = aguardando credenciamento, credenciais e homologação do parceiro. Nenhuma conexão é simulada.</p>
          </div>
          <ChargesPanel />
        </section>}
        {tab === 'tef' && <div className="mb-6"><TefPanel /></div>}
        {tab === 'pos' && <section className="mb-6 rounded-3xl bg-[#14130e]/80 p-6 ring-1 ring-brand-500/25 backdrop-blur-sm">
          <h2 className="text-lg font-semibold text-white">Integradora POS</h2>
          <p className="mt-1 mb-4 text-sm text-slate-400">Cadastre as maquininhas de cada unidade. O cadastro organiza os equipamentos; cobrar pela maquininha exige o adaptador do provedor.</p>
          <form onSubmit={createPos} className="mb-6 grid gap-4 md:grid-cols-5">
            <Select label="Tipo" value={posForm.provider} onChange={e => setPosForm({ ...posForm, provider: e.target.value })}>{posProviders.items.map(name => <option key={name} value={name}>{name}</option>)}</Select>
            <Field label="Dispositivo" required value={posForm.name} onChange={e => setPosForm({ ...posForm, name: e.target.value })} />
            <Field label="Série" required value={posForm.serial} onChange={e => setPosForm({ ...posForm, serial: e.target.value })} />
            <Select label="Unidade" required value={posForm.unitId} onChange={e => setPosForm({ ...posForm, unitId: e.target.value })}><option value="">Selecione</option>{units.map(unit => <option key={unit.id} value={unit.id}>{unit.name}</option>)}</Select>
            <div className="flex items-end"><button className={buttonClass}>Adicionar</button></div>
          </form>
          {pos.length > 0 && <div className="mt-5 grid gap-2">{pos.map(device => <div key={device.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white/5 px-4 py-3 ring-1 ring-white/10">
            <div><p className="font-semibold text-white">{device.name} <span className="text-xs font-normal text-slate-400">· {device.provider} · série {device.serial}{device.unit?.name ? ` · ${device.unit.name}` : ''}</span></p><p className={`text-xs ${device.active ? 'text-emerald-300' : 'text-amber-300'}`}>{device.active ? 'Ativa' : 'Inativa'}</p></div>
            <div className="flex gap-2"><button className={secondaryButtonClass} onClick={() => void togglePos(device)}>{device.active ? 'Desativar' : 'Ativar'}</button><button className="rounded-xl border border-red-400/30 bg-red-400/10 px-3 py-2 text-sm font-medium text-red-300 hover:bg-red-400/20" onClick={() => void removePos(device)}>Excluir</button></div>
          </div>)}</div>}
        </section>}
        {/* §2: Marketplace e Integrações via API são áreas separadas — a ponte de entrada (APIs) tem a própria aba.
            A aba Marketplace mantém o catálogo completo (filtros, página individual do parceiro, credenciais e iFood). */}
        {tab === 'marketplaces' && <>
          <RmConnectPartnersPanel />
          <IfoodPartnerPanel />
          <MarketplaceCredentialsPanel />
        </>}

        {/* §2: área de Integrações via API — ponte de entrada com chave própria, chaves cadastradas e a documentação
             técnica. §4: a documentação do endpoint real vive AQUI, na aba da ponte (nenhum endpoint foi removido). */}
        {tab === 'api' && (<>
          <section id="nova-integracao" className={`${panelClass} mb-6 scroll-mt-24`}><h2 className="mb-4 text-lg font-semibold">Nova integração</h2>
            <form onSubmit={create} className="grid gap-4 md:grid-cols-4">
              <Field label="Provedor (slug, ex.: ifood)" required pattern="[a-z0-9\-]{2,30}" title="2 a 30 caracteres: letras minúsculas, números e hífen" value={form.provider} onChange={e => setForm({ ...form, provider: e.target.value })} />
              <Field label="Nome" required minLength={2} maxLength={100} value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} />
              <Select label="Unidade que recebe os pedidos" required value={form.unitId} onChange={e => setForm({ ...form, unitId: e.target.value })}><option value="">Selecione</option>{units.map(unit => <option key={unit.id} value={unit.id}>{unit.name}</option>)}</Select>
              <div className="flex items-end"><button className={buttonClass}>Criar integração</button></div>
            </form>
            <p className="mt-3 text-xs text-slate-400">A chave de entrada aparece uma única vez após a criação. Integrações de entrada são o canal dos ERPs/parceiros (RM Connect Bridge) — marketplaces com API oficial entram pelos adaptadores próprios.</p>
          </section>

          <WebhooksPanel />

          <ApiCredentialsPanel />

          <section className={`${panelClass} mb-6`}><h2 className="mb-4 text-lg font-semibold">Integrações ({items.length})</h2><div className="grid gap-3 md:grid-cols-2">{items.map(item => <article key={item.id} className="rounded-lg border border-white/10 bg-white/[0.03] p-4"><div className="flex items-start justify-between gap-3"><div><h3 className="font-semibold">{item.name} <span className="text-xs font-normal text-slate-400">({item.provider})</span> <span className={`text-xs ${item.active ? 'text-emerald-300' : 'text-red-300'}`}>{item.active ? 'ativa' : 'inativa'}</span></h3><p className="mt-1 text-sm text-slate-400">Unidade: {unitName(item.unitId)} · último uso: {formatDateTime(item.lastUsedAt)}</p><p className="mt-1 break-all text-xs text-slate-500">POST {inboundUrl(item.provider)}</p></div><button className={secondaryButtonClass} onClick={() => void toggle(item)}>{item.active ? 'Desativar' : 'Ativar'}</button></div></article>)}</div>{items.length === 0 && <p className="text-slate-400">Nenhuma integração cadastrada.</p>}
            {created && <div className="mt-4 rounded-xl border border-emerald-400/30 bg-emerald-400/10 p-3 text-sm text-emerald-200">Integração <b>{created.name}</b> ({created.provider}) criada. Chave de entrada: <code className="break-all">{created.key}</code> — copie agora, ela não é exibida novamente. <button type="button" className={secondaryButtonClass} onClick={() => void copy(created.key, 'Chave de entrada')}>Copiar chave</button></div>}
          </section>

          <section id="ponte-documentacao" className={`${panelClass} scroll-mt-24`}><h2 className="mb-2 text-lg font-semibold">Documentação da ponte de entrada (RM Connect Bridge)</h2>
            <p className="text-sm text-slate-300">A loja integrada (ERP/parceiro) chama <code className="text-blue-300">POST {origin}{API_BASE}/inbound/&lt;provedor&gt;/orders</code> com <code className="text-blue-300">Authorization: Bearer &lt;chave&gt;</code>. A chave é criada em “Nova integração” acima e aparece uma única vez.</p>
            <pre className="mt-3 overflow-x-auto rounded-lg bg-slate-950 p-4 text-xs text-slate-200">{example}</pre>
            <p className="mt-3 text-xs text-slate-400">A entrada é idempotente por <code>externalId</code> (reenvio não duplica o pedido); produtos desconhecidos são registrados para conferência em vez de rejeitar o pedido inteiro. Os marketplaces com API oficial (iFood, KEETA, Rappi) não usam esta ponte: entram pelos adaptadores próprios e atualizações automáticas.</p>
          </section>
        </>)}
      </div>
    </div>
  </AppShell>;
}

export default function IntegrationsPage() {
  return <Suspense fallback={null}><IntegrationsContent /></Suspense>;
}


