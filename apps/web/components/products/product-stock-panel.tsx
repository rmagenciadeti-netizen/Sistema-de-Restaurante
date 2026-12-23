'use client';

import { useEffect, useState } from 'react';
import { api, formatDateTime } from '../../lib/api';
import type { ProductStockConsistency, ProductStockMovementRow } from '../../lib/types-catalog';
import { buttonClass, Field, panelClass, Select } from '../app-shell';
import { Badge } from '../ui';

const TYPE_LABELS: Record<ProductStockMovementRow['type'], string> = {
  PURCHASE: 'Entrada',
  ADJUSTMENT: 'Ajuste',
  WASTE: 'Saída / perda',
  ORDER_CONSUMPTION: 'Venda (baixa)',
  ORDER_REVERSAL: 'Estorno / cancelamento',
  RETURN: 'Devolução',
};

const ORIGIN_OPTIONS: { value: string; label: string }[] = [
  { value: '', label: 'Todas as origens' },
  { value: 'DIGITAL_MENU', label: 'Cardápio Digital' },
  { value: 'VIRTUAL_STORE', label: 'Loja Virtual' },
  { value: 'WHATSAPP_AI', label: 'RM Vendedor IA' },
  { value: 'POS_TERMINAL', label: 'POS Maquininha' },
  { value: 'MANUAL_ENTRY', label: 'Entrada manual' },
  { value: 'MANUAL_EXIT', label: 'Saída manual' },
  { value: 'MANUAL_ADJUSTMENT', label: 'Ajuste manual' },
  { value: 'CANCELLATION', label: 'Cancelamento' },
  { value: 'RETURN', label: 'Devolução' },
];

type Props = {
  productId: string;
  productName: string;
  measureUnit: string;
  stockQuantity: number;
  stockMin: number | null;
  channels: { digitalMenu: boolean; virtualStore: boolean; whatsappAi: boolean; posTerminal: boolean };
  onUpdated: (message: string) => Promise<void> | void;
  onError: (message: string) => void;
};

export function ProductStockPanel({ productId, productName, measureUnit, stockQuantity, stockMin, channels, onUpdated, onError }: Props) {
  const [movement, setMovement] = useState<{ type: 'PURCHASE' | 'ADJUSTMENT' | 'WASTE' | 'RETURN'; action: 'ADD' | 'REMOVE' | 'SET'; quantity: string; note: string }>({
    type: 'PURCHASE', action: 'ADD', quantity: '', note: '',
  });
  const [busy, setBusy] = useState(false);
  const [originFilter, setOriginFilter] = useState('');
  const [history, setHistory] = useState<ProductStockMovementRow[]>([]);
  const [consistency, setConsistency] = useState<ProductStockConsistency | null>(null);
  const [loadingHistory, setLoadingHistory] = useState(false);

  async function loadHistory(filter = originFilter) {
    setLoadingHistory(true);
    try {
      const qs = filter ? `?origin=${encodeURIComponent(filter)}&take=100` : '?take=100';
      const result = await api<{ items: ProductStockMovementRow[]; consistency?: ProductStockConsistency | null }>(`/products/${productId}/stock-movements${qs}`);
      setHistory(result.items ?? []);
      setConsistency(result.consistency ?? null);
    } catch {
      setHistory([]);
    } finally {
      setLoadingHistory(false);
    }
  }

  useEffect(() => {
    void loadHistory(originFilter);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- loadHistory muda a cada render; o efeito deve rodar quando produto/filtro/saldo mudam
  }, [productId, originFilter, stockQuantity]);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const numeric = Number(movement.quantity);
    if (movement.quantity === '' || !Number.isFinite(numeric) || (movement.action === 'SET' ? numeric < 0 : numeric <= 0)) {
      onError(movement.action === 'SET' ? 'Informe um novo saldo maior ou igual a zero.' : 'Informe uma quantidade positiva para movimentar o estoque.');
      return;
    }
    setBusy(true);
    try {
      await api(`/products/${productId}/stock-movements`, {
        method: 'POST',
        body: JSON.stringify({ type: movement.type, action: movement.action, quantity: numeric, note: movement.note.trim() || undefined }),
      });
      setMovement(current => ({ ...current, quantity: '', note: '' }));
      await loadHistory(originFilter);
      await onUpdated('Saldo do produto atualizado e movimentação registrada.');
    } catch (e) {
      onError(e instanceof Error ? e.message : 'Erro ao movimentar saldo do produto');
    } finally {
      setBusy(false);
    }
  }

  const zeroed = stockQuantity <= 0;
  const low = !zeroed && stockMin !== null && stockQuantity <= stockMin;
  const channelCards = [
    { label: 'Cardápio Digital', enabled: channels.digitalMenu },
    { label: 'Loja Virtual', enabled: channels.virtualStore },
    { label: 'RM Vendedor IA', enabled: channels.whatsappAi },
    { label: 'POS Maquininha', enabled: channels.posTerminal },
  ];

  return <section className={`${panelClass} mb-6`} aria-label="Controle de estoque e saldo central">
    <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
      <div>
        <p className="text-xs font-semibold uppercase tracking-wider text-brand-700">Estoque único compartilhado</p>
        <h2 className="mt-1 text-lg font-semibold">Saldo central de {productName}</h2>
        <p className="text-sm text-slate-600">
          Saldo atual: <strong className="tabular-nums">{stockQuantity.toFixed(3)} {measureUnit}</strong>
          {stockMin !== null && <span className="ml-2 text-slate-500">· Mínimo: {stockMin.toFixed(3)} {measureUnit}</span>}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        {zeroed && <Badge tone="red">Sem estoque (indisponível nos canais)</Badge>}
        {low && <Badge tone="amber">Estoque baixo / mínimo atingido</Badge>}
        {!zeroed && !low && <Badge tone="green">Saldo disponível</Badge>}
        {consistency?.divergent && <Badge tone="red">Divergência detectada ({consistency.difference})</Badge>}
      </div>
    </div>
    <div className="mb-4 grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
      {channelCards.map(card => <div key={card.label} className="rounded-xl border border-slate-200 bg-slate-50 p-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-slate-700">{card.label}</span>
          <Badge tone={!card.enabled ? 'neutral' : zeroed ? 'red' : 'green'}>{!card.enabled ? 'Desativado' : zeroed ? 'Esgotado' : 'Ativo'}</Badge>
        </div>
        <p className="mt-1 text-lg font-bold tabular-nums text-slate-900">{card.enabled ? `${stockQuantity.toFixed(3)} ${measureUnit}` : '—'}</p>
        <p className="text-[11px] text-slate-500">{card.enabled ? 'Consulta o mesmo saldo central' : 'Canal desabilitado para este produto'}</p>
      </div>)}
    </div>

    <form onSubmit={submit} className="mb-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <Select label="Tipo" value={movement.type} disabled={busy} onChange={e => {
        const nextType = e.target.value as 'PURCHASE' | 'ADJUSTMENT' | 'WASTE' | 'RETURN';
        const nextAction = nextType === 'WASTE' ? 'REMOVE' : nextType === 'PURCHASE' || nextType === 'RETURN' ? 'ADD' : movement.action;
        setMovement({ ...movement, type: nextType, action: nextAction });
      }}>
        <option value="PURCHASE">Entrada de estoque</option>
        <option value="ADJUSTMENT">Ajuste manual de saldo</option>
        <option value="WASTE">Saída / perda / descarte</option>
        <option value="RETURN">Devolução ao estoque</option>
      </Select>
      <Select label="Operação" value={movement.action} disabled={busy || movement.type !== 'ADJUSTMENT'} onChange={e => setMovement({ ...movement, action: e.target.value as 'ADD' | 'REMOVE' | 'SET' })}>
        <option value="ADD">Adicionar saldo (+)</option>
        <option value="REMOVE">Retirar saldo (−)</option>
        <option value="SET">Definir saldo exato (=)</option>
      </Select>
      <Field label={movement.action === 'SET' ? `Novo saldo (${measureUnit})` : `Quantidade (${measureUnit})`} type="number" min={movement.action === 'SET' ? '0' : '0.001'} max="999999999.999" step="0.001" required value={movement.quantity} disabled={busy} onChange={e => setMovement({ ...movement, quantity: e.target.value })} />
      <Field label="Observação / justificativa" maxLength={500} placeholder="Motivo da entrada, saída ou ajuste" value={movement.note} disabled={busy} onChange={e => setMovement({ ...movement, note: e.target.value })} />
      <div className="sm:col-span-2 lg:col-span-4"><button className={buttonClass} disabled={busy}>{busy ? 'Salvando...' : 'Registrar movimentação'}</button></div>
    </form>

    <div className="border-t border-slate-200 pt-4">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h3 className="text-base font-semibold text-slate-900">Histórico de movimentações</h3>
          <p className="text-xs text-slate-500">Rastreabilidade completa por produto: canal de origem, saldo anterior, saldo posterior, pedido e responsável.</p>
        </div>
        <div className="w-full sm:w-56">
          <Select label="Filtrar por origem" value={originFilter} onChange={e => setOriginFilter(e.target.value)}>
            {ORIGIN_OPTIONS.map(opt => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
          </Select>
        </div>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs sm:text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
            <tr>
              <th className="p-2">Data e hora</th><th className="p-2">Tipo</th><th className="p-2">Origem</th><th className="p-2">Qtd.</th>
              <th className="p-2">Saldo anterior</th><th className="p-2">Saldo posterior</th><th className="p-2">Pedido</th><th className="p-2">Responsável / Obs.</th>
            </tr>
          </thead>
          <tbody>
            {history.map(row => {
              const qty = Number(row.quantity);
              return <tr key={row.id} className="border-b border-slate-100">
                <td className="whitespace-nowrap p-2 text-slate-600">{formatDateTime(row.createdAt)}</td>
                <td className="p-2 font-medium">{TYPE_LABELS[row.type] ?? row.type}</td>
                <td className="p-2"><Badge tone={row.origin === 'CANCELLATION' || row.origin === 'RETURN' ? 'amber' : row.origin.startsWith('MANUAL') ? 'blue' : 'gold'}>{row.originLabel ?? row.origin}</Badge></td>
                <td className={`whitespace-nowrap p-2 font-semibold tabular-nums ${qty < 0 ? 'text-red-700' : 'text-emerald-700'}`}>{qty > 0 ? `+${qty.toFixed(3)}` : qty.toFixed(3)}</td>
                <td className="whitespace-nowrap p-2 tabular-nums text-slate-600">{row.balanceBefore != null ? Number(row.balanceBefore).toFixed(3) : '—'}</td>
                <td className="whitespace-nowrap p-2 font-semibold tabular-nums">{row.balanceAfter != null ? Number(row.balanceAfter).toFixed(3) : '—'}</td>
                <td className="whitespace-nowrap p-2 font-mono text-xs">{row.orderCode || '—'}</td>
                <td className="p-2 text-slate-600">{row.actorName ? <span className="font-medium text-slate-800">{row.actorName}</span> : 'Sistema'}{row.note ? ` · ${row.note}` : ''}</td>
              </tr>;
            })}
          </tbody>
        </table>
        {!loadingHistory && history.length === 0 && <p className="p-3 text-center text-xs text-slate-500">Nenhuma movimentação registrada ainda para este filtro.</p>}
        {loadingHistory && <p className="p-3 text-center text-xs text-slate-500">Carregando histórico…</p>}
      </div>
    </div>
  </section>;
}
