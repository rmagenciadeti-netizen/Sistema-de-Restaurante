'use client';

import { useState } from 'react';
import { api, errorMessage, formatDateTime, ListResponse } from '../../lib/api';
import { useAutoLoad } from '../../lib/use-auto-load';
import { AppShell, buttonClass, Field, Notice, panelClass, secondaryButtonClass, Select } from '../../components/app-shell';

type Recipient = { id: string; name: string; phone: string; reports: string[]; active: boolean; createdAt: string };
type Schedule = { id: string; name: string; kind: string; timeOfDay: string; weekdays: number[]; recipientIds: string[]; active: boolean; lastRunAt: string | null; lastResult: string | null; createdAt: string };

const KINDS = [
  { kind: 'HOURLY', label: 'Vendas por hora' },
  { kind: 'CASH_CLOSE', label: 'Fechamento de caixa' },
  { kind: 'DAILY', label: 'Resumo do dia' },
  { kind: 'FINANCIAL', label: 'Resumo financeiro do mês' },
];
const kindLabel = (kind: string) => KINDS.find(item => item.kind === kind)?.label ?? kind;
const emptyRecipient = { name: '', phone: '', reports: ['DAILY'] as string[] };
const emptySchedule = { name: '', kind: 'DAILY', timeOfDay: '20:00', recipientIds: [] as string[] };

export default function ReportsPage() {
  const [recipients, setRecipients] = useState<Recipient[]>([]);
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [recipientForm, setRecipientForm] = useState(emptyRecipient);
  const [scheduleForm, setScheduleForm] = useState(emptySchedule);
  const [preview, setPreview] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; kind: 'error' | 'success' } | null>(null);
  const fail = (e: unknown, fallback: string) => setNotice({ text: errorMessage(e, fallback), kind: 'error' });

  async function load() {
    try {
      const [r, s] = await Promise.all([
        api<ListResponse<Recipient>>('/whatsapp/comunicacao/reports/recipients'),
        api<ListResponse<Schedule>>('/whatsapp/comunicacao/reports/schedules'),
      ]);
      setRecipients(r.items); setSchedules(s.items);
    } catch (e) { fail(e, 'Erro ao carregar relatórios do WhatsApp'); }
  }
  useAutoLoad(load);

  function toggleReport(kind: string) {
    setRecipientForm(form => ({ ...form, reports: form.reports.includes(kind) ? form.reports.filter(item => item !== kind) : [...form.reports, kind] }));
  }

  async function createRecipient(event: React.FormEvent) {
    event.preventDefault(); setNotice(null);
    if (recipientForm.reports.length === 0) { setNotice({ text: 'Escolha ao menos um tipo de relatório para o destinatário.', kind: 'error' }); return; }
    try { await api('/whatsapp/comunicacao/reports/recipients', { method: 'POST', body: JSON.stringify({ name: recipientForm.name.trim(), phone: recipientForm.phone.trim(), reports: recipientForm.reports }) }); setNotice({ text: 'Destinatário cadastrado.', kind: 'success' }); setRecipientForm(emptyRecipient); await load(); }
    catch (e) { fail(e, 'Erro ao cadastrar destinatário'); }
  }

  async function toggleRecipient(recipient: Recipient) {
    try { await api(`/whatsapp/comunicacao/reports/recipients/${recipient.id}`, { method: 'PATCH', body: JSON.stringify({ active: !recipient.active }) }); await load(); } catch (e) { fail(e, 'Erro ao atualizar destinatário'); }
  }

  async function removeRecipient(recipient: Recipient) {
    try { await api(`/whatsapp/comunicacao/reports/recipients/${recipient.id}`, { method: 'DELETE' }); await load(); } catch (e) { fail(e, 'Erro ao remover destinatário'); }
  }

  async function createSchedule(event: React.FormEvent) {
    event.preventDefault(); setNotice(null);
    if (scheduleForm.recipientIds.length === 0) { setNotice({ text: 'Escolha ao menos um destinatário para o agendamento.', kind: 'error' }); return; }
    try {
      await api('/whatsapp/comunicacao/reports/schedules', { method: 'POST', body: JSON.stringify({ name: scheduleForm.name.trim(), kind: scheduleForm.kind, timeOfDay: scheduleForm.timeOfDay, weekdays: [], recipientIds: scheduleForm.recipientIds }) });
      setNotice({ text: 'Agendamento criado.', kind: 'success' }); setScheduleForm(emptySchedule); await load();
    } catch (e) { fail(e, 'Erro ao criar agendamento'); }
  }

  async function toggleSchedule(schedule: Schedule) {
    try { await api(`/whatsapp/comunicacao/reports/schedules/${schedule.id}`, { method: 'PATCH', body: JSON.stringify({ active: !schedule.active }) }); await load(); } catch (e) { fail(e, 'Erro ao atualizar agendamento'); }
  }

  async function removeSchedule(schedule: Schedule) {
    try { await api(`/whatsapp/comunicacao/reports/schedules/${schedule.id}`, { method: 'DELETE' }); await load(); } catch (e) { fail(e, 'Erro ao remover agendamento'); }
  }

  async function showPreview(kind: string) {
    setNotice(null);
    try { setPreview((await api<{ text: string }>(`/whatsapp/comunicacao/reports/preview/${kind}`)).text); } catch (e) { fail(e, 'Erro ao gerar prévia'); }
  }

  async function sendNow(kind: string) {
    setNotice(null);
    try {
      const result = await api<{ queued: number; report: { sent: number; failed: number; reason: string | null } }>(`/whatsapp/comunicacao/reports/send/${kind}`, { method: 'POST' });
      const { sent, failed, reason } = result.report;
      if (result.queued === 0) setNotice({ text: `Nenhum destinatário ativo com permissão para "${kindLabel(kind)}".`, kind: 'error' });
      else if (sent === result.queued) setNotice({ text: `${kindLabel(kind)}: ${sent} mensagem(ns) enviada(s).`, kind: 'success' });
      else setNotice({ text: `${kindLabel(kind)}: ${sent} enviada(s), ${failed} com falha, ${result.queued - sent - failed} aguardando envio.${reason ? ` Motivo: ${reason}` : ''}`, kind: 'error' });
    } catch (e) { fail(e, 'Erro ao enviar relatório'); }
  }

  return <AppShell title="Relatórios por WhatsApp">
    {notice && <Notice message={notice.text} kind={notice.kind} />}
    <section className={`${panelClass} mb-6`}>
      <h2 className="mb-2 text-lg font-semibold">Enviar um relatório agora</h2>
      <p className="mb-4 text-sm opacity-80">O resumo vai para os destinatários ativos que têm permissão para aquele tipo de relatório. O resumo de fechamento de caixa também é enviado automaticamente a cada fechamento oficial.</p>
      <div className="grid gap-3 md:grid-cols-2">
        {KINDS.map(item => <div key={item.kind} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border p-3">
          <span className="text-sm font-medium">{item.label}</span>
          <span className="flex gap-2">
            <button type="button" className={secondaryButtonClass} onClick={() => showPreview(item.kind)}>Prévia</button>
            <button type="button" className={buttonClass} onClick={() => sendNow(item.kind)}>Enviar agora</button>
          </span>
        </div>)}
      </div>
      {preview !== null && <pre className="mt-4 whitespace-pre-wrap rounded-xl border p-3 text-sm">{preview}</pre>}
    </section>

    <section className={`${panelClass} mb-6`}>
      <h2 className="mb-4 text-lg font-semibold">Destinatários ({recipients.length})</h2>
      <form onSubmit={createRecipient} className="mb-4 grid gap-4 md:grid-cols-3">
        <Field label="Nome" required minLength={2} maxLength={160} value={recipientForm.name} onChange={e => setRecipientForm({ ...recipientForm, name: e.target.value })} />
        <Field label="WhatsApp (com DDD)" required minLength={10} maxLength={30} value={recipientForm.phone} onChange={e => setRecipientForm({ ...recipientForm, phone: e.target.value })} />
        <div className="md:col-span-1"><span className="mb-1 block text-sm font-medium">Permissões</span>
          <div className="flex flex-wrap gap-3">{KINDS.map(item => <label key={item.kind} className="flex items-center gap-1 text-sm"><input type="checkbox" checked={recipientForm.reports.includes(item.kind)} onChange={() => toggleReport(item.kind)} />{item.label}</label>)}</div>
        </div>
        <div className="md:col-span-3"><button type="submit" className={buttonClass}>Cadastrar destinatário</button></div>
      </form>
      {recipients.length === 0 ? <p className="text-sm opacity-80">Nenhum destinatário cadastrado.</p> : <ul className="space-y-2">
        {recipients.map(recipient => <li key={recipient.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border p-3">
          <div><p className="font-medium">{recipient.name} <span className="text-xs opacity-70">· {recipient.phone}</span> {!recipient.active && <span className="ml-1 rounded-full border px-2 py-0.5 text-xs">Inativo</span>}</p>
            <p className="text-xs opacity-70">{recipient.reports.map(kindLabel).join(', ')}</p></div>
          <span className="flex gap-2"><button type="button" className={secondaryButtonClass} onClick={() => toggleRecipient(recipient)}>{recipient.active ? 'Desativar' : 'Ativar'}</button>
            <button type="button" className={secondaryButtonClass} onClick={() => removeRecipient(recipient)}>Remover</button></span>
        </li>)}
      </ul>}
    </section>

    <section className={panelClass}>
      <h2 className="mb-4 text-lg font-semibold">Agendamentos ({schedules.length})</h2>
      <form onSubmit={createSchedule} className="mb-4 grid gap-4 md:grid-cols-3">
        <Field label="Nome" required minLength={2} maxLength={160} value={scheduleForm.name} onChange={e => setScheduleForm({ ...scheduleForm, name: e.target.value })} />
        <Select label="Relatório" value={scheduleForm.kind} onChange={e => setScheduleForm({ ...scheduleForm, kind: e.target.value })}>{KINDS.map(item => <option key={item.kind} value={item.kind}>{item.label}</option>)}</Select>
        <Field label="Horário (fuso do estabelecimento)" type="time" required value={scheduleForm.timeOfDay} onChange={e => setScheduleForm({ ...scheduleForm, timeOfDay: e.target.value })} />
        <div className="md:col-span-3"><span className="mb-1 block text-sm font-medium">Destinatários</span>
          <div className="flex flex-wrap gap-3">{recipients.filter(recipient => recipient.active).map(recipient => <label key={recipient.id} className="flex items-center gap-1 text-sm"><input type="checkbox" checked={scheduleForm.recipientIds.includes(recipient.id)} onChange={() => setScheduleForm(form => ({ ...form, recipientIds: form.recipientIds.includes(recipient.id) ? form.recipientIds.filter(id => id !== recipient.id) : [...form.recipientIds, recipient.id] }))} />{recipient.name}</label>)}</div>
        </div>
        <div className="md:col-span-3"><button type="submit" className={buttonClass}>Criar agendamento</button></div>
      </form>
      {schedules.length === 0 ? <p className="text-sm opacity-80">Nenhum agendamento criado.</p> : <ul className="space-y-2">
        {schedules.map(schedule => <li key={schedule.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border p-3">
          <div><p className="font-medium">{schedule.name} {!schedule.active && <span className="ml-1 rounded-full border px-2 py-0.5 text-xs">Pausado</span>}</p>
            <p className="text-xs opacity-70">{kindLabel(schedule.kind)} · todos os dias às {schedule.timeOfDay} · {schedule.recipientIds.length} destinatário(s){schedule.lastRunAt ? ` · último envio ${formatDateTime(schedule.lastRunAt)}` : ''}</p></div>
          <span className="flex gap-2"><button type="button" className={secondaryButtonClass} onClick={() => toggleSchedule(schedule)}>{schedule.active ? 'Pausar' : 'Ativar'}</button>
            <button type="button" className={secondaryButtonClass} onClick={() => removeSchedule(schedule)}>Remover</button></span>
        </li>)}
      </ul>}
    </section>
  </AppShell>;
}
