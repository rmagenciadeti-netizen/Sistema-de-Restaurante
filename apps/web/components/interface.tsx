'use client';

import { useState, type ReactNode } from 'react';
import { Badge } from './ui';
import { friendlyError, helpFor, statusMeta, type FriendlyError, type StatusKind, type Tone } from '../lib/interface';

const TONE_BADGE: Record<Tone, 'green' | 'amber' | 'red' | 'blue' | 'neutral' | 'gold'> = {
  green: 'green', amber: 'amber', red: 'red', blue: 'blue', neutral: 'neutral', gold: 'gold',
};

// Status always shows icon + words + colour, so it is readable without colour and without the system code.
export function StatusBadge({ code, kind = 'order', label }: { code: string | null | undefined; kind?: StatusKind; label?: string }) {
  const meta = statusMeta(code, kind);
  return <span title={meta.description} aria-label={`${label ?? meta.label}: ${meta.description}`} className="inline-flex items-center gap-1.5">
    <span aria-hidden="true">{meta.icon}</span><Badge tone={TONE_BADGE[meta.tone]}>{label ?? meta.label}</Badge>
  </span>;
}

// Contextual help in plain Portuguese, collapsed so it does not clutter the screen.
export function HelpBox({ topic, open = false }: { topic: string; open?: boolean }) {
  const help = helpFor(topic);
  if (!help) return null;
  return <details open={open} className="rounded-xl border border-brand-200 bg-brand-50/60 p-3 text-sm text-slate-800">
    <summary className="cursor-pointer font-semibold text-brand-800">{help.title}</summary>
    <p className="mt-2 text-slate-700">{help.summary}</p>
    <ol className="mt-2 list-decimal space-y-1 pl-5 text-slate-700">{help.steps.map(step => <li key={step}>{step}</li>)}</ol>
  </details>;
}

// Friendly error card: what happened, what was kept, what to do next, optional retry and technical detail collapsed.
export function ErrorNotice({ error, onRetry, retryLabel = 'Tentar novamente', fallback }: { error: unknown; onRetry?: () => void; retryLabel?: string; fallback?: string }) {
  const friendly: FriendlyError = friendlyError(error ?? fallback);
  return <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-900">
    <p className="font-bold">{friendly.title}</p>
    {friendly.what && <p className="mt-1">{friendly.what}</p>}
    <p className="mt-2 text-red-800">{friendly.kept}</p>
    <p className="mt-1 text-red-800"><strong>O que fazer:</strong> {friendly.next}</p>
    <div className="mt-3 flex flex-wrap items-center gap-2">
      {onRetry && <button type="button" onClick={onRetry} className="rounded-xl border border-red-300 bg-white px-3 py-1.5 text-sm font-semibold text-red-800 hover:bg-red-100">{retryLabel}</button>}
      {friendly.technical && friendly.technical !== friendly.what && <details className="text-xs text-red-700/80"><summary className="cursor-pointer">Detalhes técnicos</summary><p className="mt-1 break-words">{friendly.technical}</p></details>}
    </div>
  </div>;
}

// Step-by-step guided task: one visible step at a time with clear "next/back" wording.
export function GuidedWizard({ title, steps, footer }: { title: string; steps: { title: string; content: ReactNode }[]; footer?: ReactNode }) {
  const [index, setIndex] = useState(0);
  const current = steps[Math.min(index, steps.length - 1)];
  return <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5" aria-label={title}>
    <h3 className="text-base font-bold text-slate-900">{title}</h3>
    <ol className="mt-3 flex flex-wrap gap-2" aria-label="Etapas">
      {steps.map((step, position) => <li key={step.title} className={`rounded-full px-3 py-1 text-xs font-semibold ${position === index ? 'bg-brand-600 text-white' : position < index ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-600'}`}>
        {position + 1}. {step.title}
      </li>)}
    </ol>
    <div className="mt-4 rounded-xl bg-slate-50 p-4 text-sm text-slate-800">{current.content}</div>
    <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
      <button type="button" onClick={() => setIndex(value => Math.max(0, value - 1))} disabled={index === 0} className="rounded-xl border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 disabled:opacity-40">Voltar</button>
      <div className="flex flex-wrap items-center gap-2">
        {footer}
        {index < steps.length - 1 && <button type="button" onClick={() => setIndex(value => Math.min(steps.length - 1, value + 1))} className="rounded-xl bg-brand-600 px-3 py-2 text-sm font-semibold text-white hover:bg-brand-700">Próxima etapa</button>}
      </div>
    </div>
  </section>;
}

export function CopyButton({ text, label = 'Copiar', copiedLabel = 'Copiado ✓' }: { text: string; label?: string; copiedLabel?: string }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { setCopied(false); }
  }
  return <button type="button" onClick={() => void copy()} className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100" aria-label={`${label}: ${text.slice(0, 24)}`}>{copied ? copiedLabel : label}</button>;
}
