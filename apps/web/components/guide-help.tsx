'use client';

import { useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { AssistantExtras } from './assistant-bits';
import { useAssistant } from '../lib/assistant';

const starters = ['Como cadastro um produto?', 'Como faço o fechamento do caixa?', 'Como emito uma nota fiscal?', 'Como libero acesso para um funcionário?'];

// Help button of the RM Assistente: chats, explains the current screen, teaches procedures step by step and answers about the restaurant for the profiles that may see the
// numbers. It guides, it never changes anything; opens from the top bar on any screen and shares its conversation with the dashboard widget and RM Inteligência.
export function GuideHelp() {
  const pathname = usePathname();
  const { messages, busy, send, reset } = useAssistant();
  const [open, setOpen] = useState(false);
  const [question, setQuestion] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => { if (box.current && !box.current.contains(event.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);
  useEffect(() => { endRef.current?.scrollIntoView({ block: 'nearest' }); }, [messages, busy]);

  const ask = (text: string, topicId?: string) => { if (text.trim() && !busy) { setQuestion(''); void send(text, { page: pathname, topicId }); } };
  const lastAssistant = [...messages].reverse().find(message => message.role === 'assistant');

  return <div ref={box} className="relative">
    <button type="button" onClick={() => setOpen(value => !value)} aria-expanded={open} aria-label="Ajuda: aprender a usar esta tela" title="Ajuda: aprender a usar esta tela" className="grid h-10 w-10 place-items-center rounded-lg border border-white/15 text-sm font-bold text-brand-300 hover:bg-white/10">?</button>
    {open && <div role="dialog" aria-label="RM Assistente — ajuda" className="absolute right-0 z-50 mt-2 flex max-h-[80vh] w-[26rem] max-w-[92vw] flex-col rounded-xl border border-white/15 bg-neutral-950 p-3 text-sm text-white shadow-xl">
      <div className="mb-2 flex items-center justify-between"><strong>RM Assistente — converse, aprenda e consulte</strong>
        <span className="flex gap-3">{messages.length > 0 && <button type="button" className="text-xs text-neutral-400 hover:text-white" onClick={reset}>Nova conversa</button>}<button type="button" className="text-xs text-neutral-400 hover:text-white" onClick={() => setOpen(false)}>Fechar</button></span></div>
      <div className="mb-2 flex flex-wrap gap-1.5">
        <button type="button" disabled={busy} onClick={() => ask('Explicar esta tela')} className="rounded-full border border-brand-500/50 bg-brand-500/10 px-2.5 py-1 text-xs text-brand-200 hover:bg-brand-500/20">📍 Explicar esta tela</button>
        {starters.map(item => <button key={item} type="button" disabled={busy} onClick={() => ask(item)} className="rounded-full border border-white/20 px-2.5 py-1 text-xs text-neutral-200 hover:bg-white/10">{item}</button>)}
      </div>
      <div role="log" aria-live="polite" className="min-h-24 flex-1 space-y-2 overflow-y-auto rounded-lg bg-white/5 p-2">
        {messages.length === 0 && <p className="text-xs text-neutral-300">Oi! 👋 Eu sou o RM Assistente. Pode conversar comigo, perguntar como fazer qualquer tarefa (ex.: &ldquo;como cadastro um fornecedor?&rdquo;), pedir para explicar a tela em que você está ou consultar os números do restaurante. Eu oriento e consulto; não altero nada no sistema.</p>}
        {messages.map(message => <div key={message.id} className={message.role === 'user' ? 'ml-auto max-w-[90%] rounded-xl bg-brand-500 px-3 py-1.5 text-xs font-medium text-neutral-950' : 'rounded-xl border border-white/10 bg-neutral-900 px-3 py-2 text-xs text-neutral-100'}>
          <p className="whitespace-pre-line">{message.text}</p>
          {message.role === 'assistant' && <AssistantExtras message={message} tone="dark" busy={busy} onSend={ask} onNavigate={() => setOpen(false)} showSuggestions={message === lastAssistant} />}
        </div>)}
        {busy && <p className="text-xs text-neutral-400">Escrevendo…</p>}
        <div ref={endRef} />
      </div>
      <form className="mt-2 flex gap-2" onSubmit={event => { event.preventDefault(); ask(question); }}>
        <input aria-label="Mensagem para o RM Assistente" value={question} maxLength={500} onChange={event => setQuestion(event.target.value)} placeholder="Converse ou pergunte como fazer algo…" className="min-w-0 flex-1 rounded-lg border border-white/20 bg-neutral-900 px-3 py-2 text-xs text-white placeholder:text-neutral-500" />
        <button disabled={busy || !question.trim()} className="rounded-lg bg-brand-500 px-3 py-2 text-xs font-semibold text-neutral-950 disabled:opacity-50">Enviar</button>
      </form>
    </div>}
  </div>;
}
