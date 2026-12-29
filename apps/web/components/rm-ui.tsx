'use client';

import Link from './nav-link';
import { useId, type ReactNode } from 'react';
import { IconTile, rmGhostButton, rmInput, rmLinkPill, rmPanel, rmPanelInset, rmPanelTitle, rmPrimaryButton, type RmIconName } from './rm-central';

export const rmMutedText = 'text-xs text-amber-100/50';
export const rmSectionAction = 'inline-flex min-h-7 items-center gap-1 rounded-full border border-amber-400/40 bg-black/40 px-2.5 py-1 text-[11px] font-bold text-amber-300 transition hover:bg-amber-400/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/70';

const TONE_HEX: Record<'amber' | 'emerald' | 'sky' | 'violet' | 'rose', string> = {
  amber: '#f5b942', emerald: '#34d399', sky: '#38bdf8', violet: '#a78bfa', rose: '#fb7185',
};

function sparkPath(values: number[], width: number, height: number, pad = 2) {
  const max = Math.max(...values, 1);
  const min = Math.min(...values, 0);
  const span = max - min || 1;
  const step = values.length > 1 ? (width - pad * 2) / (values.length - 1) : 0;
  return values.map((value, index) => `${index === 0 ? 'M' : 'L'}${(pad + index * step).toFixed(1)},${(height - pad - ((value - min) / span) * (height - pad * 2)).toFixed(1)}`).join(' ');
}

// Mini gráfico de linha (SVG puro) usado nos cartões de indicador — os valores são os números reais devolvidos pela API.
export function Sparkline({ values, tone = 'amber', className = 'h-9 w-24' }: { values: number[]; tone?: keyof typeof TONE_HEX; className?: string }) {
  const id = useId().replace(/[:]/g, '');
  const data = values.length > 1 ? values : [...values, ...values];
  const line = sparkPath(data, 100, 36);
  const area = `${line} L98,36 L2,36 Z`;
  const color = TONE_HEX[tone];
  return <svg aria-hidden="true" viewBox="0 0 100 36" preserveAspectRatio="none" className={className}>
    <defs><linearGradient id={id} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={color} stopOpacity="0.35" /><stop offset="1" stopColor={color} stopOpacity="0" /></linearGradient></defs>
    <path d={area} fill={`url(#${id})`} />
    <path d={line} fill="none" stroke={color} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
  </svg>;
}

export function RmKpiCard({ icon, label, value, delta, deltaTone, spark, tone = 'amber', href }: {
  icon: RmIconName; label: string; value: ReactNode; delta?: string | null; deltaTone?: 'up' | 'down' | 'flat'; spark?: number[]; tone?: keyof typeof TONE_HEX; href?: string;
}) {
  const deltaClass = deltaTone === 'down' ? 'text-rose-300' : deltaTone === 'flat' ? 'text-amber-100/60' : 'text-emerald-300';
  const body = <div className={`${rmPanel} flex h-full items-center gap-3 p-4`}>
    <IconTile name={icon} size="md" className="h-10 w-10 rounded-xl" />
    <div className="min-w-0 flex-1">
      <p className="truncate text-xs font-semibold text-amber-100/60">{label}</p>
      <p className="mt-0.5 truncate text-xl font-black tracking-tight text-white tabular-nums">{value}</p>
      {delta && <p className={`mt-0.5 text-[11px] font-bold ${deltaClass}`}>{delta}</p>}
    </div>
    {spark && spark.length > 0 && <Sparkline values={spark} tone={tone} className="hidden h-9 w-20 shrink-0 sm:block" />}
  </div>;
  return href ? <Link href={href} className="block rounded-2xl transition hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/70">{body}</Link> : body;
}

export function RmSectionCard({ title, icon, action, children, className = '' }: { title: string; icon?: RmIconName; action?: ReactNode; children: ReactNode; className?: string }) {
  return <section className={`${rmPanel} p-4 sm:p-5 ${className}`}>
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <h2 className={rmPanelTitle}>{icon && <IconTile name={icon} size="sm" />}<span className="truncate">{title}</span></h2>
      {action}
    </div>
    {children}
  </section>;
}

export function RmModulePanel({ icon, title, subtitle, activeLabel = 'Ativo', children }: { icon: RmIconName; title: string; subtitle: string; activeLabel?: string | null; children: ReactNode }) {
  return <section className={`${rmPanel} p-4 sm:p-5`}>
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-amber-500/15 pb-3">
      <div className="flex min-w-0 items-center gap-3">
        <IconTile name={icon} size="md" />
        <div className="min-w-0">
          <h2 className="truncate text-lg font-black tracking-tight text-white">{title}</h2>
          <p className="truncate text-xs text-amber-100/55">{subtitle}</p>
        </div>
      </div>
      {activeLabel && <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/40 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-bold text-emerald-300"><span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-emerald-400 rm-pulse" />{activeLabel}</span>}
    </div>
    {children}
  </section>;
}

export function RmQuickActions({ actions, title = 'Ações Rápidas' }: { actions: { href?: string; onClick?: () => void; icon: RmIconName; label: string; hint?: string; disabled?: boolean }[]; title?: string }) {
  return <section className={`${rmPanel} p-4 sm:p-5`}>
    <h2 className={`${rmPanelTitle} mb-3`}><IconTile name="lightning" size="sm" /><span>{title}</span></h2>
    <div className="grid grid-cols-2 gap-2.5">
      {actions.map(action => {
        const inner = <>
          <IconTile name={action.icon} size="sm" tone="dark" className="h-9 w-9 rounded-lg" />
          <span className="text-center text-[12px] font-bold leading-tight text-amber-50">{action.label}</span>
          {action.hint && <span className="text-center text-[10px] text-emerald-300">{action.hint}</span>}
        </>;
        const cls = `flex min-h-[84px] flex-col items-center justify-center gap-1.5 rounded-xl border border-amber-500/25 bg-black/40 px-2 py-2.5 text-center transition hover:border-amber-400/60 hover:bg-amber-400/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/70 ${action.disabled ? 'pointer-events-none opacity-50' : ''}`;
        return action.href
          ? <Link key={action.label} href={action.href} className={cls}>{inner}</Link>
          : <button key={action.label} type="button" onClick={action.onClick} disabled={action.disabled} className={cls}>{inner}</button>;
      })}
    </div>
  </section>;
}

export function RmModuleStatus({ checks, title = 'Tudo Funcionando!', subtitle = 'Todos os serviços do módulo estão operando normalmente.', ok = true }: { checks?: string[]; title?: string; subtitle?: string; ok?: boolean }) {
  return <section className={`${rmPanel} p-4 sm:p-5`}>
    <div className="flex items-start gap-3">
      <span aria-hidden="true" className={`inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border-2 ${ok ? 'border-emerald-400 text-emerald-300 shadow-[0_0_22px_rgba(52,211,153,0.35)]' : 'border-rose-400 text-rose-300'}`}>
        <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>
      </span>
      <div className="min-w-0">
        <p className="text-[11px] font-bold uppercase tracking-wider text-amber-100/55">Status Geral do Módulo</p>
        <p className={`mt-0.5 text-lg font-black ${ok ? 'text-emerald-300' : 'text-rose-300'}`}>{title}</p>
        <p className="mt-0.5 text-xs text-amber-100/60">{subtitle}</p>
        {checks && checks.length > 0 && <ul className="mt-2 space-y-1">{checks.map(check => <li key={check} className="flex items-center gap-1.5 text-[11px] text-emerald-200/90"><span aria-hidden="true">✓</span>{check}</li>)}</ul>}
      </div>
    </div>
  </section>;
}

// Mascote RM: arte vetorial própria (coroa dourada, visor com sorriso luminoso e emblema RM) usada na coluna hero dos módulos.
export function RmRobot({ variant = 'default', className = 'h-56 w-auto' }: { variant?: 'default' | 'chef' | 'analyst'; className?: string }) {
  const id = useId().replace(/[:]/g, '');
  const headgear = variant === 'chef'
    ? <path d="M58 47c-4-16 8-25 16-20 5-12 22-12 27 0 9-5 21 4 17 20-14 5-46 5-60 0z" fill={`url(#${id}-gold)`} stroke="#fff3c4" strokeWidth="1.6" />
    : <path d="M73 47 78 29l9 10 10-17 10 17 9-10 5 18c-14 4-34 4-48 0z" fill={`url(#${id}-gold)`} stroke="#fff3c4" strokeWidth="1.6" />;
  return <svg role="img" aria-label="Mascote RM Restaurant" viewBox="0 0 220 280" className={className}>
    <defs>
      <radialGradient id={`${id}-halo`} cx="50%" cy="42%" r="55%"><stop offset="0" stopColor="#f5b942" stopOpacity="0.55" /><stop offset="1" stopColor="#f5b942" stopOpacity="0" /></radialGradient>
      <linearGradient id={`${id}-gold`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#fff1b8" /><stop offset="0.5" stopColor="#f5b942" /><stop offset="1" stopColor="#b97714" /></linearGradient>
      <linearGradient id={`${id}-body`} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#3a3327" /><stop offset="0.5" stopColor="#191611" /><stop offset="1" stopColor="#0a0907" /></linearGradient>
      <radialGradient id={`${id}-visor`} cx="50%" cy="45%" r="65%"><stop offset="0" stopColor="#241c10" /><stop offset="1" stopColor="#050403" /></radialGradient>
    </defs>
    <circle cx="110" cy="130" r="108" fill={`url(#${id}-halo)`} />
    <circle cx="110" cy="130" r="92" fill="none" stroke="#f5b942" strokeOpacity="0.28" strokeWidth="1.5" />
    <circle cx="110" cy="130" r="82" fill="none" stroke="#f5b942" strokeOpacity="0.16" strokeWidth="6" strokeDasharray="3 10" />
    {/* pernas e corpo */}
    <rect x="72" y="226" width="28" height="34" rx="12" fill={`url(#${id}-body)`} stroke="#f5b942" strokeOpacity="0.45" />
    <rect x="120" y="226" width="28" height="34" rx="12" fill={`url(#${id}-body)`} stroke="#f5b942" strokeOpacity="0.45" />
    <path d="M62 152c0-16 16-26 48-26s48 10 48 26l-8 68c-2 10-16 16-40 16s-38-6-40-16l-8-68z" fill={`url(#${id}-body)`} stroke="#f5b942" strokeOpacity="0.55" strokeWidth="1.6" />
    <circle cx="110" cy="196" r="27" fill="#0c0b08" stroke={`url(#${id}-gold)`} strokeWidth="3" />
    <text x="110" y="203" textAnchor="middle" fontSize="22" fontWeight="900" fill={`url(#${id}-gold)`} fontFamily="system-ui, sans-serif">RM</text>
    <circle cx="110" cy="126" r="22" fill="#100e0a" stroke={`url(#${id}-gold)`} strokeWidth="3" />
    <text x="110" y="133" textAnchor="middle" fontSize="18" fontWeight="900" fill="#f5b942" fontFamily="system-ui, sans-serif">RM</text>
    {/* cabeça */}
    <path d="M52 96c0-30 24-48 58-48s58 18 58 48v8c0 27-24 46-58 46s-58-19-58-46v-8z" fill="#ece8df" stroke="#f5b942" strokeOpacity="0.65" strokeWidth="2" />
    {headgear}
    <rect x="64" y="86" width="92" height="46" rx="22" fill={`url(#${id}-visor)`} stroke="#f5b942" strokeOpacity="0.6" strokeWidth="2" />
    <path d="M82 106c5 8 14 8 19 0M119 106c5 8 14 8 19 0" fill="none" stroke="#ffd35c" strokeWidth="5" strokeLinecap="round" />
    <circle cx="57" cy="106" r="6" fill={`url(#${id}-gold)`} />
    <circle cx="163" cy="106" r="6" fill={`url(#${id}-gold)`} />
    {/* braços */}
    <path d="M64 160c-18 5-28 14-27 30 1 12 9 17 17 11" fill="none" stroke={`url(#${id}-body)`} strokeWidth="18" strokeLinecap="round" />
    <path d="M156 160c18 5 28 14 27 30-1 12-9 17-17 11" fill="none" stroke={`url(#${id}-body)`} strokeWidth="18" strokeLinecap="round" />
  </svg>;
}

export function RmRobotHero({ title, subtitle, points, cta, variant = 'default', badge }: { title: string; subtitle: string; points?: string[]; cta?: { href: string; label: string }; variant?: 'default' | 'chef' | 'analyst'; badge?: string }) {
  return <section className={`${rmPanel} flex h-full flex-col items-center overflow-hidden p-4 text-center sm:p-5`}>
    <div className="relative flex w-full flex-col items-center">
      {badge && <span className="mb-1 rounded-full border border-amber-400/50 bg-black/60 px-3 py-1 text-[10px] font-black uppercase tracking-wider text-amber-300">{badge}</span>}
      <RmRobot variant={variant} className="h-52 w-auto drop-shadow-[0_0_28px_rgba(245,185,66,0.28)] sm:h-60" />
      <h2 className="mt-2 text-2xl font-black tracking-tight text-amber-300">{title}</h2>
      <p className="mt-0.5 text-sm font-bold text-white">{subtitle}</p>
      {points && points.length > 0 && <ul className="mt-3 w-full space-y-1.5 text-left">{points.map(point => <li key={point} className="flex items-start gap-2 text-xs text-amber-50/85"><span aria-hidden="true" className="mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-amber-400 text-[10px] font-black text-[#1a1206]">✓</span>{point}</li>)}</ul>}
      {cta && <Link href={cta.href} className={`${rmPrimaryButton} mt-4 w-full`}>{cta.label}</Link>}
    </div>
  </section>;
}

export function RmDonut({ segments, centerValue, centerLabel, size = 132 }: { segments: { label: string; value: number; color: string }[]; centerValue?: ReactNode; centerLabel?: string; size?: number }) {
  const total = segments.reduce((sum, item) => sum + Math.max(0, item.value), 0);
  const radius = 46;
  const circumference = 2 * Math.PI * radius;
  let offset = 0;
  return <div className="flex items-center gap-4">
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg viewBox="0 0 120 120" className="h-full w-full -rotate-90">
        <circle cx="60" cy="60" r={radius} fill="none" stroke="rgba(245,185,66,0.12)" strokeWidth="14" />
        {total > 0 && segments.map(segment => {
          const fraction = Math.max(0, segment.value) / total;
          const dash = fraction * circumference;
          const element = <circle key={segment.label} cx="60" cy="60" r={radius} fill="none" stroke={segment.color} strokeWidth="14" strokeDasharray={`${dash} ${circumference - dash}`} strokeDashoffset={-offset} strokeLinecap="butt" />;
          offset += dash;
          return element;
        })}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center px-4 text-center">
        <span className="text-base font-black leading-tight text-white tabular-nums">{centerValue ?? total}</span>
        {centerLabel && <span className="text-[9px] font-semibold uppercase tracking-wide text-amber-100/55">{centerLabel}</span>}
      </div>
    </div>
    <ul className="min-w-0 flex-1 space-y-1.5">
      {segments.map(segment => <li key={segment.label} className="flex items-center justify-between gap-2 text-xs">
        <span className="flex min-w-0 items-center gap-1.5 text-amber-50/80"><span aria-hidden="true" className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: segment.color }} /><span className="truncate">{segment.label}</span></span>
        <span className="font-bold text-white tabular-nums">{total > 0 ? `${Math.round((Math.max(0, segment.value) / total) * 100)}%` : '0%'}</span>
      </li>)}
    </ul>
  </div>;
}

export function RmLineChart({ labels, series, height = 190 }: { labels: string[]; series: { name: string; values: number[]; color: string }[]; height?: number }) {
  const width = 520;
  const max = Math.max(1, ...series.flatMap(item => item.values));
  const innerH = height - 34;
  const x = (index: number, length: number) => 44 + (length > 1 ? (index * (width - 58)) / (length - 1) : 0);
  const y = (value: number) => 10 + innerH - (value / max) * innerH;
  return <div className="overflow-x-auto">
    <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`Gráfico de linha: ${series.map(item => item.name).join(', ')}`} className="h-auto w-full min-w-[320px]">
      {[0, 0.5, 1].map(ratio => <line key={ratio} x1="40" x2={width - 8} y1={10 + innerH * ratio} y2={10 + innerH * ratio} stroke="rgba(245,185,66,0.14)" strokeDasharray="3 4" />)}
      {labels.map((label, index) => <text key={`${label}-${index}`} x={x(index, labels.length)} y={height - 8} textAnchor="middle" fontSize="9" fill="rgba(254,243,199,0.55)">{label}</text>)}
      {series.map(item => {
        const points = item.values.map((value, index) => `${x(index, item.values.length).toFixed(1)},${y(value).toFixed(1)}`).join(' ');
        return <g key={item.name}>
          <polyline points={points} fill="none" stroke={item.color} strokeWidth="2.4" strokeLinejoin="round" strokeLinecap="round" />
          {item.values.map((value, index) => <circle key={index} cx={x(index, item.values.length)} cy={y(value)} r="2.6" fill="#0c0b08" stroke={item.color} strokeWidth="1.8" />)}
        </g>;
      })}
    </svg>
    <div className="mt-1 flex flex-wrap justify-center gap-x-4 gap-y-1">{series.map(item => <span key={item.name} className="flex items-center gap-1.5 text-[11px] text-amber-50/75"><span aria-hidden="true" className="h-2 w-2 rounded-full" style={{ background: item.color }} />{item.name}</span>)}</div>
  </div>;
}

export function RmBarChart({ categories, series, height = 190 }: { categories: string[]; series: { name: string; values: number[]; color: string }[]; height?: number }) {
  const width = 520;
  const max = Math.max(1, ...series.flatMap(item => item.values));
  const innerH = height - 34;
  const groupWidth = (width - 48) / Math.max(1, categories.length);
  const barWidth = Math.min(24, (groupWidth * 0.7) / Math.max(1, series.length));
  return <div className="overflow-x-auto">
    <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`Gráfico de barras: ${categories.join(', ')}`} className="h-auto w-full min-w-[320px]">
      {[0, 0.5, 1].map(ratio => <line key={ratio} x1="40" x2={width - 8} y1={10 + innerH * ratio} y2={10 + innerH * ratio} stroke="rgba(245,185,66,0.14)" strokeDasharray="3 4" />)}
      {categories.map((category, categoryIndex) => {
        const groupX = 44 + categoryIndex * groupWidth + (groupWidth - barWidth * series.length) / 2;
        return <g key={category}>
          {series.map((item, seriesIndex) => {
            const value = item.values[categoryIndex] ?? 0;
            const barH = Math.max(0, (value / max) * innerH);
            return <rect key={item.name} x={groupX + seriesIndex * barWidth} y={10 + innerH - barH} width={Math.max(4, barWidth - 3)} height={barH} rx="3" fill={item.color} />;
          })}
          <text x={groupX + (barWidth * series.length) / 2} y={height - 8} textAnchor="middle" fontSize="9" fill="rgba(254,243,199,0.55)">{category}</text>
        </g>;
      })}
    </svg>
    <div className="mt-1 flex flex-wrap justify-center gap-x-4 gap-y-1">{series.map(item => <span key={item.name} className="flex items-center gap-1.5 text-[11px] text-amber-50/75"><span aria-hidden="true" className="h-2 w-2 rounded-full" style={{ background: item.color }} />{item.name}</span>)}</div>
  </div>;
}

export function RmTabs({ tabs, value, onChange, label }: { tabs: { value: string; label: string; icon?: ReactNode }[]; value: string; onChange: (value: string) => void; label: string }) {
  return <div role="tablist" aria-label={label} className="flex flex-wrap gap-2">
    {tabs.map(tab => <button key={tab.value} role="tab" aria-selected={value === tab.value} type="button" onClick={() => onChange(tab.value)} className={`inline-flex min-h-10 items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/70 ${value === tab.value ? 'border-amber-300 bg-gradient-to-b from-amber-300 to-amber-500 text-[#1a1206] shadow-[0_4px_16px_rgba(245,158,11,0.3)]' : 'border-amber-500/25 bg-black/40 text-amber-100/75 hover:border-amber-400/55 hover:text-amber-200'}`}>{tab.icon}{tab.label}</button>)}
  </div>;
}

export function RmFormInput({ label, ...props }: React.InputHTMLAttributes<HTMLInputElement> & { label: string }) {
  return <label className="block text-xs font-semibold text-amber-100/70">{label}<input {...props} className={`${rmInput} mt-1 min-h-10 ${props.className ?? ''}`} /></label>;
}

export function RmFormSelect({ label, children, ...props }: React.SelectHTMLAttributes<HTMLSelectElement> & { label: string }) {
  return <label className="block text-xs font-semibold text-amber-100/70">{label}<select {...props} className={`${rmInput} mt-1 min-h-10 ${props.className ?? ''}`}>{children}</select></label>;
}

export function RmInlineError({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-400/40 bg-rose-500/10 px-4 py-3 text-xs font-semibold text-rose-200">
    <span>{message}</span>
    {onRetry && <button type="button" onClick={onRetry} className={rmGhostButton}>Tentar novamente</button>}
  </div>;
}

export function RmEmptyState({ title, hint, action }: { title: string; hint?: string; action?: ReactNode }) {
  return <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-amber-500/25 bg-black/25 px-4 py-8 text-center">
    <p className="text-sm font-bold text-amber-50">{title}</p>
    {hint && <p className="mt-1 max-w-md text-xs text-amber-100/55">{hint}</p>}
    {action && <div className="mt-3">{action}</div>}
  </div>;
}

export function RmSkeleton({ rows = 3, className = '' }: { rows?: number; className?: string }) {
  return <div aria-hidden="true" className={`space-y-2.5 ${className}`}>{Array.from({ length: rows }, (_, index) => <div key={index} className="rm-skeleton h-11 rounded-xl" />)}</div>;
}

export { rmLinkPill, rmPanelInset, rmPrimaryButton, rmGhostButton, rmInput };
