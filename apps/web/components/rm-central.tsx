'use client';

import type { ReactNode } from 'react';

// =====================================================================================================
// RM CENTRAL — linguagem visual compartilhada pelas três telas de referência do proprietário
// (RM Central de Comando, RM Conexão Bancária e Integrações / RM Connect): painéis em grafite/preto,
// fios e brilho dourados, tiles de ícone dourados, tipografia branca/dourada e pílulas de ação com
// acabamento dourado. Somente apresentação: nada aqui chama a API, altera o tema global, o banco ou a
// coluna esquerda (AppShell/sidebar continuam exatamente como estão).
// =====================================================================================================

export type RmIconName =
  | 'monitor' | 'cart' | 'cutlery' | 'users' | 'moneybag' | 'chart' | 'bell' | 'link' | 'bank' | 'document'
  | 'table' | 'lightning' | 'gear' | 'refresh' | 'plus' | 'qr' | 'pos' | 'tef' | 'code' | 'cloud' | 'webhook'
  | 'bag' | 'info' | 'check' | 'alert' | 'clock' | 'arrow-right' | 'box' | 'target' | 'columns';

const ICONS: Record<RmIconName, ReactNode> = {
  monitor: <><rect x="3" y="4" width="18" height="12" rx="2" /><path d="M8 20h8M12 16v4M7 8.5h4M7 11.5h7" /></>,
  cart: <><circle cx="9.5" cy="19.5" r="1.3" /><circle cx="17" cy="19.5" r="1.3" /><path d="M3 4h2l2.4 11.2a1 1 0 0 0 1 .8h8.7a1 1 0 0 0 1-.8L20 7.5H6.2" /></>,
  cutlery: <><path d="M7 3v6.5a2 2 0 0 0 4 0V3M9 11.5V21" /><path d="M16.5 3c-1.6 1.1-2.2 3.1-2 5.2.1 1.5.8 2.6 2 2.6s1.9-1.1 2-2.6c.2-2.1-.4-4.1-2-5.2zM16.5 10.8V21" /></>,
  users: <><circle cx="9" cy="8" r="3" /><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6" /><path d="M16 5.4a3 3 0 0 1 0 5.3M18 14.6c2 .9 3 2.9 3 5.4" /></>,
  moneybag: <><path d="M9 3h6l-1.5 3h-3L9 3z" /><path d="M8.5 6C5.5 8 4 11 4 14a8 8 0 0 0 16 0c0-3-1.5-6-4.5-8" /><path d="M14.5 11.6c-.5-.8-1.4-1.2-2.5-1.2-1.4 0-2.5.8-2.5 2s1 1.6 2.5 1.9 2.5.7 2.5 1.9-1.1 2-2.5 2c-1.1 0-2-.4-2.5-1.2M12 8.9v1.4M12 18.2v1.4" /></>,
  chart: <><path d="M4 20h16" /><path d="M5 15.5l4-5 4 3 6-7" /><path d="M15 6.5h4v4" /></>,
  bell: <><path d="M6 16.5V11a6 6 0 1 1 12 0v5.5l1.5 1.8h-15L6 16.5z" /><path d="M10 20.3a2 2 0 0 0 4 0" /></>,
  link: <><path d="M10 13a5 5 0 0 0 7.5.5l2-2a5 5 0 0 0-7-7l-1.5 1.5" /><path d="M14 11a5 5 0 0 0-7.5-.5l-2 2a5 5 0 0 0 7 7l1.5-1.5" /></>,
  bank: <><path d="M3 9l9-5 9 5" /><path d="M4 9h16M5.5 9v9M9.5 9v9M14.5 9v9M18.5 9v9" /><path d="M3 20.5h18M4 18.5h16" /></>,
  document: <><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5z" /><path d="M14 3v5h5" /><path d="M9 13h6M9 17h4" /></>,
  table: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 9.5h18M3 14.5h18M9.5 4v16" /></>,
  lightning: <><path d="M13 2.5 4.5 13.5H11l-1 8 9-11.5h-6.5l1-7.5z" /></>,
  gear: <><circle cx="12" cy="12" r="3.2" /><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M18.7 5.3l-2.1 2.1M7.4 16.6l-2.1 2.1" /></>,
  refresh: <><path d="M20 11a8 8 0 0 0-14.3-4.9L4 8" /><path d="M4 3.8V8h4.2" /><path d="M4 13a8 8 0 0 0 14.3 4.9L20 16" /><path d="M20 20.2V16h-4.2" /></>,
  plus: <><path d="M12 5v14M5 12h14" /></>,
  qr: <><rect x="3" y="3" width="7" height="7" rx="1" /><rect x="14" y="3" width="7" height="7" rx="1" /><rect x="3" y="14" width="7" height="7" rx="1" /><path d="M14 14h3.2v3.2H14zM20.5 14v.01M14 20.5h.01M17.2 20.5h3.3v-3.3" /></>,
  pos: <><rect x="5" y="2.5" width="14" height="19" rx="2.6" /><rect x="8" y="6" width="8" height="4" rx="1" /><path d="M8.5 14h1M12 14h1M15.5 14h.5M8.5 17.5h1M12 17.5h1M15.5 17.5h.5" /></>,
  tef: <><rect x="4" y="8" width="16" height="12" rx="2" /><path d="M4 12h16M8 4.5h8M8 16h5" /></>,
  code: <><path d="m8 8-4 4 4 4M16 8l4 4-4 4M13.5 5l-3 14" /></>,
  cloud: <><path d="M7 18.5a4.5 4.5 0 1 1 .6-8.95A6 6 0 0 1 19 11.5a3.75 3.75 0 0 1-1.25 7H7z" /><path d="M9.5 14h5M9.5 16.5h5" /></>,
  webhook: <><circle cx="6" cy="17" r="2.2" /><circle cx="18" cy="17" r="2.2" /><circle cx="12" cy="5.5" r="2.2" /><path d="M10.4 7.3 7.2 14.5M13.6 7.3l3.2 7.2M8.2 17h7.6" /></>,
  bag: <><path d="M5 8h14l-1 12H6L5 8z" /><path d="M9 8V6a3 3 0 0 1 6 0v2" /></>,
  info: <><circle cx="12" cy="12" r="9" /><path d="M12 11v5.2M12 7.5v.01" /></>,
  check: <><path d="m5 12.5 4.5 4.5L19 7.5" /></>,
  alert: <><path d="M12 3 2.5 20h19L12 3z" /><path d="M12 9.5v5M12 17.2v.01" /></>,
  clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3.5 2" /></>,
  'arrow-right': <><path d="M5 12h14M13 6l6 6-6 6" /></>,
  box: <><path d="M3 7.5 12 3l9 4.5v9L12 21l-9-4.5v-9z" /><path d="M3 7.5 12 12l9-4.5M12 12v9" /></>,
  target: <><circle cx="12" cy="12" r="8.5" /><circle cx="12" cy="12" r="4.2" /><circle cx="12" cy="12" r="0.8" /></>,
  columns: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M12 4v16" /></>,
};

export function RmIcon({ name, className = 'h-5 w-5' }: { name: RmIconName; className?: string }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className={className}>{ICONS[name]}</svg>;
}

// Currency with Brazilian thousands separator (R$ 8.749,90) — the presentation of the reference layouts. The
// numeric value is exactly the one the API returned; only the formatting changes.
export function money(value: string | number | null | undefined): string {
  const numeric = Number(value ?? 0);
  if (!Number.isFinite(numeric)) return 'R$ 0,00';
  return `R$ ${numeric.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

// Relative time of the alerts list ("Há 15 min") — derived from the real timestamp the API returned.
export function relativeTime(iso: string | null | undefined): string {
  if (!iso) return '';
  const then = new Date(iso).getTime();
  if (!Number.isFinite(then)) return '';
  const minutes = Math.max(0, Math.round((Date.now() - then) / 60_000));
  if (minutes < 1) return 'Agora';
  if (minutes < 60) return `Há ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `Há ${hours} h`;
  const days = Math.round(hours / 24);
  return days === 1 ? 'Há 1 dia' : `Há ${days} dias`;
}

// ---- Peças compartilhadas do layout de referência ----
export const rmPanel = 'relative overflow-hidden rounded-2xl border border-amber-500/25 bg-[#100f0b]/95 shadow-[0_12px_32px_rgba(0,0,0,0.5)] before:pointer-events-none before:absolute before:inset-x-8 before:top-0 before:h-px before:bg-gradient-to-r before:from-transparent before:via-amber-300/70 before:to-transparent';
export const rmPanelInset = 'rounded-xl border border-amber-500/15 bg-black/45';
export const rmPanelTitle = 'flex min-w-0 items-center gap-2 text-[15px] font-extrabold tracking-tight text-white';
export const rmLinkPill = 'inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-amber-400/55 bg-black/50 px-3 py-1 text-[11px] font-bold text-amber-300 transition-colors hover:bg-amber-400/15 hover:text-amber-200';
export const rmPrimaryButton = 'rm-btn inline-flex items-center justify-center gap-1.5 rounded-lg bg-gradient-to-b from-amber-300 to-amber-500 px-4 py-2 text-xs font-black text-[#1a1206] shadow-[0_4px_16px_rgba(245,158,11,0.3)] transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50';
export const rmGoldPillButton = 'rm-btn inline-flex items-center justify-center gap-1.5 rounded-full bg-gradient-to-b from-amber-300 to-amber-500 px-4 py-2 text-xs font-black text-[#1a1206] shadow-[0_4px_16px_rgba(245,158,11,0.3)] transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50';
export const rmGhostButton = 'inline-flex items-center justify-center gap-1.5 rounded-lg border border-amber-400/45 bg-black/50 px-3 py-2 text-xs font-bold text-amber-200 transition hover:bg-amber-400/10 disabled:cursor-not-allowed disabled:opacity-50';
export const rmInput = 'w-full rounded-lg border border-amber-500/25 bg-black/50 px-3 py-2 text-sm text-amber-50 placeholder:text-amber-100/30 focus:border-amber-400 focus:outline-none';

// Gold icon tile: gold gradient with the glyph in near-black, exactly like the reference header/KPI/panel icons.
export function IconTile({ name, size = 'md', tone = 'gold', className = '' }: { name: RmIconName; size?: 'sm' | 'md' | 'lg'; tone?: 'gold' | 'dark'; className?: string }) {
  const box = size === 'lg' ? 'h-14 w-14 rounded-2xl' : size === 'sm' ? 'h-8 w-8 rounded-lg' : 'h-11 w-11 rounded-xl';
  const glyph = size === 'lg' ? 'h-7 w-7' : size === 'sm' ? 'h-4 w-4' : 'h-6 w-6';
  const skin = tone === 'gold'
    ? 'bg-gradient-to-b from-amber-200 via-amber-400 to-amber-600 text-[#1c1305] shadow-[0_0_22px_rgba(245,158,11,0.35),inset_0_1px_0_rgba(255,255,255,0.55)]'
    : 'border border-amber-400/55 bg-[#1a1508] text-amber-300 shadow-[0_0_16px_rgba(245,158,11,0.16)]';
  return <span aria-hidden="true" className={`inline-flex shrink-0 items-center justify-center ${box} ${skin} ${className}`}><RmIcon name={name} className={glyph} /></span>;
}

// Module header of the reference: glowing gold streaks, gold icon tile, white/gold italic title, subtitle and the
// right-hand column (the "Sistema Online" pill + extras). Presentation only — the real data is passed by the page.
export function CentralHeader({ icon, title, subtitle, children }: { icon: RmIconName; title: ReactNode; subtitle: string; children?: ReactNode }) {
  return <header className="relative mb-5 overflow-hidden rounded-3xl border border-amber-500/25 bg-gradient-to-r from-[#191409] via-[#100e09] to-[#0d0c09] px-5 py-5 shadow-[0_14px_40px_rgba(0,0,0,0.45)] sm:px-6">
    <span aria-hidden="true" className="pointer-events-none absolute -right-16 -top-24 h-44 w-96 rounded-full bg-[radial-gradient(ellipse_at_center,rgba(245,180,60,0.22),transparent_68%)] blur-2xl" />
    <span aria-hidden="true" className="pointer-events-none absolute right-[8%] top-[38%] h-10 w-[34rem] -translate-y-1/2 rotate-[-4deg] bg-[linear-gradient(90deg,transparent,rgba(250,204,21,0.14),rgba(255,230,150,0.4),rgba(250,204,21,0.12),transparent)] opacity-60 blur-[3px]" />
    <span aria-hidden="true" className="pointer-events-none absolute right-[16%] top-[64%] h-px w-[26rem] rotate-[-4deg] bg-gradient-to-r from-transparent via-amber-200/60 to-transparent" />
    <span aria-hidden="true" className="pointer-events-none absolute inset-x-6 bottom-0 h-px bg-gradient-to-r from-transparent via-amber-300/70 to-transparent" />
    <div className="relative flex flex-wrap items-center justify-between gap-4">
      <div className="flex min-w-0 items-center gap-4">
        <IconTile name={icon} size="lg" />
        <div className="min-w-0">
          <h1 className="text-2xl font-black italic tracking-tight text-white lg:text-[32px]">{title}</h1>
          <p className="mt-0.5 text-sm text-amber-100/60">{subtitle}</p>
        </div>
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1.5">{children}</div>
    </div>
  </header>;
}

// "Sistema Online" pill of the reference: green (proved online), amber (checking), red (degraded) + real date/time.
export function SystemStatusPill({ online, clock, label }: { online: boolean | null; clock: string; label?: string }) {
  const tone = online === false ? 'border-red-400/40 text-red-300' : online === null ? 'border-amber-400/35 text-amber-200/80' : 'border-emerald-400/45 text-emerald-300';
  const dot = online === false ? 'bg-red-400' : online === null ? 'bg-amber-400/80' : 'bg-emerald-400';
  const text = label ?? (online === false ? 'Instabilidade detectada' : online === null ? 'Verificando sistema…' : 'Sistema Online');
  return <span className={`inline-flex items-center gap-2 rounded-xl border bg-black/55 px-3 py-1.5 ${tone}`}>
    <span className={`h-2 w-2 shrink-0 rounded-full ${dot} ${online === null ? '' : 'animate-pulse'}`} aria-hidden="true" />
    <span className="text-left leading-tight">
      <span className="block text-[11px] font-black uppercase tracking-wider text-white">{text}</span>
      <span className="block text-[10px] font-medium tabular-nums text-amber-100/55">{clock}</span>
    </span>
  </span>;
}

// Gold circle with the arrow used on the bottom cards of the reference (PIX e Fiscal / POS / TEF, etc.).
export function GoldArrowCircle() {
  return <span aria-hidden="true" className="grid h-9 w-9 shrink-0 place-items-center rounded-full border border-amber-300/70 bg-gradient-to-b from-amber-300 to-amber-500 text-[#1a1206] shadow-[0_0_18px_rgba(245,158,11,0.3)] transition-transform group-hover:translate-x-0.5"><RmIcon name="arrow-right" className="h-4 w-4" /></span>;
}


