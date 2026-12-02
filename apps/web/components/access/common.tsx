'use client';

import { useEffect, useId, useRef } from 'react';
import { Badge } from '../ui';
import { statusLabels } from '../../lib/access-ui';
import { buttonClass, secondaryButtonClass } from '../app-shell';

// Small shared pieces of the users / groups / permissions screens.

export function GroupAvatar({ color, icon, size = 'md' }: { color?: string | null; icon?: string | null; size?: 'sm' | 'md' | 'lg' }) {
  const box = size === 'sm' ? 'h-7 w-7 text-sm' : size === 'lg' ? 'h-12 w-12 text-2xl' : 'h-9 w-9 text-lg';
  return <span aria-hidden="true" className={`grid shrink-0 place-items-center rounded-full border border-black/10 shadow-sm ${box}`} style={{ backgroundColor: color ?? '#C9A227' }}>{icon ?? '👥'}</span>;
}

export function GroupChip({ group }: { group: { name: string; color?: string | null; icon?: string | null } | null | undefined }) {
  if (!group) return <span className="text-xs text-slate-400">—</span>;
  return <span className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-slate-200 bg-white py-0.5 pl-0.5 pr-2.5 text-xs font-semibold text-slate-800"><GroupAvatar color={group.color} icon={group.icon} size="sm" /><span className="truncate">{group.name}</span></span>;
}

export function StatusBadge({ status }: { status: string }) {
  return <Badge tone={status === 'ACTIVE' ? 'green' : status === 'BLOCKED' ? 'red' : 'neutral'}>{statusLabels[status] ?? status}</Badge>;
}

const focusable = 'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href]';

// Modal with the same behaviour as the password-release dialog: focus moves in, Tab stays inside, Escape and a click outside close it.
export function Modal({ title, onClose, children, wide = false }: { title: string; onClose: () => void; children: React.ReactNode; wide?: boolean }) {
  const titleId = useId();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLElement>(focusable)?.focus();
    return () => { previous?.focus?.(); };
  }, []);
  function onKeyDown(event: React.KeyboardEvent) {
    if (event.key === 'Escape') { event.stopPropagation(); onClose(); return; }
    if (event.key !== 'Tab') return;
    const nodes = Array.from(ref.current?.querySelectorAll<HTMLElement>(focusable) ?? []);
    if (nodes.length === 0) return;
    const first = nodes[0]; const last = nodes[nodes.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  }
  return <div className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-black/60 p-4" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div ref={ref} role="dialog" aria-modal="true" aria-labelledby={titleId} onKeyDown={onKeyDown} className={`w-full ${wide ? 'max-w-2xl' : 'max-w-md'} rounded-2xl border border-brand-500/40 bg-white p-5 shadow-2xl`}>
      <h2 id={titleId} className="text-lg font-bold text-slate-900">{title}</h2>
      {children}
    </div>
  </div>;
}

// Bar that stays at the bottom of the screen while there is something to save (reachable with a thumb on a phone).
export function SaveBar({ visible, summary, busy, onSave, onDiscard, saveLabel = 'Salvar alterações' }: { visible: boolean; summary: React.ReactNode; busy: boolean; onSave: () => void; onDiscard: () => void; saveLabel?: string }) {
  if (!visible) return null;
  return <div role="region" aria-label="Alterações pendentes" className="sticky bottom-3 z-30 mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-400/70 bg-neutral-950 px-4 py-3 text-white shadow-[0_8px_30px_rgb(0_0_0/0.35)]">
    <p className="min-w-0 text-sm"><span aria-hidden="true" className="mr-1.5 text-amber-400">●</span>{summary}</p>
    <div className="flex shrink-0 gap-2">
      <button type="button" onClick={onDiscard} disabled={busy} className={`${secondaryButtonClass} !border-white/25 !bg-transparent !text-neutral-200 hover:!bg-white/10`}>Descartar</button>
      <button type="button" onClick={onSave} disabled={busy} className={buttonClass}>{busy ? 'Salvando…' : saveLabel}</button>
    </div>
  </div>;
}
