'use client';

import { useEffect, useState } from 'react';
import { api, formatDateTime } from '../../lib/api';
import { panelClass } from '../app-shell';
import { ago, friendlyError } from './common';

type Monitor = {
  workerOnline: boolean; lastInboundAt: string | null; lastOutboundAt: string | null;
  last24h: { pending: number; sent: number; failed: number };
  oldestQueuedSeconds: number | null; unhandledInbound: number; averageResponseMs: number | null; responsesMeasured: number;
  failures: { reason: string; total: number }[];
  connectionHistory: { type: 'OPENED' | 'CLOSED'; at: string; code: number | null }[];
  alerts: string[];
};

export function MonitorPanel() {
  const [data, setData] = useState<Monitor | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = () => api<{ monitor?: Monitor }>('/whatsapp/stats')
      .then(result => { if (!cancelled) { setData(result.monitor ?? null); setError(null); } })
      .catch(e => { if (!cancelled) setError(friendlyError(e, 'Não foi possível carregar o monitoramento')); });
    void load();
    const timer = setInterval(() => void load(), 15_000);
    return () => { cancelled = true; clearInterval(timer); };
  }, []);

  if (!data && !error) return null;
  const rows: [string, string][] = data ? [
    ['Serviço do WhatsApp (worker)', data.workerOnline ? 'Ativo' : 'Sem resposta'],
    ['Última mensagem recebida', data.lastInboundAt ? ago(data.lastInboundAt) : 'sem registro'],
    ['Última mensagem enviada', data.lastOutboundAt ? ago(data.lastOutboundAt) : 'sem registro'],
    ['Avisos enviados (24 h)', String(data.last24h.sent)],
    ['Avisos na fila (24 h)', String(data.last24h.pending)],
    ['Envios com falha (24 h)', String(data.last24h.failed)],
    ['Espera mais antiga na fila', data.oldestQueuedSeconds === null ? 'fila vazia' : `${data.oldestQueuedSeconds} s`],
    ['Mensagens de clientes sem processar', String(data.unhandledInbound)],
    ['Tempo médio para gerar a resposta', data.averageResponseMs === null ? 'sem medição' : `${(data.averageResponseMs / 1000).toFixed(1)} s (${data.responsesMeasured} respostas)`],
  ] : [];

  return <section className={`${panelClass} lg:col-span-2`}>
    <h2 className="text-lg font-semibold text-slate-900">Monitoramento</h2>
    {error && <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}
    {data && <>
      {data.alerts.map(alert => <p key={alert} role="alert" className="mt-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2 text-sm text-amber-900">{alert}</p>)}
      <dl className="mt-4 grid gap-2 text-sm text-slate-700 sm:grid-cols-2">
        {rows.map(([label, value]) => <div key={label}><dt className="inline font-semibold">{label}: </dt><dd className="inline">{value}</dd></div>)}
      </dl>
      {data.failures.length > 0 && <><h3 className="mt-4 text-sm font-semibold text-slate-900">Motivos de falha (24 h)</h3>
        <ul className="mt-1 text-sm text-slate-700">{data.failures.map(item => <li key={item.reason}>{item.total}x {item.reason}</li>)}</ul></>}
      {data.connectionHistory.length > 0 && <><h3 className="mt-4 text-sm font-semibold text-slate-900">Conexões e quedas</h3>
        <ul className="mt-1 text-sm text-slate-700">{data.connectionHistory.slice(0, 8).map(event => <li key={`${event.type}-${event.at}`}>{formatDateTime(event.at)}: {event.type === 'OPENED' ? 'conectou' : `caiu${event.code ? ` (código ${event.code})` : ''}`}</li>)}</ul></>}
    </>}
  </section>;
}
