'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from '../../components/nav-link';
import { AppShell } from '../../components/app-shell';
import { api, errorMessage, formatMoney } from '../../lib/api';
import { rmGhostButton, rmPanel, rmPanelInset } from '../../components/rm-central';
import { RmBarChart, RmDonut, RmEmptyState, RmInlineError, RmKpiCard, RmLineChart, RmQuickActions, RmRobotHero, RmSectionCard, RmSkeleton } from '../../components/rm-ui';

type Overview = {
  cards?: {
    salesToday?: { value: number; orders?: number };
    salesMonth?: { value: number };
    ordersPeriod?: { count: number; change?: number | null };
    openOrders?: number;
    customers?: { total: number; new: number; active: number };
    averageTicket?: { value: number };
    receivables?: { open: number };
    payables?: { open: number };
  };
  salesTrend?: { day: string; total: number }[];
  channels?: { channel: string; label: string; orders: number; total: number }[];
};
type ReportOverview = {
  totals?: { total: string | number; discount?: string | number; deliveryFee?: string | number };
  paymentsByMethod?: { method: string; total?: number | string; _sum?: { amount?: number | string }; _count?: number }[];
  bestSellers?: { name: string; quantity: number; revenue?: number | string; sales?: number | string }[];
};
type Intelligence = {
  month?: { revenue: number; cogs: number; grossProfit: number; expensesPaid: number; operatingResult: number };
  topProducts?: { name: string; quantity: number; revenue: number }[];
  sales?: { byChannel?: { channel: string; total: number }[] };
};

const CHANNEL_COLORS: Record<string, string> = { POS: '#f5b942', TABLE: '#38bdf8', DELIVERY: '#34d399', TAKEAWAY: '#a78bfa', WHATSAPP: '#fb7185' };
const CHANNEL_LABEL: Record<string, string> = { POS: 'PDV', TABLE: 'Mesa / QR', DELIVERY: 'Delivery', TAKEAWAY: 'Retirada', WHATSAPP: 'WhatsApp' };

export default function BiPage() {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [report, setReport] = useState<ReportOverview | null>(null);
  const [intel, setIntel] = useState<Intelligence | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true); setError('');
    const [ov, rep, it] = await Promise.allSettled([
      api<Overview>('/command-center/overview'),
      api<ReportOverview>('/reports/overview'),
      api<Intelligence>('/intelligence/summary'),
    ]);
    if (ov.status === 'fulfilled') setOverview(ov.value); else setError(errorMessage(ov.reason, 'Não foi possível carregar os indicadores do BI.'));
    if (rep.status === 'fulfilled') setReport(rep.value);
    if (it.status === 'fulfilled') setIntel(it.value);
    setLoading(false);
  }, []);

  useEffect(() => { void load(); }, [load]);

  const cards = overview?.cards;
  const trend = overview?.salesTrend ?? [];
  const channels = overview?.channels ?? [];
  const bestSellers = report?.bestSellers ?? [];
  const month = intel?.month;

  const trendLabels = trend.map(item => new Date(item.day + 'T12:00:00').toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }));
  const trendValues = trend.map(item => Number(item.total ?? 0));
  const donut = channels.filter(item => Number(item.total) > 0).map(item => ({ label: item.label, value: Number(item.total), color: CHANNEL_COLORS[item.channel] ?? '#f5b942' }));
  const barCats = bestSellers.slice(0, 7).map(item => item.name.length > 14 ? item.name.slice(0, 13) + '…' : item.name);
  const barValues = bestSellers.slice(0, 7).map(item => Number(item.sales ?? item.revenue ?? 0));
  const methodRows = report?.paymentsByMethod ?? [];
  const methodAmount = (item: { total?: number | string; _sum?: { amount?: number | string } }) => Number(item._sum?.amount ?? item.total ?? 0);
  const methodTotal = methodRows.reduce((sum, item) => sum + methodAmount(item), 0);
  const methodLabel: Record<string, string> = { PIX: 'PIX', CASH: 'Dinheiro', CREDIT_CARD: 'Cartão de crédito', DEBIT_CARD: 'Cartão de débito', VOUCHER: 'Vale-refeição', OTHER: 'Outros' };

  return <AppShell title="RM BI">
    <div className="min-h-screen bg-[#0b0a08] p-4 text-amber-50 lg:p-6" style={{ backgroundImage: 'radial-gradient(1200px 500px at 15% -10%, rgba(217,164,65,0.14), transparent 60%), radial-gradient(900px 400px at 90% 0%, rgba(217,164,65,0.07), transparent 55%)' }}>
      <header className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-amber-300/80">Business Intelligence do seu restaurante</p>
          <h1 className="mt-1 text-2xl font-black tracking-tight text-white sm:text-3xl"><span className="text-amber-300">RM</span> BI</h1>
          <p className="mt-1 max-w-xl text-sm text-amber-100/60">Indicadores consolidados de vendas, canais, produtos e resultado financeiro — com os dados reais da sua operação.</p>
        </div>
        <button type="button" onClick={() => void load()} className={rmGhostButton} disabled={loading}><span aria-hidden="true">↻</span> {loading ? 'Atualizando…' : 'Atualizar'}</button>
      </header>

      {error && <div className="mb-4"><RmInlineError message={error} onRetry={() => void load()} /></div>}

      <div className="grid gap-4 lg:grid-cols-4">
        <div className="lg:row-span-2">
          <RmRobotHero
            variant="analyst"
            title="RM BI"
            subtitle="Decisões guiadas por dados reais."
            points={['Faturamento e ticket médio em tempo real', 'Distribuição de vendas por canal', 'Produtos mais vendidos e receita', 'Resultado operacional do mês']}
            cta={{ href: '/reports', label: 'Abrir relatórios detalhados' }}
          />
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:col-span-3 lg:grid-cols-4">
          {loading && !overview ? [0, 1, 2, 3].map(i => <div key={i} className={rmPanel}><RmSkeleton rows={2} /></div>) : <>
            <RmKpiCard icon="moneybag" label="Vendas hoje" value={formatMoney(cards?.salesToday?.value ?? 0)} delta={`${cards?.salesToday?.orders ?? 0} pedidos`} deltaTone="up" spark={trendValues} />
            <RmKpiCard icon="chart" label="Vendas no mês" value={formatMoney(cards?.salesMonth?.value ?? 0)} delta="Acumulado do mês" deltaTone="flat" tone="sky" />
            <RmKpiCard icon="cart" label="Ticket médio" value={formatMoney(cards?.averageTicket?.value ?? 0)} delta={`${cards?.ordersPeriod?.count ?? 0} pedidos no período`} deltaTone="up" tone="emerald" />
            <RmKpiCard icon="users" label="Clientes ativos" value={cards?.customers?.active ?? 0} delta={`${cards?.customers?.new ?? 0} novos`} deltaTone="up" tone="violet" />
          </>}
        </div>

        <div className="lg:col-span-2">
          <RmSectionCard title="Evolução das vendas (7 dias)" icon="chart" action={<span className="text-[11px] text-amber-100/50">Valores reais</span>}>
            {loading && !overview ? <RmSkeleton rows={4} /> : trend.length === 0 ? <RmEmptyState title="Sem vendas no período" hint="Os pedidos concluídos aparecem aqui conforme forem registrados." /> : <RmLineChart labels={trendLabels} series={[{ name: 'Vendas (R$)', values: trendValues, color: '#f5b942' }]} height={210} />}
          </RmSectionCard>
        </div>

        <div className="lg:col-span-1">
          <RmSectionCard title="Vendas por canal" icon="target">
            {loading && !overview ? <RmSkeleton rows={4} /> : donut.length === 0 ? <RmEmptyState title="Sem canais com vendas" hint="Registre pedidos no PDV, mesa, delivery ou WhatsApp." /> : <>
              <div className="flex justify-center"><RmDonut segments={donut} centerValue={formatMoney(cards?.salesMonth?.value ?? 0)} centerLabel="no mês" /></div>
              <ul className="mt-3 space-y-1.5">{donut.map(item => <li key={item.label} className="flex items-center justify-between text-xs text-amber-50/85"><span className="flex items-center gap-2"><span aria-hidden="true" className="h-2.5 w-2.5 rounded-full" style={{ background: item.color }} />{item.label}</span><span className="font-bold tabular-nums">{formatMoney(item.value)}</span></li>)}</ul>
            </>}
          </RmSectionCard>
        </div>

        <div className="lg:col-span-2">
          <RmSectionCard title="Produtos com maior receita" icon="cutlery">
            {loading && !overview ? <RmSkeleton rows={4} /> : bestSellers.length === 0 ? <RmEmptyState title="Nenhum produto vendido no período" hint="Conclua pedidos para alimentar o ranking de produtos." /> : <RmBarChart categories={barCats} series={[{ name: 'Receita (R$)', values: barValues, color: '#f5b942' }]} height={210} />}
          </RmSectionCard>
        </div>

        <div className="lg:col-span-1 space-y-4">
          <RmSectionCard title="Formas de pagamento" icon="moneybag">
            {methodRows.length === 0 ? <p className="text-xs text-amber-100/50">Sem pagamentos registrados no período.</p> : <ul className="space-y-2">{methodRows.map(row => <li key={row.method} className={rmPanelInset + ' p-2.5'}>
              <div className="flex items-center justify-between text-xs"><span className="font-bold text-white">{methodLabel[row.method] ?? row.method}{row._count ? ` · ${row._count}` : ''}</span><span className="font-bold tabular-nums text-amber-200">{formatMoney(methodAmount(row))}</span></div>
              <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-amber-500/15"><span className="block h-full rounded-full bg-amber-400" style={{ width: `${methodTotal > 0 ? (methodAmount(row) / methodTotal) * 100 : 0}%` }} /></div>
            </li>)}</ul>}
          </RmSectionCard>
          <RmQuickActions
            title="Atalhos do BI"
            actions={[
              { href: '/reports', icon: 'document', label: 'Relatórios', hint: 'Vendas e custos' },
              { href: '/intelligence', icon: 'lightning', label: 'Inteligência', hint: 'Análises e IA' },
              { href: '/financial', icon: 'moneybag', label: 'Financeiro', hint: 'Fluxo de caixa' },
              { href: '/profit', icon: 'chart', label: 'Lucro', hint: 'Margem e CMV' },
            ]}
          />
        </div>

        <div className="lg:col-span-4">
          <RmSectionCard title="Resultado operacional do mês" icon="moneybag">
            {month ? <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
              {[
                ['Receita', month.revenue, 'text-white'],
                ['CMV', month.cogs, 'text-amber-200'],
                ['Lucro bruto', month.grossProfit, 'text-emerald-300'],
                ['Despesas pagas', month.expensesPaid, 'text-rose-300'],
                ['Resultado operacional', month.operatingResult, month.operatingResult >= 0 ? 'text-emerald-300' : 'text-rose-300'],
              ].map(([label, value, cls]) => <div key={label as string} className={`${rmPanelInset} p-3`}>
                <p className="text-[11px] font-semibold text-amber-100/55">{label}</p>
                <p className={`mt-1 text-lg font-black tabular-nums ${cls}`}>{formatMoney(Number(value ?? 0))}</p>
              </div>)}
            </div> : loading ? <RmSkeleton rows={2} /> : <p className="text-xs text-amber-100/50">Resultado indisponível para o seu perfil.</p>}
          </RmSectionCard>
        </div>
      </div>

      <p className="mt-4 text-center text-[11px] text-amber-100/35">Consolidado a partir de /command-center/overview, /reports/overview e /intelligence/summary · <Link href="/reports" className="text-amber-300 hover:underline">Ver relatórios completos</Link></p>
    </div>
  </AppShell>;
}
