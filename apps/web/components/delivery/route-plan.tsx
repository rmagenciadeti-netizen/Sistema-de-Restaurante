'use client';

import { useCallback, useEffect, useState } from 'react';
import { api, errorMessage } from '../../lib/api';
import { panelClass } from '../app-shell';

// EVOLUTION 2027 — Roteiro sugerido de entregas (RM Delivery). Lê GET /delivery/routes: entregas em
// aberto agrupadas por zona e ordenadas por tempo de espera. Não altera jobs nem calcula distância.
type RouteGroup = { zoneId: string | null; zoneName: string; estimatedMinutes: number | null; jobs: { orderId: string; code: string; waitingMinutes: number; suggestedSequence: number }[] };
type RoutePlan = { groups: RouteGroup[]; unassignedZone: number; oldestWaitingMinutes: number; generatedAt: string };

export function DeliveryRoutePlan() {
  const [plan, setPlan] = useState<RoutePlan | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try { setPlan(await api<RoutePlan>('/delivery/routes')); }
    catch (cause) { setError(errorMessage(cause, 'Erro ao carregar o roteiro de entregas')); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  return <section className={`${panelClass} mb-6`}>
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-lg font-semibold">Roteiro sugerido (por zona e tempo de espera)</h2>
      <button type="button" onClick={() => void load()} disabled={loading} className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 disabled:opacity-50">{loading ? 'Atualizando…' : 'Atualizar'}</button>
    </div>
    <p className="mb-4 text-sm text-slate-600">Agrupa as entregas em aberto por zona e sugere começar pela mais antiga. O tempo estimado vem da zona configurada; não há cálculo de distância no mapa.</p>
    {error && <p className="text-sm text-red-600">{error}</p>}
    {!error && plan?.groups.length === 0 && <p className="text-sm text-slate-500">Nenhuma entrega em aberto agora.</p>}
    <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
      {plan?.groups.map(group => <article key={group.zoneId ?? 'sem-zona'} className="rounded-xl border border-slate-200 p-3">
        <h3 className="text-sm font-semibold">{group.zoneName} <span className="text-slate-400">({group.jobs.length})</span></h3>
        <p className="text-xs text-slate-500">Tempo estimado da zona: {group.estimatedMinutes === null ? 'não configurado' : `${group.estimatedMinutes} min`}</p>
        <ol className="mt-2 list-none space-y-1 text-sm">
          {group.jobs.map(job => <li key={job.orderId} className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-2 py-1.5">
            <span>#{job.suggestedSequence} · {job.code}</span>
            <span className={job.waitingMinutes > 60 ? 'font-semibold text-red-600' : 'text-slate-500'}>{job.waitingMinutes} min esperando</span>
          </li>)}
        </ol>
      </article>)}
    </div>
    {plan && plan.oldestWaitingMinutes > 60 && <p className="mt-3 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">Atenção: a entrega mais antiga espera há {plan.oldestWaitingMinutes} minutos.</p>}
  </section>;
}
