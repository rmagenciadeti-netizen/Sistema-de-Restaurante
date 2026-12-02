'use client';

import Link from './nav-link';
import type { ChatMessage } from '../lib/assistant';

// What can follow an assistant answer — remarks, shortcuts to the screens it mentions, related lessons and suggested next questions — drawn the same way in the
// help pop-up (dark), the dashboard widget and the RM Inteligência tab (light).
const styles = {
  dark: { note: 'mt-2 text-[10px] text-neutral-500', link: 'font-semibold text-brand-300 underline', chip: 'rounded-full border border-white/20 px-2 py-0.5 text-[11px] text-neutral-200 hover:bg-white/10 disabled:opacity-50', related: 'rounded-full border border-brand-500/50 bg-brand-500/10 px-2 py-0.5 text-[11px] text-brand-200 hover:bg-brand-500/20 disabled:opacity-50' },
  light: { note: 'mt-1 text-xs text-slate-500', link: 'font-semibold text-brand-700 underline hover:text-brand-600', chip: 'rounded-full border border-slate-300 bg-white px-2.5 py-0.5 text-xs text-slate-700 hover:border-brand-400 hover:bg-brand-50 disabled:opacity-50', related: 'rounded-full border border-brand-500/40 bg-brand-50 px-2.5 py-0.5 text-xs font-medium text-brand-700 hover:border-brand-500 disabled:opacity-50' },
} as const;

export function AssistantExtras({ message, tone, busy, onSend, onNavigate, showSuggestions = true }: {
  message: ChatMessage; tone: keyof typeof styles; busy: boolean; onSend: (text: string, topicId?: string) => void; onNavigate?: () => void; showSuggestions?: boolean;
}) {
  const style = styles[tone];
  const notes = message.notes ?? []; const links = message.links ?? []; const related = message.related ?? []; const suggestions = showSuggestions ? message.suggestions ?? [] : [];
  if (notes.length + links.length + related.length + suggestions.length === 0) return null;
  return <div className="mt-2 space-y-1.5">
    {links.length > 0 && <p className="flex flex-wrap gap-x-3 gap-y-1 text-xs">{links.map(link => <Link key={link.href} href={link.href} onClick={onNavigate} className={style.link}>Abrir {link.label} ›</Link>)}</p>}
    {related.length > 0 && <div className="flex flex-wrap gap-1">{related.map(item => <button key={item.id} type="button" disabled={busy} onClick={() => onSend(item.title, item.id)} className={style.related}>{item.title}</button>)}</div>}
    {suggestions.length > 0 && <div className="flex flex-wrap gap-1">{suggestions.map(item => <button key={item} type="button" disabled={busy} onClick={() => onSend(item)} className={style.chip}>{item}</button>)}</div>}
    {notes.map(note => <p key={note} className={style.note}>ℹ {note}</p>)}
  </div>;
}
