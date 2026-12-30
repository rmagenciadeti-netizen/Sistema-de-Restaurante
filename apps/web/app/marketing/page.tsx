'use client';

import { useMemo, useState } from 'react';
import { api, errorMessage, formatDateTime, ListResponse } from '../../lib/api';
import { useAutoLoad } from '../../lib/use-auto-load';
import { AppShell, buttonClass, Field, Notice, panelClass, secondaryButtonClass, Select } from '../../components/app-shell';

type Campaign = {
  id: string; name: string; body: string; status: string; onlyOptedIn: boolean;
  audienceMinOrders: number | null; audienceMaxOrders: number | null; audienceDaysSince: number | null;
  audienceMinSpent: string | number | null; audienceMaxSpent: string | number | null; audienceProductIds: string[] | null;
  frequency: string; scheduledFor: string | null; endsAt: string | null; startedAt: string | null; createdAt: string;
  _count?: { events: number };
};
type Template = { name: string; category: string; body: string; id?: string };
type Overview = { customers: number; campaigns: Record<string, number>; queuedMessages: number; sentThisMonth: number };
type CalendarItem = { id: string; name: string; status: string; scheduledFor: string | null; endsAt: string | null; startedAt: string | null };
type Results = { events: Record<string, number>; messages: Record<string, number>; recent: { id: string; phone: string; status: string; detail: string | null; updatedAt: string }[] };
type AudiencePreview = { total: number; sample: { name: string; phone: string; city: string | null; orders: number }[] };

const CAMPAIGN_VARIABLES = ['{{nome}}', '{{estabelecimento}}', '{{telefone}}', '{{cidade}}', '{{cupom}}', '{{beneficio}}'];
const emptyForm = {
  name: '', body: 'Oi {{nome}}! Temos uma novidade especial no {{estabelecimento}}: ', template: '',
  minOrders: '', maxOrders: '', daysSince: '', minSpent: '', maxSpent: '', products: '',
  scheduledFor: '', frequency: 'ONCE', endsAt: '',
};
const statusLabel: Record<string, string> = { DRAFT: 'Rascunho', SCHEDULED: 'Agendada', ACTIVE: 'Ativa', PAUSED: 'Pausada', ENDED: 'Encerrada', CANCELLED: 'Cancelada' };
const frequencyLabel: Record<string, string> = { ONCE: 'Uma vez', DAILY: 'Diária', WEEKLY: 'Semanal', MONTHLY: 'Mensal' };
const tabs = ['overview', 'campaigns', 'templates', 'calendar', 'results'] as const;
const tabLabel: Record<(typeof tabs)[number], string> = { overview: 'Visão geral', campaigns: 'Campanhas', templates: 'Modelos', calendar: 'Calendário', results: 'Resultados' };

export default function MarketingPage() {
  const [tab, setTab] = useState<(typeof tabs)[number]>('overview');
  const [items, setItems] = useState<Campaign[]>([]);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [templates, setTemplates] = useState<{ builtins: Template[]; custom: Template[] }>({ builtins: [], custom: [] });
  const [calendar, setCalendar] = useState<{ month: string; items: CalendarItem[] }>({ month: '', items: [] });
  const [results, setResults] = useState<Results | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [preview, setPreview] = useState<AudiencePreview | null>(null);
  const [messagePreview, setMessagePreview] = useState('');
  const [month, setMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [notice, setNotice] = useState<{ text: string; kind: 'error' | 'success' } | null>(null);
  const fail = (e: unknown, fallback: string) => setNotice({ text: errorMessage(e, fallback), kind: 'error' });

  async function load() {
    try {
      const [campaignList, overviewData, templateData] = await Promise.all([
        api<ListResponse<Campaign>>('/whatsapp/comunicacao/campaigns'),
        api<Overview>('/whatsapp/comunicacao/marketing/overview').catch(() => null),
        api<{ builtins: Template[]; custom: Template[] }>('/whatsapp/comunicacao/marketing/templates').catch(() => null),
      ]);
      setItems(campaignList.items);
      if (overviewData) setOverview(overviewData);
      if (templateData) setTemplates(templateData);
    } catch (e) { fail(e, 'Erro ao carregar campanhas'); }
  }
  useAutoLoad(load, tab === 'overview' ? 30_000 : undefined);

  async function loadTab(next: typeof tab) {
    setTab(next); setNotice(null);
    try {
      if (next === 'templates') setTemplates(await api<{ builtins: Template[]; custom: Template[] }>('/whatsapp/comunicacao/marketing/templates'));
      if (next === 'calendar') setCalendar(await api<{ month: string; items: CalendarItem[] }>(`/whatsapp/comunicacao/marketing/calendar?month=${month}`));
      if (next === 'results' && items[0]) setResults(await api<Results>(`/whatsapp/comunicacao/campaigns/${items[0].id}/results`));
    } catch (e) { fail(e, 'Erro ao carregar dados'); }
  }

  const campaignStatusCount = useMemo(() => items.reduce<Record<string, number>>((acc, item) => { acc[item.status] = (acc[item.status] ?? 0) + 1; return acc; }, {}), [items]);

  function applyTemplate(name: string) {
    const all = [...templates.builtins, ...templates.custom];
    const found = all.find(template => template.name === name);
    setForm(current => ({ ...current, template: name, body: found ? found.body : current.body }));
  }

  async function previewAudience() {
    setNotice(null);
    try { setPreview(await api<AudiencePreview>('/whatsapp/comunicacao/campaigns/audience/preview', { method: 'POST', body: JSON.stringify(audiencePayload(form)) })); }
    catch (e) { fail(e, 'Erro ao prever público'); }
  }

  async function previewMessage() {
    setNotice(null);
    try {
      const result = await api<{ text: string }>('/whatsapp/comunicacao/marketing/preview', { method: 'POST', body: JSON.stringify({ body: form.body, kind: 'campaign' }) });
      setMessagePreview(result.text);
    } catch (e) { fail(e, 'Erro ao gerar pré-visualização'); }
  }

  async function create(event: React.FormEvent) {
    event.preventDefault(); setNotice(null);
    try {
      await api('/whatsapp/comunicacao/campaigns', { method: 'POST', body: JSON.stringify({ ...campaignPayload(form), audienceProductIds: productIds(form.products) }) });
      setNotice({ text: 'Campanha criada. Use "Enviar agora" para disparar.', kind: 'success' });
      setForm(emptyForm); setPreview(null); setMessagePreview('');
      await load(); setTab('campaigns');
    } catch (e) { fail(e, 'Erro ao criar campanha'); }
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

  async function openResults(campaign: Campaign) {
    setNotice(null);
    try { setResults(await api<Results>(`/whatsapp/comunicacao/campaigns/${campaign.id}/results`)); setTab('results'); } catch (e) { fail(e, 'Erro ao carregar resultados'); }
  }

  return <AppShell title="RM Marketing Inteligente">
    {notice && <Notice message={notice.text} kind={notice.kind} />}
    <nav aria-label="Seções do marketing" className="mb-5 flex flex-wrap gap-2">
      {tabs.map(item => <button key={item} type="button" onClick={() => (item === 'overview' ? load() : loadTab(item))} aria-current={tab === item ? 'page' : undefined} className={`rounded-full px-4 py-1.5 text-sm font-medium transition ${tab === item ? 'bg-brand-500 text-neutral-950' : 'border border-slate-300 bg-white text-slate-700 hover:border-brand-400'}`}>{tabLabel[item]}</button>)}
    </nav>

    {tab === 'overview' && <section className={`${panelClass} mb-6`}>
      <h2 className="mb-4 text-lg font-semibold">Visão geral</h2>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <MetricCard label="Clientes com consentimento" value={overview?.customers ?? '—'} />
        <MetricCard label="Mensagens na fila" value={overview?.queuedMessages ?? '—'} />
        <MetricCard label="Enviadas neste mês" value={overview?.sentThisMonth ?? '—'} />
        <MetricCard label="Campanhas ativas" value={overview?.campaigns?.ACTIVE ?? campaignStatusCount.ACTIVE ?? 0} />
      </div>
      <div className="mt-4 flex flex-wrap gap-2 text-xs opacity-80">
        {Object.entries(campaignStatusCount).map(([status, count]) => <span key={status} className="rounded-full border px-2 py-0.5">{statusLabel[status] ?? status}: {count}</span>)}
      </div>
    </section>}

    {tab === 'campaigns' && <>
      <section className={`${panelClass} mb-6`}>
        <h2 className="mb-2 text-lg font-semibold">Nova campanha</h2>
        <p className="mb-4 text-sm opacity-80">Variáveis disponíveis (digite com chaves duplas): {CAMPAIGN_VARIABLES.map(variable => <code key={variable} className="mr-1">{variable.replace(/\{\{|\}\}/g, '')}</code>)}. Só recebem clientes com consentimento de marketing e sem opt-out no WhatsApp; o mesmo cliente nunca recebe a mesma campanha duas vezes.</p>
        <form onSubmit={create} className="grid gap-4 md:grid-cols-3">
          <Field label="Nome da campanha" required minLength={3} maxLength={160} value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} />
          <Select label="Modelo de mensagem" value={form.template} onChange={e => applyTemplate(e.target.value)}>
            <option value="">Escrever do zero</option>
            {templates.builtins.map(template => <option key={template.name} value={template.name}>{template.name}</option>)}
            {templates.custom.map(template => <option key={template.id} value={template.name}>{template.name} (próprio)</option>)}
          </Select>
          <Select label="Frequência" value={form.frequency} onChange={e => setForm({ ...form, frequency: e.target.value })}>
            {Object.entries(frequencyLabel).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </Select>
          <label className="block md:col-span-3"><span className="mb-1 block text-sm font-medium">Mensagem</span>
            <textarea required minLength={5} maxLength={2000} rows={3} className="w-full rounded-lg border px-3 py-2" value={form.body} onChange={e => setForm({ ...form, body: e.target.value })} />
          </label>
          <div className="md:col-span-3 flex flex-wrap items-center gap-2">
            <button type="button" className={secondaryButtonClass} onClick={previewMessage}>Pré-visualizar mensagem</button>
            <button type="button" className={secondaryButtonClass} onClick={previewAudience}>Pré-visualizar público</button>
          </div>
          {messagePreview && <p className="md:col-span-3 rounded-lg bg-brand-50 px-3 py-2 text-sm">{messagePreview}</p>}
          {preview && <div className="md:col-span-3 rounded-lg border px-3 py-2 text-sm">
            <p className="font-medium">Público estimado: {preview.total} cliente(s)</p>
            {preview.sample.length > 0 && <ul className="mt-1 list-disc pl-5 text-xs opacity-80">{preview.sample.map(sample => <li key={sample.phone}>{sample.name} · {sample.phone}{sample.city ? ` · ${sample.city}` : ''} · {sample.orders} pedido(s)</li>)}</ul>}
          </div>}
          <Field label="Agendar para (opcional)" type="datetime-local" value={form.scheduledFor} onChange={e => setForm({ ...form, scheduledFor: e.target.value })} />
          {form.frequency !== 'ONCE' && <Field label="Repetir até (opcional)" type="date" value={form.endsAt} onChange={e => setForm({ ...form, endsAt: e.target.value })} />}
          <Field label="Mínimo de pedidos concluídos" type="number" min="0" step="1" value={form.minOrders} onChange={e => setForm({ ...form, minOrders: e.target.value })} />
          <Field label="Máximo de pedidos (opcional)" type="number" min="0" step="1" value={form.maxOrders} onChange={e => setForm({ ...form, maxOrders: e.target.value })} />
          <Field label="Sem comprar há N dias" type="number" min="0" step="1" value={form.daysSince} onChange={e => setForm({ ...form, daysSince: e.target.value })} />
          <Field label="Gasto mínimo (R$, opcional)" type="number" min="0" step="0.01" value={form.minSpent} onChange={e => setForm({ ...form, minSpent: e.target.value })} />
          <Field label="Gasto máximo (R$, opcional)" type="number" min="0" step="0.01" value={form.maxSpent} onChange={e => setForm({ ...form, maxSpent: e.target.value })} />
          <Field label="Somente quem comprou os produtos (IDs separados por vírgula, opcional)" value={form.products} onChange={e => setForm({ ...form, products: e.target.value })} />
          <div className="md:col-span-3 flex items-end"><button type="submit" className={buttonClass}>Criar campanha</button></div>
        </form>
      </section>
      <section className={panelClass}>
        <h2 className="mb-4 text-lg font-semibold">Campanhas ({items.length})</h2>
        {items.length === 0 ? <p className="text-sm opacity-80">Nenhuma campanha criada ainda.</p> : <div className="space-y-3">
          {items.map(campaign => <article key={campaign.id} className="rounded-xl border p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-semibold">{campaign.name} <span className="ml-2 rounded-full border px-2 py-0.5 text-xs">{statusLabel[campaign.status] ?? campaign.status}</span> <span className="ml-1 rounded-full border px-2 py-0.5 text-xs">{frequencyLabel[campaign.frequency] ?? campaign.frequency}</span></h3>
                <p className="text-xs opacity-70">Criada em {formatDateTime(campaign.createdAt)}{campaign.scheduledFor ? ` · agendada para ${formatDateTime(campaign.scheduledFor)}` : ''}{campaign.endsAt ? ` · repete até ${formatDateTime(campaign.endsAt)}` : ''}{(campaign._count?.events ?? 0) > 0 ? ` · ${campaign._count?.events} destinatário(s)` : ''}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                {campaign.status !== 'ENDED' && campaign.status !== 'CANCELLED' && <button type="button" className={buttonClass} onClick={() => send(campaign)}>Enviar agora</button>}
                {campaign.status === 'ACTIVE' && <button type="button" className={secondaryButtonClass} onClick={() => setStatus(campaign, 'PAUSED')}>Pausar</button>}
                {campaign.status === 'PAUSED' && <button type="button" className={secondaryButtonClass} onClick={() => setStatus(campaign, 'DRAFT')}>Retomar</button>}
                {campaign.status !== 'CANCELLED' && campaign.status !== 'ENDED' && <button type="button" className={secondaryButtonClass} onClick={() => setStatus(campaign, 'CANCELLED')}>Cancelar</button>}
                <button type="button" className={secondaryButtonClass} onClick={() => openResults(campaign)}>Resultados</button>
              </div>
            </div>
            <p className="mt-3 whitespace-pre-wrap text-sm opacity-90">{campaign.body}</p>
          </article>)}
        </div>}
      </section>
    </>}

    {tab === 'templates' && <section className={`${panelClass} mb-6`}>
      <h2 className="mb-4 text-lg font-semibold">Modelos de mensagem</h2>
      <div className="grid gap-3 md:grid-cols-2">
        {templates.builtins.map(template => <article key={template.name} className="rounded-xl border p-4">
          <h3 className="font-semibold">{template.name} <span className="ml-2 rounded-full border px-2 py-0.5 text-xs">{template.category}</span></h3>
          <p className="mt-2 text-sm opacity-90">{template.body}</p>
          <button type="button" className={`${secondaryButtonClass} mt-3`} onClick={() => { setForm({ ...emptyForm, body: template.body, template: template.name }); setTab('campaigns'); }}>Usar este modelo</button>
        </article>)}
        {templates.custom.map(template => <article key={template.id} className="rounded-xl border border-brand-400 p-4">
          <h3 className="font-semibold">{template.name} <span className="ml-2 rounded-full border px-2 py-0.5 text-xs">{template.category}</span></h3>
          <p className="mt-2 text-sm opacity-90">{template.body}</p>
          <div className="mt-3 flex gap-2">
            <button type="button" className={secondaryButtonClass} onClick={() => { setForm({ ...emptyForm, body: template.body, template: template.name }); setTab('campaigns'); }}>Usar</button>
            <button type="button" className={secondaryButtonClass} onClick={async () => { try { await api(`/whatsapp/comunicacao/marketing/templates/${template.id}`, { method: 'DELETE' }); setTemplates(await api('/whatsapp/comunicacao/marketing/templates')); } catch (e) { fail(e, 'Erro ao excluir modelo'); } }}>Excluir</button>
          </div>
        </article>)}
      </div>
      <NewTemplate onCreated={() => { setTab('templates'); }} />
    </section>}

    {tab === 'calendar' && <section className={`${panelClass} mb-6`}>
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <h2 className="text-lg font-semibold">Calendário</h2>
        <Field label="Mês" type="month" value={month} onChange={e => setMonth(e.target.value)} />
        <button type="button" className={secondaryButtonClass} onClick={() => loadTab('calendar')}>Atualizar</button>
      </div>
      {calendar.items.length === 0 ? <p className="text-sm opacity-80">Nenhuma campanha programada para {month || 'este mês'}.</p> : <ul className="space-y-2">
        {calendar.items.map(item => <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border px-4 py-3 text-sm">
          <span className="font-medium">{item.name}</span>
          <span className="text-xs opacity-80">{statusLabel[item.status] ?? item.status}{item.scheduledFor ? ` · ${formatDateTime(item.scheduledFor)}` : ''}</span>
        </li>)}
      </ul>}
    </section>}

    {tab === 'results' && <section className={`${panelClass} mb-6`}>
      <h2 className="mb-4 text-lg font-semibold">Resultados da última campanha</h2>
      {!results ? <p className="text-sm opacity-80">Nenhuma campanha selecionada.</p> : <>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <MetricCard label="Destinatários" value={(results.events.QUEUED ?? 0) + (results.events.SENT ?? 0) + (results.events.FAILED ?? 0) + (results.events.SKIPPED ?? 0)} />
          <MetricCard label="Entregues" value={results.messages.SENT ?? results.events.SENT ?? 0} />
          <MetricCard label="Falhas" value={results.messages.FAILED ?? results.events.FAILED ?? 0} />
          <MetricCard label="Ignorados (opt-out/repetido)" value={results.events.SKIPPED ?? 0} />
        </div>
        {results.recent.length > 0 && <div className="mt-4 overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr className="border-b text-xs uppercase tracking-wide opacity-60"><th className="py-2 pr-4">Telefone</th><th className="py-2 pr-4">Status</th><th className="py-2 pr-4">Detalhe</th><th className="py-2">Atualizado</th></tr></thead><tbody>
          {results.recent.map(row => <tr key={row.id} className="border-b last:border-0"><td className="py-2 pr-4">{row.phone}</td><td className="py-2 pr-4">{row.status}</td><td className="py-2 pr-4">{row.detail ?? '—'}</td><td className="py-2">{formatDateTime(row.updatedAt)}</td></tr>)}
        </tbody></table></div>}
      </>}
    </section>}
  </AppShell>;
}

function MetricCard({ label, value }: { label: string; value: string | number }) {
  return <div className="rounded-xl border p-4"><p className="text-xs uppercase tracking-wide opacity-60">{label}</p><p className="mt-1 text-2xl font-bold">{value}</p></div>;
}

function NewTemplate({ onCreated }: { onCreated: () => void }) {
  const [form, setForm] = useState({ name: '', category: 'GERAL', body: '' });
  const [error, setError] = useState('');
  async function submit(event: React.FormEvent) {
    event.preventDefault(); setError('');
    try { await api('/whatsapp/comunicacao/marketing/templates', { method: 'POST', body: JSON.stringify(form) }); setForm({ name: '', category: 'GERAL', body: '' }); onCreated(); }
    catch (e) { setError(errorMessage(e, 'Erro ao criar modelo')); }
  }
  return <form onSubmit={submit} className="mt-6 grid gap-3 rounded-xl border p-4 md:grid-cols-3">
    <h3 className="md:col-span-3 font-semibold">Novo modelo próprio</h3>
    <Field label="Nome" required value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} />
    <Field label="Categoria" value={form.category} onChange={e => setForm({ ...form, category: e.target.value })} />
    <div className="md:col-span-3"><Field label="Mensagem" required minLength={5} value={form.body} onChange={e => setForm({ ...form, body: e.target.value })} /></div>
    {error && <p className="md:col-span-3 text-sm text-red-700">{error}</p>}
    <div><button type="submit" className={buttonClass}>Salvar modelo</button></div>
  </form>;
}

const numberOrNull = (value: string) => value.trim() ? Number(value) : null;
const productIds = (value: string) => value.split(',').map(item => item.trim()).filter(Boolean);
const moneyOrNull = (value: string) => value.trim() ? Math.round(Number(value) * 100) / 100 : null;

function audiencePayload(form: typeof emptyForm) {
  return {
    onlyOptedIn: true, unitId: null,
    audienceMinOrders: numberOrNull(form.minOrders), audienceMaxOrders: numberOrNull(form.maxOrders), audienceDaysSince: numberOrNull(form.daysSince),
    audienceMinSpent: moneyOrNull(form.minSpent), audienceMaxSpent: moneyOrNull(form.maxSpent), audienceProductIds: productIds(form.products),
  };
}

function campaignPayload(form: typeof emptyForm) {
  return {
    ...audiencePayload(form),
    name: form.name.trim(), body: form.body.trim(),
    frequency: form.frequency,
    scheduledFor: form.scheduledFor ? new Date(form.scheduledFor).toISOString() : null,
    endsAt: form.endsAt ? new Date(`${form.endsAt}T23:59:59`).toISOString() : null,
  };
}
