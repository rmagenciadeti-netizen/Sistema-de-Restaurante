'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { api, errorMessage, formatDateTime, ListResponse } from '../lib/api';
import { buttonClass, Notice, panelClass, secondaryButtonClass } from './app-shell';

type OutboxOverview = {
  totals: { total: number; sent: number; delivered: number; pending: number; processing: number; queued: number; unsent: number; failed: number; permanentFailed: number; expired: number; recovered: number };
  campaignsWithUnsent: number;
  session: { connected: boolean; channel: string; status: string; phone: string | null; lastError: string | null; message: string };
};

type UnsentMessage = {
  id: string; recipientName: string | null; toPhone: string; campaignName: string; content: string;
  attemptedAt: string; createdAt: string; attempts: number; lastError: string | null;
  status: string; statusLabel: string; canRetry: boolean;
  error: { code: string; message: string; guidance: string; recoverable: boolean; technical: string | null } | null;
};

type RetryResult = { ok: boolean; disconnected?: boolean; recovered?: number; queued?: number; remaining?: number; message: string; delivery?: { sent: number; failed: number; pending: number; channel: string } };

const FILTERS: { key: 'unsent' | 'processing' | 'sent' | 'delivered' | 'expired'; label: string }[] = [
  { key: 'unsent', label: 'Não enviadas' },
  { key: 'processing', label: 'Em processamento' },
  { key: 'expired', label: 'Expiradas' },
  { key: 'sent', label: 'Enviadas' },
  { key: 'delivered', label: 'Entregues' },
];

const toneFor = (status: string) => {
  if (status === 'ENTREGUE' || status === 'ENVIADO') return 'border-emerald-200 bg-emerald-50 text-emerald-800';
  if (status === 'PENDENTE' || status === 'ENVIANDO') return 'border-amber-200 bg-amber-50 text-amber-800';
  return 'border-red-200 bg-red-50 text-red-800';
};

export function UnsentMessagesPanel() {
  const [overview, setOverview] = useState<OutboxOverview | null>(null);
  const [filter, setFilter] = useState<'unsent' | 'processing' | 'sent' | 'delivered' | 'expired'>('unsent');
  const [items, setItems] = useState<UnsentMessage[]>([]);
  const [total, setTotal] = useState(0);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; kind: 'error' | 'success' } | null>(null);
  const filterRef = useRef(filter);
  filterRef.current = filter;
  const searchRef = useRef(search);
  searchRef.current = search;

  const loadMessages = useCallback(async () => {
    const params = new URLSearchParams({ status: filterRef.current, limit: '100' });
    if (searchRef.current.trim()) params.set('search', searchRef.current.trim());
    const data = await api<ListResponse<UnsentMessage>>(`/whatsapp/comunicacao/outbox/messages?${params.toString()}`);
    setItems(data.items);
    setTotal(data.total);
  }, []);

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const [overviewData] = await Promise.all([
        api<OutboxOverview>('/whatsapp/comunicacao/outbox/overview'),
        loadMessages(),
      ]);
      setOverview(overviewData);
    } catch (e) {
      if (!silent) setNotice({ text: errorMessage(e, 'Não foi possível carregar as mensagens.'), kind: 'error' });
    } finally {
      if (!silent) setLoading(false);
    }
  }, [loadMessages]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => { void loadMessages().catch(() => undefined); }, [filter, loadMessages]);

  const active = (overview?.totals.processing ?? 0) + (overview?.totals.pending ?? 0) > 0;
  useEffect(() => {
    if (!active && !busy) return;
    const timer = setInterval(() => { void load(true); }, 3000);
    return () => clearInterval(timer);
  }, [active, busy, load]);

  async function sendQueue() {
    setBusy(true); setNotice(null);
    try {
      const result = await api<RetryResult>('/whatsapp/comunicacao/outbox/retry', { method: 'POST', body: JSON.stringify({}) });
      setNotice({ text: result.message, kind: result.ok ? 'success' : 'error' });
      await load(true);
    } catch (e) {
      setNotice({ text: errorMessage(e, 'Não foi possível recuperar a fila.'), kind: 'error' });
    } finally { setBusy(false); }
  }

  async function retryOne(id: string) {
    setBusy(true); setNotice(null);
    try {
      const result = await api<RetryResult>(`/whatsapp/comunicacao/outbox/messages/${id}/retry`, { method: 'POST' });
      setNotice({ text: result.message, kind: result.ok ? 'success' : 'error' });
      await load(true);
    } catch (e) {
      setNotice({ text: errorMessage(e, 'Não foi possível tentar novamente.'), kind: 'error' });
    } finally { setBusy(false); }
  }

  const totals = overview?.totals;

  return (
    <section className={`${panelClass} mb-6`}>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Mensagens não enviadas</h2>
          <p className="text-sm text-slate-600">Acompanhe os envios, veja o motivo real de cada falha e recupere a fila.</p>
        </div>
        <button type="button" className={buttonClass} onClick={() => void sendQueue()} disabled={busy} title="Reenviar agora todas as mensagens recuperáveis">
          {busy ? 'Enviando…' : 'ENVIAR FILA'}
        </button>
      </div>

      {notice && <div className="mb-4"><Notice message={notice.text} kind={notice.kind} /></div>}

      {overview && !overview.session.connected && (
        <div className="mb-4 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900" role="alert">
          {overview.session.message}
        </div>
      )}

      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
        <Metric label="Enviadas" value={totals?.sent ?? 0} />
        <Metric label="Entregues" value={totals?.delivered ?? 0} hint="Confirmadas pelo WhatsApp" />
        <Metric label="Em processamento" value={(totals?.pending ?? 0) + (totals?.processing ?? 0)} />
        <Metric label="Não enviadas" value={totals?.unsent ?? 0} tone="amber" />
        <Metric label="Falha definitiva" value={totals?.permanentFailed ?? 0} tone="red" />
        <Metric label="Expiradas" value={totals?.expired ?? 0} />
        <Metric label="Recuperadas" value={totals?.recovered ?? 0} tone="green" hint="Após reenvio" />
      </div>
      {(overview?.campaignsWithUnsent ?? 0) > 0 && (
        <p className="mb-4 text-sm text-amber-800">{overview?.campaignsWithUnsent} campanha(s) com mensagens não enviadas.</p>
      )}

      <div className="mb-4 flex flex-wrap items-center gap-2">
        {FILTERS.map(item => (
          <button key={item.key} type="button" onClick={() => setFilter(item.key)} aria-current={filter === item.key ? 'page' : undefined}
            className={`rounded-lg border px-3 py-1.5 text-sm ${filter === item.key ? 'border-brand-500 bg-brand-500 text-neutral-950' : 'border-slate-300 bg-white text-slate-700'}`}>
            {item.label}
          </button>
        ))}
        <form className="ml-auto flex w-full gap-2 sm:w-auto" onSubmit={event => { event.preventDefault(); void loadMessages(); }}>
          <input value={search} onChange={event => setSearch(event.target.value)} placeholder="Buscar por nome ou número" className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm sm:w-56" />
          <button type="submit" className={secondaryButtonClass}>Buscar</button>
        </form>
      </div>

      {loading && items.length === 0 ? <p className="text-sm text-slate-500">Carregando…</p> : null}
      {!loading && items.length === 0 ? <p className="text-sm text-slate-500">{filter === 'unsent' ? 'Nenhuma mensagem não enviada.' : 'Nenhuma mensagem nesta lista.'}</p> : null}

      <div className="space-y-3">
        {items.map(item => (
          <article key={item.id} className="rounded-xl border border-slate-200 bg-white p-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="font-medium text-slate-900">{item.recipientName || 'Destinatário sem nome'}</p>
                <p className="text-sm text-slate-600">{item.toPhone} · {item.campaignName}</p>
              </div>
              <span className={`rounded-full border px-2 py-0.5 text-xs font-medium ${toneFor(item.status)}`}>{item.statusLabel}</span>
            </div>
            <p className="mt-2 whitespace-pre-wrap break-words rounded-lg bg-slate-50 p-2 text-sm text-slate-800">{item.content || '(sem conteúdo)'}</p>
            {item.error ? (
              <div className="mt-2 rounded-lg border border-red-200 bg-red-50 p-2 text-sm text-red-900">
                <p className="font-medium">{item.error.message}</p>
                <p className="mt-1 text-red-800">{item.error.guidance}</p>
              </div>
            ) : item.status === 'ENVIANDO' || item.status === 'PENDENTE' ? (
              <p className="mt-2 text-sm text-amber-800">Aguardando confirmação de envio pelo WhatsApp.</p>
            ) : null}
            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
              <span>Tentativa: {formatDateTime(item.attemptedAt)}</span>
              <span>Tentativas: {item.attempts}</span>
              {item.canRetry && (
                <button type="button" className={`${secondaryButtonClass} !px-2 !py-1 text-xs`} onClick={() => void retryOne(item.id)} disabled={busy}>TENTAR NOVAMENTE</button>
              )}
            </div>
            {item.lastError && (
              <details className="mt-2 text-xs text-slate-500">
                <summary className="cursor-pointer">Detalhes técnicos</summary>
                <p className="mt-1 break-all font-mono">{item.error?.code ?? 'UNKNOWN'} · {item.lastError}</p>
              </details>
            )}
          </article>
        ))}
      </div>
      {total > items.length && <p className="mt-3 text-xs text-slate-500">Mostrando {items.length} de {total} mensagens.</p>}
    </section>
  );
}

function Metric({ label, value, hint, tone }: { label: string; value: number; hint?: string; tone?: 'amber' | 'red' | 'green' }) {
  const color = tone === 'red' ? 'text-red-700' : tone === 'green' ? 'text-emerald-700' : tone === 'amber' ? 'text-amber-700' : 'text-slate-900';
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-3">
      <p className="text-xs text-slate-600">{label}</p>
      <p className={`text-xl font-semibold ${color}`}>{value}</p>
      {hint && <p className="text-[11px] text-slate-500">{hint}</p>}
    </div>
  );
}
