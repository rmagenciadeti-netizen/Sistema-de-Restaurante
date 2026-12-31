'use client';

import { useState, type FormEvent } from 'react';
import { api } from '../lib/api';

type Reply = { reply: string; notes?: string[] };

const QUICK = [
  { label: 'Resumo da venda', ask: 'Resuma a venda atual do PDV e diga o total.' },
  { label: 'Sugerir combo', ask: 'Sugira um combo com os itens do carrinho atual.' },
  { label: 'Ajuda no caixa', ask: 'Como fechar o caixa com segurança?' },
];

export function PdvRobotPanel({ items, total }: { items: string[]; total: number }) {
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState('');
  const [notes, setNotes] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function ask(text: string) {
    const message = text.trim().slice(0, 500);
    if (!message || busy) return;
    setBusy(true); setError('');
    try {
      const sale = items.length ? ` Venda atual no PDV (${items.length} itens, total ${total.toFixed(2)}): ${items.slice(0, 12).join('; ')}.` : ' Venda atual no PDV ainda sem itens.';
      const reply = await api<Reply>('/assistant/chat', { method: 'POST', body: JSON.stringify({ message: `${message}${sale}`.slice(0, 500), context: { greeted: true }, page: '/pdv' }) });
      setAnswer(reply.reply); setNotes(reply.notes ?? []); setQuestion('');
    } catch { setError('O RM Robô IA não conseguiu responder agora. Tente novamente.'); }
    finally { setBusy(false); }
  }

  function submit(event: FormEvent) { event.preventDefault(); void ask(question); }

  return (
    <section aria-label="RM Robô IA" className="rounded-xl border border-[var(--pdv-border)] bg-black/25 p-2">
      <p className="text-xs font-bold text-[var(--pdv-gold-soft)]">RM Robô IA</p>
      <div className="mt-1.5 flex flex-wrap gap-1.5">
        {QUICK.map(item => <button key={item.label} type="button" disabled={busy} onClick={() => { void ask(item.ask); }} className="pdv-pay-chip">{item.label}</button>)}
      </div>
      <form onSubmit={submit} className="mt-1.5 flex gap-1.5">
        <input value={question} maxLength={400} onChange={event => setQuestion(event.target.value)} placeholder="Pergunte ao robô sobre a venda..." aria-label="Pergunta ao RM Robô IA" className="pdv-input !min-h-10 flex-1 text-xs" />
        <button type="submit" disabled={busy || !question.trim()} className="pdv-pay-chip pdv-pay-chip-active">{busy ? '...' : 'Perguntar'}</button>
      </form>
      {error && <p role="alert" className="mt-1.5 text-xs text-red-300">{error}</p>}
      {answer && <div className="mt-1.5 rounded-lg bg-black/40 p-2 text-xs text-white"><p className="whitespace-pre-line">{answer}</p>{notes.length > 0 && <ul className="mt-1 list-disc pl-4 text-[11px] text-[var(--pdv-muted)]">{notes.map(note => <li key={note}>{note}</li>)}</ul>}</div>}
    </section>
  );
}
