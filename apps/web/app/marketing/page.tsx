'use client';

import { useState } from 'react';
import { api, errorMessage, formatDateTime, ListResponse } from '../../lib/api';
import { useAutoLoad } from '../../lib/use-auto-load';
import { AppShell, buttonClass, Field, Notice, panelClass, secondaryButtonClass } from '../../components/app-shell';

type Campaign = {
  id: string; name: string; body: string; status: string; onlyOptedIn: boolean; audienceMinOrders: number | null; audienceDaysSince: number | null;
  scheduledFor: string | null; startedAt: string | null; createdAt: string; _count?: { events: number };
};

const emptyForm = { name: '', body: 'Oi {{nome}}! Temos uma novidade pra você hoje: ', scheduledFor: '', minOrders: '', daysSince: '' };

const statusLabel: Record<string, string> = { DRAFT: 'Rascunho', SCHEDULED: 'Agendada', ACTIVE: 'Ativa', PAUSED: 'Pausada', ENDED: 'Encerrada', CANCELLED: 'Cancelada' };

export default function MarketingPage() {
  const [items, setItems] = useState<Campaign[]>([]);
  const [form, setForm] = useState(emptyForm);
  const [notice, setNotice] = useState<{ text: string; kind: 'error' | 'success' } | null>(null);
  const fail = (e: unknown, fallback: string) => setNotice({ text: errorMessage(e, fallback), kind: 'error' });

  async function load() {
    try { setItems((await api<ListResponse<Campaign>>('/whatsapp/comunicacao/campaigns')).items); } catch (e) { fail(e, 'Erro ao carregar campanhas'); }
  }
  useAutoLoad(load);

  async function create(event: React.FormEvent) {
    event.preventDefault(); setNotice(null);
    const body = {
      name: form.name.trim(), body: form.body.trim(),
      onlyOptedIn: true,
      audienceMinOrders: form.minOrders ? Number(form.minOrders) : null,
      audienceDaysSince: form.daysSince ? Number(form.daysSince) : null,
      scheduledFor: form.scheduledFor ? new Date(form.scheduledFor).toISOString() : null,
    };
    try { await api('/whatsapp/comunicacao/campaigns', { method: 'POST', body: JSON.stringify(body) }); setNotice({ text: 'Campanha criada. Use "Enviar agora" para disparar.', kind: 'success' }); setForm(emptyForm); await load(); }
    catch (e) { fail(e, 'Erro ao criar campanha'); }
  }

  async function send(campaign: Campaign) {
    setNotice(null);
    try {
      const result = await api<{ queued: number; skipped: number; total: number }>(`/whatsapp/comunicacao/campaigns/${campaign.id}/send`, { method: 'POST' });
      setNotice({ text: `Campanha "${campaign.name}": ${result.queued} mensagem(ns) na fila, ${result.skipped} ignorada(s) (opt-out ou já enviada) de ${result.total} cliente(s).`, kind: 'success' });
      await load();
    } catch (e) { fail(e, 'Erro ao enviar campanha'); }
  }

  async function setStatus(campaign: Campaign, status: string) {
    setNotice(null);
    try { await api(`/whatsapp/comunicacao/campaigns/${campaign.id}`, { method: 'PATCH', body: JSON.stringify({ status }) }); await load(); } catch (e) { fail(e, 'Erro ao atualizar campanha'); }
  }

  return <AppShell title="RM Marketing do WhatsApp">
    {notice && <Notice message={notice.text} kind={notice.kind} />}
    <section className={`${panelClass} mb-6`}>
      <h2 className="mb-4 text-lg font-semibold">Nova campanha</h2>
      <p className="mb-4 text-sm opacity-80">A mensagem usa <code>{'{{nome}}'}</code> para o primeiro nome do cliente. Só recebem clientes com consentimento de marketing e que não pediram opt-out no WhatsApp. O mesmo cliente nunca recebe a mesma campanha duas vezes.</p>
      <form onSubmit={create} className="grid gap-4 md:grid-cols-3">
        <Field label="Nome da campanha" required minLength={3} maxLength={160} value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} />
        <Field label="Melhores clientes (mínimo de pedidos concluídos)" type="number" min="0" step="1" value={form.minOrders} onChange={e => setForm({ ...form, minOrders: e.target.value })} />
        <Field label="Retomar ausentes (sem comprar há N dias)" type="number" min="0" step="1" value={form.daysSince} onChange={e => setForm({ ...form, daysSince: e.target.value })} />
        <label className="block md:col-span-3"><span className="mb-1 block text-sm font-medium">Mensagem</span>
          <textarea required minLength={5} maxLength={2000} rows={3} className="w-full rounded-lg border px-3 py-2" value={form.body} onChange={e => setForm({ ...form, body: e.target.value })} />
        </label>
        <Field label="Agendar para (opcional)" type="datetime-local" value={form.scheduledFor} onChange={e => setForm({ ...form, scheduledFor: e.target.value })} />
        <div className="md:col-span-2 flex items-end"><button type="submit" className={buttonClass}>Criar campanha</button></div>
      </form>
    </section>
    <section className={panelClass}>
      <h2 className="mb-4 text-lg font-semibold">Campanhas ({items.length})</h2>
      {items.length === 0 ? <p className="text-sm opacity-80">Nenhuma campanha criada ainda.</p> : <div className="space-y-3">
        {items.map(campaign => <article key={campaign.id} className="rounded-xl border p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-semibold">{campaign.name} <span className="ml-2 rounded-full border px-2 py-0.5 text-xs">{statusLabel[campaign.status] ?? campaign.status}</span></h3>
              <p className="text-xs opacity-70">Criada em {formatDateTime(campaign.createdAt)}{campaign.scheduledFor ? ` · agendada para ${formatDateTime(campaign.scheduledFor)}` : ''}{(campaign._count?.events ?? 0) > 0 ? ` · ${campaign._count?.events} destinatário(s) na fila` : ''}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              {campaign.status !== 'ENDED' && campaign.status !== 'CANCELLED' && <button type="button" className={buttonClass} onClick={() => send(campaign)}>Enviar agora</button>}
              {campaign.status === 'ACTIVE' && <button type="button" className={secondaryButtonClass} onClick={() => setStatus(campaign, 'PAUSED')}>Pausar</button>}
              {campaign.status === 'PAUSED' && <button type="button" className={secondaryButtonClass} onClick={() => setStatus(campaign, 'DRAFT')}>Retomar</button>}
              {campaign.status !== 'CANCELLED' && campaign.status !== 'ENDED' && <button type="button" className={secondaryButtonClass} onClick={() => setStatus(campaign, 'CANCELLED')}>Cancelar</button>}
            </div>
          </div>
          <p className="mt-3 whitespace-pre-wrap text-sm opacity-90">{campaign.body}</p>
        </article>)}
      </div>}
    </section>
  </AppShell>;
}
