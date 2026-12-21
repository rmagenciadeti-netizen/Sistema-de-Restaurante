'use client';

import { useCallback, useEffect, useState } from 'react';
import { api, errorMessage, formatDateTime } from '../../lib/api';
import { useAutoLoad } from '../../lib/use-auto-load';
import { AppShell, buttonClass, Field, Notice, panelClass, secondaryButtonClass, Select } from '../../components/app-shell';

// Homologação de Módulos e Produtos (RM Painel Admin, MASTER_ADMIN). The real workflow: a module is submitted for
// homologation, the master analyzes the dossier, decides with a justification and only a PUBLISHED module becomes
// sellable in the commercial catalog. No automatic approvals, no fictional states — every action is stored and audited.

type Status = 'IN_DEVELOPMENT' | 'AWAITING_HOMOLOGATION' | 'IN_REVIEW' | 'APPROVED' | 'REJECTED' | 'PUBLISHED' | 'SUSPENDED';
type Flow = {
  id: string; moduleKey: string; moduleName: string; application: string; version: string | null; description: string | null;
  features: string[] | null; apis: string[] | null; permissions: string[] | null; tests: string[] | null;
  technicalStatus: string | null; documentation: string | null; status: Status;
  requestedAt: string; requestedById: string | null; reviewedAt: string | null; reviewedById: string | null;
  justification: string | null; publishedAt: string | null; suspendedAt: string | null;
  catalogStatus: string | null; catalogBlocked: boolean | null; featureLinked: boolean; sellable: boolean;
};
type Event = { id: string; type: string; actorLabel: string | null; note: string | null; fromStatus: Status | null; toStatus: Status | null; createdAt: string };
type CatalogRow = { key: string; name: string; status: string; blocked: boolean; category: string; monthlyPrice: string | number; annualPrice: string | number };

const STATUS_LABEL: Record<Status, string> = {
  IN_DEVELOPMENT: 'Em desenvolvimento', AWAITING_HOMOLOGATION: 'Aguardando homologação', IN_REVIEW: 'Em análise',
  APPROVED: 'Aprovado', REJECTED: 'Reprovado', PUBLISHED: 'Publicado', SUSPENDED: 'Suspenso',
};
const STATUS_TONE: Record<Status, string> = {
  IN_DEVELOPMENT: 'bg-slate-100 text-slate-700', AWAITING_HOMOLOGATION: 'bg-amber-100 text-amber-800', IN_REVIEW: 'bg-sky-100 text-sky-800',
  APPROVED: 'bg-emerald-100 text-emerald-800', REJECTED: 'bg-red-100 text-red-800', PUBLISHED: 'bg-brand-100 text-brand-800', SUSPENDED: 'bg-orange-100 text-orange-800',
};
// Which actions the master may take per status (mirrors HOMOLOGATION_TRANSITIONS on the API; the API revalidates everything).
const ACTIONS_BY_STATUS: Record<Status, { action: string; label: string; justified?: boolean; danger?: boolean }[]> = {
  IN_DEVELOPMENT: [{ action: 'submit', label: 'Solicitar homologação' }],
  AWAITING_HOMOLOGATION: [{ action: 'start-review', label: 'Iniciar análise' }],
  IN_REVIEW: [
    { action: 'approve', label: 'Aprovar homologação' },
    { action: 'reject', label: 'Reprovar', justified: true, danger: true },
    { action: 'request-changes', label: 'Solicitar correções', justified: true },
  ],
  APPROVED: [{ action: 'publish', label: 'Publicar no catálogo' }, { action: 'reanalyze', label: 'Reanalisar' }],
  REJECTED: [{ action: 'reanalyze', label: 'Reanalisar' }],
  PUBLISHED: [{ action: 'suspend', label: 'Suspender', justified: true, danger: true }, { action: 'reanalyze', label: 'Reanalisar' }],
  SUSPENDED: [{ action: 'reactivate', label: 'Reativar' }, { action: 'reanalyze', label: 'Reanalisar' }],
};
const ACTION_ENDPOINT: Record<string, string> = {
  submit: '', 'start-review': 'review', approve: 'approve', reject: 'reject', 'request-changes': 'request-changes',
  reanalyze: 'reanalyze', publish: 'publish', suspend: 'suspend', reactivate: 'reactivate',
};

const emptyRequest = { moduleKey: '', application: 'RM Restaurant', version: '', description: '', features: '', apis: '', permissions: '', tests: '', technicalStatus: '', documentation: '' };
const lines = (value: string) => value.split('\n').map(line => line.trim()).filter(Boolean);

export default function HomologationsPage() {
  const [flows, setFlows] = useState<Flow[]>([]);
  const [catalog, setCatalog] = useState<CatalogRow[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<{ item: Flow; catalog: CatalogRow | null; events: Event[] } | null>(null);
  const [request, setRequest] = useState(emptyRequest);
  const [justification, setJustification] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [success, setSuccess] = useState(false);

  const loadFlows = useCallback(async () => {
    try {
      const list = await api<{ items: Flow[] }>('/homologations');
      setFlows(list.items);
      setSelectedId(current => (current && list.items.some(item => item.id === current) ? current : list.items[0]?.id ?? null));
    } catch (cause) { setMessage(errorMessage(cause, 'Erro ao carregar as homologações')); }
  }, []);
  useAutoLoad(loadFlows);

  useEffect(() => {
    api<{ items: CatalogRow[] }>('/tenants/modules/catalog').then(list => setCatalog(list.items)).catch(() => undefined);
  }, []);

  const loadDetail = useCallback(async (id: string) => {
    try { setDetail(await api<{ item: Flow; catalog: CatalogRow | null; events: Event[] }>(`/homologations/${id}`)); }
    catch (cause) { setMessage(errorMessage(cause, 'Erro ao carregar a homologação')); }
  }, []);

  useEffect(() => { if (selectedId) void loadDetail(selectedId); }, [selectedId, loadDetail]);

  async function submitRequest(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setMessage('');
    try {
      await api('/homologations', { method: 'POST', body: JSON.stringify({
        moduleKey: request.moduleKey.trim().toLowerCase(), application: request.application, version: request.version || null,
        description: request.description, features: lines(request.features), apis: lines(request.apis), permissions: lines(request.permissions),
        tests: lines(request.tests), technicalStatus: request.technicalStatus || null, documentation: request.documentation || null,
      }) });
      setRequest(emptyRequest); setSuccess(true); setMessage(`Solicitação de homologação registrada e encaminhada à área administrativa.`);
      await loadFlows();
    } catch (cause) { setSuccess(false); setMessage(errorMessage(cause, 'Erro ao registrar a solicitação')); }
    finally { setBusy(false); }
  }

  async function runAction(action: string) {
    if (!detail) return;
    setBusy(true); setMessage('');
    try {
      const endpoint = ACTION_ENDPOINT[action];
      await api(`/homologations/${detail.item.id}/${endpoint}`, { method: 'POST', body: JSON.stringify({ justification: justification || undefined, note: justification || undefined }) });
      setJustification(''); setSuccess(true);
      setMessage(`Ação "${ACTIONS_BY_STATUS[detail.item.status].find(item => item.action === action)?.label ?? action}" registrada no histórico da homologação.`);
      await loadFlows();
      await loadDetail(detail.item.id);
    } catch (cause) { setSuccess(false); setMessage(errorMessage(cause, 'Erro ao executar a ação')); }
    finally { setBusy(false); }
  }

  return <AppShell title="Homologação de módulos e produtos">
    {message && <Notice message={message} kind={success ? 'success' : 'error'} />}

    <div className="grid gap-5 xl:grid-cols-[380px_1fr]">
      <section aria-label="Fluxos de homologação" className={`${panelClass} h-fit`}>
        <h2 className="mb-3 text-sm font-semibold text-slate-900">Fluxos ({flows.length})</h2>
        {flows.length === 0 && <p className="text-sm text-slate-500">Nenhum fluxo de homologação ainda. Use o formulário abaixo para solicitar a homologação de um módulo.</p>}
        <ul className="space-y-2">
          {flows.map(flow => <li key={flow.id}>
            <button type="button" onClick={() => setSelectedId(flow.id)}
              className={`w-full rounded-xl border p-3 text-left transition ${selectedId === flow.id ? 'border-brand-500 bg-brand-50' : 'border-slate-200 hover:border-brand-400'}`}>
              <span className="flex items-center justify-between gap-2">
                <span className="truncate text-sm font-semibold text-slate-900">{flow.moduleName}</span>
                <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${STATUS_TONE[flow.status]}`}>{STATUS_LABEL[flow.status]}</span>
              </span>
              <span className="mt-1 block text-xs text-slate-500">{flow.application}{flow.version ? ` · v${flow.version}` : ''} · solicitada em {formatDateTime(flow.requestedAt)}</span>
              {flow.sellable && <span className="mt-1 inline-block rounded-full bg-emerald-600/10 px-2 py-0.5 text-[10px] font-bold text-emerald-700">Disponível para contratação</span>}
            </button>
          </li>)}
        </ul>
      </section>

      <div className="space-y-5">
        {detail && <section aria-label="Ficha de análise" className={panelClass}>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold text-slate-900">{detail.item.moduleName}</h2>
              <p className="text-xs text-slate-500">Aplicação de origem: {detail.item.application}{detail.item.version ? ` · versão ${detail.item.version}` : ''} · chave <code className="rounded bg-slate-100 px-1">{detail.item.moduleKey}</code></p>
            </div>
            <span className={`rounded-full px-3 py-1 text-xs font-bold uppercase tracking-wider ${STATUS_TONE[detail.item.status]}`}>{STATUS_LABEL[detail.item.status]}</span>
          </div>

          <dl className="grid gap-3 text-sm md:grid-cols-2">
            <div><dt className="font-semibold text-slate-700">Descrição</dt><dd className="text-slate-600">{detail.item.description ?? '—'}</dd></div>
            <div><dt className="font-semibold text-slate-700">Situação técnica</dt><dd className="text-slate-600">{detail.item.technicalStatus ?? '—'}</dd></div>
            <div><dt className="font-semibold text-slate-700">Funcionalidades</dt><dd className="text-slate-600">{detail.item.features?.length ? <ul className="list-disc pl-4">{detail.item.features.map(item => <li key={item}>{item}</li>)}</ul> : '—'}</dd></div>
            <div><dt className="font-semibold text-slate-700">APIs relacionadas</dt><dd className="text-slate-600">{detail.item.apis?.length ? <ul className="list-disc pl-4">{detail.item.apis.map(item => <li key={item}><code>{item}</code></li>)}</ul> : '—'}</dd></div>
            <div><dt className="font-semibold text-slate-700">Permissões</dt><dd className="text-slate-600">{detail.item.permissions?.length ? <ul className="list-disc pl-4">{detail.item.permissions.map(item => <li key={item}><code>{item}</code></li>)}</ul> : '—'}</dd></div>
            <div><dt className="font-semibold text-slate-700">Testes realizados</dt><dd className="text-slate-600">{detail.item.tests?.length ? <ul className="list-disc pl-4">{detail.item.tests.map(item => <li key={item}>{item}</li>)}</ul> : '—'}</dd></div>
            <div><dt className="font-semibold text-slate-700">Documentação</dt><dd className="text-slate-600">{detail.item.documentation ?? '—'}</dd></div>
            <div><dt className="font-semibold text-slate-700">Data da solicitação</dt><dd className="text-slate-600">{formatDateTime(detail.item.requestedAt)}</dd></div>
          </dl>

          {detail.item.justification && <p className="mt-3 rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm text-slate-700"><strong>Última decisão:</strong> {detail.item.justification}</p>}
          {!detail.item.featureLinked && <p className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">⚠ Este módulo ainda não possui funcionalidade vinculada (licensing.ts) — a publicação será recusada até existir.</p>}
          {detail.catalog?.blocked && <p className="mt-3 rounded-xl border border-orange-200 bg-orange-50 p-3 text-sm text-orange-800">O módulo está bloqueado globalmente no catálogo comercial.</p>}

          <fieldset className="mt-4 border-t border-slate-200 pt-4">
            <legend className="mb-2 text-sm font-semibold text-slate-900">Ações do fluxo</legend>
            <Field label="Justificativa da ação (obrigatória para reprovar, solicitar correções e suspender)" maxLength={1000} value={justification} onChange={event => setJustification(event.target.value)} />
            <div className="mt-2 flex flex-wrap gap-2">
              {(ACTIONS_BY_STATUS[detail.item.status] ?? []).map(item => (
                <button key={item.action} type="button" disabled={busy} onClick={() => void runAction(item.action)}
                  className={item.danger ? 'rounded-xl border border-red-300 bg-red-50 px-3 py-2 text-sm font-semibold text-red-700 hover:bg-red-100 disabled:opacity-50' : secondaryButtonClass}>
                  {item.label}
                </button>
              ))}
              {detail.item.status === 'PUBLISHED' && <span className="self-center text-xs text-emerald-700">✓ Publicado — contrate por plano ou por empresa na tela de licenças.</span>}
            </div>
          </fieldset>

          <fieldset className="mt-4 border-t border-slate-200 pt-4">
            <legend className="mb-2 text-sm font-semibold text-slate-900">Histórico e responsáveis</legend>
            <ul className="space-y-2">
              {detail.events.map(eventItem => <li key={eventItem.id} className="rounded-xl border border-slate-200 p-3 text-sm">
                <p className="font-semibold text-slate-800">{eventItem.type.replace(/_/g, ' ').toLowerCase()} {eventItem.fromStatus && eventItem.toStatus ? <span className="font-normal text-slate-500">({STATUS_LABEL[eventItem.fromStatus]} → {STATUS_LABEL[eventItem.toStatus]})</span> : null}</p>
                <p className="text-xs text-slate-500">{formatDateTime(eventItem.createdAt)}{eventItem.actorLabel ? ` · por ${eventItem.actorLabel}` : ''}</p>
                {eventItem.note && <p className="mt-1 text-slate-700">{eventItem.note}</p>}
              </li>)}
              {detail.events.length === 0 && <li className="text-sm text-slate-500">Sem eventos registrados.</li>}
            </ul>
          </fieldset>
        </section>}

        <section aria-label="Solicitar homologação" className={panelClass}>
          <h2 className="mb-1 text-sm font-semibold text-slate-900">Solicitar homologação de um módulo ou produto</h2>
          <p className="mb-4 text-xs text-slate-500">O registro vai para a área administrativa do RM Painel Admin com o dossiê técnico abaixo. Não há aprovação automática.</p>
          <form onSubmit={submitRequest} className="space-y-4">
            <div className="grid gap-4 md:grid-cols-3">
              <Select label="Módulo do catálogo comercial" value={catalog.some(item => item.key === request.moduleKey) ? request.moduleKey : ''} onChange={event => setRequest({ ...request, moduleKey: event.target.value })}>
                <option value="">— escolher ou digitar a chave abaixo —</option>
                {catalog.map(item => <option key={item.key} value={item.key}>{item.name} ({item.key})</option>)}
              </Select>
              <Field label="Identificador (chave técnica)" placeholder="command-center" required value={request.moduleKey} onChange={event => setRequest({ ...request, moduleKey: event.target.value })} />
              <Field label="Aplicação vinculada" value={request.application} onChange={event => setRequest({ ...request, application: event.target.value })} />
              <Field label="Versão" placeholder="1.0.0" value={request.version} onChange={event => setRequest({ ...request, version: event.target.value })} />
              <Field label="Situação técnica" placeholder="Build verde, TS sem erros, bateria 163/163…" value={request.technicalStatus} onChange={event => setRequest({ ...request, technicalStatus: event.target.value })} />
              <Field label="Documentação (referência)" placeholder="README §Módulos, docs/…" value={request.documentation} onChange={event => setRequest({ ...request, documentation: event.target.value })} />
            </div>
            <Field label="Descrição" required value={request.description} onChange={event => setRequest({ ...request, description: event.target.value })} />
            <div className="grid gap-4 md:grid-cols-2">
              <label className="block text-sm text-slate-700">Funcionalidades (uma por linha)
                <textarea rows={3} value={request.features} onChange={event => setRequest({ ...request, features: event.target.value })} className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
              </label>
              <label className="block text-sm text-slate-700">APIs relacionadas (uma por linha)
                <textarea rows={3} value={request.apis} onChange={event => setRequest({ ...request, apis: event.target.value })} className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
              </label>
              <label className="block text-sm text-slate-700">Permissões (uma por linha)
                <textarea rows={3} value={request.permissions} onChange={event => setRequest({ ...request, permissions: event.target.value })} className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
              </label>
              <label className="block text-sm text-slate-700">Testes realizados (um por linha)
                <textarea rows={3} value={request.tests} onChange={event => setRequest({ ...request, tests: event.target.value })} className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
              </label>
            </div>
            <button className={buttonClass} disabled={busy || !request.moduleKey || !request.description}>{busy ? 'Registrando…' : 'SOLICITAR HOMOLOGAÇÃO'}</button>
          </form>
        </section>
      </div>
    </div>
  </AppShell>;
}
