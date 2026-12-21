'use client';

import type { InputHTMLAttributes, ReactNode, SelectHTMLAttributes } from 'react';

// Dark-surface counterparts of the shared app-shell controls, used EXCLUSIVELY inside the RM Central de
// Integrações: the reference design keeps this whole module on the dark chrome (black/graphite surfaces with
// gold accents), while every other module keeps the shared light panels untouched. Nothing here changes the
// global theme — these are page-scoped equivalents with the same props/behaviour of the components they mirror.

export const darkPanel = 'rounded-2xl border border-brand-500/25 bg-[#14130e]/90 p-5 sm:p-6';

export const darkSecondaryButton = 'rounded-xl border border-white/15 bg-white/5 px-3 py-2 text-sm font-medium text-slate-200 transition hover:border-brand-400/60 hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-50';

const darkInputClass = 'mt-1 w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2.5 text-white outline-none transition placeholder:text-slate-500 focus:border-brand-500 focus:ring-2 focus:ring-brand-500/15';

export function DarkField({ label, ...props }: InputHTMLAttributes<HTMLInputElement> & { label: string }) {
  return <label className="block text-sm font-medium text-slate-200">{label}<input {...props} className={`${darkInputClass} ${props.className ?? ''}`} /></label>;
}

export function DarkSelect({ label, children, ...props }: SelectHTMLAttributes<HTMLSelectElement> & { label: string }) {
  return <label className="block text-sm text-slate-200">{label}<select {...props} className={`${darkInputClass} ${props.className ?? ''}`}>{children}</select></label>;
}

export function DarkCheck({ label, ...props }: InputHTMLAttributes<HTMLInputElement> & { label: string }) {
  return <label className="flex items-center gap-2 text-sm text-slate-200"><input type="checkbox" {...props} className="h-4 w-4 accent-brand-500" />{label}</label>;
}

export function DarkNotice({ message, kind = 'error' }: { message: string; kind?: 'error' | 'success' }) {
  return <div role="status" className={`mb-4 rounded-xl border px-4 py-3 text-sm ${kind === 'error' ? 'border-red-400/30 bg-red-500/10 text-red-200' : 'border-emerald-400/30 bg-emerald-500/10 text-emerald-200'}`}>{message}</div>;
}

export function DarkDataTable({ columns, children, footer }: { columns: { label: string; className?: string }[]; children: ReactNode; footer?: ReactNode }) {
  return <div className="overflow-hidden rounded-2xl border border-white/10 bg-[#14130e]/90">
    <div className="overflow-x-auto"><table className="w-full min-w-[560px] text-left text-sm">
      <thead className="bg-black/40 text-[11px] font-semibold uppercase tracking-wider text-brand-300"><tr>{columns.map(column => <th key={column.label} scope="col" className={`px-4 py-3 ${column.className ?? ''}`}>{column.label}</th>)}</tr></thead>
      <tbody className="divide-y divide-white/5 text-slate-200 [&_td]:px-4 [&_td]:py-3 [&_tr:hover]:bg-white/5">{children}</tbody>
    </table></div>
    {footer && <div className="border-t border-white/10 px-4 py-2 text-right text-xs text-slate-500">{footer}</div>}
  </div>;
}

export function DarkEmptyState({ icon = '📭', title, hint, action }: { icon?: string; title: string; hint?: string; action?: ReactNode }) {
  return <div className="grid place-items-center rounded-2xl border border-dashed border-white/15 bg-black/20 px-6 py-12 text-center">
    <span aria-hidden="true" className="text-4xl">{icon}</span>
    <p className="mt-3 font-semibold text-white">{title}</p>
    {hint && <p className="mt-1 max-w-md text-sm text-slate-400">{hint}</p>}
    {action && <div className="mt-4">{action}</div>}
  </div>;
}
