'use client';

import { useCallback, useEffect, useState } from 'react';
import { api, errorMessage, formatDateTime } from '../../lib/api';
import { BrandMark } from './brand-mark';
import { Badge } from '../ui';

type IfoodRun = {
  id: string; unitId: string; running: boolean; lastStartedAt: string | null; lastFinishedAt: string | null;
  lastStatus: 'SUCCESS' | 'PARTIAL' | 'FAILED' | null; lastError: string | null;
  eventsReceived: number; ordersCreated: number; duplicates: number; failed: number; ignored: number; acknowledged: number;
  runs: number; totalCreated: number; consecutiveFailures: number; nextAttemptAt: string | null; updatedAt: string;
};

const STATUS_LABEL: Record<string, string> = { SUCCESS: 'Sucesso', PARTIAL: 'Parcial', FAILED: 'Falhou' };
const STATUS_TONE: Record<string, 'green' | 'amber' | 'red'> = { SUCCESS: 'green', PARTIAL: 'amber', FAILED: 'red' };

// Live status of the iFood polling for this company: the latest cycle per unit (counters, backoff), the aggregates
// and the manual "consultar agora" button — which runs the exact same code the worker runs (one lease-protected cycle).
export function IfoodPartnerPanel() {
  const [runs, setRuns] = useState<IfoodRun[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; kind: 'success' | 'error' } | null>(null);

  const load = useCallback(async () => {
    try { setRuns((await api<{ items: IfoodRun[] }>('/integrations/marketplace/ifood/runs')).items); }
    catch (error) { setNotice({ text: errorMessage(error, 'Erro ao carregar o histórico de sincronização'), kind: 'error' }); }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const pollNow = async () => {
    setBusy(true); setNotice(null);
    try {
      const result = await api<{ kind: string; status?: string; received?: number; created?: string[]; duplicates?: string[]; failed?: { orderId: string; error: string }[]; acknowledged?: number; message?: string }>('/integrations/marketplace/ifood/poll', { method: 'POST' });
      setNotice({ text: result.kind === 'ran'
        ? `Ciclo concluído (${result.status}): ${result.received ?? 0} evento(s), ${result.created?.length ?? 0} pedido(s) criado(s), ${result.duplicates?.length ?? 0} duplicado(s), ${result.failed?.length ?? 0} falha(s), ${result.acknowledged ?? 0} confirmado(s).`
        : result.message ?? 'Ciclo ignorado.', kind: result.kind === 'ran' && result.status !== 'FAILED' ? 'success' : 'error' });
      await load();
    } catch (error) { setNotice({ text: errorMessage(error, 'Erro ao consultar os eventos do iFood'), kind: 'error' }); }
    finally { setBusy(false); }
  };

  return <section className="mt-8 rounded-3xl bg-[#14130e]/80 p-6 ring-1 ring-brand-500/25 backdrop-blur-sm">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-3">
        <BrandMark provider="ifood" />
        <div>
          <h2 className="text-lg font-semibold text-white">iFood — pedidos e sincronização</h2>
          <p className="mt-1 text-sm text-slate-400">O worker consulta os eventos periodicamente (empresas com credenciais + merchantId). Falhas ativam backoff automático; nada é chamado sem credenciais válidas.</p>
        </div>
      </div>
      <button className="rounded-lg bg-brand-500 px-4 py-2 text-xs font-black text-black transition-transform hover:scale-105 disabled:opacity-50" onClick={() => void pollNow()} disabled={busy}>{busy ? 'Consultando…' : 'Consultar eventos agora'}</button>
    </div>
    {notice && <div className="mt-4 rounded-xl border border-white/10 bg-white/5 p-3 text-sm"><span className={notice.kind === 'success' ? 'text-emerald-300' : 'text-red-300'}>{notice.text}</span></div>}
    {!runs ? <p className="mt-4 text-sm text-slate-400">Carregando…</p> : runs.length === 0
      ? <p className="mt-4 text-sm text-slate-400">Nenhuma sincronização executada ainda. Cadastre as credenciais e a integração de entrada do iFood; o primeiro ciclo cria o registro aqui.</p>
      : <div className="mt-4 grid gap-3">
        {runs.map(run => <div key={run.id} className="rounded-2xl border border-white/10 bg-white/5 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="font-bold text-white">{run.running ? 'Executando agora…' : run.lastStatus ? STATUS_LABEL[run.lastStatus] : 'Sem execução ainda'}</p>
              <p className="mt-1 text-xs text-slate-400">Início {formatDateTime(run.lastStartedAt)} · fim {formatDateTime(run.lastFinishedAt)} · total {run.runs} ciclo(s), {run.totalCreated} pedido(s) criado(s)</p>
            </div>
            <Badge tone={run.lastStatus ? STATUS_TONE[run.lastStatus] : 'slate'}>{run.running ? 'Em execução' : run.lastStatus ? STATUS_LABEL[run.lastStatus] : '—'}</Badge>
          </div>
          <p className="mt-2 text-xs text-slate-300">Último ciclo: {run.eventsReceived} evento(s) recebido(s) · {run.ordersCreated} criado(s) · {run.duplicates} duplicado(s) · {run.failed} falha(s) · {run.ignored} ignorado(s) · {run.acknowledged} confirmado(s)</p>
          {run.lastError && <p className="mt-2 text-xs text-red-300">Erro: {run.lastError}</p>}
          {run.consecutiveFailures > 0 && <p className="mt-2 text-xs text-amber-300">Backoff ativo: {run.consecutiveFailures} falha(s) seguida(s){run.nextAttemptAt ? ` · próxima tentativa a partir de ${formatDateTime(run.nextAttemptAt)}` : ''}</p>}
        </div>)}
      </div>}
  </section>;
}