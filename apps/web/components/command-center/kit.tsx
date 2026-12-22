'use client';

import { useState } from 'react';
import { formatMoney } from '../../lib/api';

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
export const SEVERITY_STYLE: Record<Severity, { icon: string; ring: string; text: string; label: string }> = {
  CRITICAL: { icon: '🔴', ring: 'border-red-400/40 bg-red-400/10', text: 'text-red-300', label: 'Crítico' },
  HIGH: { icon: '🟠', ring: 'border-orange-400/40 bg-orange-400/10', text: 'text-orange-300', label: 'Alto' },
  MEDIUM: { icon: '🟡', ring: 'border-amber-400/40 bg-amber-400/10', text: 'text-amber-300', label: 'Médio' },
  LOW: { icon: '🔵', ring: 'border-sky-400/40 bg-sky-400/10', text: 'text-sky-300', label: 'Baixo' },
  INFO: { icon: '🟢', ring: 'border-emerald-400/40 bg-emerald-400/10', text: 'text-emerald-300', label: 'Informativo' },
};
export const SERVICE_STYLE: Record<Service['status'], { dot: string; label: string; tone: string }> = {
  ONLINE: { dot: 'bg-emerald-400', label: 'Online', tone: 'text-emerald-300' },
  DEGRADED: { dot: 'bg-amber-400', label: 'Degradado', tone: 'text-amber-300' },
  OFFLINE: { dot: 'bg-red-400', label: 'Offline', tone: 'text-red-300' },
  AWAITING_SETUP: { dot: 'bg-sky-400', label: 'Aguardando configuração', tone: 'text-sky-300' },
};

export const gold = 'text-amber-400';
export const panel = 'rounded-2xl border border-amber-500/15 bg-[#12100c]/90 shadow-lg shadow-black/40';
export const panelTitle = 'flex items-center gap-2 text-sm font-black uppercase tracking-wider text-amber-400';
export const sectionHeading = 'mb-4 flex items-center gap-3 border-b border-amber-500/15 pb-2';
export const linkMore = 'inline-flex items-center gap-1 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-[10px] font-black uppercase tracking-wider text-amber-200 hover:bg-amber-500/20';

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
        <text x={padX - 6} y={yOf(value) + 3} textAnchor="end" fontSize="9" fill="rgba(255,255,255,0.35)">{value >= 1000 ? `R$ ${Math.round(value / 1000)}k` : `R$ ${Math.round(value)}`}</text>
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
    <p className="mt-1 flex items-center gap-2 text-[9px] font-bold uppercase tracking-wider text-amber-100/40"><span aria-hidden="true" className="inline-block h-1.5 w-3 rounded-full bg-[#f5b942]"></span>Vendas concluídas por dia (R$) · dias sem vendas aparecem como zero</p>
  </div>;
}

// Top card of the reference: golden icon tile, big value and the growth arrow against the previous period. The
// value is null when the source failed or the profile lacks permission — the card then says exactly why instead of
// showing a fake zero.
export function StatCard({ icon, title, value, hint, change, status = 'OK', permissionLabel, href, demo, onBlocked }: { icon: string; title: string; value: string | null; hint?: string; change?: number | null; status?: SectionStatus; permissionLabel?: string; href: string; demo?: boolean; onBlocked?: () => void }) {
  const display = value ?? '—';
  const statusHint = status === 'DEGRADED' ? 'Fonte indisponível neste momento' : status === 'PERMISSION' && permissionLabel ? `Requer permissão de ${permissionLabel.toLowerCase()}` : undefined;
  const content = <>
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
  </>;
  if (demo) return <button type="button" onClick={onBlocked} title="Playground: navegação desativada no ambiente de demonstração"
    className={`group flex w-full items-center gap-3 p-4 text-left ${panel} ${status === 'DEGRADED' ? 'opacity-80 ring-1 ring-amber-500/30' : ''}`}>{content}</button>;
  return <a href={href} className={`group flex items-center gap-3 p-4 transition-transform hover:scale-[1.02] ${panel} ${status === 'DEGRADED' ? 'opacity-80 ring-1 ring-amber-500/30' : ''}`}>{content}</a>;
}

// Alerta prioritário (§6): o que foi identificado (título + dado), prioridade, impacto provável, ação recomendada e
// o atalho para o módulo que resolve. Em operação o atalho navega; no playground é interceptado.
export function AlertItem({ alert, demo, onBlocked }: { alert: Alert; demo?: boolean; onBlocked?: () => void }) {
  const style = SEVERITY_STYLE[alert.severity];
  return <li className={`rounded-xl border p-3 ${style.ring}`}>
    <div className="flex items-start gap-2.5">
      <span aria-hidden="true" className="mt-0.5">{style.icon}</span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-xs font-black leading-snug text-white">{alert.title}</p>
          <span className={`rounded-full bg-black/40 px-2 py-0.5 text-[9px] font-black uppercase tracking-wider ${style.text}`}>{style.label}</span>
          <span className="rounded-full bg-white/5 px-2 py-0.5 text-[9px] font-bold uppercase tracking-wider text-amber-100/50">{CATEGORY_LABEL[alert.category]}</span>
          <span className="text-[9px] uppercase tracking-wider text-amber-100/30">{alert.origin}</span>
        </div>
        <p className="mt-1 text-[11px] leading-snug text-amber-100/60">{alert.description}</p>
        {alert.impact && <p className="mt-1 text-[11px] leading-snug text-amber-100/50"><b className="text-amber-200/80">Impacto:</b> {alert.impact}</p>}
        {alert.recommendation && <p className="mt-0.5 text-[11px] leading-snug text-amber-100/70"><b className="text-amber-200/80">Ação recomendada:</b> {alert.recommendation}</p>}
        <div className="mt-1.5">
          <SafeLink href={alert.href} label={alert.actionLabel} className={`text-[10px] font-black uppercase tracking-wider ${style.text} hover:underline`} demo={demo} onBlocked={onBlocked} />
        </div>
      </div>
    </div>
  </li>;
}