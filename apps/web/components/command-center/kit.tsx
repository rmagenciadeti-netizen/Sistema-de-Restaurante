'use client';

import { useState } from 'react';
import { IconTile, money, relativeTime, rmLinkPill, rmPanel, rmPanelInset, RmIcon, type RmIconName } from '../rm-central';

// Kit visual e de tipos do RM Central de Comando (master scope §6): um único lugar para os componentes que a
// Central real e o Playground de demonstração compartilham — mesmos painéis, mesmos estados, mesmos estilos.
// O playground renderiza EXATAMENTE os mesmos componentes com dados fictícios; nada aqui chama a API nem grava.

export type TrendPoint = { day: string; total: number };
export type Channel = { channel: string; label: string; orders: number; total: number };
export type BankAccountCard = { id: string; name: string; bank: string; active: boolean; balance: number };
export type AiDomain = { key: string; name: string; icon: string; description: string; href: string; mayOpen: boolean };
export type SectionStatus = 'OK' | 'PERMISSION' | 'DEGRADED';
export type Overview = {
  generatedAt: string;
  window: { days: number; from: string; through: string };
  sectionStatus: Record<string, SectionStatus>;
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
export type Severity = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW' | 'INFO';
export type Category = 'OPERATION' | 'FINANCE' | 'BANKING' | 'FISCAL' | 'STOCK' | 'INTEGRATION' | 'MONITORING' | 'SECURITY';
export type Alert = { key: string; severity: Severity; category: Category; origin: string; title: string; description: string; impact: string; recommendation: string; href: string; actionLabel: string; createdAt: string | null };
export type DegradedSection = { section: string; message: string };
export type PendingGroup = { category: Category; total: number; critical: number };
export type AlertsResponse = { alerts: Alert[]; blocked: string[]; pending: PendingGroup[]; degraded: DegradedSection[]; generatedAt: string };
export type Service = { key: string; name: string; status: 'ONLINE' | 'DEGRADED' | 'OFFLINE' | 'AWAITING_SETUP'; detail: string; href: string };
export type ServicesResponse = { services: Service[]; degraded: DegradedSection[]; generatedAt: string };
// Fontes extras da Central (§6): pedidos/delivery pelo overview do RM Connect e histórico de eventos pela auditoria.
export type RmConnectOverview = {
  partners: { total: number; connected: number; operational: number; awaitingCredentials: number; awaitingExternal: number; failing: number; notConfigured: number };
  ordersBySource: { source: string; orders: number }[];
  ordersTotal: number;
  lastSync: { at: string | null; status: string | null; provider: string | null; consecutiveFailures: number } | null;
  webhook: { total7d: number; failed7d: number };
  inbound: { active: number };
};
export type AuditEvent = { id: string; action: string; entityType: string; entityId: string | null; createdAt: string; actor: { id: string; name: string } | null };
export type AuditResponse = { items: AuditEvent[]; total: number };

// ---- Identidade visual compartilhada (dourado/preto da marca RM, §6) ----
export const CATEGORY_LABEL: Record<Category, string> = { OPERATION: 'Operacionais', FINANCE: 'Financeiras', BANKING: 'Bancárias', FISCAL: 'Fiscais', STOCK: 'Estoque', INTEGRATION: 'Integrações', MONITORING: 'Monitoramento', SECURITY: 'Segurança' };
// Coloured icon square + level of the reference alert list: red (critical), orange (high), yellow (medium),
// blue (low) and green (informational). The glyph follows the category of the alert (stock box, finance triangle
// for overdue, fiscal document/alert, link for integrations...) and a green check for informational events.
export const SEVERITY_STYLE: Record<Severity, { tile: string; ring: string; text: string; badge: string; label: string }> = {
  CRITICAL: { tile: 'bg-red-500 text-white', ring: 'border-red-400/30 bg-red-500/[0.06]', text: 'text-red-300', badge: 'bg-red-500/20 text-red-300', label: 'Crítico' },
  HIGH: { tile: 'bg-orange-500 text-white', ring: 'border-orange-400/30 bg-orange-500/[0.06]', text: 'text-orange-300', badge: 'bg-orange-500/20 text-orange-300', label: 'Alto' },
  MEDIUM: { tile: 'bg-amber-400 text-[#1a1206]', ring: 'border-amber-400/30 bg-amber-400/[0.06]', text: 'text-amber-300', badge: 'bg-amber-400/20 text-amber-300', label: 'Médio' },
  LOW: { tile: 'bg-sky-500 text-white', ring: 'border-sky-400/30 bg-sky-500/[0.06]', text: 'text-sky-300', badge: 'bg-sky-500/20 text-sky-300', label: 'Baixo' },
  INFO: { tile: 'bg-emerald-500 text-white', ring: 'border-emerald-400/30 bg-emerald-500/[0.06]', text: 'text-emerald-300', badge: 'bg-emerald-500/20 text-emerald-300', label: 'Informativo' },
};
export const CATEGORY_ICON: Record<Category, RmIconName> = { OPERATION: 'cutlery', FINANCE: 'moneybag', BANKING: 'bank', FISCAL: 'document', STOCK: 'box', INTEGRATION: 'link', MONITORING: 'chart', SECURITY: 'alert' };
export const SERVICE_STYLE: Record<Service['status'], { dot: string; label: string; tone: string }> = {
  ONLINE: { dot: 'bg-emerald-400', label: 'Online', tone: 'text-emerald-300' },
  DEGRADED: { dot: 'bg-amber-400', label: 'Degradado', tone: 'text-amber-300' },
  OFFLINE: { dot: 'bg-red-400', label: 'Offline', tone: 'text-red-300' },
  AWAITING_SETUP: { dot: 'bg-sky-400', label: 'Aguardando configuração', tone: 'text-sky-300' },
};

export const gold = 'text-amber-300';
export const panel = rmPanel;
export const panelTitle = 'flex min-w-0 items-center gap-2 text-sm font-extrabold tracking-tight text-white';
export const sectionHeading = 'mb-4 flex items-center gap-3 border-b border-amber-500/15 pb-2';
export const linkMore = rmLinkPill;

// Link da Central: em operação navega de verdade para o módulo dono do dado; no playground o clique é interceptado
// (nada sai do ambiente de demonstração — §6: sem ações externas e sem misturar demo com operação real).
export function SafeLink({ href, label, className = linkMore, demo, onBlocked, blockNote }: { href: string; label: string; className?: string; demo?: boolean; onBlocked?: () => void; blockNote?: string }) {
  if (demo) return <button type="button" className={className} title="Playground: navegação desativada no ambiente de demonstração" onClick={onBlocked}>{label}{blockNote ?? ''}</button>;
  return <a className={className} href={href}>{label}</a>;
}

export function PanelLink({ href, label, demo, onBlocked }: { href: string; label: string; demo?: boolean; onBlocked?: () => void }) {
  return <SafeLink href={href} label={`${label} →`} demo={demo} onBlocked={onBlocked} />;
}

export function Locked({ label }: { label: string }) {
  return <div className="rounded-2xl border border-dashed border-amber-500/20 bg-black/30 p-5 text-center">
    <p className="text-sm font-bold text-amber-100/70">🔒 Seção bloqueada para o seu perfil</p>
    <p className="mt-1 text-xs text-amber-100/40">Solicite ao administrador a permissão do módulo {label} para ver estes dados na Central.</p>
  </div>;
}

export function DegradedNote({ children }: { children: React.ReactNode }) {
  return <p className="rounded-xl border border-amber-400/30 bg-amber-400/10 p-3 text-xs font-bold text-amber-200">⚠️ {children}</p>;
}

export const PERIODS = [
  { key: 'today', label: 'Hoje', days: 1 },
  { key: '7d', label: '7 dias', days: 7 },
  { key: '15d', label: '15 dias', days: 15 },
  { key: '30d', label: '30 dias', days: 30 },
  { key: '90d', label: 'Trimestre', days: 90 },
] as const;

// Sales chart of the reference image: golden line + soft area, day grid and a hover tooltip with the day's total.
// Pure SVG — one more dependency would buy nothing here. `degraded` says the source failed: the panel states it
// instead of pretending there were no sales.
export function SalesChart({ points, degraded = false }: { points: TrendPoint[] | null; degraded?: boolean }) {
  const [hover, setHover] = useState<number | null>(null);
  if (degraded) return <p className="p-6 text-center text-xs font-bold text-amber-300">⚠️ Fonte de vendas indisponível neste momento — os demais blocos continuam com dados reais.</p>;
  if (!points || points.length === 0) return <p className="p-6 text-center text-xs text-amber-100/40">Sem vendas registradas no período.</p>;
  const width = 720; const height = 214; const padX = 46; const padY = 22;
  const max = Math.max(...points.map(point => point.total), 1);
  // Rounded top of the Y axis (1·10ⁿ style) so the grid reads 0k…10k like the reference chart.
  const niceMax = (() => { const power = Math.pow(10, Math.floor(Math.log10(max))); const scaled = max / power; const step = scaled <= 1 ? 1 : scaled <= 2 ? 2 : scaled <= 5 ? 5 : 10; return step * power; })();
  const stepX = points.length > 1 ? (width - padX * 2) / (points.length - 1) : 0;
  const yOf = (value: number) => height - padY - (value / niceMax) * (height - padY * 2);
  const xOf = (index: number) => (points.length > 1 ? padX + index * stepX : width / 2);
  const line = points.map((point, index) => `${index === 0 ? 'M' : 'L'} ${xOf(index).toFixed(1)} ${yOf(point.total).toFixed(1)}`).join(' ');
  const area = `${line} L ${xOf(points.length - 1).toFixed(1)} ${height - padY} L ${xOf(0).toFixed(1)} ${height - padY} Z`;
  const long = points.length <= 9;
  const label = (day: string) => {
    const date = new Date(`${day}T12:00:00Z`);
    const dd = date.getUTCDate().toString().padStart(2, '0'); const mm = (date.getUTCMonth() + 1).toString().padStart(2, '0');
    if (!long) return `${dd}/${mm}`;
    return `${date.toLocaleDateString('pt-BR', { weekday: 'short', timeZone: 'UTC' }).replace('.', '')} ${dd}/${mm}`;
  };
  const gridSteps = niceMax >= 4000 ? [0, 0.25, 0.5, 0.75, 1] : niceMax >= 8 ? [0, 0.5, 1] : [0, niceMax];
  const gridValues = gridSteps.map(fraction => fraction * niceMax);
  const active = Math.min(hover ?? points.length - 1, points.length - 1);
  const activeY = yOf(points[active]?.total ?? 0);
  const tooltipLeft = Math.min(90, Math.max(10, (xOf(active) / width) * 100));
  const axisLabel = (value: number) => (value >= 1000 ? `${Math.round(value / 1000)}k` : String(Math.round(value)));
  const labelStep = long ? 1 : Math.max(1, Math.ceil(points.length / 8));

  return <div className={rmPanelInset}>
    <div className="relative px-1 pt-2">
      <svg viewBox={`0 0 ${width} ${height}`} className="h-56 w-full" role="img" aria-label="Vendas dos últimos dias" onMouseLeave={() => setHover(null)}>
        <defs>
          <linearGradient id="cc-area" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#f5b942" stopOpacity="0.38" />
            <stop offset="100%" stopColor="#f5b942" stopOpacity="0.02" />
          </linearGradient>
          <linearGradient id="cc-line" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#f8c65a" /><stop offset="55%" stopColor="#f5b942" /><stop offset="100%" stopColor="#ffd877" />
          </linearGradient>
          <filter id="cc-glow" x="-20%" y="-40%" width="140%" height="180%"><feGaussianBlur stdDeviation="3" result="blur" /><feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge></filter>
        </defs>
        {gridValues.map((value, index) => <g key={index}>
          <line x1={padX} x2={width - padX} y1={yOf(value)} y2={yOf(value)} stroke="rgba(245,180,66,0.12)" strokeDasharray={index === 0 ? undefined : '3 6'} />
          <text x={padX - 8} y={yOf(value) + 3} textAnchor="end" fontSize="10" fill="rgba(255,236,200,0.45)">{axisLabel(value)}</text>
        </g>)}
        <path d={area} fill="url(#cc-area)" />
        <path d={line} fill="none" stroke="url(#cc-line)" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" filter="url(#cc-glow)" />
        {points.map((point, index) => {
          const showLabel = index % labelStep === 0 || index === points.length - 1;
          return <g key={point.day}>
            {index === active && <circle cx={xOf(index)} cy={yOf(point.total)} r="10" fill="rgba(245,185,66,0.18)" />}
            <circle cx={xOf(index)} cy={yOf(point.total)} r={index === active ? 5 : 3.2} fill="#0b0a08" stroke={index === active ? '#ffe39a' : '#f5b942'} strokeWidth="2.2" />
            {showLabel && <text x={xOf(index)} y={height - 5} textAnchor="middle" fontSize="10" fill="rgba(255,236,200,0.5)">{label(point.day)}</text>}
            <rect x={Math.max(0, xOf(index) - (stepX || width) / 2)} y={0} width={Math.max(stepX || width, 12)} height={height} fill="transparent" onMouseEnter={() => setHover(index)} />
          </g>;
        })}
      </svg>
      <span className="pointer-events-none absolute rounded-lg border border-amber-300/60 bg-black/85 px-2.5 py-1 text-[11px] font-black tabular-nums text-amber-200 shadow-[0_0_16px_rgba(245,158,11,0.25)]" style={{ left: `${tooltipLeft}%`, top: `${Math.min(80, Math.max(8, (activeY / height) * 100 - 16))}%`, transform: 'translate(-50%, -50%)' }}>
        {money(points[active]?.total ?? 0)}
      </span>
    </div>
    <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 px-3 pb-2.5 pt-1 text-[10px] font-bold uppercase tracking-wider text-amber-100/40"><span aria-hidden="true" className="inline-block h-1.5 w-3 rounded-full bg-[#f5b942]" />Vendas concluídas por dia (R$) · dias sem vendas aparecem como zero</p>
  </div>;
}

// Top card of the reference: golden icon tile, big value and the growth arrow against the previous period. The
// value is null when the source failed or the profile lacks permission — the card then says exactly why instead of
// showing a fake zero.
export function StatCard({ icon, title, value, hint, change, status = 'OK', permissionLabel, href, demo, onBlocked }: { icon: RmIconName; title: string; value: string | null; hint?: string; change?: number | null; status?: SectionStatus; permissionLabel?: string; href: string; demo?: boolean; onBlocked?: () => void }) {
  const display = value ?? '—';
  const statusHint = status === 'DEGRADED' ? 'Fonte indisponível neste momento' : status === 'PERMISSION' && permissionLabel ? `Requer permissão de ${permissionLabel.toLowerCase()}` : undefined;
  const content = <>
    <IconTile name={status === 'DEGRADED' ? 'alert' : icon} />
    <span className="min-w-0 flex-1">
      <span className="block truncate text-[12px] font-semibold text-amber-100/60">{title}</span>
      <span className={`block truncate text-[26px] font-black leading-tight tracking-tight tabular-nums ${value ? 'text-white' : 'text-amber-100/40'}`}>{display}</span>
      <span className="mt-0.5 flex items-center gap-2 text-[11px]">
        {typeof change === 'number' && <span className={`shrink-0 font-black ${change >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>{change >= 0 ? '↑' : '↓'} {change >= 0 ? '+' : ''}{Math.abs(change)}%</span>}
        {change === null && <span className="shrink-0 text-amber-100/30">sem comparativo</span>}
        {(statusHint || hint) && <span className={`truncate ${statusHint ? 'font-bold text-amber-300/80' : 'text-amber-100/40'}`} title={statusHint ?? hint}>{statusHint ?? hint}</span>}
      </span>
    </span>
  </>;
  const skin = `group flex w-full items-center gap-3.5 p-4 ${panel} ${status === 'DEGRADED' ? 'opacity-80 ring-1 ring-amber-500/30' : ''}`;
  if (demo) return <button type="button" onClick={onBlocked} title="Playground: navegação desativada no ambiente de demonstração"
    className={`${skin} text-left`}>{content}</button>;
  return <a href={href} className={`${skin} transition-all duration-200 hover:-translate-y-0.5 hover:border-amber-400/60 hover:shadow-[0_0_28px_rgba(245,158,11,0.16)]`}>{content}</a>;
}

// Alerta prioritário (§6): o que foi identificado (título + dado), prioridade, impacto provável, ação recomendada e
// o atalho para o módulo que resolve. Em operação o atalho navega; no playground é interceptado.
export function AlertItem({ alert, demo, onBlocked }: { alert: Alert; demo?: boolean; onBlocked?: () => void }) {
  const style = SEVERITY_STYLE[alert.severity];
  const tileIcon: RmIconName = alert.severity === 'INFO' ? 'check' : CATEGORY_ICON[alert.category];
  return <li className={`rounded-xl border p-3 ${style.ring}`}>
    <div className="flex items-start gap-3">
      <span aria-hidden="true" className={`mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-lg ${style.tile}`}><RmIcon name={tileIcon} className="h-5 w-5" /></span>
      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-2">
          <SafeLink href={alert.href} label={alert.title} demo={demo} onBlocked={onBlocked} className="text-[13px] font-bold leading-snug text-white hover:text-amber-200" />
          <span className="shrink-0 pt-0.5 text-[10px] text-amber-100/40">{relativeTime(alert.createdAt)}</span>
        </div>
        <p className="mt-0.5 text-[11px] leading-snug text-amber-100/55">{alert.description}</p>
        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className={`rounded-full px-2 py-px text-[9px] font-black uppercase tracking-wider ${style.badge}`}>{style.label}</span>
          <span className="text-[10px] text-amber-100/35">{CATEGORY_LABEL[alert.category]} · {alert.origin}</span>
          <SafeLink href={alert.href} label={`${alert.actionLabel} →`} demo={demo} onBlocked={onBlocked} className={`ml-auto text-[10px] font-black uppercase tracking-wider ${style.text} hover:underline`} />
        </div>
        {(alert.impact || alert.recommendation) && <details className="mt-1 text-[10px] leading-snug text-amber-100/55">
          <summary className="cursor-pointer select-none font-bold text-amber-200/70 hover:text-amber-200">Impacto e ação recomendada</summary>
          {alert.impact && <p className="mt-1"><b className="text-amber-200/80">Impacto:</b> {alert.impact}</p>}
          {alert.recommendation && <p className="mt-0.5"><b className="text-amber-200/80">Ação recomendada:</b> {alert.recommendation}</p>}
        </details>}
      </div>
    </div>
  </li>;
}