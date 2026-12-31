'use client';

import { useState } from 'react';
import { api, errorMessage, formatDateTime, ListResponse } from '../../lib/api';
import { useAutoLoad } from '../../lib/use-auto-load';
import { AppShell, buttonClass, Check, Field, Notice, panelClass, secondaryButtonClass, Select } from '../../components/app-shell';

type BirthdayConfig = { enabled: boolean; message: string; advanceDays: number; timeOfDay: string; frequency: 'ONCE' | 'ANNUAL'; couponCode: string; benefit: string };
type BirthdayOverview = {
  month: string; today: string;
  counts: { monthBirthdays: number; noConsent: number; invalidPhone: number; optOut: number; sent: number; failed: number };
  upcoming: { day: string; count: number }[];
  customers: { id: string; name: string; phone: string; city: string | null; consent: boolean; day: number }[];
};
type HistoryItem = { id: string; toPhone: string; status: string; error: string | null; createdAt: string };

const DEFAULT_MESSAGE = 'Olá, {{nome}}! 🎉 Hoje é um dia especial! A equipe do {{estabelecimento}} deseja um Feliz Aniversário!';
const VARIABLES: { token: string; label: string; hint: string }[] = [
  { token: '{{nome}}', label: 'nome', hint: 'primeiro nome do cliente' }, { token: '{{estabelecimento}}', label: 'estabelecimento', hint: 'nome do estabelecimento' },
  { token: '{{data}}', label: 'data', hint: 'data do aniversário' }, { token: '{{cupom}}', label: 'cupom', hint: 'cupom configurado' },
  { token: '{{beneficio}}', label: 'beneficio', hint: 'benefício configurado' }, { token: '{{telefone}}', label: 'telefone', hint: 'telefone da empresa' }, { token: '{{endereco}}', label: 'endereco', hint: 'endereço da empresa' }, { token: '{{cidade}}', label: 'cidade', hint: 'cidade da empresa' },
];
const defaultConfig: BirthdayConfig = { enabled: true, message: DEFAULT_MESSAGE, advanceDays: 0, timeOfDay: '09:00', frequency: 'ANNUAL', couponCode: '', benefit: '' };

export default function BirthdaysPage() {
  const [config, setConfig] = useState<BirthdayConfig>(defaultConfig);
  const [overview, setOverview] = useState<BirthdayOverview | null>(null);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [month, setMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [preview, setPreview] = useState('');
  const [when, setWhen] = useState('');
  const [testPhone, setTestPhone] = useState('');
  const [notice, setNotice] = useState<{ text: string; kind: 'error' | 'success' } | null>(null);
  const [busy, setBusy] = useState(false);
  const fail = (e: unknown, fallback: string) => setNotice({ text: errorMessage(e, fallback), kind: 'error' });

  async function loadConfig() {
    try {
      const result = await api<BirthdayConfig & { variables?: string[] }>('/whatsapp/comunicacao/birthdays/config');
      setConfig({ enabled: result.enabled, message: result.message, advanceDays: result.advanceDays, timeOfDay: result.timeOfDay, frequency: result.frequency, couponCode: result.couponCode, benefit: result.benefit });
    } catch (e) { fail(e, 'Erro ao carregar configuração de aniversário'); }
  }
  async function loadOverview(targetMonth = month) {
    try { setOverview(await api<BirthdayOverview>(`/whatsapp/comunicacao/birthdays/overview?month=${targetMonth}`)); }
    catch (e) { fail(e, 'Erro ao carregar aniversariantes'); }
  }
  async function loadHistory() {
    try { setHistory((await api<ListResponse<HistoryItem>>('/whatsapp/comunicacao/birthdays/history?limit=50')).items ?? []); }
    catch (e) { fail(e, 'Erro ao carregar histórico'); }
  }
  useAutoLoad(() => { void loadConfig(); void loadOverview(); void loadHistory(); });

  function insertVariable(token: string) {
    setConfig(current => ({ ...current, message: `${current.message}${current.message.endsWith(' ') ? '' : ' '}${token}` }));
  }

  async function save() {
    setBusy(true); setNotice(null);
    try {
      const saved = await api<BirthdayConfig>('/whatsapp/comunicacao/birthdays/config', { method: 'PUT', body: JSON.stringify(config) });
      setConfig(current => ({ ...current, ...saved }));
      setNotice({ text: 'Configuração de aniversariantes salva.', kind: 'success' });
    } catch (e) { fail(e, 'Erro ao salvar configuração'); } finally { setBusy(false); }
  }

  async function loadPreview() {
    setNotice(null);
    try {
      const result = await api<{ text: string }>('/whatsapp/comunicacao/birthdays/preview', { method: 'POST', body: JSON.stringify({ message: config.message, couponCode: config.couponCode, benefit: config.benefit }) });
      setPreview(result.text);
    } catch (e) { fail(e, 'Erro ao gerar pré-visualização'); }
  }

  async function sendManual() {
    setBusy(true); setNotice(null);
    try {
      const result = await api<{ queued: number }>('/whatsapp/comunicacao/birthdays/send', { method: 'POST', body: JSON.stringify({ when: when || undefined }) });
      setNotice({ text: result.queued > 0 ? `${result.queued} mensagem(ns) de aniversário na fila de envio.` : 'Nenhum aniversariante com consentimento de marketing para essa data (ou as mensagens já foram enfileiradas).', kind: 'success' });
      await Promise.all([loadOverview(), loadHistory()]);
    } catch (e) { fail(e, 'Erro ao disparar mensagens de aniversário'); } finally { setBusy(false); }
  }

  async function sendTest() {
    setBusy(true); setNotice(null);
    try {
      await api('/whatsapp/comunicacao/birthdays/test', { method: 'POST', body: JSON.stringify({ phone: testPhone }) });
      setNotice({ text: 'Mensagem de teste enfileirada para o número informado.', kind: 'success' });
      await loadHistory();
    } catch (e) { fail(e, 'Erro ao enviar teste'); } finally { setBusy(false); }
  }

  return <AppShell title="Aniversariantes">
    {notice && <Notice message={notice.text} kind={notice.kind} />}

    <section className={`${panelClass} mb-6`}>
      <h2 className="mb-4 text-lg font-semibold">Painel de aniversariantes</h2>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Aniversariantes do mês" value={overview?.counts.monthBirthdays ?? '—'} />
        <Stat label="Enviados no mês" value={overview?.counts.sent ?? '—'} />
        <Stat label="Falhas no mês" value={overview?.counts.failed ?? '—'} />
        <Stat label="Sem consentimento" value={overview?.counts.noConsent ?? '—'} />
        <Stat label="Telefone inválido" value={overview?.counts.invalidPhone ?? '—'} />
        <Stat label="Opt-out no WhatsApp" value={overview?.counts.optOut ?? '—'} />
      </div>
      {overview && overview.upcoming.length > 0 && <div className="mt-4 flex flex-wrap gap-2 text-xs">
        {overview.upcoming.map(item => <span key={item.day} className="rounded-full border px-2 py-0.5">{item.day.split('-').reverse().join('/')}: {item.count}</span>)}
      </div>}
      <div className="mt-4 flex flex-wrap items-end gap-3">
        <Field label="Mês do painel" type="month" value={month} onChange={e => { setMonth(e.target.value); void loadOverview(e.target.value); }} />
      </div>
      {overview && overview.customers.length > 0 && <div className="mt-4 overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr className="border-b text-xs uppercase tracking-wide opacity-60"><th className="py-2 pr-4">Dia</th><th className="py-2 pr-4">Cliente</th><th className="py-2 pr-4">WhatsApp</th><th className="py-2 pr-4">Cidade</th><th className="py-2">Consentimento</th></tr></thead><tbody>
        {overview.customers.map(customer => <tr key={customer.id} className="border-b last:border-0"><td className="py-2 pr-4">{String(customer.day).padStart(2, '0')}</td><td className="py-2 pr-4">{customer.name}</td><td className="py-2 pr-4">{customer.phone}</td><td className="py-2 pr-4">{customer.city ?? '—'}</td><td className="py-2">{customer.consent ? 'Sim' : 'Não'}</td></tr>)}
      </tbody></table></div>}
    </section>

    <section className={`${panelClass} mb-6`}>
      <h2 className="mb-2 text-lg font-semibold">Mensagem e regras de envio</h2>
      <p className="mb-4 text-sm opacity-80">Toque numa variável para inserir na mensagem: {VARIABLES.map(variable => <span key={variable.token} className="mr-2 inline-block"><button type="button" title={variable.hint} className="rounded border px-1.5 py-0.5 text-xs font-medium hover:border-brand-400" onClick={() => insertVariable(variable.token)}>{variable.label}</button></span>)}</p>
      <div className="grid gap-4 md:grid-cols-2">
        <label className="block md:col-span-2"><span className="mb-1 block text-sm font-medium">Mensagem de aniversário</span>
          <textarea rows={4} maxLength={2000} className="w-full rounded-lg border px-3 py-2" value={config.message} onChange={e => setConfig({ ...config, message: e.target.value })} />
        </label>
        <div className="md:col-span-2 flex flex-wrap items-center gap-2">
          <button type="button" className={secondaryButtonClass} onClick={loadPreview}>Pré-visualizar</button>
          <button type="button" className={secondaryButtonClass} onClick={() => { setConfig({ ...config, message: DEFAULT_MESSAGE }); setPreview(''); }}>Restaurar padrão</button>
        </div>
        {preview && <p className="md:col-span-2 rounded-lg bg-brand-50 px-3 py-2 text-sm">{preview}</p>}
        <Check label="Enviar automaticamente os parabéns" checked={config.enabled} onChange={e => setConfig({ ...config, enabled: e.target.checked })} />
        <Select label="Antecedência do envio" value={String(config.advanceDays)} onChange={e => setConfig({ ...config, advanceDays: Number(e.target.value) })}>
          {[0, 1, 2, 3, 4, 5, 6, 7].map(days => <option key={days} value={days}>{days === 0 ? 'No próprio dia' : `${days} dia(s) antes`}</option>)}
        </Select>
        <Field label="Horário do envio" type="time" value={config.timeOfDay} onChange={e => setConfig({ ...config, timeOfDay: e.target.value })} />
        <Select label="Frequência" value={config.frequency} onChange={e => setConfig({ ...config, frequency: e.target.value as 'ONCE' | 'ANNUAL' })}>
          <option value="ANNUAL">Todo ano</option>
          <option value="ONCE">Uma única vez por cliente</option>
        </Select>
        <Field label="Cupom de aniversário (opcional)" maxLength={60} value={config.couponCode} onChange={e => setConfig({ ...config, couponCode: e.target.value })} />
        <Field label="Benefício (opcional)" maxLength={200} value={config.benefit} onChange={e => setConfig({ ...config, benefit: e.target.value })} />
        <div className="md:col-span-2"><button type="button" className={buttonClass} disabled={busy} onClick={save}>{busy ? 'Salvando...' : 'Salvar configuração'}</button></div>
      </div>
    </section>

    <section className={`${panelClass} mb-6`}>
      <h2 className="mb-2 text-lg font-semibold">Envio manual e teste</h2>
      <p className="mb-4 text-sm opacity-80">O envio manual dispara os parabéns para quem faz aniversário na data informada (ou hoje), respeitando consentimento, opt-out e envio único por cliente. O teste envia para um número específico e exige a sessão do WhatsApp conectada.</p>
      <div className="grid gap-4 md:grid-cols-2">
        <Field label="Data de referência (vazio = hoje)" type="date" value={when} onChange={e => setWhen(e.target.value)} />
        <div className="flex items-end"><button type="button" className={buttonClass} disabled={busy} onClick={sendManual}>{busy ? 'Enfileirando...' : 'Enviar parabéns pela data'}</button></div>
        <Field label="WhatsApp para teste (com DDD)" value={testPhone} onChange={e => setTestPhone(e.target.value)} placeholder="11999990000" />
        <div className="flex items-end"><button type="button" className={secondaryButtonClass} disabled={busy} onClick={sendTest}>Enviar mensagem de teste</button></div>
      </div>
    </section>

    <section className={panelClass}>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">Histórico de envios ({history.length})</h2>
        <button type="button" className={secondaryButtonClass} onClick={() => void loadHistory()}>Atualizar</button>
      </div>
      {history.length === 0 ? <p className="text-sm opacity-80">Nenhuma mensagem de aniversário enviada ainda.</p> : <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr className="border-b text-xs uppercase tracking-wide opacity-60"><th className="py-2 pr-4">Telefone</th><th className="py-2 pr-4">Status</th><th className="py-2 pr-4">Erro</th><th className="py-2">Data</th></tr></thead><tbody>
        {history.map(item => <tr key={item.id} className="border-b last:border-0"><td className="py-2 pr-4">{item.toPhone}</td><td className="py-2 pr-4">{item.status}</td><td className="py-2 pr-4">{item.error ?? '—'}</td><td className="py-2">{formatDateTime(item.createdAt)}</td></tr>)}
      </tbody></table></div>}
    </section>
  </AppShell>;
}

function Stat({ label, value }: { label: string; value: string | number }) {
  return <div className="rounded-xl border p-4"><p className="text-xs uppercase tracking-wide opacity-60">{label}</p><p className="mt-1 text-2xl font-bold">{value}</p></div>;
}
