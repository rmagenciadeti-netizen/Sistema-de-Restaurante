'use client';

import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { RmLogo } from '../../../components/rm-logo';
import { API_BASE, publicApi } from '../../../lib/api';

type Track = { orderCode: string; customerName: string | null; address: string | null; status: string; courierName: string | null; dispatchedAt: string | null; acceptedAt: string | null; pickedUpAt: string | null; arrivedAt: string | null; deliveredAt: string | null; failedAt: string | null; location: { latitude: number; longitude: number; at: string } | null; serverTime: string };

const STEPS = [
  { key: 'acceptedAt', label: 'Entregador aceitou' },
  { key: 'pickedUpAt', label: 'Pedido coletado no restaurante' },
  { key: 'arrivedAt', label: 'Entregador chegou ao endereço' },
  { key: 'deliveredAt', label: 'Entregue' },
] as const;

const time = (iso: string | null) => iso ? new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '';

export default function AcompanharPage() {
  const params = useParams<{ token: string }>();
  const token = typeof params?.token === 'string' ? params.token : '';
  const [track, setTrack] = useState<Track | null>(null);
  const [error, setError] = useState('');
  const [live, setLive] = useState<'connecting' | 'live' | 'reconnecting'>('connecting');

  const load = useCallback(async () => {
    if (!token) return;
    try { setTrack(await publicApi<Track>(`/public/courier/track/${encodeURIComponent(token)}`)); setError(''); }
    catch { setError('Link de acompanhamento inválido ou expirado.'); }
  }, [token]);

  useEffect(() => {
    void load();
    const timer = setInterval(() => { void load(); }, 30000);
    const onOnline = () => { void load(); };
    window.addEventListener('online', onOnline);
    return () => { clearInterval(timer); window.removeEventListener('online', onOnline); };
  }, [load]);

  useEffect(() => {
    if (!token || typeof EventSource === 'undefined') return undefined;
    const source = new EventSource(`${API_BASE}/public/courier/track/${encodeURIComponent(token)}/stream`);
    source.onopen = () => setLive('live');
    source.addEventListener('track', event => {
      try { setTrack(JSON.parse((event as MessageEvent).data) as Track); setError(''); setLive('live'); } catch { /* keep the last valid position */ }
    });
    source.onerror = () => setLive('reconnecting');
    return () => source.close();
  }, [token]);

  const failed = Boolean(track?.failedAt);
  return (
    <main className="min-h-screen bg-neutral-950 pb-10 text-white">
      <header className="border-b border-brand-500/50 bg-neutral-950">
        <div className="mx-auto flex w-full max-w-2xl items-center gap-3 px-4 py-4">
          <RmLogo variant="mark" className="h-10 w-11 shrink-0 text-white" />
          <div className="min-w-0 flex-1"><p className="text-[11px] font-bold uppercase tracking-[0.2em] text-brand-300">Acompanhe seu pedido</p><h1 className="truncate text-xl font-bold">{track ? `Pedido ${track.orderCode}` : 'RM Delivery'}</h1></div>
        </div>
        <div className="rm-gold-line" />
      </header>
      <div className="mx-auto w-full max-w-2xl space-y-4 px-4 py-5">
        {error && <p role="alert" className="rounded-xl border border-red-400/40 bg-red-500/10 px-4 py-3 text-sm text-red-100">{error}</p>}
        {!track && !error && <p className="text-sm text-neutral-400">Carregando acompanhamento...</p>}
        {track && <>
          <section className="rounded-2xl border border-white/10 bg-neutral-900 p-4">
            <p className="text-sm text-neutral-400">Endereço de entrega</p>
            <p className="mt-1 text-base font-semibold">{track.address || 'Endereço não informado'}</p>
            {track.courierName && <p className="mt-2 text-sm text-neutral-300">Entregador: {track.courierName}</p>}
            {failed ? <p className="mt-2 rounded-xl border border-red-400/40 bg-red-500/10 px-3 py-2 text-sm text-red-100">Não foi possível concluir a entrega às {time(track.failedAt)}. O restaurante foi avisado.</p>
              : track.deliveredAt ? <p className="mt-2 rounded-xl border border-emerald-400/40 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-100">Entrega concluída às {time(track.deliveredAt)}.</p> : <p className="mt-2 text-sm text-brand-300">{live === 'live' ? 'Atualizado em tempo real.' : 'Reconectando as atualizações; o acompanhamento continua ativo.'}</p>}
          </section>
          {!failed && <section className="rounded-2xl border border-white/10 bg-neutral-900 p-4">
            <ol className="space-y-3">
              {STEPS.map(step => { const at = track[step.key]; return <li key={step.key} className="flex items-center gap-3"><span aria-hidden className={`inline-block h-3 w-3 rounded-full ${at ? 'bg-brand-500' : 'bg-neutral-700'}`} /><span className={at ? 'text-sm font-semibold text-white' : 'text-sm text-neutral-400'}>{step.label}</span><span className="ml-auto text-xs text-neutral-400">{time(at)}</span></li>; })}
            </ol>
          </section>}
          <section className="rounded-2xl border border-white/10 bg-neutral-900 p-4">
            <p className="text-sm font-semibold text-white">Localização do entregador</p>
            {track.location ? <>
              <p className="mt-1 text-sm text-neutral-300">Atualizada às {time(track.location.at)}.</p>
              <a href={`https://www.google.com/maps?q=${track.location.latitude},${track.location.longitude}`} target="_blank" rel="noreferrer" className="mt-3 inline-flex min-h-11 items-center rounded-xl bg-brand-500 px-4 text-sm font-semibold text-neutral-950">Ver no mapa</a>
            </> : <p className="mt-1 text-sm text-neutral-400">A localização aparece aqui assim que o entregador estiver em rota e o sinal de GPS estiver atualizado.</p>}
          </section>
        </>}
      </div>
    </main>
  );
}
