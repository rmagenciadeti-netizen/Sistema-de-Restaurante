'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { api, errorMessage, formatDateTime, formatMoney } from '../../lib/api';
import { AppShell, buttonClass } from '../../components/app-shell';
import { EmptyState, PanelSkeleton, StatCard } from '../../components/ui';

type ManagerPayload = {
  generatedAt: string;
  unitId: string | null;
  kpis: { revenueToday: number; ordersToday: number; averageTicket: number | null; estimatedProfit: number; cancelledToday: number; activeOrders: number; lateOrders: number; deliveriesInProgress: number; delayedDeliveries: number; lowStockCount: number; unreadNotifications: number };
  month: { revenue: number; expenses: number; result: number };
  operations: { byStatus: { OPEN: number; PREPARING: number; READY: number }; cashOpen: { id: string; unitName: string | null; openedAt: string; openingAmount: number }[] };
  topProducts: { productId: string; name: string; quantity: number; revenue: number }[];
  team: { userId: string | null; name: string; orders: number; revenue: number }[];
  alerts: { code: string; severity: 'danger' | 'warning' | 'info'; title: string; detail: string; href: string }[];
};
const alertsTone: Record<'danger' | 'warning' | 'info', string> = {
  danger: 'border-red-500/40 bg-red-500/10 text-red-200',
  warning: 'border-amber-500/40 bg-amber-500/10 text-amber-100',
  info: 'border-sky-500/40 bg-sky-500/10 text-sky-100',
};
const shortcuts = [
  { href: '/monitor', label: 'Pedidos em tempo real', icon: '🧾' },
  { href: '/pdv', label: 'PDV', icon: '🛒' },
  { href: '/cash', label: 'Caixas', icon: '💵' },
  { href: '/delivery', label: 'Entregas', icon: '🛵' },
  { href: '/inventory', label: 'Estoque', icon: '📦' },
  { href: '/financial', label: 'Financeiro', icon: '📊' },
  { href: '/command-center', label: 'RM Central', icon: '🛰️' },
  { href: '/alerts', label: 'Alertas', icon: '🚨' },
];

export default function MobileManagerPage() {
  const [data, setData] = useState<ManagerPayload | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [online, setOnline] = useState(true);

  const load = useCallback(async () => {
    try { setData(await api<{ data: ManagerPayload }>('/mobile/manager').then(result => result.data)); setError(''); }
    catch (cause) { setError(errorMessage(cause, 'Não foi possível carregar o painel gerencial.')); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => {
    void load();
    const timer = setInterval(() => { if (document.visibilityState === 'visible') void load(); }, 30_000);
    const onOnline = () => setOnline(true); const onOffline = () => setOnline(false);
    window.addEventListener('online', onOnline); window.addEventListener('offline', onOffline);
    setOnline(navigator.onLine);
    return () => { clearInterval(timer); window.removeEventListener('online', onOnline); window.removeEventListener('offline', onOffline); };
  }, [load]);

  return (
    <AppShell title="RM Mobile Gerencial">
      <div className="mx-auto max-w-xl space-y-4 pb-16">
        <header className="rounded-2xl border border-amber-400/30 bg-gradient-to-br from-stone-950 via-stone-900 to-amber-950 p-4 text-amber-50 shadow-lg">
          <p className="text-xs font-bold uppercase tracking-widest text-amber-300">RM Restaurant · Mobile Gerencial</p>
          <h1 className="mt-1 text-2xl font-black">Visão do gestor</h1>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-amber-100/80">
            <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 ${online ? 'bg-emerald-500/20 text-emerald-200' : 'bg-red-500/20 text-red-200'}`}>{online ? 'Online' : 'Offline'}</span>
            <span>{data ? `Atualizado em ${formatDateTime(data.generatedAt)}` : 'Carregando…'}</span>
            <button type="button" onClick={() => void load()} className="ml-auto rounded-lg border border-amber-400/40 px-3 py-1 font-semibold text-amber-200">Atualizar</button>
          </div>
        </header>

        {error && <div className="rounded-xl border border-red-400/40 bg-red-500/10 p-3 text-sm text-red-200">{error}</div>}
        {loading && !data && <PanelSkeleton lines={6} />}

        {data && (
          <>
            <section aria-label="Indicadores de hoje" className="grid grid-cols-2 gap-3">
              <StatCard label="Faturamento hoje" value={formatMoney(data.kpis.revenueToday)} icon="💰" />
              <StatCard label="Pedidos concluídos" value={data.kpis.ordersToday} icon="🧾" />
              <StatCard label="Ticket médio" value={data.kpis.averageTicket === null ? '—' : formatMoney(data.kpis.averageTicket)} icon="📈" />
              <StatCard label="Lucro estimado" value={formatMoney(data.kpis.estimatedProfit)} icon="🪙" />
              <StatCard label="Pedidos em andamento" value={data.kpis.activeOrders} hint={`${data.kpis.lateOrders} em atraso`} icon="⏱️" />
              <StatCard label="Entregas em rota" value={data.kpis.deliveriesInProgress} hint={`${data.kpis.delayedDeliveries} atrasadas`} icon="🛵" />
            </section>

            <section aria-label="Resultado do mês" className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
              <h2 className="mb-2 text-sm font-bold uppercase tracking-wide text-amber-300">Mês</h2>
              <div className="grid grid-cols-3 gap-2 text-center">
                <div><p className="text-xs text-slate-400">Vendas</p><p className="font-bold">{formatMoney(data.month.revenue)}</p></div>
                <div><p className="text-xs text-slate-400">Despesas</p><p className="font-bold">{formatMoney(data.month.expenses)}</p></div>
                <div><p className="text-xs text-slate-400">Resultado</p><p className="font-bold text-amber-200">{formatMoney(data.month.result)}</p></div>
              </div>
            </section>

            <section aria-label="Alertas inteligentes" className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
              <h2 className="mb-2 text-sm font-bold uppercase tracking-wide text-amber-300">Alertas inteligentes</h2>
              {data.alerts.length === 0 ? <p className="text-sm text-slate-400">Nenhum alerta no momento.</p> : (
                <ul className="space-y-2">{data.alerts.map(alert => (
                  <li key={alert.code} className={`rounded-xl border p-3 text-sm ${alertsTone[alert.severity]}`}>
                    <Link href={alert.href} className="block"><p className="font-semibold">{alert.title}</p><p className="text-xs opacity-80">{alert.detail}</p></Link>
                  </li>
                ))}</ul>
              )}
            </section>

            <section aria-label="Operação em tempo real" className="grid grid-cols-2 gap-3">
              <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
                <h2 className="mb-2 text-xs font-bold uppercase tracking-wide text-amber-300">Cozinha / salão</h2>
                <ul className="space-y-1 text-sm"><li>Abertos: <b>{data.operations.byStatus.OPEN}</b></li><li>Em preparo: <b>{data.operations.byStatus.PREPARING}</b></li><li>Prontos: <b>{data.operations.byStatus.READY}</b></li><li>Cancelados hoje: <b>{data.kpis.cancelledToday}</b></li></ul>
              </div>
              <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
                <h2 className="mb-2 text-xs font-bold uppercase tracking-wide text-amber-300">Caixas abertos</h2>
                {data.operations.cashOpen.length === 0 ? <p className="text-sm text-slate-400">Nenhum caixa aberto.</p> : (
                  <ul className="space-y-1 text-sm">{data.operations.cashOpen.map(session => <li key={session.id}>{session.unitName ?? 'Caixa'} · {formatMoney(session.openingAmount)} · desde {formatDateTime(session.openedAt)}</li>)}</ul>
                )}
              </div>
            </section>

            <section aria-label="Produtos mais vendidos" className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
              <h2 className="mb-2 text-sm font-bold uppercase tracking-wide text-amber-300">Top produtos hoje</h2>
              {data.topProducts.length === 0 ? <EmptyState icon="🍽️" title="Sem vendas concluídas hoje" /> : (
                <ol className="space-y-2 text-sm">{data.topProducts.map((item, index) => (
                  <li key={item.productId} className="flex items-center justify-between gap-2"><span>{index + 1}. {item.name}</span><span className="text-slate-300">{item.quantity} un · {formatMoney(item.revenue)}</span></li>
                ))}</ol>
              )}
            </section>

            <section aria-label="Desempenho da equipe" className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
              <h2 className="mb-2 text-sm font-bold uppercase tracking-wide text-amber-300">Equipe hoje</h2>
              {data.team.length === 0 ? <p className="text-sm text-slate-400">Sem pedidos concluídos com operador identificado.</p> : (
                <ul className="space-y-2 text-sm">{data.team.map(row => <li key={row.userId ?? row.name} className="flex items-center justify-between gap-2"><span>{row.name}</span><span className="text-slate-300">{row.orders} pedidos · {formatMoney(row.revenue)}</span></li>)}</ul>
              )}
            </section>

            <section aria-label="Gestão remota" className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
              <h2 className="mb-2 text-sm font-bold uppercase tracking-wide text-amber-300">Gestão remota</h2>
              <div className="grid grid-cols-2 gap-2">{shortcuts.map(item => (
                <Link key={item.href} href={item.href} className="flex min-h-11 items-center gap-2 rounded-xl border border-white/10 bg-black/20 px-3 py-2 text-sm text-slate-200"><span>{item.icon}</span>{item.label}</Link>
              ))}</div>
              <p className="mt-3 text-xs text-slate-400">Notificações não lidas: {data.kpis.unreadNotifications} · Estoque baixo: {data.kpis.lowStockCount} itens.</p>
            </section>
          </>
        )}
      </div>
    </AppShell>
  );
}
