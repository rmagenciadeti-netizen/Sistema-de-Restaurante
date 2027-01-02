'use client';

import { useCallback, useEffect, useState } from 'react';
import { api, errorMessage, formatMoney } from '../../lib/api';
import { panelClass } from '../app-shell';

// EVOLUTION 2027 — RM Simulador de Negócios. Lê GET /profit/business-simulator (cenários sobre a
// base real do período). Apenas estimativas para comparação: nenhum cenário altera preços ou dados.
type Scenario = {
  label: string; revenue: number; variableCost: number; grossProfit: number; fixedCost: number;
  operatingResult: number; contributionMarginPercent: number | null; netMarginPercent: number | null;
  breakEvenRevenue: number | null; deltaOperatingResult: number; deltaOperatingResultPercent: number | null; warnings: string[];
};
type SimulatorResponse = {
  baseline: { revenue: number; variableCost: number; fixedCost: number; operatingResult: number };
  scenarios: Scenario[]; bestScenario: string | null; warning: string | null;
};

export function BusinessSimulator() {
  const [data, setData] = useState<SimulatorResponse | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try { setData(await api<SimulatorResponse>('/profit/business-simulator?days=30')); }
    catch (cause) { setError(errorMessage(cause, 'Falha ao carregar o simulador')); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  return <section className={`${panelClass} space-y-4`}>
    <div>
      <h3 className="text-lg font-semibold">Simulador de negócios</h3>
      <p className="mt-1 text-sm text-slate-600">Compara cenários típicos (preço, custo, volume, promoção e contratação) sobre a base real dos últimos 30 dias. Estimativas para comparação — nada é aplicado aos preços oficiais.</p>
    </div>
    {error && <p className="text-sm text-red-600">{error}</p>}
    {loading && !data && <p className="text-sm text-slate-500">Carregando…</p>}
    {data && <>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-xl border border-slate-200 p-3"><p className="text-xs font-semibold text-slate-500">Receita (30 dias)</p><p className="text-lg font-bold tabular-nums">{formatMoney(data.baseline.revenue)}</p></div>
        <div className="rounded-xl border border-slate-200 p-3"><p className="text-xs font-semibold text-slate-500">Custo variável estimado</p><p className="text-lg font-bold tabular-nums">{formatMoney(data.baseline.variableCost)}</p></div>
        <div className="rounded-xl border border-slate-200 p-3"><p className="text-xs font-semibold text-slate-500">Despesas pagas</p><p className="text-lg font-bold tabular-nums">{formatMoney(data.baseline.fixedCost)}</p></div>
        <div className="rounded-xl border border-slate-200 p-3"><p className="text-xs font-semibold text-slate-500">Resultado do período</p><p className={`text-lg font-bold tabular-nums ${data.baseline.operatingResult >= 0 ? 'text-emerald-700' : 'text-red-700'}`}>{formatMoney(data.baseline.operatingResult)}</p></div>
      </div>
      {data.warning && <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">{data.warning}</p>}
      <div className="overflow-x-auto"><table className="w-full text-left text-sm">
        <thead className="text-slate-500"><tr><th className="py-2">Cenário</th><th className="text-right">Receita</th><th className="text-right">Resultado</th><th className="text-right">Δ resultado</th><th className="text-right">Margem</th><th className="text-right">Ponto de equilíbrio</th></tr></thead>
        <tbody>{data.scenarios.map(item => <tr key={item.label} className={`border-t border-slate-100 ${item.label === data.bestScenario ? 'bg-emerald-50/60' : ''}`}>
          <td className="py-2 font-medium">{item.label}{item.label === data.bestScenario && <span className="ml-2 rounded bg-emerald-100 px-1.5 py-0.5 text-xs font-semibold text-emerald-800">melhor</span>}</td>
          <td className="text-right tabular-nums">{formatMoney(item.revenue)}</td>
          <td className={`text-right tabular-nums ${item.operatingResult >= 0 ? '' : 'text-red-700'}`}>{formatMoney(item.operatingResult)}</td>
          <td className={`text-right tabular-nums ${item.deltaOperatingResult >= 0 ? 'text-emerald-700' : 'text-red-700'}`}>{item.deltaOperatingResult >= 0 ? '+' : ''}{formatMoney(item.deltaOperatingResult)}</td>
          <td className="text-right tabular-nums">{item.netMarginPercent === null ? '—' : `${item.netMarginPercent}%`}</td>
          <td className="text-right tabular-nums">{item.breakEvenRevenue === null ? '—' : formatMoney(item.breakEvenRevenue)}</td>
        </tr>)}</tbody>
      </table></div>
      {data.scenarios.some(item => item.warnings.length > 0) && <ul className="list-disc space-y-1 pl-5 text-xs text-slate-500">
        {Array.from(new Set(data.scenarios.flatMap(item => item.warnings))).map(warning => <li key={warning}>{warning}</li>)}
      </ul>}
    </>}
  </section>;
}
