'use client';

import { useCallback, useEffect, useState } from 'react';
import { api, errorMessage, formatDateTime, formatMoney, ListResponse } from '../../lib/api';
import { canSyncCharge, CHARGE_STATUS_LABEL, CHARGE_STATUS_TONE, pixCodeOf, providersWithQuery, type ChargeLike } from '../../lib/charges-display';
import { Badge } from '../ui';

// Monitor of online charges (PIX etc.) with the authenticated provider consultation: the button never resends
// the charge — it asks the provider for the real state (POST /payments/charges/:id/sync) and the money rules are
// the server's (a PAID answer books the payment exactly once; an excess is flagged for review).
export function ChargesPanel() {
  const [charges, setCharges] = useState<ChargeLike[] | null>(null);
  const [providers, setProviders] = useState<string[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; kind: 'success' | 'error' } | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [list, registered] = await Promise.all([
        api<ListResponse<ChargeLike>>('/payments/charges'),
        api<{ items: string[] }>('/payments/providers').catch(() => ({ items: [] as string[] })),
      ]);
      setCharges(list.items);
      setProviders(registered.items);
    } catch (error) { setNotice({ text: errorMessage(error, 'Erro ao carregar as cobranças'), kind: 'error' }); }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const sync = async (charge: ChargeLike) => {
    setBusy(charge.id); setNotice(null);
    try {
      const result = await api<{ result: 'paid' | 'pending' | 'updated' }>(`/payments/charges/${charge.id}/sync`, { method: 'POST' });
      setNotice({ text: result.result === 'paid' ? 'Pagamento confirmado junto ao provedor e registrado.' : result.result === 'updated' ? 'Provedor informou um desfecho que não é pagamento; cobrança encerrada.' : 'Provedor ainda não registrou o pagamento; cobrança continua pendente.', kind: result.result === 'paid' ? 'success' : 'error' });
      await load();
    } catch (error) { setNotice({ text: errorMessage(error, 'Erro ao consultar o provedor'), kind: 'error' }); }
    finally { setBusy(null); }
  };

  const copyPix = async (charge: ChargeLike) => {
    const code = pixCodeOf(charge);
    if (!code) return;
    try { await navigator.clipboard.writeText(code); setCopied(charge.id); setTimeout(() => setCopied(current => current === charge.id ? null : current), 2000); }
    catch { setNotice({ text: 'Não foi possível copiar; selecione o código manualmente.', kind: 'error' }); }
  };

  const withQuery = providersWithQuery(providers ?? []);
  return <section className="mt-8 rounded-3xl bg-[#14130e]/80 p-6 ring-1 ring-brand-500/25 backdrop-blur-sm">
    <h2 className="text-lg font-semibold text-white">Cobranças online</h2>
    <p className="mt-1 mb-4 text-sm text-slate-400">Últimas 100 cobranças. “Consultar provedor” pergunta o estado real junto ao adquirente — nunca reenvia a cobrança; só uma resposta de pagamento validada vira dinheiro no caixa.</p>
    {notice && <div className="mb-4 rounded-xl border border-white/10 bg-white/5 p-3 text-sm"><span className={notice.kind === 'success' ? 'text-emerald-300' : 'text-red-300'}>{notice.text}</span></div>}
    {!charges ? <p className="text-sm text-slate-400">Carregando…</p> : charges.length === 0 ? <p className="text-sm text-slate-400">Nenhuma cobrança online ainda.</p> : <div className="grid gap-3">
      {charges.map(charge => {
        const pix = pixCodeOf(charge);
        return <div key={charge.id} className="rounded-2xl border border-white/10 bg-white/5 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="font-bold text-white">{formatMoney(charge.amount)} <span className="text-xs font-normal text-slate-400">· {charge.method} · {charge.provider}</span></p>
              <p className="mt-1 text-xs text-slate-400">Pedido {charge.orderId.slice(0, 8)}… · criada em {formatDateTime(charge.createdAt)}{charge.paidAt ? ` · paga em ${formatDateTime(charge.paidAt)}` : ''}{charge.error ? ` · ${charge.error}` : ''}</p>
            </div>
            <div className="flex items-center gap-2">
              <Badge tone={CHARGE_STATUS_TONE[charge.status]}>{CHARGE_STATUS_LABEL[charge.status]}</Badge>
              {pix && <button className="rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-bold text-slate-200 hover:bg-white/10" onClick={() => void copyPix(charge)}>{copied === charge.id ? 'Código copiado ✓' : 'Copiar código PIX'}</button>}
              {canSyncCharge(charge, withQuery) && <button className="rounded-lg bg-brand-500 px-3 py-1.5 text-xs font-black text-black transition-transform hover:scale-105 disabled:opacity-50" onClick={() => void sync(charge)} disabled={busy === charge.id}>{busy === charge.id ? 'Consultando…' : 'Consultar provedor'}</button>}
            </div>
          </div>
          {pix && <p className="mt-3 break-all rounded-lg bg-black/40 p-3 text-[11px] text-slate-300">{pix}</p>}
        </div>;
      })}
    </div>}
  </section>;
}