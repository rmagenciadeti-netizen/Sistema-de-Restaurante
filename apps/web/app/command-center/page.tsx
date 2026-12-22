'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { api, errorMessage, formatMoney } from '../../lib/api';
import { useAutoLoad } from '../../lib/use-auto-load';
import { AppShell } from '../../components/app-shell';
import {
  AlertsResponse, AlertItem, AuditResponse, CATEGORY_LABEL, gold, linkMore, Locked,
  Overview, panel, panelTitle, PanelLink, PERIODS, RmConnectOverview, SafeLink, SalesChart, sectionHeading,
  SERVICE_STYLE, ServicesResponse, StatCard,
} from '../../components/command-center/kit';

// RM Central de Comando — the mega dashboard of the owner's reference image. Everything is real: the cards read the
// consolidation endpoint (orders, financial, banking, stock, fiscal), the alerts are derived from actual sources and
// every panel links to the module that owns the data. A section the user has no permission for shows as locked, and a
// module the license does not hold is blocked by the API itself — the Central never invents numbers.
// §6: the shared visual kit (components/command-center/kit) is also what the PLAYGROUND renders with fictitious data.

type PeriodKey = (typeof PERIODS)[number]['key'];
type SourceState = 'OK' | 'PERMISSION' | 'DEGRADED';

export default function CommandCenterPage() {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [alertsData, setAlertsData] = useState<AlertsResponse | null>(null);
  const [services, setServices] = useState<ServicesResponse | null>(null);
  const [rmOverview, setRmOverview] = useState<RmConnectOverview | null>(null);
  const [rmState, setRmState] = useState<SourceState>('OK');
  const [audit, setAudit] = useState<AuditResponse | null>(null);
  const [auditState, setAuditState] = useState<SourceState>('OK');
  const [period, setPeriod] = useState<PeriodKey>('7d');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [refreshedAt, setRefreshedAt] = useState<Date | null>(null);
  const [showAllAlerts, setShowAllAlerts] = useState(false);
  const [clock, setClock] = useState<string>('');
  const periodRef = useRef(period);
  useEffect(() => { periodRef.current = period; }, [period]);

  // Promise.allSettled on purpose: one endpoint failing (a degraded section, a hiccup) must never blank the whole
  // panel — each block gets its own state and the failures surface with readable, per-endpoint messages. §6 adds two
  // real sources (pedidos/delivery pelo overview do RM Connect e o histórico de eventos pela auditoria): cada uma
  // degrada sozinha e uma recusa 403 aparece como seção bloqueada, nunca como dado falso.
  const load = useCallback(async (days?: number) => {
    const windowDays = days ?? PERIODS.find(item => item.key === periodRef.current)?.days ?? 7;
    const [one, two, three, four, five] = await Promise.allSettled([
      api<Overview>(`/command-center/overview?days=${windowDays}`),
      api<AlertsResponse>('/command-center/alerts'),
      api<ServicesResponse>('/command-center/services'),
      api<RmConnectOverview>(`/rm-connect/overview?days=${windowDays}`),
      api<AuditResponse>('/audit?pageSize=8'),
    ]);
    const failures: Record<string, string> = {};
    if (one.status === 'fulfilled') setOverview(one.value); else failures['Indicadores'] = errorMessage(one.reason, 'Falha ao carregar os indicadores');
    if (two.status === 'fulfilled') setAlertsData(two.value); else failures['Alertas'] = errorMessage(two.reason, 'Falha ao carregar os alertas');
    if (three.status === 'fulfilled') setServices(three.value); else failures['Monitoramento'] = errorMessage(three.reason, 'Falha ao carregar o monitoramento');
    if (four.status === 'fulfilled') { setRmOverview(four.value); setRmState('OK'); }
    else { setRmOverview(null); setRmState((four.reason as { status?: number })?.status === 403 ? 'PERMISSION' : 'DEGRADED'); }
    if (five.status === 'fulfilled') { setAudit(five.value); setAuditState('OK'); }
    else { setAudit(null); setAuditState((five.reason as { status?: number })?.status === 403 ? 'PERMISSION' : 'DEGRADED'); }
    setErrors(failures);
    setRefreshedAt(new Date());
  }, []);

  useEffect(() => { void load(PERIODS.find(item => item.key === period)?.days ?? 7); }, [load, period]);
  // Smart polling: the panels refresh quietly every 60 s so "Sistema Online" and the clocks stay honest.
  useAutoLoad(load, 60_000);
  useEffect(() => { const tick = () => setClock(new Date().toLocaleString('pt-BR')); tick(); const timer = setInterval(tick, 30_000); return () => clearInterval(timer); }, []);

  const cards = overview?.cards;
  const alerts = alertsData?.alerts ?? [];
  const visibleAlerts = showAllAlerts ? alerts : alerts.slice(0, 4);
  const criticalCount = alerts.filter(alert => alert.severity === 'CRITICAL').length;
  const days = PERIODS.find(item => item.key === period)?.days ?? 7;
  // Degraded blocks reported by the API (a pending migration, a failed lookup): consolidated once, shown once.
  const seen = new Set<string>();
  const degraded = [...(overview?.degraded ?? []), ...(alertsData?.degraded ?? []), ...(services?.degraded ?? [])].filter(item => (seen.has(item.section) ? false : (seen.add(item.section), true)));
  const failedKeys = Object.keys(errors);
  // The "Sistema Online" pill is proved, not decorative: it follows the real database check of /services.
  const database = services?.services.find(service => service.key === 'database');
  const online: boolean | null = database ? database.status === 'ONLINE' : null;

  // RM Intelligence executive summary (§5.5): the EXISTING /ai/ask pipeline with the management specialist — the
  // answer reads only what the user's profile is allowed to see, and the generative model is optional (the backend
  // enforces the tenant's external-consent setting). Nothing here claims an action was executed.
  const [aiBusy, setAiBusy] = useState(false);
  const [aiText, setAiText] = useState<string | null>(null);
  const [aiGenerative, setAiGenerative] = useState(false);
  const askExecutive = async () => {
    setAiBusy(true); setAiText(null);
    try {
      const result = await api<{ answer: string; ai?: { text: string } | null }>('/ai/ask', {
        method: 'POST',
        body: JSON.stringify({
          question: 'Resumo executivo de agora: como estão vendas, caixa, estoque e integrações? O que precisa de atenção primeiro?',
          domain: 'management',
          useAi: aiGenerative,
          from: overview ? overview.window.from.slice(0, 10) : undefined,
          to: overview ? overview.window.through.slice(0, 10) : undefined,
        }),
      });
      setAiText([result.answer, result.ai?.text].filter(Boolean).join('\n'));
    } catch (error) { setAiText(errorMessage(error, 'A RM Intelligence não conseguiu responder agora.')); }
    finally { setAiBusy(false); }
  };

  return <AppShell title="RM Central de Comando">
    <div className="min-h-screen bg-[#0b0a08] p-4 text-amber-50 lg:p-8" style={{ backgroundImage: 'radial-gradient(1200px 500px at 20% -10%, rgba(217,164,65,0.12), transparent 60%), radial-gradient(900px 400px at 90% 0%, rgba(217,164,65,0.07), transparent 55%)' }}>
      <header className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-b from-amber-300 to-amber-600 text-2xl shadow-lg shadow-amber-500/20" aria-hidden="true">🖥️</div>
          <div>
            <h1 className="text-2xl font-black tracking-tight text-white lg:text-3xl">RM Central <span className={`${gold} italic`}>de Comando</span></h1>
            <p className="text-sm text-amber-100/60">Acompanhe sua operação em tempo real — tudo o que acontece no RM em um só lugar.</p>
          </div>
        </div>
        <div className="flex flex-col items-end gap-1">
          <SafeLink href="/command-center/playground" label="🧪 Playground de demonstração" className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-[10px] font-black uppercase tracking-wider text-amber-200 hover:bg-amber-500/20" />
          <span className={`rounded-xl border px-3 py-2 text-center text-[10px] font-bold uppercase tracking-wider ${online === false ? 'border-red-400/30 bg-red-400/10 text-red-300' : online === null ? 'border-amber-500/25 bg-black/40 text-amber-100/60' : 'border-emerald-400/30 bg-emerald-400/10 text-emerald-300'}`}>
            <span className={`mr-1 inline-block h-1.5 w-1.5 animate-pulse rounded-full ${online === false ? 'bg-red-400' : online === null ? 'bg-amber-400/60' : 'bg-emerald-400'}`} aria-hidden="true"></span>
            {online === false ? 'Instabilidade detectada' : online === null ? 'Verificando sistema…' : 'Sistema Online'} · {clock}
          </span>
          <button type="button" onClick={() => void load(days)} className="text-[10px] font-bold uppercase tracking-wider text-amber-100/50 hover:text-amber-300">
            ⟳ Atualizar {refreshedAt ? `· última atualização ${refreshedAt.toLocaleTimeString('pt-BR')}` : ''}
          </button>
        </div>
      </header>

      {failedKeys.length > 0 && <div className={`mb-4 rounded-xl border p-3 text-sm ${failedKeys.length >= 3 ? 'border-red-400/30 bg-red-400/10 text-red-200' : 'border-amber-400/30 bg-amber-400/10 text-amber-100'}`} role="alert">
        <p className="text-xs font-black uppercase tracking-wider">Falha ao carregar {failedKeys.length >= 3 ? 'a Central inteira' : 'parte da Central'}</p>
        <ul className="mt-1 space-y-0.5 text-[13px]">
          {failedKeys.map(key => <li key={key}><b>{key}:</b> {errors[key]}</li>)}
        </ul>
      </div>}

      {degraded.length > 0 && <div className="mb-4 rounded-xl border border-amber-400/30 bg-amber-400/10 p-3" role="status">
        <p className="text-xs font-black uppercase tracking-wider text-amber-300">Alguns blocos estão degradados (os demais continuam com dados reais)</p>
        <ul className="mt-1 space-y-1 text-[12px] leading-snug text-amber-100/80">
          {degraded.map(item => <li key={item.section}><b>{item.section}:</b> {item.message}</li>)}
        </ul>
      </div>}

      <nav className="mb-5 flex flex-wrap items-center gap-2" aria-label="Período dos indicadores">
        {PERIODS.map(item => <button key={item.key} type="button" onClick={() => setPeriod(item.key)}
          className={`rounded-lg px-3 py-1.5 text-xs font-black uppercase tracking-wider transition-colors ${period === item.key ? 'bg-gradient-to-b from-amber-400 to-amber-500 text-black' : 'border border-amber-500/25 bg-black/40 text-amber-200 hover:bg-amber-500/10'}`}>
          {item.label}
        </button>)}
        {criticalCount > 0 && <span className="ml-auto rounded-lg border border-red-400/40 bg-red-400/10 px-3 py-1.5 text-xs font-black text-red-300">⚠ {criticalCount} alerta(s) crítico(s)</span>}
      </nav>

      {!overview ? <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">{Array.from({ length: 8 }, (_, index) => <div key={index} className={`${panel} h-20 animate-pulse`} />)}</div> : <>
        <div className={sectionHeading}>
          <span className="text-lg" aria-hidden="true">🧭</span>
          <h2 className="text-sm font-black uppercase tracking-wider text-amber-400">Visão geral operacional</h2>
          <span className="ml-auto text-[10px] uppercase tracking-wider text-amber-100/40">Período: {PERIODS.find(item => item.key === period)?.label}</span>
        </div>
        <section aria-label="Indicadores" className="mb-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard icon="🛒" title="Vendas Hoje" value={cards?.salesToday ? formatMoney(cards.salesToday.value) : null} status={overview.sectionStatus.sales} permissionLabel="Financeiro/Operação" hint={cards?.salesToday ? `${cards.salesToday.orders} pedido(s) hoje` : undefined} href="/history" />
          <StatCard icon="🍽️" title={`Pedidos (${days === 1 ? 'hoje' : `${days} dias`})`} value={cards?.ordersPeriod ? String(cards.ordersPeriod.count) : null} status={overview.sectionStatus.orders} permissionLabel="Operação" change={cards?.ordersPeriod?.change ?? undefined} hint={cards?.ordersPeriod && cards.openOrders !== null ? `${cards.openOrders} em andamento` : undefined} href="/monitor" />
          <StatCard icon="👥" title="Clientes Ativos" value={cards?.customers ? String(cards.customers.active) : null} status={overview.sectionStatus.customers} permissionLabel="Operação" hint={cards?.customers ? `${cards.customers.new} novo(s) no período · ${cards.customers.total} cadastrados` : undefined} href="/customers" />
          <StatCard icon="💰" title="Lucro Estimado (período)" value={cards?.estimatedProfit ? formatMoney(cards.estimatedProfit.value) : null} status={overview.sectionStatus.finance} permissionLabel="Financeiro" hint={cards?.estimatedProfit ? 'Recebido − pago no período' : undefined} href="/financial" />
          <StatCard icon="📈" title="Vendas do Mês" value={cards?.salesMonth ? formatMoney(cards.salesMonth.value) : null} status={overview.sectionStatus.sales} permissionLabel="Operação" href="/reports" />
          <StatCard icon="🎯" title="Ticket Médio (período)" value={cards?.averageTicket ? formatMoney(cards.averageTicket.value) : null} status={overview.sectionStatus.sales} permissionLabel="Operação" href="/reports?r=profit-margin" />
          <StatCard icon="🏦" title="Saldo Bancário Consolidado" value={cards?.banking ? formatMoney(cards.banking.consolidated) : null} status={overview.sectionStatus.banking} permissionLabel="Financeiro (bancário)" hint={cards?.banking ? `${cards.banking.accounts.length} conta(s) · ${cards.banking.unreconciled} sem conciliação` : undefined} href="/banking" />
          <StatCard icon="📦" title="Estoque Baixo" value={cards?.stock ? `${cards.stock.low.count} produto(s)` : null} status={overview.sectionStatus.stock} permissionLabel="Estoque" hint={cards?.stock ? `${cards.stock.out.count} zerado(s) de ${cards.stock.controlled} controlados` : undefined} href="/inventory" />
        </section>

        <section className="mb-5 grid gap-4 lg:grid-cols-3">
          <div className={`${panel} lg:col-span-2 p-4`}>
            <div className="mb-3 flex items-center justify-between gap-3">
              <h2 className={panelTitle}>📊 Vendas dos Últimos 7 Dias</h2>
              <PanelLink href="/reports" label="Ver Detalhes" />
            </div>
            <SalesChart points={overview.salesTrend} degraded={overview.sectionStatus.sales === 'DEGRADED'} />
            <p className="mt-2 text-[10px] text-amber-100/40">
              Canais no período: {overview.channels ? (overview.channels.length > 0 ? overview.channels.map(channel => `${channel.label} ${formatMoney(channel.total)} (${channel.orders})`).join(' · ') : 'nenhuma venda concluída no período') : 'fonte de canais indisponível neste momento'}.
            </p>
          </div>

          <div className={`${panel} flex flex-col p-4`}>
            <div className="mb-3 flex items-center justify-between gap-3">
              <h2 className={panelTitle}>🍽️ Mesas e Comandas</h2>
              <span className="flex gap-2">
                <SafeLink href="/tables" label="Mesas" className="text-[10px] font-black uppercase tracking-wider text-amber-200 hover:underline" />
                <SafeLink href="/comandas" label="Comandas" className="text-[10px] font-black uppercase tracking-wider text-amber-200 hover:underline" />
              </span>
            </div>
            {cards?.tables ? <div className="grid grid-cols-3 gap-2">
              <div className="rounded-xl bg-black/40 p-3 text-center"><p className="text-[10px] font-bold uppercase tracking-wider text-amber-100/50">Ativas</p><p className="text-xl font-black text-white">{cards.tables.active}</p></div>
              <div className="rounded-xl bg-black/40 p-3 text-center"><p className="text-[10px] font-bold uppercase tracking-wider text-amber-100/50">Ocupadas</p><p className="text-xl font-black text-amber-300">{cards.tables.occupied}</p></div>
              <div className="rounded-xl bg-black/40 p-3 text-center"><p className="text-[10px] font-bold uppercase tracking-wider text-amber-100/50">Livres</p><p className="text-xl font-black text-emerald-300">{cards.tables.available}</p></div>
            </div> : <p className="rounded-xl border border-amber-400/30 bg-amber-400/10 p-3 text-xs font-bold text-amber-200">⚠️ Fonte de mesas indisponível neste momento — os demais blocos continuam com dados reais.</p>}
            <p className="mt-3 text-[10px] text-amber-100/40">O mapa do salão e as comandas abertas ficam nos módulos Mesas e Comandas.</p>
          </div>
        </section>

        <section aria-label="Pedidos e delivery" className={`${panel} mb-5 p-4`}>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <h2 className={panelTitle}>🚴 Pedidos e Delivery</h2>
            <span className="flex flex-wrap gap-3">
              <SafeLink href="/monitor" label="Monitor de pedidos" className="text-[10px] font-black uppercase tracking-wider text-amber-200 hover:underline" />
              <SafeLink href="/delivery" label="Delivery" className="text-[10px] font-black uppercase tracking-wider text-amber-200 hover:underline" />
              <SafeLink href="/integrations" label="Integrações" className="text-[10px] font-black uppercase tracking-wider text-amber-200 hover:underline" />
            </span>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-xl bg-black/40 p-3">
              <p className="text-[10px] font-bold uppercase tracking-wider text-amber-100/50">Em andamento agora</p>
              <p className={`text-2xl font-black ${cards?.openOrders ? 'text-amber-300' : 'text-white'}`}>{cards?.openOrders ?? '—'}</p>
              <p className="text-[10px] text-amber-100/40">{cards?.openOrders ? 'pedido(s) ainda não concluídos' : 'nenhum pedido em andamento'}</p>
            </div>
            <div className="rounded-xl bg-black/40 p-3">
              <p className="text-[10px] font-bold uppercase tracking-wider text-amber-100/50">Canais no período</p>
              {(() => {
                const channels = overview.channels;
                if (!channels) return <p className="mt-1 text-[11px] text-amber-100/40">fonte de canais indisponível neste momento</p>;
                if (channels.length === 0) return <p className="mt-1 text-[11px] text-amber-100/40">nenhuma venda concluída no período</p>;
                const maxOrders = Math.max(...channels.map(item => item.orders), 1);
                return <ul className="mt-1 space-y-1">{channels.slice(0, 4).map(channel => <li key={channel.channel}>
                  <div className="flex items-center justify-between gap-2 text-[11px]"><span className="truncate text-amber-100/70">{channel.label}</span><span className="font-bold text-white">{channel.orders} · {formatMoney(channel.total)}</span></div>
                  <div className="mt-0.5 h-1.5 rounded-full bg-white/10" role="img" aria-label={`${channel.label}: ${channel.orders} pedido(s), ${formatMoney(channel.total)}`}><div className="h-1.5 rounded-full bg-amber-400/80" style={{ width: `${Math.max(4, Math.round((channel.orders / maxOrders) * 100))}%` }} /></div>
                </li>)}</ul>;
              })()}
            </div>
            <div className="rounded-xl bg-black/40 p-3">
              <p className="text-[10px] font-bold uppercase tracking-wider text-amber-100/50">Marketplaces (canais externos)</p>
              {rmState === 'OK' && rmOverview ? <>
                <p className="mt-1 text-2xl font-black text-white">{rmOverview.ordersTotal}</p>
                <p className="text-[10px] text-amber-100/40">pedido(s) de fontes externas no período{rmOverview.lastSync?.at ? ` · última sincronização ${new Date(rmOverview.lastSync.at).toLocaleTimeString('pt-BR')}` : ''}</p>
                {rmOverview.ordersBySource.length > 0 && <ul className="mt-1 space-y-0.5">{rmOverview.ordersBySource.slice(0, 3).map(row => <li key={row.source} className="flex items-center justify-between gap-2 text-[11px]"><span className="truncate text-amber-100/70">{row.source}</span><span className="font-bold text-white">{row.orders}</span></li>)}</ul>}
                {rmOverview.webhook.failed7d > 0 && <p className="mt-1 text-[10px] font-bold text-red-300">{rmOverview.webhook.failed7d} webhook(s) com erro em 7 dias</p>}
              </> : rmState === 'PERMISSION'
                ? <p className="mt-1 text-[11px] text-amber-100/40">🔒 Requer permissão do módulo Integrações.</p>
                : <p className="mt-1 text-[11px] text-amber-100/40">⚠️ Fonte de marketplaces indisponível neste momento.</p>}
            </div>
          </div>
        </section>

        <div className={sectionHeading}>
          <span className="text-lg" aria-hidden="true">🔔</span>
          <h2 className="text-sm font-black uppercase tracking-wider text-amber-400">Alertas prioritários</h2>
        </div>
        <section aria-label="Alertas prioritários" className={`${panel} mb-5 p-4`}>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <p className="text-[11px] text-amber-100/50">Derivados de dados reais do sistema — cada alerta mostra o que foi identificado, o impacto provável, a ação recomendada e o atalho para o módulo que resolve.</p>
            {alerts.length > 4 && <button type="button" onClick={() => setShowAllAlerts(value => !value)} className={linkMore}>{showAllAlerts ? 'Ver menos' : `Ver Todas (${alerts.length})`}</button>}
          </div>
          {alerts.length === 0 ? <div className="flex items-center justify-center rounded-xl border border-emerald-400/30 bg-emerald-400/10 p-4 text-center">
            <p className="text-sm font-black text-emerald-300">✓ Nenhum alerta aberto</p>
          </div> : <ul className="space-y-2">{visibleAlerts.map(alert => <AlertItem key={alert.key} alert={alert} />)}</ul>}
        </section>

        <section aria-label="Integrações, bancos e fiscal" className="mb-5 grid gap-4 lg:grid-cols-3">
          <div className={`${panel} p-4`}>
            <div className="mb-3 flex items-center justify-between gap-3">
              <h2 className={panelTitle}>🔗 Integrações</h2>
              <PanelLink href="/integrations" label="Ver Todas" />
            </div>
            <div className="flex flex-wrap gap-2">
              {(services?.services ?? []).filter(service => ['ifood', 'marketplaces', 'whatsapp'].includes(service.key)).map(service => {
                const style = SERVICE_STYLE[service.status];
                return <a key={service.key} href={service.href} className="flex items-center gap-2 rounded-xl border border-amber-500/15 bg-black/40 px-3 py-2 hover:bg-amber-500/5">
                  <span className={`h-2 w-2 rounded-full ${style.dot}`} aria-hidden="true"></span>
                  <span>
                    <span className="block text-xs font-black text-white">{service.name}</span>
                    <span className={`block text-[10px] font-bold uppercase tracking-wider ${style.tone}`}>{style.label}</span>
                  </span>
                </a>;
              })}
            </div>
            <p className="mt-3 text-[10px] text-amber-100/40">Marketplaces e Estoque monitorados a cada ciclo do worker — status provado, nunca presumido.</p>
          </div>

          <div className={`${panel} p-4`}>
            <div className="mb-3 flex items-center justify-between gap-3">
              <h2 className={panelTitle}>🏛️ Conexões Bancárias</h2>
              <PanelLink href="/banking" label="Ver Detalhes" />
            </div>
            {cards?.banking ? cards.banking.accounts.length === 0
              ? <p className="rounded-xl border border-sky-400/30 bg-sky-400/10 p-3 text-xs text-sky-200">Nenhuma conta cadastrada — cadastre no RM Conexão Bancária para acompanhar saldos reais.</p>
              : <ul className="space-y-1.5">
                {cards.banking.accounts.slice(0, 4).map(account => <li key={account.id} className="flex items-center justify-between gap-2 rounded-xl border border-amber-500/10 bg-black/40 px-3 py-2">
                  <span className="min-w-0">
                    <span className="block truncate text-xs font-black text-white">{account.name}</span>
                    <span className="block text-[10px] text-amber-100/40">{account.bank}{account.active ? '' : ' · desativada'}</span>
                  </span>
                  <span className="text-right">
                    <span className="block text-xs font-black text-emerald-300">{formatMoney(account.balance)}</span>
                    <span className="block text-[9px] uppercase tracking-wider text-amber-100/40">{account.active ? 'Saldo real' : 'Inativa'}</span>
                  </span>
                </li>)}
              </ul>
            : overview.sectionStatus.banking === 'DEGRADED'
              ? <p className="rounded-xl border border-amber-400/30 bg-amber-400/10 p-3 text-xs font-bold text-amber-200">⚠️ Fonte bancária indisponível neste momento — veja o diagnóstico abaixo.</p>
              : <Locked label="Financeiro (bancário)" />}
            <p className="mt-3 text-[10px] text-amber-100/40">Conciliação automática depende de credenciamento externo (Open Finance); hoje a conciliação é feita por extrato importado.</p>
          </div>

          <div className={`${panel} p-4`}>
            <div className="mb-3 flex items-center justify-between gap-3">
              <h2 className={panelTitle}>🧾 Situação Fiscal</h2>
              <PanelLink href="/fiscal" label="Ver Detalhes" />
            </div>
            {overview.fiscal ? <div>
              {overview.fiscal.rejected === 0 && overview.fiscal.pending === 0
                ? <p className="mb-3 rounded-xl border border-emerald-400/30 bg-emerald-400/10 p-3 text-sm font-black text-emerald-300">✓ Tudo em dia!</p>
                : <p className={`mb-3 rounded-xl border p-3 text-sm font-black ${overview.fiscal.rejected > 0 ? 'border-red-400/30 bg-red-400/10 text-red-300' : 'border-amber-400/30 bg-amber-400/10 text-amber-300'}`}>
                  {overview.fiscal.rejected > 0 ? `⚠ ${overview.fiscal.rejected} documento(s) rejeitado(s)` : '⏳ Documentos aguardando autorização'}
                </p>}
              <ul className="space-y-1 text-xs text-amber-100/60">
                <li>✓ {overview.fiscal.authorized} autorizado(s) nos últimos 30 dias</li>
                <li>⏳ {overview.fiscal.pending} pendente(s) / processando</li>
                <li>🧯 {overview.fiscal.contingency} em contingência</li>
                <li>⚙️ Provedor: {overview.fiscal.provider ?? 'não configurado'} · ambiente {overview.fiscal.environment.toLowerCase()}</li>
              </ul>
            </div> : overview.sectionStatus.fiscal === 'DEGRADED'
              ? <p className="rounded-xl border border-amber-400/30 bg-amber-400/10 p-3 text-xs font-bold text-amber-200">⚠️ Fonte fiscal indisponível neste momento — veja o diagnóstico abaixo.</p>
              : <Locked label="Fiscal" />}
          </div>
        </section>

        <section aria-label="Monitoramento, pendências e inteligência" className="mb-5 grid gap-4 lg:grid-cols-3">
          <div className={`${panel} p-4`}>
            <div className="mb-3 flex items-center justify-between gap-3">
              <h2 className={panelTitle}>📡 Monitoramento do Sistema</h2>
              <PanelLink href="/integrations" label="Diagnóstico" />
            </div>
            <ul className="space-y-1.5">
              {(services?.services ?? []).map(service => {
                const style = SERVICE_STYLE[service.status];
                return <li key={service.key} className="flex items-start gap-2 rounded-xl border border-amber-500/10 bg-black/40 px-3 py-2">
                  <span className={`mt-1 h-2 w-2 shrink-0 rounded-full ${style.dot}`} aria-hidden="true"></span>
                  <span className="min-w-0">
                    <a href={service.href} className="block text-xs font-black text-white hover:text-amber-300">{service.name}</a>
                    <span className={`block text-[10px] font-bold uppercase tracking-wider ${style.tone}`}>{style.label}</span>
                    <span className="block text-[10px] leading-snug text-amber-100/40">{service.detail}</span>
                  </span>
                </li>;
              })}
              {!services && <li className="p-2 text-xs text-amber-100/40">Carregando monitoramento…</li>}
            </ul>
          </div>

          <div className={`${panel} p-4`}>
            <div className="mb-3 flex items-center justify-between gap-3">
              <h2 className={panelTitle}>⏳ Central de Pendências</h2>
              <PanelLink href="/financial" label="Financeiro" />
            </div>
            {alertsData && alertsData.blocked.length > 0 && <p className="mb-2 text-[10px] text-amber-100/40">Fontes sem permissão para o seu perfil: {alertsData.blocked.join(', ').toLowerCase()}.</p>}
            {alertsData && alertsData.pending.length === 0
              ? <p className="rounded-xl border border-emerald-400/30 bg-emerald-400/10 p-3 text-xs font-black text-emerald-300">✓ Nenhuma pendência aberta nas fontes monitoradas.</p>
              : <ul className="space-y-1.5">
                {(alertsData?.pending ?? []).map(group => <li key={group.category} className="flex items-center justify-between gap-2 rounded-xl border border-amber-500/10 bg-black/40 px-3 py-2">
                  <span className="text-xs font-black text-white">{CATEGORY_LABEL[group.category]}</span>
                  <span className="flex items-center gap-2">
                    {group.critical > 0 && <span className="rounded-full bg-red-400/15 px-2 py-0.5 text-[10px] font-black text-red-300">{group.critical} crítico(s)</span>}
                    <span className="text-xs font-black text-amber-300">{group.total}</span>
                  </span>
                </li>)}
              </ul>}
            <p className="mt-3 text-[10px] text-amber-100/40">Cada alerta abre o módulo que resolve a pendência — resolvida a causa, o alerta sai da lista.</p>
          </div>

          <div className={`${panel} p-4`}>
            <div className="mb-3 flex items-center justify-between gap-3">
              <h2 className={panelTitle}>📜 Histórico de Eventos</h2>
              <PanelLink href="/audit" label="Auditoria" />
            </div>
            {auditState === 'OK' && audit ? (audit.items.length === 0
              ? <p className="rounded-xl border border-emerald-400/30 bg-emerald-400/10 p-3 text-xs font-black text-emerald-300">✓ Nenhum evento registrado ainda.</p>
              : <ul className="space-y-1.5">
                {audit.items.map(event => <li key={event.id} className="flex items-start justify-between gap-2 rounded-xl border border-amber-500/10 bg-black/40 px-3 py-2">
                  <span className="min-w-0">
                    <span className="block truncate text-[11px] font-black text-white">{event.action}{event.entityType ? ` · ${event.entityType}` : ''}</span>
                    <span className="block text-[10px] text-amber-100/40">{event.actor?.name ?? 'Sistema'}</span>
                  </span>
                  <span className="shrink-0 text-[10px] text-amber-100/40">{new Date(event.createdAt).toLocaleString('pt-BR')}</span>
                </li>)}
              </ul>)
              : auditState === 'PERMISSION'
                ? <Locked label="Auditoria (administração)" />
                : <p className="rounded-xl border border-amber-400/30 bg-amber-400/10 p-3 text-xs font-bold text-amber-200">⚠️ Fonte de auditoria indisponível neste momento — os demais blocos continuam com dados reais.</p>}
            <p className="mt-3 text-[10px] text-amber-100/40">Últimas ações registradas na trilha de auditoria do restaurante (quem fez, o que fez e quando).</p>
          </div>
        </section>

        <div className={sectionHeading}>
          <span className="text-lg" aria-hidden="true">🧠</span>
          <h2 className="text-sm font-black uppercase tracking-wider text-amber-400">RM Intelligence · recomendações</h2>
        </div>
        <section aria-label="RM Intelligence" className={`${panel} mb-5 p-4`}>
          <div className="mb-3 flex items-center justify-between gap-3">
            <p className="text-[11px] text-amber-100/50">Os especialistas analisam os dados reais do sistema, respeitam a permissão de cada perfil e apontam prioridade, impacto e ação — nunca executam nada sem decisão humana.</p>
            <PanelLink href="/ai" label="Abrir Central" />
          </div>
          <ul className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
            {overview.ai.map(domain => <li key={domain.key}>
              {domain.mayOpen
                ? <a href={domain.href} className="flex items-center gap-2 rounded-xl border border-amber-500/10 bg-black/40 px-2.5 py-2 hover:bg-amber-500/5" title={domain.description}>
                  <span aria-hidden="true">{domain.icon}</span>
                  <span className="truncate text-[11px] font-bold text-amber-50/90">{domain.name.replace('RM Inteligência ', '')}</span>
                </a>
                : <span className="flex items-center gap-2 rounded-xl border border-white/5 bg-black/20 px-2.5 py-2 opacity-60" title="Sem permissão para este especialista">
                  <span aria-hidden="true">🔒</span>
                  <span className="truncate text-[11px] font-bold text-amber-100/40">{domain.name.replace('RM Inteligência ', '')}</span>
                </span>}
            </li>)}
          </ul>
          <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-white/5 pt-2">
            <button type="button" onClick={() => void askExecutive()} disabled={aiBusy} className={linkMore}>{aiBusy ? 'Analisando…' : '🧠 Resumo executivo agora'}</button>
            <label className="flex items-center gap-1.5 text-[10px] text-amber-100/60"><input type="checkbox" checked={aiGenerative} onChange={event => setAiGenerative(event.target.checked)} className="h-3 w-3 accent-amber-500" />usar IA generativa</label>
          </div>
          {aiText && <div className="mt-2 whitespace-pre-line rounded-xl border border-amber-500/25 bg-black/50 p-2.5 text-[11px] leading-snug text-amber-100/90" role="status">{aiText}</div>}
        </section>
      </>}

      <footer className="pb-2 text-center text-[10px] text-amber-100/30">Som restaurantes sempre no controle! · RM Central de Comando consolida os módulos oficiais — nenhum dado é inventado nesta tela.</footer>
    </div>
  </AppShell>;
}
