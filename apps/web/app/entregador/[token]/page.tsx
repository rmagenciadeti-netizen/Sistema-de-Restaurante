'use client';

import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { RmLogo } from '../../../components/rm-logo';
import { API_BASE, publicApi } from '../../../lib/api';
import { friendlyError, statusMeta } from '../../../lib/interface';

type Job = { id: string; status: string; address: string | null; orderCode: string; customerName: string | null; total: number; acceptedAt: string | null; pickedUpAt: string | null; arrivedAt: string | null; deliveredAt: string | null; failedAt: string | null; trackingToken: string | null; courierLocationAt: string | null };
type Panel = { courier: { name: string; phone: string | null; available: boolean; lastLocationAt: string | null; locationFresh: boolean }; restaurant: string; jobs: Job[]; gps: { maxAccuracyMeters: number; maxAgeMs: number }; serverTime: string };
type Fix = { latitude: number; longitude: number; accuracy: number; capturedAt: string };

const STATUS_LABEL: Record<string, string> = { PENDING: 'Disponível', ASSIGNED: 'Aceita — buscar no restaurante', PICKED_UP: statusMeta('PICKED_UP', 'delivery').label, DELIVERED: statusMeta('DELIVERED', 'delivery').label, CANCELLED: 'Não entregue', FAILED: statusMeta('FAILED', 'delivery').label };
const goldButton = 'inline-flex min-h-11 items-center justify-center rounded-xl bg-brand-500 px-4 py-2 text-sm font-semibold text-neutral-950 disabled:cursor-not-allowed disabled:opacity-50';

function requestFix(): Promise<Fix> {
  return new Promise((resolve, reject) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) { reject(new Error('Este aparelho não oferece GPS. Use um celular com localização ativada.')); return; }
    navigator.geolocation.getCurrentPosition(
      position => resolve({ latitude: position.coords.latitude, longitude: position.coords.longitude, accuracy: position.coords.accuracy, capturedAt: new Date(position.timestamp).toISOString() }),
      error => reject(new Error(error.code === error.PERMISSION_DENIED ? 'Permissão de localização negada. Ative o GPS e permita o acesso à localização para continuar.' : error.code === error.TIMEOUT ? 'Não foi possível obter o GPS a tempo. Vá para um local aberto e tente novamente.' : 'Localização indisponível no momento. Ative o GPS e tente novamente.')),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
    );
  });
}

export default function EntregadorPage() {
  const params = useParams<{ token: string }>();
  const token = typeof params?.token === 'string' ? params.token : '';
  const [panel, setPanel] = useState<Panel | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState('');
  const [reason, setReason] = useState<Record<string, string>>({});
  const [fix, setFix] = useState<Fix | null>(null);
  const [gpsError, setGpsError] = useState('');
  const [live, setLive] = useState<'connecting' | 'live' | 'reconnecting'>('connecting');

  const load = useCallback(async () => {
    if (!token) return;
    try { setPanel(await publicApi<Panel>(`/public/courier/${encodeURIComponent(token)}`)); setError(''); }
    catch (cause) { setError(cause instanceof Error ? friendlyError(cause).what : 'Link do entregador inválido ou expirado. Peça um novo link ao restaurante.'); }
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
    const source = new EventSource(`${API_BASE}/public/courier/${encodeURIComponent(token)}/stream`);
    source.onopen = () => setLive('live');
    source.addEventListener('panel', event => {
      try { setPanel(JSON.parse((event as MessageEvent).data) as Panel); setError(''); setLive('live'); } catch { /* keep the last valid panel */ }
    });
    source.addEventListener('revoked', event => {
      try { setError((JSON.parse((event as MessageEvent).data) as { message?: string }).message ?? 'Link do entregador revogado.'); } catch { setError('Link do entregador revogado.'); }
      source.close(); setLive('reconnecting');
    });
    source.onerror = () => setLive('reconnecting');
    return () => source.close();
  }, [token]);

  const withFix = useCallback(async (): Promise<Fix | null> => {
    try { const current = await requestFix(); setFix(current); setGpsError(''); return current; }
    catch (cause) { setGpsError(cause instanceof Error ? cause.message : 'GPS obrigatório para continuar.'); return null; }
  }, []);

  const post = useCallback(async (path: string, body: Record<string, unknown>, key: string, okMessage: string) => {
    if (busy) return;
    setBusy(key); setNotice(''); setError('');
    try {
      await publicApi(`/public/courier/${encodeURIComponent(token)}${path}`, { method: 'POST', body: JSON.stringify(body) });
      setNotice(okMessage); await load();
    } catch (cause) { setError(cause instanceof Error ? friendlyError(cause).what : 'Não foi possível concluir a ação.'); }
    finally { setBusy(''); }
  }, [busy, load, token]);

  const toggleAvailability = useCallback(async () => {
    if (!panel || busy) return;
    const current = await withFix(); if (!current) return;
    await post('/availability', { available: !panel.courier.available }, 'availability', panel.courier.available ? 'Você está indisponível.' : 'Você está disponível para entregas.');
  }, [busy, panel, post, withFix]);

  const accept = useCallback(async (job: Job) => {
    const current = await withFix(); if (!current) return;
    await post(`/jobs/${job.id}/accept`, current, `accept-${job.id}`, 'Entrega aceita. Vá até o restaurante buscar o pedido.');
  }, [post, withFix]);

  const advance = useCallback(async (job: Job, action: 'PICKED_UP' | 'ARRIVED' | 'DELIVERED' | 'FAILED') => {
    const current = await withFix(); if (!current) return;
    const body: Record<string, unknown> = { ...current, status: action };
    if (action === 'FAILED') { const why = (reason[job.id] ?? '').trim(); if (why.length < 3) { setError('Informe o motivo da não entrega.'); return; } body.reason = why; }
    const messages: Record<string, string> = { PICKED_UP: 'Pedido coletado. Siga para o endereço do cliente.', ARRIVED: 'Chegada registrada.', DELIVERED: 'Entrega concluída.', FAILED: 'Não entrega registrada.' };
    await post(`/jobs/${job.id}/status`, body, `${action}-${job.id}`, messages[action]);
  }, [post, reason, withFix]);

  // Envia a localização periodicamente enquanto houver entrega em andamento. A chave estável evita reiniciar o intervalo a cada atualização do painel.
  const running = panel?.jobs.filter(job => (job.status === 'ASSIGNED' || job.status === 'PICKED_UP') && job.acceptedAt) ?? [];
  const activeKey = running.map(job => job.id).join(',');
  useEffect(() => {
    if (!activeKey || !token) return undefined;
    const ids = activeKey.split(',');
    let stopped = false;
    let sending = false;
    const send = async () => {
      if (sending || stopped) return;
      sending = true;
      try {
        const current = await requestFix();
        if (stopped) return;
        setFix(current); setGpsError('');
        for (const id of ids) await publicApi(`/public/courier/${encodeURIComponent(token)}/jobs/${id}/location`, { method: 'POST', body: JSON.stringify(current) });
      } catch (cause) { if (!stopped) setGpsError(cause instanceof Error ? cause.message : 'GPS indisponível.'); }
      finally { sending = false; }
    };
    void send();
    const timer = setInterval(() => { void send(); }, 8000);
    const onOnline = () => { void send(); };
    const onVisible = () => { void send(); };
    window.addEventListener('online', onOnline);
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisible);
    // Mantém a tela acesa durante a rota para o GPS continuar ativo no celular do entregador (quando o aparelho permite).
    let wakeLock: { release: () => Promise<void> } | null = null;
    const requestWake = async () => {
      try {
        const nav = navigator as Navigator & { wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> } };
        if (!stopped && !wakeLock && nav.wakeLock && (typeof document === 'undefined' || !document.hidden)) wakeLock = await nav.wakeLock.request('screen');
      } catch { /* aparelho sem suporte a manter tela acesa */ }
    };
    void requestWake();
    const onWakeVisible = () => { void requestWake(); if (typeof document !== 'undefined' && document.hidden && wakeLock) { void wakeLock.release().catch(() => undefined); wakeLock = null; } };
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onWakeVisible);
    return () => {
      stopped = true; clearInterval(timer);
      window.removeEventListener('online', onOnline);
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible);
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onWakeVisible);
      if (wakeLock) void wakeLock.release().catch(() => undefined);
    };
  }, [activeKey, token]);

  const mine = panel?.jobs.filter(job => job.acceptedAt) ?? [];
  const available = panel?.jobs.filter(job => !job.acceptedAt && job.status === 'PENDING') ?? [];
  const active = mine.filter(job => job.status === 'ASSIGNED' || job.status === 'PICKED_UP');
  const finished = mine.filter(job => job.status === 'DELIVERED' || job.status === 'CANCELLED');

  const jobCard = (job: Job, kind: 'available' | 'active' | 'finished') => (
    <article key={job.id} className="rounded-2xl border border-white/10 bg-neutral-900 p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-bold uppercase tracking-wider text-brand-300">Pedido {job.orderCode}</p>
          <p className="truncate text-base font-semibold text-white">{job.customerName || 'Cliente'}</p>
          <p className="mt-1 text-sm text-neutral-300">{job.address || 'Endereço não informado'}</p>
        </div>
        <span className="rounded-full bg-white/10 px-2 py-1 text-[11px] font-semibold text-neutral-200">{STATUS_LABEL[job.status] ?? job.status}</span>
      </div>
      {kind === 'available' && <button type="button" disabled={busy !== ''} onClick={() => { void accept(job); }} className={`${goldButton} mt-3 w-full`}>{busy === `accept-${job.id}` ? 'Aceitando...' : 'Aceitar entrega'}</button>}
      {kind === 'active' && <div className="mt-3 flex flex-wrap gap-2">
        {job.status === 'ASSIGNED' && <button type="button" disabled={busy !== ''} onClick={() => { void advance(job, 'PICKED_UP'); }} className={goldButton}>{busy === `PICKED_UP-${job.id}` ? '...' : 'Coletar pedido'}</button>}
        {job.status === 'PICKED_UP' && !job.arrivedAt && <button type="button" disabled={busy !== ''} onClick={() => { void advance(job, 'ARRIVED'); }} className={goldButton}>{busy === `ARRIVED-${job.id}` ? '...' : 'Cheguei ao endereço'}</button>}
        {job.status === 'PICKED_UP' && <button type="button" disabled={busy !== ''} onClick={() => { void advance(job, 'DELIVERED'); }} className={goldButton}>{busy === `DELIVERED-${job.id}` ? '...' : 'Entregar'}</button>}
        <input value={reason[job.id] ?? ''} onChange={event => setReason(prev => ({ ...prev, [job.id]: event.target.value }))} placeholder="Motivo se não entregar" aria-label="Motivo da não entrega" className="min-h-11 min-w-0 flex-1 rounded-xl border border-white/15 bg-neutral-950 px-3 text-sm text-white" />
        <button type="button" disabled={busy !== ''} onClick={() => { void advance(job, 'FAILED'); }} className="inline-flex min-h-11 items-center rounded-xl border border-red-400/50 px-3 text-sm font-semibold text-red-200 disabled:opacity-50">{busy === `FAILED-${job.id}` ? '...' : 'Não entregue'}</button>
      </div>}
      {job.trackingToken && kind !== 'available' && <p className="mt-2 break-all text-[11px] text-neutral-400">Link do cliente: <span className="text-brand-300">/acompanhar/{job.trackingToken}</span></p>}
    </article>
  );

  return (
    <main className="min-h-screen bg-neutral-950 pb-10 text-white">
      <header className="border-b border-brand-500/50 bg-neutral-950">
        <div className="mx-auto flex w-full max-w-2xl items-center gap-3 px-4 py-4">
          <RmLogo variant="mark" className="h-10 w-11 shrink-0 text-white" />
          <div className="min-w-0 flex-1"><p className="text-[11px] font-bold uppercase tracking-[0.2em] text-brand-300">RM Entregador</p><h1 className="truncate text-xl font-bold">{panel?.restaurant ?? 'Painel do entregador'}</h1></div>
          <span className={`shrink-0 rounded-full px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider ${live === 'live' ? 'bg-emerald-500/20 text-emerald-200' : 'bg-amber-500/20 text-amber-200'}`}>{live === 'live' ? 'Ao vivo' : 'Reconectando'}</span>
        </div>
        <div className="rm-gold-line" />
      </header>
      <div className="mx-auto w-full max-w-2xl space-y-4 px-4 py-5">
        {error && <p role="alert" className="rounded-xl border border-red-400/40 bg-red-500/10 px-4 py-3 text-sm text-red-100">{error}</p>}
        {notice && <p role="status" className="rounded-xl border border-emerald-400/40 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-100">{notice}</p>}
        {gpsError && <p role="alert" className="rounded-xl border border-amber-400/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-100">{gpsError}</p>}
        {!panel && !error && <p className="text-sm text-neutral-400">Carregando painel...</p>}
        {panel && <>
          <section className="rounded-2xl border border-white/10 bg-neutral-900 p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div><p className="text-sm text-neutral-400">Entregador</p><p className="text-lg font-semibold">{panel.courier.name}</p></div>
              <button type="button" disabled={busy !== ''} onClick={() => { void toggleAvailability(); }} className={panel.courier.available ? 'inline-flex min-h-11 items-center rounded-xl border border-emerald-400/50 px-4 text-sm font-semibold text-emerald-200' : goldButton}>{busy === 'availability' ? '...' : panel.courier.available ? 'Disponível — ficar indisponível' : 'Ficar disponível'}</button>
            </div>
            <p className="mt-2 text-xs text-neutral-400">GPS obrigatório para aceitar e entregar. Precisão máxima {panel.gps.maxAccuracyMeters} m, leitura com até {Math.round(panel.gps.maxAgeMs / 1000)} s. {fix ? `Última leitura: precisão ${Math.round(fix.accuracy)} m.` : 'Toque em qualquer ação para autorizar a localização.'}</p>
          </section>
          {active.length > 0 && <section className="space-y-2"><h2 className="text-sm font-bold uppercase tracking-wider text-brand-300">Minhas entregas</h2>{active.map(job => jobCard(job, 'active'))}</section>}
          {available.length > 0 && <section className="space-y-2"><h2 className="text-sm font-bold uppercase tracking-wider text-brand-300">Disponíveis</h2>{available.map(job => jobCard(job, 'available'))}</section>}
          {active.length === 0 && available.length === 0 && <p className="rounded-2xl border border-white/10 bg-neutral-900 p-4 text-sm text-neutral-400">Nenhuma entrega disponível agora. O painel atualiza sozinho.</p>}
          {finished.length > 0 && <section className="space-y-2"><h2 className="text-sm font-bold uppercase tracking-wider text-neutral-400">Concluídas nas últimas 12 h</h2>{finished.map(job => jobCard(job, 'finished'))}</section>}
        </>}
      </div>
    </main>
  );
}
