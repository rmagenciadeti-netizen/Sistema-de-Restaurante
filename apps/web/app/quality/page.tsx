'use client';

import { useCallback, useEffect, useState } from 'react';
import { api, errorMessage, formatDateTime, ListResponse } from '../../lib/api';
import { useAutoLoad } from '../../lib/use-auto-load';
import { AppShell, buttonClass, Field, Notice, panelClass, secondaryButtonClass, Select } from '../../components/app-shell';
import { HelpBox } from '../../components/interface';

// EVOLUTION 2027 — Qualidade Inteligente: checklists recorrentes, execuções com nota e ocorrências.
type ChecklistItem = { label: string; weight: number };
type Checklist = { id: string; title: string; description: string | null; frequency: 'DAILY' | 'WEEKLY' | 'MONTHLY'; unitId: string | null; active: boolean; itemsJson: ChecklistItem[] };
type Run = { id: string; checklistId: string; status: 'PENDING' | 'COMPLETED'; scheduledFor: string; completedAt: string | null; score: number | null; answersJson: { label: string; ok: boolean; note?: string }[] | null };
type Occurrence = { id: string; title: string; severity: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL'; status: 'OPEN' | 'IN_PROGRESS' | 'RESOLVED' | 'CLOSED'; recurrence: boolean; createdAt: string };
type Indicators = { inspectionsTotal: number; inspectionsCompleted: number; completionRatePercent: number | null; averageScore: number | null; openOccurrences: number; criticalOccurrences: number; recurringOccurrences: number; occurrenceRatePerInspection: number | null };

const frequencyLabel = { DAILY: 'Diário', WEEKLY: 'Semanal', MONTHLY: 'Mensal' };
const severityColor = { LOW: 'text-slate-500', MEDIUM: 'text-amber-600', HIGH: 'text-orange-600', CRITICAL: 'text-red-600' };

export default function QualityPage() {
  const [checklists, setChecklists] = useState<Checklist[]>([]);
  const [runs, setRuns] = useState<Run[]>([]);
  const [occurrences, setOccurrences] = useState<Occurrence[]>([]);
  const [indicators, setIndicators] = useState<Indicators | null>(null);
  const [notice, setNotice] = useState<{ text: string; kind: 'error' | 'success' } | null>(null);
  const [form, setForm] = useState({ title: '', frequency: 'DAILY', items: '' });
  const [answering, setAnswering] = useState<Run | null>(null);
  const [answers, setAnswers] = useState<Record<string, boolean>>({});
  const ok = (text: string) => setNotice({ text, kind: 'success' });
  const fail = (e: unknown, fallback: string) => setNotice({ text: errorMessage(e, fallback), kind: 'error' });

  const load = useCallback(async () => {
    try {
      const [lists, report] = await Promise.all([
        api<ListResponse<Checklist>>('/quality/checklists'),
        api<{ indicators: Indicators; runs: Run[]; occurrences: Occurrence[] }>('/quality/runs?days=30'),
      ]);
      setChecklists(lists.items); setRuns(report.runs); setOccurrences(report.occurrences); setIndicators(report.indicators);
    } catch (e) { fail(e, 'Erro ao carregar a qualidade'); }
  }, []);
  useAutoLoad(load);

  async function createChecklist(event: React.FormEvent) {
    event.preventDefault();
    const items: ChecklistItem[] = form.items.split('\n').map(line => line.trim()).filter(Boolean).map(label => ({ label, weight: 1 }));
    if (items.length === 0) { setNotice({ text: 'Informe ao menos um item (um por linha).', kind: 'error' }); return; }
    try {
      await api('/quality/checklists', { method: 'POST', body: JSON.stringify({ title: form.title, frequency: form.frequency, items }) });
      ok('Checklist criado. Use "Gerar execução" para agendar.'); setForm({ title: '', frequency: 'DAILY', items: '' }); await load();
    } catch (e) { fail(e, 'Erro ao criar checklist'); }
  }

  async function generateRun(checklistId: string) {
    try { await api(`/quality/checklists/${checklistId}/runs`, { method: 'POST', body: JSON.stringify({}) }); ok('Execução agendada para hoje.'); await load(); }
    catch (e) { fail(e, 'Erro ao agendar execução'); }
  }

  async function completeRun() {
    if (!answering) return;
    try {
      await api(`/quality/runs/${answering.id}/complete`, { method: 'POST', body: JSON.stringify({ answers: Object.entries(answers).map(([label, value]) => ({ label, ok: value })) }) });
      setAnswering(null); setAnswers({}); ok('Execução concluída; itens não conformes geraram ocorrências.'); await load();
    } catch (e) { fail(e, 'Erro ao concluir execução'); }
  }

  async function resolveOccurrence(id: string) {
    try { await api(`/quality/occurrences/${id}/resolve`, { method: 'POST' }); ok('Ocorrência resolvida.'); await load(); }
    catch (e) { fail(e, 'Erro ao resolver ocorrência'); }
  }

  return <AppShell title="Qualidade inteligente">
    <HelpBox topic="quality" />
    {notice && <Notice message={notice.text} kind={notice.kind} />}
    {indicators && <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4 mb-6">
      <div className={panelClass}><p className="text-xs font-semibold text-slate-500">Execuções concluídas</p><p className="text-xl font-bold tabular-nums">{indicators.inspectionsCompleted}/{indicators.inspectionsTotal}</p></div>
      <div className={panelClass}><p className="text-xs font-semibold text-slate-500">Nota média</p><p className="text-xl font-bold tabular-nums">{indicators.averageScore === null ? '—' : `${indicators.averageScore}%`}</p></div>
      <div className={panelClass}><p className="text-xs font-semibold text-slate-500">Ocorrências abertas</p><p className="text-xl font-bold tabular-nums">{indicators.openOccurrences} ({indicators.criticalOccurrences} críticas)</p></div>
      <div className={panelClass}><p className="text-xs font-semibold text-slate-500">Recorrentes</p><p className="text-xl font-bold tabular-nums">{indicators.recurringOccurrences}</p></div>
    </section>}

    <section className={`${panelClass} mb-6`}><h2 className="mb-4 text-lg font-semibold">Novo checklist</h2>
      <form onSubmit={createChecklist} className="grid gap-4 sm:max-w-2xl">
        <Field label="Título"><input className="w-full rounded-lg border border-slate-300 px-3 py-2" value={form.title} onChange={event => setForm(current => ({ ...current, title: event.target.value }))} required /></Field>
        <Select label="Frequência" value={form.frequency} onChange={event => setForm(current => ({ ...current, frequency: event.target.value }))}>
          <option value="DAILY">Diário</option><option value="WEEKLY">Semanal</option><option value="MONTHLY">Mensal</option>
        </Select>
        <Field label="Itens (um por linha)"><textarea className="min-h-24 w-full rounded-lg border border-slate-300 px-3 py-2" value={form.items} onChange={event => setForm(current => ({ ...current, items: event.target.value }))} required /></Field>
        <button type="submit" className={`${buttonClass} sm:justify-self-start`}>Criar checklist</button>
      </form>
    </section>

    <section className={`${panelClass} mb-6`}><h2 className="mb-4 text-lg font-semibold">Checklists e execuções (30 dias)</h2>
      {checklists.length === 0 && <p className="text-sm text-slate-500">Nenhum checklist ainda.</p>}
      <ul className="grid gap-3">
        {checklists.map(checklist => <li key={checklist.id} className="rounded-xl border border-slate-200 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div><p className="font-medium">{checklist.title} <span className="ml-1 text-xs text-slate-400">{frequencyLabel[checklist.frequency]}</span></p>
              <p className="text-xs text-slate-500">{checklist.itemsJson.length} item(ns)</p></div>
            <button type="button" className={secondaryButtonClass} onClick={() => void generateRun(checklist.id)}>Gerar execução</button>
          </div>
          <ul className="mt-2 grid gap-2">
            {runs.filter(run => run.checklistId === checklist.id).slice(0, 5).map(run => <li key={run.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2 text-sm">
              <span>{formatDateTime(run.scheduledFor)} · {run.status === 'COMPLETED' ? `concluída (nota ${run.score ?? '—'}%)` : 'pendente'}</span>
              {run.status === 'PENDING' && <button type="button" className="text-blue-600 underline" onClick={() => { setAnswering(run); setAnswers({}); }}>Responder</button>}
            </li>)}
          </ul>
        </li>)}
      </ul>
    </section>

    <section className={panelClass}><h2 className="mb-4 text-lg font-semibold">Ocorrências abertas</h2>
      {occurrences.filter(occurrence => occurrence.status === 'OPEN' || occurrence.status === 'IN_PROGRESS').length === 0 && <p className="text-sm text-slate-500">Nenhuma ocorrência aberta.</p>}
      <ul className="grid gap-2">
        {occurrences.filter(occurrence => occurrence.status === 'OPEN' || occurrence.status === 'IN_PROGRESS').map(occurrence => <li key={occurrence.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm">
          <span><strong className={severityColor[occurrence.severity]}>{occurrence.severity}</strong> · {occurrence.title}{occurrence.recurrence && <span className="ml-2 text-xs text-red-500">recorrente</span>}</span>
          <button type="button" className={secondaryButtonClass} onClick={() => void resolveOccurrence(occurrence.id)}>Marcar resolvida</button>
        </li>)}
      </ul>
    </section>

    {answering && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="presentation">
      <div className={`${panelClass} max-h-[80vh] w-full max-w-lg overflow-y-auto`}>
        <h2 className="mb-3 text-lg font-semibold">Responder execução</h2>
        <div className="grid gap-2">
          {checklists.find(checklist => checklist.id === answering.checklistId)?.itemsJson.map(item => <label key={item.label} className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 px-3 py-2 text-sm">
            <span>{item.label}</span>
            <input type="checkbox" checked={answers[item.label] ?? false} onChange={event => setAnswers(current => ({ ...current, [item.label]: event.target.checked }))} />
          </label>)}
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" className={secondaryButtonClass} onClick={() => { setAnswering(null); setAnswers({}); }}>Cancelar</button>
          <button type="button" className={buttonClass} onClick={() => void completeRun()}>Concluir</button>
        </div>
      </div>
    </div>}
  </AppShell>;
}
