'use client';

import { useEffect, useState } from 'react';
import { api, errorMessage, formatMoney } from '../../lib/api';
import { RmEmptyState, RmInlineError, RmSkeleton } from '../rm-ui';

// EVOLUTION 2027 — Cliente 360 preditivo (aba do RM Experiência). Lê GET /customers/predictions:
// segmentos, probabilidade de retorno e oportunidades de reativação. Somente leitura;
// qualquer campanha continua passando pelo consentimento de marketing do cliente.
type Opportunity = { id: string; name: string; marketingConsent: boolean; segment: 'EM_RISCO' | 'INATIVO'; lifetimeValue: number; returnProbability: number; suggestedAction: string };
type PredictionResponse = {
  days: number; customersWithOrders: number; withoutOrders: number;
  segments: Record<'NOVO' | 'ATIVO' | 'EM_RISCO' | 'INATIVO', number>;
  averageReturnProbability: number | null; opportunities: Opportunity[]; note: string;
};

const segmentLabel: Record<string, string> = { NOVO: 'Novos', ATIVO: 'Ativos', EM_RISCO: 'Em risco', INATIVO: 'Inativos' };

export function CustomerPredictionPanel() {
  const [data, setData] = useState<PredictionResponse | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api<PredictionResponse>('/customers/predictions')
      .then(setData)
      .catch(cause => setError(errorMessage(cause, 'Falha ao carregar o Cliente 360 preditivo.')))
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <div className="rounded-2xl bg-white p-4 text-slate-900"><RmSkeleton rows={5} /></div>;
  if (error) return <div className="rounded-2xl bg-white p-4 text-slate-900"><RmInlineError message={error} onRetry={() => window.location.reload()} /></div>;
  if (!data) return null;

  return <div className="rounded-2xl bg-white p-4 text-slate-900">
    <h3 className="text-base font-bold">Cliente 360 preditivo</h3>
    <p className="mt-1 text-sm text-slate-600">{data.note}</p>
    <div className="mt-4 grid gap-3 sm:grid-cols-4">
      {(Object.keys(segmentLabel) as ('NOVO' | 'ATIVO' | 'EM_RISCO' | 'INATIVO')[]).map(segment => <div key={segment} className="rounded-xl border border-slate-200 p-3">
        <p className="text-xs font-semibold text-slate-500">{segmentLabel[segment]}</p>
        <p className="text-xl font-bold tabular-nums">{data.segments[segment] ?? 0}</p>
      </div>)}
    </div>
    {data.averageReturnProbability !== null && <p className="mt-3 text-sm text-slate-600">Probabilidade média de retorno: <strong>{data.averageReturnProbability}%</strong> ({data.customersWithOrders} cliente(s) com compras; {data.withoutOrders} sem histórico).</p>}
    <h4 className="mt-5 text-sm font-bold uppercase tracking-wide text-slate-500">Oportunidades de reativação (maior valor primeiro)</h4>
    {data.opportunities.length === 0
      ? <div className="mt-2"><RmEmptyState title="Nenhuma oportunidade agora" hint="Nenhum cliente em risco ou inativo no período analisado." /></div>
      : <div className="mt-2 overflow-x-auto"><table className="w-full text-left text-sm">
        <thead className="text-slate-500"><tr><th className="py-2">Cliente</th><th>Segmento</th><th className="text-right">Valor histórico</th><th className="text-right">Retorno estimado</th><th>Ação sugerida</th></tr></thead>
        <tbody>{data.opportunities.map(item => <tr key={item.id} className="border-t border-slate-100 align-top">
          <td className="py-2 font-medium">{item.name}{item.marketingConsent ? '' : <span className="ml-2 text-xs text-slate-400">sem consentimento</span>}</td>
          <td>{segmentLabel[item.segment]}</td>
          <td className="text-right tabular-nums">{formatMoney(item.lifetimeValue)}</td>
          <td className="text-right tabular-nums">{item.returnProbability}%</td>
          <td className="text-slate-600">{item.suggestedAction}</td>
        </tr>)}</tbody>
      </table></div>}
  </div>;
}
