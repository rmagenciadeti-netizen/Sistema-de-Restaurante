'use client';

import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { api, formatDateTime } from '../../lib/api';
import NavLink from '../nav-link';
import { BrandMark } from './brand-mark';
import { PartnerDetail, type PartnerCatalogItem } from './partner-detail';
import { Badge } from '../ui';

// RM Connect — the partners catalog with categories, filters and the individual page per partner (partner-detail).
// The header indicators come from /rm-connect/overview (real sources only); each card shows the connection state,
// the credential state, the last connection test, the orders actually received in the window and the homologation
// state. The status is derived from real facts by the API; the card always says what is missing, who provides it
// and what unblocks it.

type CatalogItem = PartnerCatalogItem & {
  lastTestMessage: string | null;
};

type PartnerOverview = {
  ordersBySource: { source: string; orders: number }[];
  ordersTotal: number;
  lastSync: { at: string | null; status: string | null; provider: string | null; consecutiveFailures: number } | null;
};

const STATUS_TONE: Record<PartnerCatalogItem['status'], 'green' | 'amber' | 'slate' | 'red'> = {
  OPERATIONAL: 'green', PRODUCTION_RELEASED: 'green', HOMOLOGATED: 'green', CONNECTION_VALIDATED: 'green',
  TEST_PENDING: 'amber', HOMOLOGATION_REQUESTED: 'amber', IN_PARTNER_ANALYSIS: 'amber', AWAITING_EXTERNAL_APPROVAL: 'amber', AWAITING_DATA: 'amber', AWAITING_CREDENTIALS: 'amber', CONFIGURED: 'amber', DEGRADED: 'amber',
  NOT_CONFIGURED: 'slate', SUSPENDED: 'slate',
  ERROR: 'red', REJECTED: 'red',
};
const MODE_LABEL: Record<string, string> = { DIRECT: 'Integração direta (RM ⇄ parceiro)', BRIDGE: 'Entrada pelo RM Connect Bridge', PENDING_PARTNER: 'Homologação depende do fornecedor' };
const CAPABILITY_LABEL: Record<string, string> = { 'receive-orders': 'Receber pedidos', 'send-status': 'Enviar status', 'sync-menu': 'Sincronizar cardápio', 'sync-availability': 'Sincronizar disponibilidade', 'quote-delivery': 'Cotar entregas', 'request-delivery': 'Despachar entregas', 'track-delivery': 'Rastrear entregas' };

export function RmConnectPartnersPanel() {
  const params = useSearchParams();
  const partnerParam = params.get('partner');
  // Deep link support: alerts from the RM Central de Comando carry ?partner=<slug> and the management page of that
  // partner opens right away; the bottom cards of the screen carry ?category=hubs|marketplaces to pre-filter the
  // catalog. Both stay in sync while the panel is mounted, so repeated navigations keep working.
  const categoryParam = params.get('category');
  const [items, setItems] = useState<CatalogItem[] | null>(null);
  const [overviewData, setOverviewData] = useState<PartnerOverview | null>(null);
  const [category, setCategory] = useState<'ALL' | 'MARKETPLACE' | 'DELIVERY_HUB'>(categoryParam === 'hubs' ? 'DELIVERY_HUB' : categoryParam === 'marketplaces' ? 'MARKETPLACE' : 'ALL');
  const [needle, setNeedle] = useState('');
  const [openProvider, setOpenProvider] = useState<string | null>(partnerParam);
  useEffect(() => { setOpenProvider(partnerParam); }, [partnerParam]);
  useEffect(() => { setCategory(categoryParam === 'hubs' ? 'DELIVERY_HUB' : categoryParam === 'marketplaces' ? 'MARKETPLACE' : 'ALL'); }, [categoryParam]);

  const load = useCallback(async () => {
    // One settled round: the catalog drives the cards; the overview feeds the per-partner order counters and the
    // "last sync" pill. A failure of one never blanks the other.
    const [catalog, overview] = await Promise.allSettled([api<{ items: CatalogItem[] }>('/rm-connect/catalog'), api<PartnerOverview>('/rm-connect/overview?days=30')]);
    if (catalog.status === 'fulfilled') setItems(catalog.value.items); else setItems([]);
    setOverviewData(overview.status === 'fulfilled' ? overview.value : null);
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
        {visible.map(item => <PartnerCard key={item.provider} item={item} open={openProvider === item.provider} onToggle={() => setOpenProvider(current => (current === item.provider ? null : item.provider))} onDone={load} overview={overviewData} />)}
        {visible.length === 0 && <p className="text-sm text-slate-400">Nenhum parceiro neste filtro.</p>}
      </div>
      <div className="mt-4 rounded-2xl border border-white/10 bg-white/5 p-4 text-xs text-slate-400">
        <p className="font-bold text-slate-300">Outras categorias centralizadas no RM Connect (sem duplicar telas):</p>
        <p className="mt-1">Adquirentes e TEF (Stone, Cielo, Getnet, Rede, PagBank, InfinitePay, SumUp) → aba <NavLink href="/integrations?tab=tef" className="font-bold text-brand-300 hover:underline">TEF</NavLink>, com credenciais, teste e homologação próprios. Bancos e Open Finance → <NavLink href="/banking" className="font-bold text-brand-300 hover:underline">RM Conexão Bancária</NavLink>. Pagamentos/PIX → aba <NavLink href="/integrations?tab=payments" className="font-bold text-brand-300 hover:underline">Integração PIX</NavLink>.</p>
      </div>
    </>}
  </section>;
}

// The card carries every indicator the master scope asks for: connection state, credential state, last connection
// test, orders actually received in the window and the homologation state — with the three actions that unblock
// the flow (configure, test, request accreditation through the partner's official channel).
function PartnerCard({ item, open, onToggle, onDone, overview }: { item: CatalogItem; open: boolean; onToggle: () => void; onDone: () => void | Promise<void>; overview: PartnerOverview | null }) {
  const orders = overview?.ordersBySource.find(row => row.source === item.provider)?.orders ?? 0;
  const isLastSyncSource = overview?.lastSync?.provider === item.provider;
  return <div className="rounded-2xl border border-white/10 bg-white/5 p-4">
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div className="flex min-w-0 items-center gap-3">
        <BrandMark provider={item.provider} size="md" />
        <div className="min-w-0">
          <h3 className="truncate font-bold text-white">{item.label}</h3>
          <p className="text-[10px] text-slate-400">{item.category === 'MARKETPLACE' ? 'Marketplace/canal de pedido' : 'Hub de entregas'} · {MODE_LABEL[item.mode]}</p>
        </div>
      </div>
      <Badge tone={STATUS_TONE[item.status]}>{item.statusLabel}</Badge>
    </div>
    <dl className="mt-3 grid grid-cols-2 gap-1.5 text-[10px]">
      <div className="rounded-lg bg-black/30 px-2 py-1.5">
        <dt className="font-bold uppercase tracking-wider text-slate-500">Credenciais</dt>
        <dd className={item.credentialsUpdatedAt ? 'font-bold text-emerald-300' : 'text-amber-300'}>{item.credentialsUpdatedAt ? `Cadastradas · ${formatDateTime(item.credentialsUpdatedAt)}` : item.missingRequiredCount > 0 ? `Faltam ${item.missingRequiredCount} campo(s)` : 'Não cadastradas'}</dd>
      </div>
      <div className="rounded-lg bg-black/30 px-2 py-1.5">
        <dt className="font-bold uppercase tracking-wider text-slate-500">Último teste</dt>
        <dd className={item.lastTestOk === true ? 'font-bold text-emerald-300' : item.lastTestOk === false ? 'font-bold text-red-300' : 'text-slate-400'}>{item.lastTestAt ? `${item.lastTestOk === true ? '✓' : '✖'} ${formatDateTime(item.lastTestAt)}` : 'Nunca executado'}</dd>
      </div>
      <div className="rounded-lg bg-black/30 px-2 py-1.5">
        <dt className="font-bold uppercase tracking-wider text-slate-500">Pedidos recebidos (30 dias)</dt>
        <dd className={orders > 0 ? 'font-bold text-emerald-300' : 'text-slate-400'}>{orders > 0 ? `${orders} pedido(s)` : 'Nenhum'}</dd>
      </div>
      <div className="rounded-lg bg-black/30 px-2 py-1.5">
        <dt className="font-bold uppercase tracking-wider text-slate-500">Última sincronização</dt>
        <dd className={isLastSyncSource ? 'font-bold text-emerald-300' : 'text-slate-400'}>{isLastSyncSource && overview?.lastSync?.at ? `${formatDateTime(overview.lastSync.at)} · ${overview.lastSync.status ?? 'sem status'}` : '—'}</dd>
      </div>
    </dl>
    <div className="mt-2 flex flex-wrap gap-1">{item.capabilities.map(capability => <span key={capability} className="rounded-full bg-white/5 px-2 py-0.5 text-[9px] font-bold text-slate-300">{CAPABILITY_LABEL[capability] ?? capability}</span>)}</div>
    {item.missing.length > 0 && <ul className="mt-2 space-y-0.5">{item.missing.slice(0, 2).map(entry => <li key={entry.what} className="text-[10px] text-amber-300/80">⚠ {entry.what} — {entry.who}</li>)}</ul>}
    <button type="button" onClick={onToggle} className="mt-3 w-full rounded-lg bg-brand-500 px-3 py-1.5 text-xs font-black text-black hover:brightness-110">{open ? 'Fechar página do parceiro' : 'Gerenciar parceiro'}</button>
    {open && <PartnerDetail item={item} onClose={onToggle} onDone={onDone} />}
  </div>;
}
