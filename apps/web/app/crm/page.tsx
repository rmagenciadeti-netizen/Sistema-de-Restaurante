'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, errorMessage, formatDateTime, formatMoney } from '../../lib/api';
import { AppShell } from '../../components/app-shell';
import { rmGhostButton, rmPanel, rmPanelInset, rmPrimaryButton } from '../../components/rm-central';
import { RmEmptyState, RmInlineError, RmKpiCard, RmSectionCard, RmSkeleton } from '../../components/rm-ui';
import { CampaignsPanel, LoyaltyPanel } from '../../components/crm/loyalty-panels';
import { CustomerPredictionPanel } from '../../components/crm/prediction-panel';
import { exportCsv } from '../../components/commercial/common';

type Segment = 'VIP' | 'RECURRING' | 'NEW' | 'AT_RISK' | 'INACTIVE';
type Row = { id: string; name: string; phone: string; email: string | null; marketingConsent: boolean; loyaltyPoints: number; segment: Segment; orders: number; spent: number; averageTicket: number | null; lastOrderAt: string | null };
type Response = { items: Row[]; counts: Partial<Record<Segment, number>>; rules: Record<Segment, string>; averageSpent: number; truncated: boolean };
const labels: Record<Segment, string> = { VIP: 'VIP', RECURRING: 'Recorrentes', NEW: 'Novos', AT_RISK: 'Em risco', INACTIVE: 'Inativos' };
const segmentTone: Record<Segment, string> = { VIP: 'border-amber-400/50 bg-amber-400/15 text-amber-200', RECURRING: 'border-emerald-400/40 bg-emerald-500/10 text-emerald-300', NEW: 'border-sky-400/40 bg-sky-500/10 text-sky-300', AT_RISK: 'border-rose-400/40 bg-rose-500/10 text-rose-300', INACTIVE: 'border-amber-100/20 bg-black/40 text-amber-100/60' };
const whatsapp = (phone: string) => `https://wa.me/${phone.replace(/\D/g, '').replace(/^(?!55)/, '55')}`;
const tabs: { key: 'segments' | 'loyalty' | 'campaigns' | 'prediction'; label: string }[] = [{ key: 'segments', label: 'Segmentos' }, { key: 'loyalty', label: 'Fidelidade' }, { key: 'campaigns', label: 'Campanhas' }, { key: 'prediction', label: 'Cliente 360 preditivo' }];

export default function CrmPage() {
  const [tab, setTab] = useState<'segments' | 'loyalty' | 'campaigns' | 'prediction'>('segments');
  const [data, setData] = useState<Response | null>(null);
  const [segment, setSegment] = useState<Segment | ''>('');
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try { setData(await api<Response>('/customers/segments')); }
    catch (cause) { setError(errorMessage(cause, 'Falha ao carregar os segmentos.')); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const rows = useMemo(() => (data?.items ?? []).filter(item => (!segment || item.segment === segment) && (!query || `${item.name} ${item.phone}`.toLowerCase().includes(query.toLowerCase()))), [data, segment, query]);
  const consented = rows.filter(item => item.marketingConsent);
  const totalCustomers = data?.items.length ?? 0;

  return <AppShell title="RM Experiência">
    <div className="min-h-screen bg-[#0b0a08] p-4 text-amber-50 lg:p-6" style={{ backgroundImage: 'radial-gradient(1200px 500px at 15% -10%, rgba(217,164,65,0.14), transparent 60%), radial-gradient(900px 400px at 90% 0%, rgba(217,164,65,0.07), transparent 55%)' }}>
      <header className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-amber-300/80">Fidelização, promoções e relacionamento</p>
          <h1 className="mt-1 text-2xl font-black tracking-tight text-white sm:text-3xl"><span className="text-amber-300">RM</span> Experiência</h1>
          <p className="mt-1 max-w-xl text-sm text-amber-100/60">Segmentação automática pelo histórico real de pedidos, programa de fidelidade e campanhas para quem autorizou contato.</p>
        </div>
        <button type="button" onClick={() => void load()} disabled={loading} className={rmGhostButton}><span aria-hidden="true">↻</span> {loading ? 'Atualizando…' : 'Atualizar'}</button>
      </header>

      {error && <div className="mb-4"><RmInlineError message={error} onRetry={() => void load()} /></div>}

      <div className="mb-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {loading && !data ? [0, 1, 2, 3].map(i => <div key={i} className={rmPanel}><RmSkeleton rows={2} /></div>) : <>
          <RmKpiCard icon="users" label="Clientes na base" value={totalCustomers} delta={data?.truncated ? 'Análise parcial (5.000+)' : 'Base analisada'} deltaTone="flat" />
          <RmKpiCard icon="moneybag" label="Gasto médio" value={formatMoney(data?.averageSpent ?? 0)} delta="Por cliente" deltaTone="flat" tone="emerald" />
          <RmKpiCard icon="target" label="VIP" value={data?.counts.VIP ?? 0} delta="Maiores compradores" deltaTone="up" tone="amber" />
          <RmKpiCard icon="clock" label="Em risco" value={data?.counts.AT_RISK ?? 0} delta="Precisam de reativação" deltaTone={(data?.counts.AT_RISK ?? 0) > 0 ? 'down' : 'flat'} tone="rose" />
        </>}
      </div>

      <div className="mb-4 flex flex-wrap gap-2" role="tablist" aria-label="RM Experiência">
        {tabs.map(item => <button key={item.key} type="button" role="tab" aria-selected={tab === item.key} onClick={() => setTab(item.key)} className={`min-h-10 rounded-full border px-4 text-xs font-bold transition ${tab === item.key ? 'border-amber-400 bg-amber-400 text-neutral-950' : 'border-amber-400/20 bg-black/40 text-amber-100/75 hover:border-amber-400/50'}`}>{item.label}</button>)}
      </div>

      {tab === 'loyalty' && <div className="rounded-2xl bg-white p-4 text-slate-900"><LoyaltyPanel /></div>}
      {tab === 'campaigns' && <div className="rounded-2xl bg-white p-4 text-slate-900"><CampaignsPanel /></div>}
      {tab === 'prediction' && <CustomerPredictionPanel />}
      {tab === 'segments' && <>
        {data?.truncated && <div className="mb-4 rounded-xl border border-amber-400/30 bg-amber-400/5 px-4 py-3 text-xs text-amber-100/75">Há mais de 5.000 clientes; apenas parte foi analisada.</div>}
        {loading && !data && <div className={rmPanel}><RmSkeleton rows={6} /></div>}
        {data && <>
          <div className="mb-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
            {(Object.keys(labels) as Segment[]).map(key => <button key={key} type="button" aria-pressed={segment === key} onClick={() => setSegment(segment === key ? '' : key)} className={`rounded-2xl border p-4 text-left transition ${segment === key ? 'border-amber-400 bg-amber-400/15' : 'border-amber-400/15 bg-black/40 hover:border-amber-400/45'}`}>
              <p className="text-xs font-bold uppercase tracking-wide text-amber-100/65">{labels[key]}</p>
              <p className="mt-1 text-2xl font-black tabular-nums text-white">{data.counts[key] ?? 0}</p>
              <p className="mt-1 text-[11px] leading-tight text-amber-100/45">{data.rules[key]}</p>
            </button>)}
          </div>

          <RmSectionCard
            title={`Clientes (${rows.length})`}
            icon="users"
            action={<div className="flex flex-wrap items-center gap-2">
              <input aria-label="Buscar por nome ou telefone" placeholder="Buscar por nome ou telefone" value={query} onChange={event => setQuery(event.target.value)} className="min-h-10 w-52 rounded-lg border border-amber-400/20 bg-black/50 px-3 text-xs text-amber-50 placeholder:text-amber-100/35 focus:border-amber-400 focus:outline-none" />
              <button type="button" className={rmPrimaryButton} disabled={consented.length === 0} title="Exporta somente quem autorizou receber comunicações" onClick={() => exportCsv('clientes-marketing.csv', ['Nome', 'Telefone', 'E-mail', 'Segmento', 'Pedidos', 'Total gasto', 'Pontos'], consented.map(item => [item.name, item.phone, item.email ?? '', labels[item.segment], item.orders, item.spent, item.loyaltyPoints]))}>Exportar autorizados ({consented.length})</button>
            </div>}
          >
            {rows.length === 0 ? <RmEmptyState title="Nenhum cliente neste filtro" hint="Clientes são cadastrados no PDV, no delivery e pelo WhatsApp." action={segment || query ? <button type="button" className={rmGhostButton} onClick={() => { setSegment(''); setQuery(''); }}>Limpar filtros</button> : undefined} /> : <div className="overflow-x-auto">
              <table className="w-full min-w-[720px] text-left text-sm">
                <thead className="text-[11px] uppercase tracking-wide text-amber-100/45"><tr><th className="px-3 py-2">Cliente</th><th className="px-3 py-2">Segmento</th><th className="px-3 py-2 text-right">Pedidos</th><th className="px-3 py-2 text-right">Total gasto</th><th className="px-3 py-2 text-right">Ticket médio</th><th className="px-3 py-2">Última compra</th><th className="px-3 py-2 text-right">Pontos</th><th className="px-3 py-2">Contato</th></tr></thead>
                <tbody>{rows.slice(0, 300).map(item => <tr key={item.id} className="border-t border-amber-400/10 hover:bg-amber-400/5">
                  <td className="px-3 py-2.5"><strong className="text-white">{item.name}</strong><div className="text-xs text-amber-100/45">{item.phone}</div></td>
                  <td className="px-3 py-2.5"><span className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase ${segmentTone[item.segment]}`}>{labels[item.segment]}</span></td>
                  <td className="px-3 py-2.5 text-right tabular-nums text-amber-100/75">{item.orders}</td>
                  <td className="px-3 py-2.5 text-right font-semibold tabular-nums text-amber-100">{formatMoney(item.spent)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums text-amber-100/75">{item.averageTicket === null ? '—' : formatMoney(item.averageTicket)}</td>
                  <td className="px-3 py-2.5 text-xs text-amber-100/65">{item.lastOrderAt ? formatDateTime(item.lastOrderAt) : 'Nunca'}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums text-amber-200">{item.loyaltyPoints}</td>
                  <td className="px-3 py-2.5">{item.marketingConsent ? <a href={whatsapp(item.phone)} target="_blank" rel="noreferrer" className="text-sm font-semibold text-amber-300 hover:underline">WhatsApp</a> : <span className="text-xs text-amber-100/40" title="O cliente não autorizou comunicações de marketing">Sem autorização</span>}</td>
                </tr>)}</tbody>
              </table>
              {rows.length > 300 && <p className="mt-2 text-xs text-amber-100/45">Mostrando 300 de {rows.length}; use os filtros ou a exportação.</p>}
            </div>}
          </RmSectionCard>
          <div className="mt-3 flex flex-wrap gap-2">
            <a href="/coupons" className={rmGhostButton}>Cupons</a>
            <a href="/promotions" className={rmGhostButton}>Promoções</a>
            <a href="/customers" className={rmGhostButton}>Cadastro de clientes</a>
          </div>
        </>}
      </>}
    </div>
  </AppShell>;
}
