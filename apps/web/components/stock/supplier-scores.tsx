'use client';

import { useEffect, useState } from 'react';
import { api, errorMessage, formatMoney } from '../../lib/api';
import { panelClass } from '../app-shell';

// EVOLUTION 2027 — Compras inteligentes: comparativo objetivo de fornecedores alimentado por
// GET /purchasing/supplier-scores (gasto, pontualidade, lead time e variação de preços).
type SupplierScore = {
  supplierId: string; supplierName: string; orders: number; receivedOrders: number; cancelledOrders: number;
  totalSpend: number; onTimeRatePercent: number | null; averageLeadTimeDays: number | null;
  priceVariationPercent: number | null; score: number | null;
  priceHistory: { ingredientId: string; ingredientName: string; lastUnitCost: number | null; averageUnitCost: number | null; purchases: number }[];
};

const scoreColor = (score: number | null) => score === null ? 'text-slate-400' : score >= 70 ? 'text-emerald-300' : score >= 40 ? 'text-amber-300' : 'text-red-300';

export function SupplierScores() {
  const [scores, setScores] = useState<SupplierScore[] | null>(null);
  const [error, setError] = useState('');
  const [expanded, setExpanded] = useState<string | null>(null);

  useEffect(() => {
    api<{ items: SupplierScore[] }>('/purchasing/supplier-scores')
      .then(data => setScores(data.items))
      .catch(cause => setError(errorMessage(cause, 'Erro ao carregar o desempenho dos fornecedores')));
  }, []);

  return <section className={`${panelClass} mb-6`}>
    <h2 className="mb-1 text-lg font-semibold">Desempenho de fornecedores (Compras inteligentes)</h2>
    <p className="mb-4 text-sm text-slate-400">Comparação objetiva dos pedidos de compra dos últimos 180 dias: recebimento, pontualidade, prazo de entrega e variação de preços. Nenhuma compra é emitida automaticamente.</p>
    {error && <p className="text-sm text-red-300">{error}</p>}
    {!error && scores === null && <p className="text-sm text-slate-400">Carregando…</p>}
    {scores !== null && scores.length === 0 && <p className="text-sm text-slate-400">Nenhum pedido de compra no período.</p>}
    {scores !== null && scores.length > 0 && <div className="overflow-x-auto"><table className="w-full text-left text-sm">
      <thead className="text-slate-400"><tr><th className="py-2">Fornecedor</th><th>Pedidos</th><th>Gasto</th><th>Pontualidade</th><th>Lead time</th><th>Variação de preço</th><th>Pontuação</th><th /></tr></thead>
      <tbody>
        {scores.map(item => <tr key={item.supplierId} className="border-t border-slate-800 align-top">
          <td className="py-2 font-medium">{item.supplierName}</td>
          <td>{item.receivedOrders}/{item.orders}{item.cancelledOrders > 0 ? <span className="text-slate-500"> ({item.cancelledOrders} cancel.)</span> : null}</td>
          <td>{formatMoney(item.totalSpend)}</td>
          <td>{item.onTimeRatePercent === null ? '—' : `${item.onTimeRatePercent}%`}</td>
          <td>{item.averageLeadTimeDays === null ? '—' : `${item.averageLeadTimeDays} d`}</td>
          <td>{item.priceVariationPercent === null ? '—' : `${item.priceVariationPercent}%`}</td>
          <td className={scoreColor(item.score)}>{item.score ?? '—'}</td>
          <td><button type="button" className="text-blue-300 underline" onClick={() => setExpanded(current => current === item.supplierId ? null : item.supplierId)}>
            {expanded === item.supplierId ? 'Ocultar preços' : 'Ver preços'}
          </button></td>
        </tr>)}
      </tbody>
    </table></div>}
    {scores?.filter(item => item.supplierId === expanded).map(item => <div key={item.supplierId} className="mt-4 rounded-lg border border-slate-800 p-3">
      <h3 className="mb-2 text-sm font-semibold">Histórico de preços — {item.supplierName}</h3>
      <ul className="grid gap-1 text-sm text-slate-300">
        {item.priceHistory.map(line => <li key={line.ingredientId}>{line.ingredientName}: último {line.lastUnitCost === null ? '—' : formatMoney(line.lastUnitCost)} · médio {line.averageUnitCost === null ? '—' : formatMoney(line.averageUnitCost)} ({line.purchases} compra(s))</li>)}
        {item.priceHistory.length === 0 && <li className="text-slate-400">Sem itens recebidos.</li>}
      </ul>
    </div>)}
  </section>;
}
