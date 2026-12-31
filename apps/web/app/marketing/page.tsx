'use client';

import { useEffect, useMemo, useState } from 'react';
import { api, errorMessage, formatDateTime, ListResponse } from '../../lib/api';
import { useAutoLoad } from '../../lib/use-auto-load';
import { AppShell, buttonClass, Field, Notice, panelClass, secondaryButtonClass, Select } from '../../components/app-shell';
import { BirthdaysPanel } from '../../components/birthdays-panel';
import { UnsentMessagesPanel } from '../../components/unsent-messages-panel';

type Campaign = {
  id: string; name: string; body: string; status: string; frequency: string; scheduledFor: string | null; endsAt: string | null;
  startedAt: string | null; finishedAt: string | null; onlyOptedIn: boolean; createdByUserId: string; createdAt?: string;
  audienceMinOrders: number | null; audienceMaxOrders: number | null; audienceDaysSince: number | null;
  audienceMinSpent: string | number | null; audienceMaxSpent: string | number | null; audienceProductIds: string[] | null;
  audienceCustomerIds?: string[]; messagesPerDay?: number | null; sendTimes?: string[]; weekdays?: number[];
  intervalMinutes?: number | null; promotionId?: string | null; clicks?: number;
  _count?: { events: number };
};
type Overview = {
  customers: number; campaigns: Record<string, number>; queuedMessages: number; sentThisMonth: number;
  failedMessages?: number; promotionsAvailable?: number; promotionsSelected?: number; promotionsPublished?: number;
  activeCampaigns?: number; scheduledCampaigns?: number; linkClicks?: number; customersReached?: number; ordersAttributed?: number;
};
type Template = { id?: string; name: string; category: string; body: string };
type AudiencePreview = { total: number; sample: { name: string; phone: string; city: string | null; orders: number }[] };
type Results = { events: Record<string, number>; messages: Record<string, number>; recent: { id: string; phone: string; status: string; detail: string | null; updatedAt: string }[] };
type CalendarItem = { id: string; name: string; status: string; scheduledFor: string | null; endsAt: string | null; startedAt: string | null };

type PromoConfig = {
  selected: boolean; published: boolean; paused: boolean; frequency: string; messagesPerDay: number; sendTimes: string[];
  weekdays: number[]; intervalMinutes: number | null; startsAt: string | null; endsAt: string | null; templateName: string | null;
  body: string | null; audienceOnlyOptedIn: boolean; audienceMinOrders: number | null; audienceMaxOrders: number | null;
  audienceDaysSince: number | null; audienceMinSpent: string | number | null; audienceMaxSpent: string | number | null;
  audienceProductIds: string[]; audienceCustomerIds: string[]; lastPublishedAt: string | null;
};
type PromoProduct = { id: string; name: string; originalPrice: number; promotionalPrice: number; discountPercent: number; hasImage: boolean };
type PromoCampaign = { id: string; name: string; status: string; scheduledFor: string | null; startedAt: string | null; finishedAt: string | null; clicks: number };
type Promotion = {
  id: string; name: string; type: string; value: number; active: boolean; startsAt: string; endsAt: string | null;
  status: 'ACTIVE' | 'SCHEDULED' | 'INACTIVE' | 'EXPIRED'; products: PromoProduct[];
  selected: boolean; published: boolean; paused: boolean; config: PromoConfig | null; campaign: PromoCampaign | null;
};
type PromoHistory = { promotionId: string; promotionName: string; campaigns: (PromoCampaign & { createdAt: string; events: Record<string, number> })[] };
type PromoDraft = {
  frequency: string; messagesPerDay: string; sendTimes: string; weekdays: number[]; intervalMinutes: string;
  startsAt: string; endsAt: string; templateName: string; body: string; scheduledFor: string;
  minOrders: string; maxOrders: string; daysSince: string; minSpent: string; maxSpent: string; customers: string; products: string;
};
type CustomerOption = { id: string; name: string; phone: string; city: string | null; marketingConsent?: boolean };
type AudienceFields = { minOrders: string; maxOrders: string; daysSince: string; minSpent: string; maxSpent: string; products: string; customers: string };
type FormState = AudienceFields & {
  name: string; body: string; scheduledFor: string; endsAt: string; frequency: string;
  messagesPerDay: string; sendTimes: string; weekdays: number[]; intervalMinutes: string;
};
type Tab = 'overview' | 'promotions' | 'campaigns' | 'templates' | 'audience' | 'calendar' | 'results' | 'birthdays' | 'unsent';

const DEFAULT_PROMO_BODY = 'Olá, {{nome}}! 🎉\n\nHoje temos uma oferta especial no {{estabelecimento}}!\n\n{{produtos}}\n\nAproveite enquanto estiver disponível!\nFaça seu pedido: {{link_pedido}}\n\n{{estabelecimento}}';
const WEEKDAY_LABELS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const STATUS_LABELS: Record<string, string> = { ACTIVE: 'Ativa', SCHEDULED: 'Agendada', INACTIVE: 'Pausada em Produtos', EXPIRED: 'Vencida', DRAFT: 'Rascunho', PAUSED: 'Pausada', ENDED: 'Encerrada', CANCELLED: 'Cancelada' };
const FREQUENCY_LABELS: Record<string, string> = { ONCE: 'Única', DAILY: 'Diária', WEEKLY: 'Semanal', MONTHLY: 'Mensal', CUSTOM: 'Personalizada' };
const CAMPAIGN_VARIABLES = ['{{nome}}', '{{estabelecimento}}', '{{telefone}}', '{{cidade}}', '{{endereco}}', '{{cupom}}', '{{beneficio}}', '{{promocao}}', '{{produtos}}', '{{preco_original}}', '{{preco_promocional}}', '{{desconto}}', '{{link_pedido}}', '{{link_cardapio}}'];
const emptyAudience: AudienceFields = { minOrders: '', maxOrders: '', daysSince: '', minSpent: '', maxSpent: '', products: '', customers: '' };
const emptyForm: FormState = {
  name: '', body: 'Oi {{nome}}! Temos uma novidade especial no {{estabelecimento}}: ', scheduledFor: '', endsAt: '',
  frequency: 'ONCE', messagesPerDay: '', sendTimes: '', weekdays: [1, 2, 3, 4, 5, 6, 0], intervalMinutes: '', ...emptyAudience,
};
const emptyDraft: PromoDraft = {
  frequency: 'ONCE', messagesPerDay: '1', sendTimes: '', weekdays: [1, 2, 3, 4, 5, 6, 0], intervalMinutes: '',
  startsAt: '', endsAt: '', templateName: '', body: DEFAULT_PROMO_BODY, scheduledFor: '', ...emptyAudience,
};

const statusLabel = (status: string) => STATUS_LABELS[status] ?? status;
const statusTone = (status: string) => status === 'ACTIVE' || status === 'SCHEDULED' ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : status === 'PAUSED' ? 'border-amber-200 bg-amber-50 text-amber-800' : 'border-slate-200 bg-slate-100 text-slate-700';
const brl = (value: number) => value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const pad2 = (value: number) => String(value).padStart(2, '0');
const toLocalInput = (value: string | null | undefined) => { if (!value) return ''; const d = new Date(value); if (Number.isNaN(d.getTime())) return ''; return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`; };
const toIsoOrNull = (value: string) => value ? new Date(value).toISOString() : null;
const numberOrNull = (value: string) => value.trim() === '' ? null : Number(value);
const splitList = (value: string) => value.split(/[,\s;]+/).map(item => item.trim()).filter(Boolean);
const audiencePayload = (state: AudienceFields) => ({
  onlyOptedIn: true, audienceOnlyOptedIn: true,
  audienceMinOrders: numberOrNull(state.minOrders), audienceMaxOrders: numberOrNull(state.maxOrders), audienceDaysSince: numberOrNull(state.daysSince),
  audienceMinSpent: numberOrNull(state.minSpent), audienceMaxSpent: numberOrNull(state.maxSpent),
  audienceProductIds: splitList(state.products), audienceCustomerIds: splitList(state.customers),
});
const promoPayload = (draft: PromoDraft) => ({
  frequency: draft.frequency,
  messagesPerDay: draft.messagesPerDay.trim() ? Number(draft.messagesPerDay) : Math.max(1, splitList(draft.sendTimes).length),
  sendTimes: splitList(draft.sendTimes), weekdays: draft.weekdays,
  intervalMinutes: draft.intervalMinutes.trim() ? Number(draft.intervalMinutes) : null,
  startsAt: toIsoOrNull(draft.startsAt), endsAt: toIsoOrNull(draft.endsAt),
  templateName: draft.templateName.trim() || null, body: draft.body.trim() || DEFAULT_PROMO_BODY,
  audienceOnlyOptedIn: true,
  audienceMinOrders: numberOrNull(draft.minOrders), audienceMaxOrders: numberOrNull(draft.maxOrders), audienceDaysSince: numberOrNull(draft.daysSince),
  audienceMinSpent: numberOrNull(draft.minSpent), audienceMaxSpent: numberOrNull(draft.maxSpent),
  audienceProductIds: splitList(draft.products), audienceCustomerIds: splitList(draft.customers),
});
function draftFromPromotion(promotion: Promotion): PromoDraft {
  const c = promotion.config;
  return {
    frequency: c?.frequency ?? 'ONCE',
    messagesPerDay: String(c?.messagesPerDay ?? (c?.sendTimes?.length || 1)),
    sendTimes: (c?.sendTimes ?? []).join(', '),
    weekdays: c?.weekdays?.length ? c.weekdays : [1, 2, 3, 4, 5, 6, 0],
    intervalMinutes: c?.intervalMinutes ? String(c.intervalMinutes) : '',
    startsAt: toLocalInput(c?.startsAt), endsAt: toLocalInput(c?.endsAt),
    templateName: c?.templateName ?? '', body: c?.body ?? DEFAULT_PROMO_BODY, scheduledFor: '',
    minOrders: c?.audienceMinOrders != null ? String(c.audienceMinOrders) : '',
    maxOrders: c?.audienceMaxOrders != null ? String(c.audienceMaxOrders) : '',
    daysSince: c?.audienceDaysSince != null ? String(c.audienceDaysSince) : '',
    minSpent: c?.audienceMinSpent != null ? String(c.audienceMinSpent) : '',
    maxSpent: c?.audienceMaxSpent != null ? String(c.audienceMaxSpent) : '',
    customers: (c?.audienceCustomerIds ?? []).join(', '), products: (c?.audienceProductIds ?? []).join(', '),
  };
}

export default function MarketingPage() {
  const [tab, setTab] = useState<Tab>('overview');
  const [items, setItems] = useState<Campaign[]>([]);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [templates, setTemplates] = useState<{ builtins: Template[]; custom: Template[] }>({ builtins: [], custom: [] });
  const [promotions, setPromotions] = useState<Promotion[]>([]);
  const [editingPromoId, setEditingPromoId] = useState<string | null>(null);
  const [draft, setDraft] = useState<PromoDraft>(emptyDraft);
  const [promoPreview, setPromoPreview] = useState<Record<string, string>>({});
  const [promoHistory, setPromoHistory] = useState<Record<string, PromoHistory>>({});
  const [preview, setPreview] = useState<AudiencePreview | null>(null);
  const [audience, setAudience] = useState<AudiencePreview | null>(null);
  const [customers, setCustomers] = useState<CustomerOption[]>([]);
  const [customerSearch, setCustomerSearch] = useState('');
  const [results, setResults] = useState<Results | null>(null);
  const [resultCampaign, setResultCampaign] = useState<Campaign | null>(null);
  const [calendar, setCalendar] = useState<{ month: string; items: CalendarItem[] }>({ month: '', items: [] });
  const [month, setMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [form, setForm] = useState<FormState>(emptyForm);
  const [messagePreview, setMessagePreview] = useState('');
  const [newTemplate, setNewTemplate] = useState({ name: '', category: 'GERAL', body: '' });
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; kind: 'error' | 'success' } | null>(null);
  const fail = (e: unknown, fallback: string) => setNotice({ text: errorMessage(e, fallback), kind: 'error' });
  const ok = (text: string) => setNotice({ text, kind: 'success' });

  async function loadPromotions() {
    try {
      const data = await api<{ items: Promotion[]; total: number }>('/whatsapp/comunicacao/marketing/promotions');
      setPromotions(data.items);
    } catch (e) { fail(e, 'Erro ao carregar promoções'); }
  }
  async function load() {
    try {
      const [campaignList, overviewData, templateData, promoData] = await Promise.all([
        api<ListResponse<Campaign>>('/whatsapp/comunicacao/campaigns'),
        api<Overview>('/whatsapp/comunicacao/marketing/overview').catch(() => null),
        api<{ builtins: Template[]; custom: Template[] }>('/whatsapp/comunicacao/marketing/templates').catch(() => null),
        api<{ items: Promotion[]; total: number }>('/whatsapp/comunicacao/marketing/promotions').catch(() => null),
      ]);
      setItems(campaignList.items);
      if (overviewData) setOverview(overviewData);
      if (templateData) setTemplates(templateData);
      if (promoData) setPromotions(promoData.items);
    } catch (e) { fail(e, 'Erro ao carregar campanhas'); }
  }
  useAutoLoad(load, tab === 'overview' ? 30_000 : undefined);

  async function loadTab(next: Tab) {
    setTab(next); setNotice(null);
    try {
      if (next === 'promotions') await loadPromotions();
      else if (next === 'calendar') await loadCalendar(month);
      else if (next === 'audience' && customers.length === 0) await searchCustomers('');
      else if (next === 'overview') await load();
    } catch (e) { fail(e, 'Erro ao carregar dados'); }
  }
  async function loadCalendar(selectedMonth: string) {
    setMonth(selectedMonth);
    setCalendar(await api<{ month: string; items: CalendarItem[] }>(`/whatsapp/comunicacao/marketing/calendar?month=${selectedMonth}`));
  }
  async function searchCustomers(term: string) {
    setCustomerSearch(term);
    try {
      const data = await api<ListResponse<CustomerOption>>(`/customers?pageSize=20&search=${encodeURIComponent(term)}`);
      setCustomers(data.items);
    } catch (e) { fail(e, 'Erro ao buscar clientes'); }
  }

  function updateForm(patch: Partial<FormState>) { setForm(prev => ({ ...prev, ...patch })); }
  function updateDraft(patch: Partial<PromoDraft>) { setDraft(prev => ({ ...prev, ...patch })); }

  async function previewAudience(target: 'form' | 'promo') {
    setBusy(true);
    try {
      const source = target === 'form' ? form : draft;
      const data = await api<AudiencePreview>('/whatsapp/comunicacao/campaigns/audience/preview', { method: 'POST', body: JSON.stringify(audiencePayload(source)) });
      if (target === 'form') setPreview(data); else setAudience(data);
    } catch (e) { fail(e, 'Erro ao prever público'); }
    finally { setBusy(false); }
  }
  async function previewMessage(promotionId?: string) {
    setBusy(true);
    try {
      const body = promotionId ? draft.body : form.body;
      const data = await api<{ text: string }>('/whatsapp/comunicacao/marketing/preview', { method: 'POST', body: JSON.stringify({ body, kind: 'campaign', promotionId }) });
      if (promotionId) setPromoPreview(prev => ({ ...prev, [promotionId]: data.text }));
      else setMessagePreview(data.text);
    } catch (e) { fail(e, 'Erro ao gerar pré-visualização'); }
    finally { setBusy(false); }
  }

  async function createCampaign() {
    setBusy(true);
    try {
      await api('/whatsapp/comunicacao/campaigns', { method: 'POST', body: JSON.stringify({
        ...audiencePayload(form), name: form.name.trim(), body: form.body.trim(), frequency: form.frequency,
        messagesPerDay: form.messagesPerDay.trim() ? Number(form.messagesPerDay) : null,
        sendTimes: splitList(form.sendTimes), weekdays: form.weekdays,
        intervalMinutes: form.intervalMinutes.trim() ? Number(form.intervalMinutes) : null,
        scheduledFor: toIsoOrNull(form.scheduledFor), endsAt: toIsoOrNull(form.endsAt),
      }) });
      ok('Campanha criada.');
      setForm(emptyForm); setPreview(null); setMessagePreview('');
      setTab('campaigns');
      await load();
    } catch (e) { fail(e, 'Erro ao criar campanha'); }
    finally { setBusy(false); }
  }
  async function sendCampaign(id: string) {
    if (typeof window !== 'undefined' && !window.confirm('Enviar a campanha agora?')) return;
    setBusy(true);
    try {
      const data = await api<{ result?: { sent?: number; skipped?: number; failed?: number; skippedReason?: string } }>(`/whatsapp/comunicacao/campaigns/${id}/send`, { method: 'POST', body: JSON.stringify({}) });
      ok(data.result?.skippedReason ? `Envio não realizado: ${data.result.skippedReason}.` : `Envio processado. Enviadas: ${data.result?.sent ?? 0}, ignoradas: ${data.result?.skipped ?? 0}, falhas: ${data.result?.failed ?? 0}.`);
      await load();
    } catch (e) { fail(e, 'Erro ao enviar campanha'); }
    finally { setBusy(false); }
  }
  async function changeCampaignStatus(id: string, status: string) {
    setBusy(true);
    try {
      await api(`/whatsapp/comunicacao/campaigns/${id}`, { method: 'PATCH', body: JSON.stringify({ status }) });
      ok(`Campanha atualizada: ${statusLabel(status)}.`);
      await load();
    } catch (e) { fail(e, 'Erro ao atualizar campanha'); }
    finally { setBusy(false); }
  }
  async function openResults(id: string) {
    try {
      setResults(await api<Results>(`/whatsapp/comunicacao/campaigns/${id}/results`));
      setResultCampaign(items.find(item => item.id === id) ?? null);
      setTab('results');
    } catch (e) { fail(e, 'Erro ao carregar resultados'); }
  }
  async function createTemplate() {
    setBusy(true);
    try {
      await api('/whatsapp/comunicacao/marketing/templates', { method: 'POST', body: JSON.stringify(newTemplate) });
      setNewTemplate({ name: '', category: 'GERAL', body: '' });
      setTemplates(await api('/whatsapp/comunicacao/marketing/templates'));
      ok('Modelo criado.');
    } catch (e) { fail(e, 'Erro ao criar modelo'); }
    finally { setBusy(false); }
  }
  async function deleteTemplate(id: string) {
    setBusy(true);
    try {
      await api(`/whatsapp/comunicacao/marketing/templates/${id}`, { method: 'DELETE' });
      setTemplates(await api('/whatsapp/comunicacao/marketing/templates'));
    } catch (e) { fail(e, 'Erro ao remover modelo'); }
    finally { setBusy(false); }
  }
  async function patchPromotion(id: string, body: Record<string, unknown>, message: string) {
    setBusy(true);
    try {
      await api(`/whatsapp/comunicacao/marketing/promotions/${id}`, { method: 'PATCH', body: JSON.stringify(body) });
      ok(message);
      await loadPromotions(); await load();
    } catch (e) { fail(e, 'Erro ao atualizar promoção'); }
    finally { setBusy(false); }
  }
  async function promotionAction(id: string, action: 'publish' | 'pause' | 'cancel' | 'schedule', body: Record<string, unknown>, message: string) {
    setBusy(true);
    try {
      const data = await api<{ result?: { sent?: number; skipped?: number; failed?: number; skippedReason?: string } }>(`/whatsapp/comunicacao/marketing/promotions/${id}/${action}`, { method: 'POST', body: JSON.stringify(body) });
      ok(data.result ? `${message} ${data.result.skippedReason ? `Não enviado: ${data.result.skippedReason}.` : `Enviadas: ${data.result.sent ?? 0}, ignoradas: ${data.result.skipped ?? 0}, falhas: ${data.result.failed ?? 0}.`}` : message);
      await loadPromotions(); await load();
    } catch (e) { fail(e, 'Erro ao executar ação na promoção'); }
    finally { setBusy(false); }
  }
  async function loadHistory(id: string) {
    try {
      const data = await api<PromoHistory>(`/whatsapp/comunicacao/marketing/promotions/${id}/history`);
      setPromoHistory(prev => ({ ...prev, [id]: data }));
    } catch (e) { fail(e, 'Erro ao carregar histórico'); }
  }
  function toggleEditor(promotion: Promotion) {
    setEditingPromoId(current => current === promotion.id ? null : promotion.id);
    setDraft(draftFromPromotion(promotion));
  }
  function toggleCustomer(id: string) {
    const current = splitList(form.customers);
    const next = current.includes(id) ? current.filter(item => item !== id) : [...current, id];
    updateForm({ customers: next.join(', ') });
  }
  function applyPreset(preset: Partial<AudienceFields>) { updateForm({ ...emptyAudience, ...preset }); }

  const monthEvents = useMemo(() => calendar.items, [calendar]);
  const overviewCards = useMemo(() => [
    { label: 'Clientes com consentimento', value: overview?.customers ?? 0 },
    { label: 'Mensagens na fila', value: overview?.queuedMessages ?? 0 },
    { label: 'Enviadas neste mês', value: overview?.sentThisMonth ?? 0 },
    { label: 'Falhas de envio', value: overview?.failedMessages ?? 0 },
    { label: 'Promoções disponíveis', value: overview?.promotionsAvailable ?? promotions.length },
    { label: 'Promoções selecionadas', value: overview?.promotionsSelected ?? 0 },
    { label: 'Promoções publicadas', value: overview?.promotionsPublished ?? 0 },
    { label: 'Campanhas ativas', value: overview?.activeCampaigns ?? 0 },
    { label: 'Campanhas programadas', value: overview?.scheduledCampaigns ?? 0 },
    { label: 'Clientes alcançados', value: overview?.customersReached ?? 0 },
    { label: 'Cliques nos links', value: overview?.linkClicks ?? 0 },
    { label: 'Pedidos atribuídos', value: overview?.ordersAttributed ?? 0 },
  ], [overview, promotions.length]);
  const tabs: { key: Tab; label: string }[] = [
    { key: 'overview', label: 'Visão geral' },
    { key: 'promotions', label: 'Promoções disponíveis' },
    { key: 'campaigns', label: 'Campanhas' },
    { key: 'templates', label: 'Modelos de mensagens' },
    { key: 'audience', label: 'Público e segmentação' },
    { key: 'calendar', label: 'Calendário' },
    { key: 'results', label: 'Resultados e histórico' },
    { key: 'birthdays', label: 'Aniversariantes' },
    { key: 'unsent', label: 'Não enviadas' },
  ];

  return (
    <AppShell title="RM Marketing Inteligente">
      <div className="mb-6 flex flex-wrap gap-2">
        {tabs.map(item => (
          <button key={item.key} type="button" onClick={() => loadTab(item.key)} aria-current={tab === item.key ? 'page' : undefined}
            className={`rounded-xl border px-3 py-2 text-sm font-medium transition ${tab === item.key ? 'border-brand-500 bg-brand-500 text-neutral-950' : 'border-slate-300 bg-white text-slate-700 hover:border-brand-400'}`}>
            {item.label}
          </button>
        ))}
      </div>
      {notice && <div className="mb-4"><Notice message={notice.text} kind={notice.kind} /></div>}

      {tab === 'overview' && <section className={`${panelClass} mb-6`}>
        <h2 className="mb-4 text-lg font-semibold">Visão geral</h2>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {overviewCards.map(card => (
            <div key={card.label} className="rounded-2xl border border-slate-200 bg-white p-4">
              <p className="text-xs font-medium uppercase tracking-wide text-slate-500">{card.label}</p>
              <p className="mt-1 text-2xl font-bold text-slate-900">{card.value}</p>
            </div>
          ))}
        </div>
        <p className="mt-4 text-sm text-slate-600">As promoções cadastradas em Produtos › Promoções aparecem na aba “Promoções disponíveis”. Nenhuma promoção é divulgada sem seleção e autorização do estabelecimento.</p>
      </section>}

      {tab === 'promotions' && <section className={`${panelClass} mb-6`}>
        <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="text-lg font-semibold">Promoções disponíveis</h2>
            <p className="text-sm text-slate-600">Fonte oficial: Produtos › Promoções. Preços, descontos e validade são sempre lidos do cadastro de Produtos.</p>
          </div>
          <button type="button" className={secondaryButtonClass} onClick={() => void loadPromotions()} disabled={busy}>Atualizar</button>
        </div>
        {promotions.length === 0 ? <p className="text-sm text-slate-600">Nenhuma promoção cadastrada em Produtos › Promoções.</p> : <div className="grid gap-4">
          {promotions.map(promotion => {
            const editing = editingPromoId === promotion.id;
            const blocked = promotion.status === 'EXPIRED' || promotion.status === 'INACTIVE';
            return (
              <article key={promotion.id} className="rounded-2xl border border-slate-200 bg-white p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h3 className="text-base font-semibold text-slate-900">{promotion.name}</h3>
                    <p className="text-xs text-slate-600">
                      {promotion.type === 'PERCENT' ? `${promotion.value}% de desconto` : `${brl(promotion.value)} de desconto`}
                      {' · '}Início {formatDateTime(promotion.startsAt)}{promotion.endsAt ? ` · Fim ${formatDateTime(promotion.endsAt)}` : ' · Sem data final'}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-1.5 text-xs font-medium">
                    <span className={`rounded-full border px-2 py-1 ${statusTone(promotion.status)}`}>{statusLabel(promotion.status)}</span>
                    {promotion.selected && <span className="rounded-full border border-brand-300 bg-brand-50 px-2 py-1 text-brand-800">Selecionada</span>}
                    {promotion.published && <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-1 text-emerald-800">Publicada</span>}
                    {promotion.paused && <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-1 text-amber-800">Divulgação pausada</span>}
                    {promotion.campaign && <span className={`rounded-full border px-2 py-1 ${statusTone(promotion.campaign.status)}`}>Campanha: {statusLabel(promotion.campaign.status)}</span>}
                  </div>
                </div>

                <ul className="mt-3 grid gap-2 sm:grid-cols-2">
                  {promotion.products.map(product => (
                    <li key={product.id} className="flex items-center gap-3 rounded-xl border border-slate-200 p-2">
                      {product.hasImage ? <PromoThumb productId={product.id} /> : <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-[10px] text-slate-500">sem foto</div>}
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-slate-900">{product.name}</p>
                        <p className="text-xs text-slate-600">
                          <span className="line-through">{brl(product.originalPrice)}</span>{' '}
                          <span className="font-semibold text-emerald-700">{brl(product.promotionalPrice)}</span>{' '}
                          <span className="font-medium text-brand-700">(-{product.discountPercent}%)</span>
                        </p>
                      </div>
                    </li>
                  ))}
                </ul>

                <div className="mt-3 flex flex-wrap gap-2">
                  <button type="button" className={secondaryButtonClass} disabled={busy}
                    onClick={() => void patchPromotion(promotion.id, { selected: !promotion.selected }, promotion.selected ? 'Promoção removida da seleção.' : 'Promoção selecionada para divulgação.')}>
                    {promotion.selected ? 'Remover seleção' : 'Selecionar para divulgação'}
                  </button>
                  <button type="button" className={secondaryButtonClass} disabled={busy || (!promotion.published && blocked)}
                    onClick={() => void promotionAction(promotion.id, 'publish', { published: !promotion.published }, promotion.published ? 'Promoção despublicada.' : 'Promoção publicada.')}>
                    {promotion.published ? 'Despublicar' : 'Publicar'}
                  </button>
                  <button type="button" className={secondaryButtonClass} disabled={busy || !promotion.campaign}
                    onClick={() => void promotionAction(promotion.id, 'pause', { paused: !promotion.paused }, promotion.paused ? 'Divulgação retomada.' : 'Divulgação pausada.')}>
                    {promotion.paused ? 'Retomar divulgação' : 'Pausar divulgação'}
                  </button>
                  <button type="button" className={secondaryButtonClass} disabled={busy || !promotion.campaign}
                    onClick={() => void promotionAction(promotion.id, 'cancel', {}, 'Programação cancelada.')}>
                    Cancelar programação
                  </button>
                  <button type="button" className={secondaryButtonClass} disabled={busy} onClick={() => toggleEditor(promotion)} aria-expanded={editing}>
                    {editing ? 'Fechar configuração' : 'Configurar divulgação'}
                  </button>
                  <button type="button" className={secondaryButtonClass} disabled={busy} onClick={() => void loadHistory(promotion.id)}>Histórico</button>
                </div>

                {promotion.campaign?.scheduledFor && <p className="mt-2 text-xs text-slate-600">Próximo envio programado: {formatDateTime(promotion.campaign.scheduledFor)} · Cliques: {promotion.campaign.clicks}</p>}
                {promotion.config?.lastPublishedAt && <p className="mt-1 text-xs text-slate-500">Última publicação: {formatDateTime(promotion.config.lastPublishedAt)}</p>}

                {editing && <div className="mt-4 space-y-3 rounded-xl border border-brand-200 bg-brand-50/40 p-3">
                  <p className="text-xs text-slate-700">A mensagem usa os preços promocionais atuais da promoção em Produtos (variáveis {'{{promocao}}'}, {'{{produtos}}'}, {'{{preco_original}}'}, {'{{preco_promocional}}'}, {'{{desconto}}'}, {'{{link_pedido}}'}, {'{{link_cardapio}}'}). O Marketing não altera os preços oficiais.</p>
                  <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                    <Select label="Frequência" value={draft.frequency} onChange={event => updateDraft({ frequency: event.target.value })}>
                      {Object.entries(FREQUENCY_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                    </Select>
                    <Field label="Mensagens por dia" type="number" min={1} max={20} value={draft.messagesPerDay} onChange={event => updateDraft({ messagesPerDay: event.target.value })} />
                    <Field label="Horários de envio (HH:MM, separados por vírgula)" placeholder="09:00, 12:00, 18:00" value={draft.sendTimes} onChange={event => updateDraft({ sendTimes: event.target.value })} />
                    <Field label="Intervalo entre mensagens (min)" type="number" min={5} max={10080} value={draft.intervalMinutes} onChange={event => updateDraft({ intervalMinutes: event.target.value })} />
                    <Field label="Início da divulgação" type="datetime-local" value={draft.startsAt} onChange={event => updateDraft({ startsAt: event.target.value })} />
                    <Field label="Fim da divulgação" type="datetime-local" value={draft.endsAt} onChange={event => updateDraft({ endsAt: event.target.value })} />
                    <Field label="Modelo (referência)" value={draft.templateName} onChange={event => updateDraft({ templateName: event.target.value })} />
                    <Field label="Agendar a partir de" type="datetime-local" value={draft.scheduledFor} onChange={event => updateDraft({ scheduledFor: event.target.value })} />
                  </div>
                  <div>
                    <p className="mb-1 text-sm font-medium text-slate-700">Dias da semana</p>
                    <WeekdayPicker value={draft.weekdays} onChange={weekdays => updateDraft({ weekdays })} />
                  </div>
                  <label className="block text-sm font-medium text-slate-700">Mensagem
                    <textarea rows={5} className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-slate-900 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/15" value={draft.body} onChange={event => updateDraft({ body: event.target.value })} />
                  </label>
                  <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                    <Field label="Público: mínimo de pedidos" type="number" min={0} value={draft.minOrders} onChange={event => updateDraft({ minOrders: event.target.value })} />
                    <Field label="Público: máximo de pedidos" type="number" min={0} value={draft.maxOrders} onChange={event => updateDraft({ maxOrders: event.target.value })} />
                    <Field label="Público: dias sem comprar" type="number" min={0} value={draft.daysSince} onChange={event => updateDraft({ daysSince: event.target.value })} />
                    <Field label="Público: gasto mínimo (R$)" type="number" min={0} step="0.01" value={draft.minSpent} onChange={event => updateDraft({ minSpent: event.target.value })} />
                    <Field label="Público: gasto máximo (R$)" type="number" min={0} step="0.01" value={draft.maxSpent} onChange={event => updateDraft({ maxSpent: event.target.value })} />
                    <Field label="Público: IDs de produtos comprados" value={draft.products} onChange={event => updateDraft({ products: event.target.value })} />
                    <Field label="Público: IDs de clientes" value={draft.customers} onChange={event => updateDraft({ customers: event.target.value })} />
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button type="button" className={secondaryButtonClass} disabled={busy} onClick={() => void patchPromotion(promotion.id, promoPayload(draft), 'Configuração da promoção salva.')}>Salvar configuração</button>
                    <button type="button" className={secondaryButtonClass} disabled={busy} onClick={() => void previewMessage(promotion.id)}>Pré-visualizar mensagem</button>
                    <button type="button" className={secondaryButtonClass} disabled={busy || blocked} onClick={() => void previewAudience('promo')}>Estimar público</button>
                    <button type="button" className={buttonClass} disabled={busy || blocked}
                      onClick={() => void promotionAction(promotion.id, 'schedule', { ...promoPayload(draft), scheduledFor: toIsoOrNull(draft.scheduledFor) }, 'Divulgação programada.')}>
                      Programar divulgação
                    </button>
                    <button type="button" className={secondaryButtonClass} disabled={busy || blocked}
                      onClick={() => { if (typeof window === 'undefined' || window.confirm('Enviar a promoção agora para o público configurado?')) void promotionAction(promotion.id, 'schedule', { ...promoPayload(draft), sendNow: true }, 'Envio imediato processado.'); }}>
                      Enviar agora
                    </button>
                  </div>
                  {promoPreview[promotion.id] && <pre className="whitespace-pre-wrap rounded-xl border border-slate-200 bg-white p-3 text-sm text-slate-800">{promoPreview[promotion.id]}</pre>}
                  {audience && editing && <div className="rounded-xl border border-slate-200 bg-white p-3 text-sm text-slate-700">Público estimado: <strong>{audience.total}</strong> cliente(s).</div>}
                </div>}

                {promoHistory[promotion.id] && <div className="mt-3 rounded-xl border border-slate-200 bg-white p-3">
                  <p className="mb-2 text-sm font-semibold text-slate-800">Histórico de divulgação</p>
                  {promoHistory[promotion.id].campaigns.length === 0 ? <p className="text-xs text-slate-600">Nenhuma divulgação registrada.</p> : <ul className="space-y-1 text-xs text-slate-700">
                    {promoHistory[promotion.id].campaigns.map(item => (
                      <li key={item.id} className="flex flex-wrap items-center gap-2">
                        <span className="font-medium">{item.name}</span>
                        <span className={`rounded-full border px-2 py-0.5 ${statusTone(item.status)}`}>{statusLabel(item.status)}</span>
                        <span>Criada em {formatDateTime(item.createdAt)}</span>
                        {item.scheduledFor && <span>· Programada {formatDateTime(item.scheduledFor)}</span>}
                        <span>· Enviadas: {item.events.SENT ?? 0} · Falhas: {item.events.FAILED ?? 0} · Ignoradas: {item.events.SKIPPED ?? 0} · Cliques: {item.clicks}</span>
                      </li>
                    ))}
                  </ul>}
                </div>}
              </article>
            );
          })}
        </div>}
      </section>}

      {tab === 'campaigns' && <section className={`${panelClass} mb-6`}>
        <h2 className="mb-4 text-lg font-semibold">Campanhas</h2>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <Field label="Nome da campanha" value={form.name} onChange={event => updateForm({ name: event.target.value })} />
          <Select label="Frequência" value={form.frequency} onChange={event => updateForm({ frequency: event.target.value })}>
            {Object.entries(FREQUENCY_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </Select>
          <Field label="Enviar a partir de" type="datetime-local" value={form.scheduledFor} onChange={event => updateForm({ scheduledFor: event.target.value })} />
          <Field label="Encerrar em" type="datetime-local" value={form.endsAt} onChange={event => updateForm({ endsAt: event.target.value })} />
          <Field label="Mensagens por dia" type="number" min={1} max={20} value={form.messagesPerDay} onChange={event => updateForm({ messagesPerDay: event.target.value })} />
          <Field label="Horários de envio (HH:MM)" placeholder="09:00, 12:00, 18:00" value={form.sendTimes} onChange={event => updateForm({ sendTimes: event.target.value })} />
          <Field label="Intervalo entre mensagens (min)" type="number" min={5} max={10080} value={form.intervalMinutes} onChange={event => updateForm({ intervalMinutes: event.target.value })} />
          <Field label="Mín. pedidos" type="number" min={0} value={form.minOrders} onChange={event => updateForm({ minOrders: event.target.value })} />
          <Field label="Máx. pedidos" type="number" min={0} value={form.maxOrders} onChange={event => updateForm({ maxOrders: event.target.value })} />
          <Field label="Dias sem comprar" type="number" min={0} value={form.daysSince} onChange={event => updateForm({ daysSince: event.target.value })} />
          <Field label="Gasto mínimo (R$)" type="number" min={0} step="0.01" value={form.minSpent} onChange={event => updateForm({ minSpent: event.target.value })} />
          <Field label="Gasto máximo (R$)" type="number" min={0} step="0.01" value={form.maxSpent} onChange={event => updateForm({ maxSpent: event.target.value })} />
          <Field label="IDs de produtos comprados" value={form.products} onChange={event => updateForm({ products: event.target.value })} />
          <Field label="IDs de clientes (individuais)" value={form.customers} onChange={event => updateForm({ customers: event.target.value })} />
        </div>
        <div className="mt-3">
          <p className="mb-1 text-sm font-medium text-slate-700">Dias da semana (semanal/personalizada)</p>
          <WeekdayPicker value={form.weekdays} onChange={weekdays => updateForm({ weekdays })} />
        </div>
        <label className="mt-3 block text-sm font-medium text-slate-700">Mensagem
          <textarea rows={4} className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-slate-900 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/15" value={form.body} onChange={event => updateForm({ body: event.target.value })} />
        </label>
        <p className="mt-1 text-xs text-slate-600">Variáveis: {CAMPAIGN_VARIABLES.join(' ')}</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" className={secondaryButtonClass} disabled={busy} onClick={() => void previewAudience('form')}>Pré-visualizar público</button>
          <button type="button" className={secondaryButtonClass} disabled={busy} onClick={() => void previewMessage()}>Pré-visualizar mensagem</button>
          <button type="button" className={buttonClass} disabled={busy || !form.name.trim() || !form.body.trim()} onClick={() => void createCampaign()}>Criar campanha</button>
        </div>
        {preview && <div className="mt-3 rounded-xl border border-slate-200 bg-white p-3 text-sm text-slate-700">
          <p><strong>{preview.total}</strong> cliente(s) elegível(is) com consentimento.</p>
          {preview.sample.length > 0 && <ul className="mt-1 list-disc pl-5 text-xs">{preview.sample.map((sample, index) => <li key={`${sample.phone}-${index}`}>{sample.name} · {sample.phone} · {sample.orders} pedido(s)</li>)}</ul>}
        </div>}
        {messagePreview && <pre className="mt-3 whitespace-pre-wrap rounded-xl border border-slate-200 bg-white p-3 text-sm text-slate-800">{messagePreview}</pre>}

        <div className="mt-6">
          <h3 className="mb-2 text-base font-semibold">Campanhas cadastradas</h3>
          {items.length === 0 ? <p className="text-sm text-slate-600">Nenhuma campanha cadastrada.</p> : <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs uppercase text-slate-500"><tr><th className="py-2 pr-3">Nome</th><th className="py-2 pr-3">Status</th><th className="py-2 pr-3">Programada</th><th className="py-2 pr-3">Frequência</th><th className="py-2 pr-3">Envios</th><th className="py-2">Ações</th></tr></thead>
              <tbody>
                {items.map(item => <tr key={item.id} className="border-t border-slate-200 align-top">
                  <td className="py-2 pr-3"><p className="font-medium text-slate-900">{item.name}</p>{item.promotionId && <p className="text-xs text-brand-700">Vinculada a promoção</p>}</td>
                  <td className="py-2 pr-3"><span className={`rounded-full border px-2 py-0.5 text-xs ${statusTone(item.status)}`}>{statusLabel(item.status)}</span></td>
                  <td className="py-2 pr-3 text-xs text-slate-600">{item.scheduledFor ? formatDateTime(item.scheduledFor) : '—'}</td>
                  <td className="py-2 pr-3 text-xs text-slate-600">{FREQUENCY_LABELS[item.frequency] ?? item.frequency}{item.sendTimes?.length ? ` · ${item.sendTimes.join(', ')}` : ''}</td>
                  <td className="py-2 pr-3 text-xs text-slate-600">{item._count?.events ?? 0}{item.clicks ? ` · ${item.clicks} clique(s)` : ''}</td>
                  <td className="py-2"><div className="flex flex-wrap gap-1.5">
                    {item.status !== 'CANCELLED' && <button type="button" className="rm-btn rm-btn-ghost rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs text-slate-700 hover:border-brand-400" disabled={busy} onClick={() => void sendCampaign(item.id)}>Enviar agora</button>}
                    {item.status === 'SCHEDULED' && <button type="button" className="rm-btn rm-btn-ghost rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs text-slate-700 hover:border-brand-400" disabled={busy} onClick={() => void changeCampaignStatus(item.id, 'PAUSED')}>Pausar</button>}
                    {item.status === 'PAUSED' && <button type="button" className="rm-btn rm-btn-ghost rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs text-slate-700 hover:border-brand-400" disabled={busy} onClick={() => void changeCampaignStatus(item.id, 'SCHEDULED')}>Retomar</button>}
                    {item.status !== 'CANCELLED' && item.status !== 'ENDED' && <button type="button" className="rm-btn rm-btn-ghost rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs text-slate-700 hover:border-brand-400" disabled={busy} onClick={() => void changeCampaignStatus(item.id, 'CANCELLED')}>Cancelar</button>}
                    <button type="button" className="rm-btn rm-btn-ghost rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs text-slate-700 hover:border-brand-400" onClick={() => void openResults(item.id)}>Resultados</button>
                  </div></td>
                </tr>)}
              </tbody>
            </table>
          </div>}
        </div>
      </section>}

      {tab === 'templates' && <section className={`${panelClass} mb-6`}>
        <h2 className="mb-4 text-lg font-semibold">Modelos de mensagens</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          {templates.builtins.map(template => (
            <div key={template.name} className="rounded-xl border border-slate-200 bg-white p-3">
              <p className="text-sm font-semibold text-slate-900">{template.name} <span className="ml-1 rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">{template.category}</span></p>
              <p className="mt-1 whitespace-pre-wrap text-xs text-slate-700">{template.body}</p>
            </div>
          ))}
          {templates.custom.map(template => (
            <div key={template.id ?? template.name} className="rounded-xl border border-brand-200 bg-white p-3">
              <div className="flex items-start justify-between gap-2">
                <p className="text-sm font-semibold text-slate-900">{template.name} <span className="ml-1 rounded-full bg-brand-50 px-2 py-0.5 text-xs font-medium text-brand-700">{template.category}</span></p>
                {template.id && <button type="button" className="text-xs text-rose-700 underline" disabled={busy} onClick={() => void deleteTemplate(template.id!)}>Remover</button>}
              </div>
              <p className="mt-1 whitespace-pre-wrap text-xs text-slate-700">{template.body}</p>
            </div>
          ))}
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          <Field label="Nome do modelo" value={newTemplate.name} onChange={event => setNewTemplate(prev => ({ ...prev, name: event.target.value }))} />
          <Field label="Categoria" value={newTemplate.category} onChange={event => setNewTemplate(prev => ({ ...prev, category: event.target.value }))} />
          <div className="sm:col-span-3">
            <label className="block text-sm font-medium text-slate-700">Mensagem do modelo
              <textarea rows={3} className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-slate-900 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/15" value={newTemplate.body} onChange={event => setNewTemplate(prev => ({ ...prev, body: event.target.value }))} />
            </label>
          </div>
        </div>
        <div className="mt-3"><button type="button" className={buttonClass} disabled={busy || !newTemplate.name.trim() || newTemplate.body.trim().length < 5} onClick={() => void createTemplate()}>Salvar modelo</button></div>
      </section>}

      {tab === 'audience' && <section className={`${panelClass} mb-6`}>
        <h2 className="mb-2 text-lg font-semibold">Público e segmentação</h2>
        <p className="mb-3 text-sm text-slate-600">Os filtros abaixo também são usados na aba Campanhas. Somente clientes com consentimento de marketing recebem mensagens; quem pediu opt-out é sempre ignorado.</p>
        <div className="mb-4 flex flex-wrap gap-2">
          <button type="button" className={secondaryButtonClass} onClick={() => applyPreset({})}>Todos com consentimento</button>
          <button type="button" className={secondaryButtonClass} onClick={() => applyPreset({ minOrders: '3' })}>Clientes frequentes</button>
          <button type="button" className={secondaryButtonClass} onClick={() => applyPreset({ daysSince: '60' })}>Clientes inativos</button>
          <button type="button" className={secondaryButtonClass} onClick={() => applyPreset({ maxOrders: '1' })}>Clientes novos</button>
          <button type="button" className={secondaryButtonClass} onClick={() => applyPreset({ minOrders: '5' })}>Por quantidade de pedidos</button>
          <button type="button" className={secondaryButtonClass} onClick={() => applyPreset({ minSpent: '300' })}>Por valor gasto</button>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <Field label="Mín. pedidos" type="number" min={0} value={form.minOrders} onChange={event => updateForm({ minOrders: event.target.value })} />
          <Field label="Máx. pedidos" type="number" min={0} value={form.maxOrders} onChange={event => updateForm({ maxOrders: event.target.value })} />
          <Field label="Dias sem comprar" type="number" min={0} value={form.daysSince} onChange={event => updateForm({ daysSince: event.target.value })} />
          <Field label="Gasto mínimo (R$)" type="number" min={0} step="0.01" value={form.minSpent} onChange={event => updateForm({ minSpent: event.target.value })} />
          <Field label="Gasto máximo (R$)" type="number" min={0} step="0.01" value={form.maxSpent} onChange={event => updateForm({ maxSpent: event.target.value })} />
          <Field label="Produtos comprados (IDs)" value={form.products} onChange={event => updateForm({ products: event.target.value })} />
          <Field label="Clientes selecionados (IDs)" value={form.customers} onChange={event => updateForm({ customers: event.target.value })} />
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" className={secondaryButtonClass} disabled={busy} onClick={() => void previewAudience('form')}>Estimar público</button>
          <button type="button" className={buttonClass} onClick={() => void loadTab('campaigns')}>Usar filtros em nova campanha</button>
        </div>
        {preview && <div className="mt-3 rounded-xl border border-slate-200 bg-white p-3 text-sm text-slate-700">
          <p><strong>{preview.total}</strong> cliente(s) estimado(s).</p>
          {preview.sample.length > 0 && <ul className="mt-1 list-disc pl-5 text-xs">{preview.sample.map((sample, index) => <li key={`${sample.phone}-${index}`}>{sample.name} · {sample.phone} · {sample.city ?? '—'} · {sample.orders} pedido(s)</li>)}</ul>}
        </div>}
        <div className="mt-5">
          <h3 className="mb-2 text-base font-semibold">Selecionar clientes individualmente</h3>
          <div className="flex flex-wrap gap-2">
            <input className="min-w-0 flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-brand-500" placeholder="Buscar por nome ou telefone" value={customerSearch} onChange={event => setCustomerSearch(event.target.value)} />
            <button type="button" className={secondaryButtonClass} onClick={() => void searchCustomers(customerSearch)}>Buscar</button>
          </div>
          {customers.length > 0 && <ul className="mt-2 divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
            {customers.map(customer => {
              const selected = splitList(form.customers).includes(customer.id);
              return <li key={customer.id} className="flex flex-wrap items-center justify-between gap-2 p-2 text-sm">
                <span className="min-w-0 truncate text-slate-800">{customer.name} · {customer.phone}{customer.marketingConsent === false ? ' · sem consentimento' : ''}</span>
                <button type="button" className={secondaryButtonClass} onClick={() => toggleCustomer(customer.id)}>{selected ? 'Remover' : 'Selecionar'}</button>
              </li>;
            })}
          </ul>}
        </div>
      </section>}

      {tab === 'calendar' && <section className={`${panelClass} mb-6`}>
        <div className="mb-4 flex flex-wrap items-end gap-2">
          <Field label="Mês" type="month" value={month} onChange={event => void loadCalendar(event.target.value)} />
        </div>
        {monthEvents.length === 0 ? <p className="text-sm text-slate-600">Nenhuma campanha programada ou encerrada em {month}.</p> : <ul className="space-y-2">
          {monthEvents.map(item => <li key={item.id} className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white p-3 text-sm">
            <span className="font-medium text-slate-900">{item.name}</span>
            <span className={`rounded-full border px-2 py-0.5 text-xs ${statusTone(item.status)}`}>{statusLabel(item.status)}</span>
            {item.scheduledFor && <span className="text-xs text-slate-600">Programada: {formatDateTime(item.scheduledFor)}</span>}
            {item.startedAt && <span className="text-xs text-slate-600">Início: {formatDateTime(item.startedAt)}</span>}
            {item.endsAt && <span className="text-xs text-slate-600">Fim: {formatDateTime(item.endsAt)}</span>}
          </li>)}
        </ul>}
      </section>}

      {tab === 'results' && <section className={`${panelClass} mb-6`}>
        <h2 className="mb-4 text-lg font-semibold">Resultados e histórico</h2>
        <div className="mb-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <Metric label="Enviadas neste mês" value={overview?.sentThisMonth ?? 0} />
          <Metric label="Falhas de envio" value={overview?.failedMessages ?? 0} />
          <Metric label="Clientes alcançados" value={overview?.customersReached ?? 0} />
          <Metric label="Cliques nos links" value={overview?.linkClicks ?? 0} />
        </div>
        {results && <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="mb-2 text-sm font-semibold text-slate-900">{resultCampaign ? `Resultados: ${resultCampaign.name}` : 'Resultados da campanha'}</p>
          <div className="mb-3 grid gap-2 sm:grid-cols-4">
            <Metric label="Enviadas" value={results.events.SENT ?? 0} />
            <Metric label="Falhas" value={results.events.FAILED ?? 0} />
            <Metric label="Ignoradas" value={results.events.SKIPPED ?? 0} />
            <Metric label="Na fila" value={results.messages.QUEUED ?? 0} />
          </div>
          {results.recent.length === 0 ? <p className="text-xs text-slate-600">Nenhum evento registrado.</p> : <ul className="divide-y divide-slate-200 text-xs text-slate-700">
            {results.recent.map(event => <li key={event.id} className="flex flex-wrap items-center gap-2 py-1"><span>{event.phone}</span><span className="font-medium">{event.status}</span><span>{event.detail ?? ''}</span><span className="text-slate-500">{formatDateTime(event.updatedAt)}</span></li>)}
          </ul>}
        </div>}
        <div className="mt-4">
          <h3 className="mb-2 text-base font-semibold">Campanhas</h3>
          {items.length === 0 ? <p className="text-sm text-slate-600">Nenhuma campanha cadastrada.</p> : <ul className="space-y-2">
            {items.map(item => <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white p-3 text-sm">
              <span className="min-w-0">
                <span className="font-medium text-slate-900">{item.name}</span>{' '}
                <span className={`rounded-full border px-2 py-0.5 text-xs ${statusTone(item.status)}`}>{statusLabel(item.status)}</span>
              </span>
              <button type="button" className={secondaryButtonClass} onClick={() => void openResults(item.id)}>Ver resultados</button>
            </li>)}
          </ul>}
        </div>
      </section>}

      {tab === 'birthdays' && <section className="mb-6"><BirthdaysPanel /></section>}
      {tab === 'unsent' && <UnsentMessagesPanel />}
    </AppShell>
  );
}

function Metric({ label, value }: { label: string; value: number | string }) {
  return <div className="rounded-2xl border border-slate-200 bg-white p-4"><p className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</p><p className="mt-1 text-2xl font-bold text-slate-900">{value}</p></div>;
}

function WeekdayPicker({ value, onChange }: { value: number[]; onChange: (next: number[]) => void }) {
  return <div className="flex flex-wrap gap-2">{WEEKDAY_LABELS.map((label, index) => (
    <label key={label} className="flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs text-slate-700">
      <input type="checkbox" checked={value.includes(index)} onChange={event => onChange(event.target.checked ? [...value, index].sort((a, b) => a - b) : value.filter(item => item !== index))} />
      {label}
    </label>
  ))}</div>;
}

function PromoThumb({ productId }: { productId: string }) {
  const [src, setSrc] = useState('');
  useEffect(() => {
    let alive = true;
    api<{ dataUrl: string }>(`/products/${productId}/image`).then(data => { if (alive) setSrc(data.dataUrl); }).catch(() => {});
    return () => { alive = false; };
  }, [productId]);
  if (!src) return <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-[10px] text-slate-500">...</div>;
  return <img src={src} alt="" className="h-12 w-12 shrink-0 rounded-lg border border-slate-200 object-cover" />;
}
