'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { api, errorMessage, formatMoney } from '../../lib/api';
import { useAutoLoad } from '../../lib/use-auto-load';
import { AppShell } from '../../components/app-shell';

// RM Central de Comando — the mega dashboard of the owner's reference image. Everything is real: the cards read the
// consolidation endpoint (orders, financial, banking, stock, fiscal), the alerts are derived from actual sources and
// every panel links to the module that owns the data. A section the user has no permission for shows as locked, and a
// module the license does not hold is blocked by the API itself — the Central never invents numbers.

type TrendPoint = { day: string; total: number };
type Channel = { channel: string; label: string; orders: number; total: number };
type BankAccountCard = { id: string; name: string; bank: string; active: boolean; balance: number };
type AiDomain = { key: string; name: string; icon: string; description: string; href: string; mayOpen: boolean };
type Overview = {
  generatedAt: string;
  window: { days: number; from: string; through: string };
  // Health per source: OK = real data; PERMISSION = the profile cannot see it; DEGRADED = the lookup failed and the
  // value is NOT shown (never a fake zero for a failed source).
  sectionStatus: Record<string, 'OK' | 'PERMISSION' | 'DEGRADED'>;
  cards: {
    salesToday: { value: number; orders: number } | null;
    salesMonth: { value: number } | null;
    salesPeriod: { value: number; change: number | null } | null;
    ordersPeriod: { count: number; change: number | null } | null;
    openOrders: number | null;
    customers: { total: number; new: number; active: number } | null;
    averageTicket: { value: number } | null;
    estimatedProfit: { value: number } | null;
    receivables: { open: number; overdue: { count: number; value: number }; dueSoon: { count: number; value: number } } | null;
    payables: { open: number } | null;
    banking: { accounts: BankAccountCard[]; consolidated: number; unreconciled: number } | null;
    stock: { controlled: number; low: { count: number; items: { name: string; stock: number; minimum: number }[] }; out: { count: number } } | null;
    tables: { active: number; occupied: number; available: number } | null;
  };
  salesTrend: TrendPoint[] | null;
  channels: Channel[] | null;
  fiscal: { authorized: number; pending: number; rejected: number; contingency: number; environment: string; provider: string | null } | null;
  ai: AiDomain[];
  degraded: DegradedSection[];
};
type Severity = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW' | 'INFO';
type Category = 'OPERATION' | 'FINANCE' | 'BANKING' | 'FISCAL' | 'STOCK' | 'INTEGRATION' | 'MONITORING' | 'SECURITY';
type Alert = { key: string; severity: Severity; category: Category; origin: string; title: string; description: string; impact: string; recommendation: string; href: string; actionLabel: string; createdAt: string | null };
type DegradedSection = { section: string; message: string };
type AlertsResponse = { alerts: Alert[]; blocked: string[]; pending: { category: Category; total: number; critical: number }[]; degraded: DegradedSection[]; generatedAt: string };
type Service = { key: string; name: string; status: 'ONLINE' | 'DEGRADED' | 'OFFLINE' | 'AWAITING_SETUP'; detail: string; href: string };
type ServicesResponse = { services: Service[]; degraded: DegradedSection[]; generatedAt: string };

const CATEGORY_LABEL: Record<Category, string> = { OPERATION: 'Operacionais', FINANCE: 'Financeiras', BANKING: 'Bancárias', FISCAL: 'Fiscais', STOCK: 'Estoque', INTEGRATION: 'Integrações', MONITORING: 'Monitoramento', SECURITY: 'Segurança' };
const SEVERITY_STYLE: Record<Severity, { icon: string; ring: string; text: string }> = {
  CRITICAL: { icon: '🔴', ring: 'border-red-400/40 bg-red-400/10', text: 'text-red-300' },
  HIGH: { icon: '🟠', ring: 'border-orange-400/40 bg-orange-400/10', text: 'text-orange-300' },
  MEDIUM: { icon: '🟡', ring: 'border-amber-400/40 bg-amber-400/10', text: 'text-amber-300' },
  LOW: { icon: '🔵', ring: 'border-sky-400/40 bg-sky-400/10', text: 'text-sky-300' },
  INFO: { icon: '🟢', ring: 'border-emerald-400/40 bg-emerald-400/10', text: 'text-emerald-300' },
};
const SERVICE_STYLE: Record<Service['status'], { dot: string; label: string; tone: string }> = {
  ONLINE: { dot: 'bg-emerald-400', label: 'Online', tone: 'text-emerald-300' },
  DEGRADED: { dot: 'bg-amber-400', label: 'Degradado', tone: 'text-amber-300' },
  OFFLINE: { dot: 'bg-red-400', label: 'Offline', tone: 'text-red-300' },
  AWAITING_SETUP: { dot: 'bg-sky-400', label: 'Aguardando configuração', tone: 'text-sky-300' },
};

const gold = 'text-amber-400';
const panel = 'rounded-2xl border border-amber-500/15 bg-[#12100c]/90 shadow-lg shadow-black/40';
const panelTitle = 'flex items-center gap-2 text-sm font-black uppercase tracking-wider text-amber-400';
const linkMore = 'inline-flex items-center gap-1 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-[10px] font-black uppercase tracking-wider text-amber-200 hover:bg-amber-500/20';

// Small link wrapper that keeps every action of the panels a real navigation to the module that owns the data.
function PanelLink({ href, label }: { href: string; label: string }) {
  return <a className={linkMore} href={href}>{label} →</a>;
}

function Locked({ label }: { label: string }) {
  return <div className="rounded-2xl border border-dashed border-amber-500/20 bg-black/30 p-5 text-center">
    <p className="text-sm font-bold text-amber-100/70">🔒 Seção bloqueada para o seu perfil</p>
    <p className="mt-1 text-xs text-amber-100/40">Solicite ao administrador a permissão do módulo {label} para ver estes dados na Central.</p>
  </div>;
}

// Sales chart of the reference image: golden line + soft area, day grid and a hover tooltip with the day's total.
// Pure SVG — one more dependency would buy nothing here. `degraded` says the source failed: the panel states it
// instead of pretending there were no sales.
function SalesChart({ points, degraded = false }: { points: TrendPoint[] | null; degraded?: boolean }) {
  const [hover, setHover] = useState<number | null>(null);
  if (degraded) return <p className="p-6 text-center text-xs font-bold text-amber-300">⚠️ Fonte de vendas indisponível neste momento — os demais blocos continuam com dados reais.</p>;
  if (!points || points.length === 0) return <p className="p-6 text-center text-xs text-amber-100/40">Sem vendas registradas no período.</p>;
  const width = 640; const height = 200; const padX = 34; const padY = 24;
  const max = Math.max(...points.map(point => point.total), 1);
  const stepX = points.length > 1 ? (width - padX * 2) / (points.length - 1) : 0;
  const yOf = (value: number) => height - padY - (value / max) * (height - padY * 2);
  const xOf = (index: number) => padX + index * stepX;
  const line = points.map((point, index) => `${index === 0 ? 'M' : 'L'} ${xOf(index).toFixed(1)} ${yOf(point.total).toFixed(1)}`).join(' ');
  const area = `${line} L ${xOf(points.length - 1).toFixed(1)} ${height - padY} L ${padX} ${height - padY} Z`;
  const label = (day: string) => {
    const date = new Date(`${day}T12:00:00Z`);
    return `${date.toLocaleDateString('pt-BR', { weekday: 'short' }).replace('.', '')} ${date.getUTCDate().toString().padStart(2, '0')}`;
  };
  const gridValues = [0, max / 2, max];
  const active = hover ?? points.length - 1;

  return <div className="relative">
    <svg viewBox={`0 0 ${width} ${height}`} className="h-52 w-full" role="img" aria-label="Vendas dos últimos 7 dias"
      onMouseLeave={() => setHover(null)}>
      <defs>
        <linearGradient id="cc-area" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#f59e0b" stopOpacity="0.35" />
          <stop offset="100%" stopColor="#f59e0b" stopOpacity="0.02" />
        </linearGradient>
      </defs>
      {gridValues.map(value => <g key={value}>
        <line x1={padX} x2={width - padX} y1={yOf(value)} y2={yOf(value)} stroke="rgba(255,255,255,0.07)" strokeDasharray="3 5" />
        <text x={padX - 6} y={yOf(value) + 3} textAnchor="end" fontSize="9" fill="rgba(255,255,255,0.35)">{value >= 1000 ? `${Math.round(value / 1000)}k` : Math.round(value)}</text>
      </g>)}
      <path d={area} fill="url(#cc-area)" />
      <path d={line} fill="none" stroke="#f5b942" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
      {points.map((point, index) => <g key={point.day}>
        <text x={xOf(index)} y={height - 6} textAnchor="middle" fontSize="9" fill="rgba(255,255,255,0.4)">{label(point.day)}</text>
        <circle cx={xOf(index)} cy={yOf(point.total)} r={index === active ? 4.5 : 3} fill="#0b0a08" stroke="#f5b942" strokeWidth="2" />
        <rect x={xOf(index) - stepX / 2} y={0} width={Math.max(stepX, 12)} height={height} fill="transparent" onMouseEnter={() => setHover(index)} />
      </g>)}
    </svg>
    <span className="absolute top-1 rounded-full border border-amber-400/40 bg-black/80 px-2 py-0.5 text-[10px] font-black text-amber-300" style={{ left: `${(xOf(active) / width) * 100}%`, transform: 'translateX(-50%)' }}>
      {label(points[active]?.day ?? '')} · {formatMoney(points[active]?.total ?? 0)}
    </span>
  </div>;
}

// Top card of the reference: golden icon tile, big value and the growth arrow against the previous period. The
// value is null when the source failed or the profile lacks permission — the card then says exactly why instead of
// showing a fake zero.
function StatCard({ icon, title, value, hint, change, status = 'OK', permissionLabel, href }: { icon: string; title: string; value: string | null; hint?: string; change?: number | null; status?: 'OK' | 'PERMISSION' | 'DEGRADED'; permissionLabel?: string; href: string }) {
  const display = value ?? '—';
  const statusHint = status === 'DEGRADED' ? 'Fonte indisponível neste momento' : status === 'PERMISSION' && permissionLabel ? `Requer permissão de ${permissionLabel.toLowerCase()}` : undefined;
  return <a href={href} className={`group flex items-center gap-3 p-4 transition-transform hover:scale-[1.02] ${panel} ${status === 'DEGRADED' ? 'opacity-80 ring-1 ring-amber-500/30' : ''}`}>
    <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-gradient-to-b from-amber-300 to-amber-600 text-2xl shadow-lg shadow-amber-500/20" aria-hidden="true">{status === 'DEGRADED' ? '⚠️' : icon}</span>
    <span className="min-w-0">
      <span className="block text-[10px] font-black uppercase tracking-wider text-amber-100/50">{title}</span>
      <span className={`block truncate text-lg font-black tracking-tight ${value ? 'text-white' : 'text-amber-100/40'}`}>{display}</span>
      <span className="mt-0.5 flex items-center gap-2 text-[10px]">
        {typeof change === 'number' && <span className={`font-black ${change >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>{change >= 0 ? '↑' : '↓'} {Math.abs(change)}%</span>}
        {change === null && <span className="text-amber-100/30">sem comparativo</span>}
        {(statusHint || hint) && <span className={`truncate ${statusHint ? 'font-bold text-amber-300/80' : 'text-amber-100/40'}`}>{statusHint ?? hint}</span>}
      </span>
    </span>
  </a>;
}

const PERIODS = [
  { key: 'today', label: 'Hoje', days: 1 },
  { key: '7d', label: '7 dias', days: 7 },
  { key: '15d', label: '15 dias', days: 15 },
  { key: '30d', label: '30 dias', days: 30 },
  { key: '90d', label: 'Trimestre', days: 90 },
] as const;

export default function CommandCenterPage() {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [alertsData, setAlertsData] = useState<AlertsResponse | null>(null);
  const [services, setServices] = useState<ServicesResponse | null>(null);
  const [period, setPeriod] = useState<(typeof PERIODS)[number]['key']>('7d');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [refreshedAt, setRefreshedAt] = useState<Date | null>(null);
  const [showAllAlerts, setShowAllAlerts] = useState(false);
  const [clock, setClock] = useState<string>('');
  const periodRef = useRef(period);
  useEffect(() => { periodRef.current = period; }, [period]);

  // Promise.allSettled on purpose: one endpoint failing (a degraded section, a hiccup) must never blank the whole
  // panel — each block gets its own state and the failures surface with readable, per-endpoint messages.
  const load = useCallback(async (days?: number) => {
    const windowDays = days ?? PERIODS.find(item => item.key === periodRef.current)?.days ?? 7;
    const [one, two, three] = await Promise.allSettled([
      api<Overview>(`/command-center/overview?days=${windowDays}`),
      api<AlertsResponse>('/command-center/alerts'),
      api<ServicesResponse>('/command-center/services'),
    ]);
    const failures: Record<string, string> = {};
    if (one.status === 'fulfilled') setOverview(one.value); else failures['Indicadores'] = errorMessage(one.reason, 'Falha ao carregar os indicadores');
    if (two.status === 'fulfilled') setAlertsData(two.value); else failures['Alertas'] = errorMessage(two.reason, 'Falha ao carregar os alertas');
    if (three.status === 'fulfilled') setServices(three.value); else failures['Monitoramento'] = errorMessage(three.reason, 'Falha ao carregar o monitoramento');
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
              <h2 className={panelTitle}>🔔 Alertas Importantes</h2>
              {alerts.length > 4 && <button type="button" onClick={() => setShowAllAlerts(value => !value)} className={linkMore}>{showAllAlerts ? 'Ver menos' : `Ver Todas (${alerts.length})`}</button>}
            </div>
            {alerts.length === 0 ? <div className="flex flex-1 items-center justify-center rounded-xl border border-emerald-400/30 bg-emerald-400/10 p-4 text-center">
              <p className="text-sm font-black text-emerald-300">✓ Nenhum alerta aberto</p>
            </div> : <ul className="flex-1 space-y-2 overflow-hidden">
              {visibleAlerts.map(alert => {
                const style = SEVERITY_STYLE[alert.severity];
                return <li key={alert.key} className={`rounded-xl border p-2.5 ${style.ring}`}>
                  <div className="flex items-start gap-2">
                    <span aria-hidden="true">{style.icon}</span>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-black leading-snug text-white">{alert.title}</p>
                      <p className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-amber-100/60">{alert.description}</p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-2">
                        <a href={alert.href} className={`text-[10px] font-black uppercase tracking-wider ${style.text} hover:underline`}>{alert.actionLabel} →</a>
                        <span className="text-[9px] uppercase tracking-wider text-amber-100/30">{alert.origin}</span>
                      </div>
                    </div>
                  </div>
                </li>;
              })}
            </ul>}
          </div>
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
              <h2 className={panelTitle}>🧠 RM INTELLIGENCE</h2>
              <PanelLink href="/ai" label="Abrir Central" />
            </div>
            <ul className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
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
            <p className="mt-3 text-[10px] text-amber-100/40">Os especialistas usam os dados reais do restaurante e respeitam a permissão de cada perfil.</p>
            <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-white/5 pt-2">
              <button type="button" onClick={() => void askExecutive()} disabled={aiBusy} className={linkMore}>{aiBusy ? 'Analisando…' : '🧠 Resumo executivo agora'}</button>
              <label className="flex items-center gap-1.5 text-[10px] text-amber-100/60"><input type="checkbox" checked={aiGenerative} onChange={event => setAiGenerative(event.target.checked)} className="h-3 w-3 accent-amber-500" />usar IA generativa</label>
            </div>
            {aiText && <div className="mt-2 whitespace-pre-line rounded-xl border border-amber-500/25 bg-black/50 p-2.5 text-[11px] leading-snug text-amber-100/90" role="status">{aiText}</div>}
          </div>
        </section>
      </>}

      <footer className="pb-2 text-center text-[10px] text-amber-100/30">Som restaurantes sempre no controle! · RM Central de Comando consolida os módulos oficiais — nenhum dado é inventado nesta tela.</footer>
    </div>
  </AppShell>;
}
