'use client';

import { useMemo, useRef, useState } from 'react';
import { formatMoney } from '../../../lib/api';
import { buildDemoAlerts, buildDemoAudit, buildDemoOverview, buildDemoRmOverview, buildDemoServices } from '../../../lib/command-center-demo';
import { AppShell } from '../../../components/app-shell';
import {
  AlertItem, CATEGORY_LABEL, gold, linkMore, panel, panelTitle, PERIODS, SalesChart, SafeLink, sectionHeading,
  SERVICE_STYLE, StatCard,
} from '../../../components/command-center/kit';

// PLAYGROUND do RM Central de Comando (master scope §6): o MESMO kit visual da Central real renderizado com o
// conjunto de dados FICTÍCIO e determinístico de lib/command-center-demo.ts. Garantias do ambiente:
// 1. Nenhuma chamada de API e nenhuma gravação — tudo nasce e morre na memória do navegador.
// 2. Nenhuma ação externa: navegação e ações são interceptadas (aviso visível), nada é enviado ou disparado.
// 3. Identificação explícita: faixa fixa "AMBIENTE DE DEMONSTRAÇÃO" e valores marcados como (demonstração).
// 4. Isolamento: nenhum indicador do playground mistura-se com dados reais — não há fonte real nesta página.
// 5. O resumo executivo da RM Intelligence fica desativado aqui: ele lê dados reais do restaurante.

type PeriodKey = (typeof PERIODS)[number]['key'];

const WIDTHS = [
  { label: 'Celular · 390px', value: 390 },
  { label: 'Tablet · 768px', value: 768 },
  { label: 'Notebook · 1280px', value: 1280 },
  { label: 'Largura total', value: null },
] as const;

export default function CommandCenterPlaygroundPage() {
  const [period, setPeriod] = useState<PeriodKey>('7d');
  const [width, setWidth] = useState<number | null>(null);
  const [showAllAlerts, setShowAllAlerts] = useState(false);
  const [blocked, setBlocked] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const block = () => {
    setBlocked('Ação desativada no playground — ambiente de demonstração: nada é executado, enviado ou gravado.');
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setBlocked(null), 3200);
  };

  const days = PERIODS.find(item => item.key === period)?.days ?? 7;
  // Dataset demonstrativo em memória: reconstruído por período (o gráfico muda de janela) sem tocar em nada real.
  const overview = useMemo(() => buildDemoOverview(days), [days]);
  const alertsData = useMemo(() => buildDemoAlerts(), []);
  const services = useMemo(() => buildDemoServices(), []);
  const rmOverview = useMemo(() => buildDemoRmOverview(), []);
  const audit = useMemo(() => buildDemoAudit(), []);

  const cards = overview.cards;
  const alerts = alertsData.alerts;
  const visibleAlerts = showAllAlerts ? alerts : alerts.slice(0, 4);
  const criticalCount = alerts.filter(alert => alert.severity === 'CRITICAL').length;
  const database = services.services.find(service => service.key === 'database');

  return <AppShell title="RM Central de Comando · Playground">
    <div className="min-h-screen bg-[#0b0a08] p-4 text-amber-50 lg:p-8" style={{ backgroundImage: 'radial-gradient(1200px 500px at 20% -10%, rgba(217,164,65,0.12), transparent 60%), radial-gradient(900px 400px at 90% 0%, rgba(217,164,65,0.07), transparent 55%)' }}>
      {/* Identificação explícita do ambiente de demonstração (§6) — sempre visível no topo da página */}
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-400/50 bg-amber-400/15 px-4 py-3" role="status">
        <p className="text-xs font-black uppercase tracking-wider text-amber-200">🧪 Playground · AMBIENTE DE DEMONSTRAÇÃO — todos os dados desta tela são FICTÍCIOS e ficam apenas nesta página</p>
        <p className="text-[10px] font-bold text-amber-100/70">Nada é gravado, enviado ou executado: sem API, sem banco, sem mensagens, sem pedidos, sem pagamentos.</p>
      </div>

      <header className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-b from-amber-300 to-amber-600 text-2xl shadow-lg shadow-amber-500/20" aria-hidden="true">🖥️</div>
          <div>
            <h1 className="text-2xl font-black tracking-tight text-white lg:text-3xl">RM Central <span className={`${gold} italic`}>de Comando</span> <span className="text-base text-amber-300/80">· Playground</span></h1>
            <p className="text-sm text-amber-100/60">Experimente a Central com dados de demonstração — a Central real continua em /command-center.</p>
          </div>
        </div>
        <span className="rounded-xl border border-amber-500/25 bg-black/40 px-3 py-2 text-center text-[10px] font-bold uppercase tracking-wider text-amber-100/60">
          <span className="mr-1 inline-block h-1.5 w-1.5 rounded-full bg-amber-400/60" aria-hidden="true"></span>
          Ambiente de demonstração · dados fictícios
        </span>
      </header>

      {blocked && <div className="mb-4 rounded-xl border border-amber-400/40 bg-amber-400/10 p-3 text-xs font-bold text-amber-200" role="alert">{blocked}</div>}

      <nav className="mb-4 flex flex-wrap items-center gap-2" aria-label="Período dos indicadores">
        {PERIODS.map(item => <button key={item.key} type="button" onClick={() => setPeriod(item.key)}
          className={`rounded-lg px-3 py-1.5 text-xs font-black uppercase tracking-wider transition-colors ${period === item.key ? 'bg-gradient-to-b from-amber-400 to-amber-500 text-black' : 'border border-amber-500/25 bg-black/40 text-amber-200 hover:bg-amber-500/10'}`}>
          {item.label}
        </button>)}
        {criticalCount > 0 && <span className="rounded-lg border border-red-400/40 bg-red-400/10 px-3 py-1.5 text-xs font-black text-red-300">⚠ {criticalCount} alerta(s) crítico(s) fictício(s)</span>}
      </nav>

      <nav className="mb-5 flex flex-wrap items-center gap-2" aria-label="Largura de pré-visualização">
        <span className="text-[10px] font-bold uppercase tracking-wider text-amber-100/40">Pré-visualizar resolução:</span>
        {WIDTHS.map(item => <button key={item.label} type="button" onClick={() => setWidth(item.value)}
          className={`rounded-lg px-3 py-1.5 text-[10px] font-black uppercase tracking-wider transition-colors ${width === item.value ? 'bg-amber-400 text-black' : 'border border-amber-500/25 bg-black/40 text-amber-200 hover:bg-amber-500/10'}`}>
          {item.label}
        </button>)}
      </nav>

      <div className="mx-auto transition-all" style={width ? { maxWidth: width } : undefined}>
        <div className={sectionHeading}>
          <span className="text-lg" aria-hidden="true">🧭</span>
          <h2 className="text-sm font-black uppercase tracking-wider text-amber-400">Visão geral operacional (fictícia)</h2>
          <span className="ml-auto text-[10px] uppercase tracking-wider text-amber-100/40">Período: {PERIODS.find(item => item.key === period)?.label}</span>
        </div>
        <section aria-label="Indicadores de demonstração" className="mb-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard demo onBlocked={block} icon="cart" title="Vendas Hoje" value={formatMoney(cards.salesToday?.value ?? 0)} hint={`${cards.salesToday?.orders ?? 0} pedido(s) hoje`} href="/history" />
          <StatCard demo onBlocked={block} icon="cutlery" title={`Pedidos (${days === 1 ? 'hoje' : `${days} dias`})`} value={String(cards.ordersPeriod?.count ?? 0)} change={cards.ordersPeriod?.change ?? null} hint={`${cards.openOrders ?? 0} em andamento`} href="/monitor" />
          <StatCard demo onBlocked={block} icon="users" title="Clientes Ativos" value={String(cards.customers?.active ?? 0)} hint={`${cards.customers?.new ?? 0} novo(s) no período · ${cards.customers?.total ?? 0} cadastrados`} href="/customers" />
          <StatCard demo onBlocked={block} icon="moneybag" title="Lucro Estimado (período)" value={formatMoney(cards.estimatedProfit?.value ?? 0)} hint="Recebido − pago no período" href="/financial" />
          <StatCard demo onBlocked={block} icon="chart" title="Vendas do Mês" value={formatMoney(cards.salesMonth?.value ?? 0)} href="/reports" />
          <StatCard demo onBlocked={block} icon="target" title="Ticket Médio (período)" value={formatMoney(cards.averageTicket?.value ?? 0)} href="/reports?r=profit-margin" />
          <StatCard demo onBlocked={block} icon="bank" title="Saldo Bancário Consolidado" value={formatMoney(cards.banking?.consolidated ?? 0)} hint={`${cards.banking?.accounts.length ?? 0} conta(s) · ${cards.banking?.unreconciled ?? 0} sem conciliação`} href="/banking" />
          <StatCard demo onBlocked={block} icon="box" title="Estoque Baixo" value={`${cards.stock?.low.count ?? 0} produto(s)`} hint={`${cards.stock?.out.count ?? 0} zerado(s) de ${cards.stock?.controlled ?? 0} controlados`} href="/inventory" />
        </section>

        <div className={sectionHeading}>
          <span className="text-lg" aria-hidden="true">🔥</span>
          <h2 className="text-sm font-black uppercase tracking-wider text-amber-400">Operação agora (fictícia)</h2>
        </div>
        <section aria-label="Operação de demonstração" className="mb-5 grid gap-4 lg:grid-cols-3">
          <div className={`${panel} lg:col-span-2 p-4`}>
            <div className="mb-3 flex items-center justify-between gap-3">
              <h2 className={panelTitle}>📊 Vendas dos Últimos {days === 1 ? 'Dia' : `${days} Dias`}</h2>
              <SafeLink href="/reports" label="Ver Detalhes" demo onBlocked={block} />
            </div>
            <SalesChart points={overview.salesTrend} />
            <p className="mt-2 text-[10px] text-amber-100/40">
              Canais no período (fictícios): {(overview.channels ?? []).map(channel => `${channel.label} ${formatMoney(channel.total)} (${channel.orders})`).join(' · ')}.
            </p>
          </div>

          <div className={`${panel} flex flex-col p-4`}>
            <div className="mb-3 flex items-center justify-between gap-3">
              <h2 className={panelTitle}>🍽️ Mesas e Comandas</h2>
              <span className="flex gap-2">
                <SafeLink href="/tables" label="Mesas" className="text-[10px] font-black uppercase tracking-wider text-amber-200 hover:underline" demo onBlocked={block} />
                <SafeLink href="/comandas" label="Comandas" className="text-[10px] font-black uppercase tracking-wider text-amber-200 hover:underline" demo onBlocked={block} />
              </span>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div className="rounded-xl bg-black/40 p-3 text-center"><p className="text-[10px] font-bold uppercase tracking-wider text-amber-100/50">Ativas</p><p className="text-xl font-black text-white">{cards.tables?.active ?? 0}</p></div>
              <div className="rounded-xl bg-black/40 p-3 text-center"><p className="text-[10px] font-bold uppercase tracking-wider text-amber-100/50">Ocupadas</p><p className="text-xl font-black text-amber-300">{cards.tables?.occupied ?? 0}</p></div>
              <div className="rounded-xl bg-black/40 p-3 text-center"><p className="text-[10px] font-bold uppercase tracking-wider text-amber-100/50">Livres</p><p className="text-xl font-black text-emerald-300">{cards.tables?.available ?? 0}</p></div>
            </div>
            <p className="mt-3 text-[10px] text-amber-100/40">Números fictícios do salão para validar o layout em qualquer resolução.</p>
          </div>

          <div className={`${panel} p-4 lg:col-span-3`}>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
              <h2 className={panelTitle}>🚴 Pedidos e Delivery (fictícios)</h2>
              <span className="flex flex-wrap gap-3">
                <SafeLink href="/monitor" label="Monitor de pedidos" className="text-[10px] font-black uppercase tracking-wider text-amber-200 hover:underline" demo onBlocked={block} />
                <SafeLink href="/delivery" label="Delivery" className="text-[10px] font-black uppercase tracking-wider text-amber-200 hover:underline" demo onBlocked={block} />
                <SafeLink href="/integrations" label="Integrações" className="text-[10px] font-black uppercase tracking-wider text-amber-200 hover:underline" demo onBlocked={block} />
              </span>
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="rounded-xl bg-black/40 p-3">
                <p className="text-[10px] font-bold uppercase tracking-wider text-amber-100/50">Em andamento agora</p>
                <p className="text-2xl font-black text-amber-300">{cards.openOrders ?? 0}</p>
                <p className="text-[10px] text-amber-100/40">pedido(s) fictício(s) ainda não concluídos</p>
              </div>
              <div className="rounded-xl bg-black/40 p-3">
                <p className="text-[10px] font-bold uppercase tracking-wider text-amber-100/50">Marketplaces (canais externos)</p>
                <p className="mt-1 text-2xl font-black text-white">{rmOverview.ordersTotal}</p>
                <p className="text-[10px] text-amber-100/40">pedido(s) fictício(s) de fontes externas no período</p>
              </div>
              <div className="rounded-xl bg-black/40 p-3">
                <p className="text-[10px] font-bold uppercase tracking-wider text-amber-100/50">Última sincronização (fictícia)</p>
                <p className="mt-1 text-sm font-black text-white">{rmOverview.lastSync?.at ? new Date(rmOverview.lastSync.at).toLocaleTimeString('pt-BR') : '—'}</p>
                <p className="text-[10px] text-amber-100/40">{rmOverview.lastSync?.provider} · {rmOverview.lastSync?.status}</p>
              </div>
            </div>
          </div>
        </section>

        <div className={sectionHeading}>
          <span className="text-lg" aria-hidden="true">🔔</span>
          <h2 className="text-sm font-black uppercase tracking-wider text-amber-400">Alertas prioritários (fictícios)</h2>
        </div>
        <section aria-label="Alertas de demonstração" className={`${panel} mb-5 p-4`}>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <p className="text-[11px] text-amber-100/50">Alertas fictícios para validar prioridade, impacto, ação recomendada e o atalho — aqui o atalho é interceptado (nada navega nem executa).</p>
            {alerts.length > 4 && <button type="button" onClick={() => setShowAllAlerts(value => !value)} className={linkMore}>{showAllAlerts ? 'Ver menos' : `Ver Todas (${alerts.length})`}</button>}
          </div>
          <ul className="space-y-2">{visibleAlerts.map(alert => <AlertItem key={alert.key} alert={alert} demo onBlocked={block} />)}</ul>
        </section>

        <div className={sectionHeading}>
          <span className="text-lg" aria-hidden="true">🏛️</span>
          <h2 className="text-sm font-black uppercase tracking-wider text-amber-400">Financeiro, fiscal e pendências (fictícios)</h2>
        </div>
        <section aria-label="Financeiro de demonstração" className="mb-5 grid gap-4 lg:grid-cols-3">
          <div className={`${panel} p-4`}>
            <div className="mb-3 flex items-center justify-between gap-3">
              <h2 className={panelTitle}>🏦 RM Conexão Bancária</h2>
              <SafeLink href="/banking" label="Ver Detalhes" demo onBlocked={block} />
            </div>
            <ul className="space-y-1.5">
              {(cards.banking?.accounts ?? []).map(account => <li key={account.id} className="flex items-center justify-between gap-2 rounded-xl border border-amber-500/10 bg-black/40 px-3 py-2">
                <span className="min-w-0">
                  <span className="block truncate text-xs font-black text-white">{account.name}</span>
                  <span className="block text-[10px] text-amber-100/40">{account.bank} · fictícia</span>
                </span>
                <span className="text-xs font-black text-emerald-300">{formatMoney(account.balance)}</span>
              </li>)}
            </ul>
            <p className="mt-3 text-[10px] text-amber-100/40">Saldo fictício — no módulo real o valor vem dos lançamentos pagos, nunca daqui.</p>
          </div>

          <div className={`${panel} p-4`}>
            <div className="mb-3 flex items-center justify-between gap-3">
              <h2 className={panelTitle}>🧾 Situação Fiscal (fictícia)</h2>
              <SafeLink href="/fiscal" label="Ver Detalhes" demo onBlocked={block} />
            </div>
            <p className="mb-3 rounded-xl border border-amber-400/30 bg-amber-400/10 p-3 text-sm font-black text-amber-300">⏳ 3 documento(s) aguardando autorização (fictício)</p>
            <ul className="space-y-1 text-xs text-amber-100/60">
              <li>✓ {overview.fiscal?.authorized ?? 0} autorizado(s) nos últimos 30 dias</li>
              <li>⏳ {overview.fiscal?.pending ?? 0} pendente(s) / processando</li>
              <li>⚙️ Provedor: {overview.fiscal?.provider ?? 'não configurado'} · ambiente {overview.fiscal?.environment ?? '—'}</li>
            </ul>
          </div>

          <div className={`${panel} p-4`}>
            <div className="mb-3 flex items-center justify-between gap-3">
              <h2 className={panelTitle}>⏳ Central de Pendências (fictícia)</h2>
            </div>
            <ul className="space-y-1.5">
              {alertsData.pending.map(group => <li key={group.category} className="flex items-center justify-between gap-2 rounded-xl border border-amber-500/10 bg-black/40 px-3 py-2">
                <span className="text-xs font-black text-white">{CATEGORY_LABEL[group.category]}</span>
                <span className="flex items-center gap-2">
                  {group.critical > 0 && <span className="rounded-full bg-red-400/15 px-2 py-0.5 text-[10px] font-black text-red-300">{group.critical} crítico(s)</span>}
                  <span className="text-xs font-black text-amber-300">{group.total}</span>
                </span>
              </li>)}
            </ul>
            <p className="mt-3 text-[10px] text-amber-100/40">Pendências fictícias — na Central real cada item abre o módulo que resolve a causa.</p>
          </div>
        </section>

        <div className={sectionHeading}>
          <span className="text-lg" aria-hidden="true">📡</span>
          <h2 className="text-sm font-black uppercase tracking-wider text-amber-400">Sistema (fictício)</h2>
        </div>
        <section aria-label="Sistema de demonstração" className="mb-5 grid gap-4 lg:grid-cols-2">
          <div className={`${panel} p-4`}>
            <div className="mb-3 flex items-center justify-between gap-3">
              <h2 className={panelTitle}>📡 Monitoramento do Sistema (fictício)</h2>
            </div>
            <ul className="space-y-1.5">
              {services.services.map(service => {
                const style = SERVICE_STYLE[service.status];
                return <li key={service.key} className="flex items-start gap-2 rounded-xl border border-amber-500/10 bg-black/40 px-3 py-2">
                  <span className={`mt-1 h-2 w-2 shrink-0 rounded-full ${style.dot}`} aria-hidden="true"></span>
                  <span className="min-w-0">
                    <span className="block text-xs font-black text-white">{service.name}</span>
                    <span className={`block text-[10px] font-bold uppercase tracking-wider ${style.tone}`}>{style.label}</span>
                    <span className="block text-[10px] leading-snug text-amber-100/40">{service.detail}</span>
                  </span>
                </li>;
              })}
            </ul>
          </div>

          <div className={`${panel} p-4`}>
            <div className="mb-3 flex items-center justify-between gap-3">
              <h2 className={panelTitle}>📜 Histórico de Eventos (fictício)</h2>
            </div>
            <ul className="space-y-1.5">
              {audit.items.map(event => <li key={event.id} className="flex items-start justify-between gap-2 rounded-xl border border-amber-500/10 bg-black/40 px-3 py-2">
                <span className="min-w-0">
                  <span className="block truncate text-[11px] font-black text-white">{event.action} · {event.entityType}</span>
                  <span className="block text-[10px] text-amber-100/40">{event.actor?.name}</span>
                </span>
                <span className="shrink-0 text-[10px] text-amber-100/40">{new Date(event.createdAt).toLocaleString('pt-BR')}</span>
              </li>)}
            </ul>
          </div>
        </section>

        <div className={sectionHeading}>
          <span className="text-lg" aria-hidden="true">🧠</span>
          <h2 className="text-sm font-black uppercase tracking-wider text-amber-400">RM Intelligence (indisponível no playground)</h2>
        </div>
        <section aria-label="RM Intelligence no playground" className={`${panel} mb-5 p-4`}>
          <p className="text-[11px] leading-snug text-amber-100/60">O resumo executivo da RM Intelligence consulta os dados reais do restaurante pelo pipeline existente — por isso fica <b className="text-amber-200">desativado no playground</b>, para nunca misturar dados fictícios com uma análise real. Os especialistas continuam disponíveis na Central real (<a href="/command-center" className="font-bold text-amber-200 hover:underline">/command-center</a>) e nos módulos.</p>
        </section>
      </div>
    </div>
  </AppShell>;
}