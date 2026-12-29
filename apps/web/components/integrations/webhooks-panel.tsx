'use client';

import { useEffect, useState } from 'react';
import { api, errorMessage, formatDateTime } from '../../lib/api';
import { Badge } from '../ui';
import { DarkField as Field, DarkNotice as Notice, darkPanel as panelClass, darkSecondaryButton as secondaryButtonClass } from './dark-controls';

type Endpoint = { id: string; url: string; events: string[]; description: string | null; active: boolean; failureCount: number; lastDeliveryAt: string | null; lastStatusCode: number | null; createdAt: string };
type Delivery = { id: string; endpointId: string; eventType: string; eventId: string; status: string; attempts: number; maxAttempts: number; nextAttemptAt: string; lastAttemptAt: string | null; lastStatusCode: number | null; lastError: string | null; deliveredAt: string | null; createdAt: string };
const STATUS_LABEL: Record<string, { label: string; tone: 'green' | 'amber' | 'red' | 'neutral' }> = {
  PENDING: { label: 'Pendente', tone: 'neutral' },
  PROCESSING: { label: 'Enviando', tone: 'neutral' },
  RETRYING: { label: 'Nova tentativa', tone: 'amber' },
  DELIVERED: { label: 'Entregue', tone: 'green' },
  FAILED: { label: 'Falhou', tone: 'red' },
};
const goldButton = 'inline-flex min-h-11 items-center justify-center rounded-xl bg-gradient-to-r from-amber-300 to-amber-500 px-4 text-sm font-bold text-stone-950 transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50';

export function WebhooksPanel() {
  const [endpoints, setEndpoints] = useState<Endpoint[]>([]);
  const [events, setEvents] = useState<string[]>([]);
  const [url, setUrl] = useState('');
  const [description, setDescription] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [secret, setSecret] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [deliveries, setDeliveries] = useState<Record<string, Delivery[]>>({});
  const [open, setOpen] = useState<string | null>(null);

  async function load() {
    try {
      const [list, catalog] = await Promise.all([api<{ endpoints: Endpoint[] }>('/webhooks'), api<{ events: string[] }>('/webhooks/events')]);
      setEndpoints(list.endpoints); setEvents(catalog.events);
    } catch (error) { setMessage(errorMessage(error, 'Erro ao carregar webhooks')); }
  }
  useEffect(() => { void load(); }, []);

  async function create(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setMessage('');
    try {
      const created = await api<{ endpoint: Endpoint; secret: string }>('/webhooks', { method: 'POST', body: JSON.stringify({ url, description: description || null, events: selected }) });
      setSecret(created.secret); setUrl(''); setDescription(''); setSelected([]);
      await load();
    } catch (error) { setMessage(errorMessage(error, 'Erro ao criar webhook')); }
    finally { setBusy(false); }
  }

  async function toggle(endpoint: Endpoint) {
    try { await api(`/webhooks/${endpoint.id}`, { method: 'PATCH', body: JSON.stringify({ active: !endpoint.active }) }); await load(); }
    catch (error) { setMessage(errorMessage(error, 'Erro ao atualizar webhook')); }
  }

  async function rotate(endpoint: Endpoint) {
    try { const result = await api<{ secret: string }>(`/webhooks/${endpoint.id}/rotate-secret`, { method: 'POST' }); setSecret(result.secret); setMessage(`Novo segredo gerado para ${endpoint.url}. O segredo anterior deixa de valer imediatamente.`); }
    catch (error) { setMessage(errorMessage(error, 'Erro ao rotacionar segredo')); }
  }

  async function test(endpoint: Endpoint) {
    try { const result = await api<{ delivery: Delivery }>(`/webhooks/${endpoint.id}/test`, { method: 'POST' }); setMessage(`Teste enviado: ${STATUS_LABEL[result.delivery.status]?.label ?? result.delivery.status}${result.delivery.lastStatusCode ? ` (HTTP ${result.delivery.lastStatusCode})` : ''}.`); await showDeliveries(endpoint); await load(); }
    catch (error) { setMessage(errorMessage(error, 'Erro ao enviar teste')); }
  }

  async function remove(endpoint: Endpoint) {
    if (!window.confirm(`Excluir o webhook ${endpoint.url} e todo o histórico de entregas?`)) return;
    try { await api(`/webhooks/${endpoint.id}`, { method: 'DELETE' }); await load(); }
    catch (error) { setMessage(errorMessage(error, 'Erro ao excluir webhook')); }
  }

  async function showDeliveries(endpoint: Endpoint) {
    try { const result = await api<{ deliveries: Delivery[] }>(`/webhooks/${endpoint.id}/deliveries?limit=20`); setDeliveries(prev => ({ ...prev, [endpoint.id]: result.deliveries })); setOpen(endpoint.id); }
    catch (error) { setMessage(errorMessage(error, 'Erro ao carregar entregas')); }
  }

  async function replay(delivery: Delivery) {
    try { await api(`/webhooks/deliveries/${delivery.id}/replay`, { method: 'POST' }); setMessage(`Reenvio de ${delivery.eventType} enfileirado.`); const endpoint = endpoints.find(item => item.id === delivery.endpointId); if (endpoint) await showDeliveries(endpoint); }
    catch (error) { setMessage(errorMessage(error, 'Erro ao reenviar entrega')); }
  }

  return <section className={`${panelClass} mb-6`}>
    <h2 className="text-lg font-semibold text-amber-200">Webhooks de saída (API pública)</h2>
    <p className="mt-1 text-xs text-slate-400">O RM Restaurant envia eventos assinados (HMAC-SHA256 no cabeçalho <code>X-RM-Signature: t=…,v1=…</code>) para a sua URL. Entregas sem sucesso são repetidas com espera crescente (10s, 20s, 40s… até 1h, 6 tentativas). Regra de idempotência: use <code>X-RM-Event-Id</code> e ignore repetições do mesmo id.</p>
    {message && <div className="mt-3"><Notice message={message} /></div>}
    {secret && <div className="mt-3 rounded-xl border border-amber-400/40 bg-amber-400/10 p-3 text-sm text-amber-100">
      <p className="font-semibold">Segredo de assinatura (aparece uma única vez — guarde agora):</p>
      <code className="mt-1 block break-all rounded-lg bg-black/40 px-2 py-1 font-mono text-xs">{secret}</code>
      <button type="button" className={`${secondaryButtonClass} mt-2`} onClick={() => setSecret('')}>Já guardei o segredo</button>
    </div>}

    <form onSubmit={create} className="mt-4 grid gap-3 md:grid-cols-2">
      <Field label="URL de destino (HTTPS)" required type="url" placeholder="https://seu-erp.com.br/webhooks/rm" value={url} onChange={e => setUrl(e.target.value)} />
      <Field label="Descrição" maxLength={160} placeholder="ERP financeiro" value={description} onChange={e => setDescription(e.target.value)} />
      <fieldset className="md:col-span-2">
        <legend className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-400">Eventos (nenhum marcado = todos)</legend>
        <div className="flex flex-wrap gap-2">{events.map(item => {
          const active = selected.includes(item);
          return <button key={item} type="button" aria-pressed={active} onClick={() => setSelected(active ? selected.filter(value => value !== item) : [...selected, item])} className={`min-h-9 rounded-full border px-3 text-xs font-medium transition ${active ? 'border-amber-400 bg-amber-400/20 text-amber-100' : 'border-white/15 text-slate-300 hover:border-amber-400/50'}`}>{item}</button>;
        })}</div>
      </fieldset>
      <div className="md:col-span-2"><button className={goldButton} disabled={busy || url.length < 10}>{busy ? 'Criando…' : 'Cadastrar webhook'}</button></div>
    </form>

    <div className="mt-6 grid gap-3">
      {endpoints.length === 0 && <p className="text-sm text-slate-400">Nenhum webhook cadastrado. Cadastre a URL do seu parceiro para receber pedidos, pagamentos e estoque em tempo real.</p>}
      {endpoints.map(endpoint => <article key={endpoint.id} className="rounded-xl border border-white/10 bg-white/[0.03] p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="break-all font-semibold">{endpoint.description || endpoint.url}</h3>
            <p className="break-all text-xs text-slate-400">{endpoint.url}</p>
            <p className="mt-1 text-xs text-slate-400">{endpoint.events.length ? endpoint.events.join(', ') : 'Todos os eventos'} · última entrega: {formatDateTime(endpoint.lastDeliveryAt)}{endpoint.lastStatusCode ? ` (HTTP ${endpoint.lastStatusCode})` : ''}{endpoint.failureCount > 0 ? ` · ${endpoint.failureCount} falha(s) seguidas` : ''}</p>
          </div>
          <Badge tone={endpoint.active ? 'green' : 'neutral'}>{endpoint.active ? 'Ativo' : 'Pausado'}</Badge>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" className={secondaryButtonClass} onClick={() => void test(endpoint)}>Enviar teste</button>
          <button type="button" className={secondaryButtonClass} onClick={() => open === endpoint.id ? setOpen(null) : void showDeliveries(endpoint)}>{open === endpoint.id ? 'Ocultar entregas' : 'Ver entregas'}</button>
          <button type="button" className={secondaryButtonClass} onClick={() => void toggle(endpoint)}>{endpoint.active ? 'Pausar' : 'Ativar'}</button>
          <button type="button" className={secondaryButtonClass} onClick={() => void rotate(endpoint)}>Gerar novo segredo</button>
          <button type="button" className={`${secondaryButtonClass} text-red-300`} onClick={() => void remove(endpoint)}>Excluir</button>
        </div>
        {open === endpoint.id && <div className="mt-3 overflow-x-auto">
          {(deliveries[endpoint.id] ?? []).length === 0 ? <p className="text-xs text-slate-400">Nenhuma entrega ainda.</p> : <table className="w-full min-w-[640px] text-left text-xs">
            <thead className="text-slate-400"><tr><th className="py-1 pr-3">Evento</th><th className="py-1 pr-3">Status</th><th className="py-1 pr-3">Tentativas</th><th className="py-1 pr-3">HTTP</th><th className="py-1 pr-3">Criada em</th><th className="py-1" /></tr></thead>
            <tbody>{(deliveries[endpoint.id] ?? []).map(delivery => <tr key={delivery.id} className="border-t border-white/5">
              <td className="py-1.5 pr-3"><span className="block font-medium text-slate-100">{delivery.eventType}</span><span className="block text-[10px] text-slate-500">{delivery.eventId}</span></td>
              <td className="py-1.5 pr-3"><Badge tone={STATUS_LABEL[delivery.status]?.tone ?? 'neutral'}>{STATUS_LABEL[delivery.status]?.label ?? delivery.status}</Badge>{delivery.lastError && <span className="mt-0.5 block text-[10px] text-red-300">{delivery.lastError}</span>}</td>
              <td className="py-1.5 pr-3 tabular-nums">{delivery.attempts}/{delivery.maxAttempts}</td>
              <td className="py-1.5 pr-3 tabular-nums">{delivery.lastStatusCode ?? '—'}</td>
              <td className="py-1.5 pr-3">{formatDateTime(delivery.createdAt)}</td>
              <td className="py-1.5 text-right"><button type="button" className="min-h-9 rounded-lg border border-white/15 px-2 text-xs hover:border-amber-400/60" onClick={() => void replay(delivery)}>Reenviar</button></td>
            </tr>)}</tbody>
          </table>}
        </div>}
      </article>)}
    </div>
  </section>;
}
