'use client';

import { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from '../../components/nav-link';
import { api, errorMessage, type Tenant } from '../../lib/api';
import { AppShell, buttonClass, Field, Notice, panelClass, secondaryButtonClass, Select } from '../../components/app-shell';
import { ReasonDialog } from '../../components/commercial/common';
import { EvidenceDialog, HistoryDialog, SendDialog, SignatureBadge, ViewerDialog } from '../../components/contracts/dialogs';
import { copyText, downloadPdf, printPdf } from '../../components/contracts/pdf-actions';
import { dangerButtonClass, DataTable, EmptyState, PageHeader, PanelSkeleton, StatCard } from '../../components/ui';
import { maskCnpj } from '../../lib/cnpj';
import { contractPdfPath, dateTimeBr } from '../../lib/contracts';
import { canCancelRequest, canCopyLink, canResend, emptyFilters, panelQuery, parseSituation, rangeProblem, resendReason, situations, type PanelFilters, type Situation } from '../../lib/signing';
import type { Page, SignaturePanelRow, SignatureSummary } from '../../lib/types-contracts';

// "Gestão de assinaturas" (MASTER_ADMIN): every signature request of every contract and addendum, with indicators, filters and the actions of the product owner.
type PanelResponse = Page<SignaturePanelRow> & { summary: SignatureSummary };
type Outcome = { key: string; stamp: number; at: number; data?: PanelResponse; error?: string };
type Dialog = { kind: 'view' | 'history' | 'evidence' | 'resend' | 'cancel'; row: SignaturePanelRow };
type Flash = { text: string; kind: 'error' | 'success' };

const indicators: { key: keyof SignatureSummary; label: string; icon: string; situation: Situation; hint: string }[] = [
  { key: 'sent', label: 'Enviados', icon: '📤', situation: '', hint: 'Solicitações não canceladas' }, { key: 'pending', label: 'Aguardando assinatura', icon: '⏳', situation: 'PENDING', hint: 'Convites em aberto' },
  { key: 'signed', label: 'Assinados', icon: '✅', situation: 'SIGNED', hint: 'Documentos concluídos' }, { key: 'refused', label: 'Recusados', icon: '🚫', situation: 'REFUSED', hint: 'Recusados pelo cliente' },
  { key: 'expired', label: 'Expirados', icon: '⌛', situation: 'EXPIRED', hint: 'Prazo de assinatura vencido' }, { key: 'needsResend', label: 'Pendentes de reenvio', icon: '✉️', situation: 'NEEDS_RESEND', hint: 'Falha, sem envio ou sem abertura' },
];
const rowButton = '!px-2.5 !py-1.5 !text-xs';
const signed = (row: SignaturePanelRow) => row.status === 'SIGNED';
// Signed rows open the final signed PDF; the others open the exact version the request was sent with.
const pdfOf = (row: SignaturePanelRow, download = false) => contractPdfPath(row.contractId, { variant: signed(row) ? 'signed' : undefined, version: signed(row) ? undefined : row.version.version, download });
const targetOf = (row: SignaturePanelRow) => ({ id: row.contractId, number: row.contract.number, version: row.version.version, signed: signed(row) });
const tenantLabel = (tenant: Tenant) => (tenant.company?.legalName && tenant.company.legalName !== tenant.name ? `${tenant.name} — ${tenant.company.legalName}` : tenant.name);

function RowAction({ icon, label, number, busy, danger, onClick }: { icon: string; label: string; number: string; busy?: boolean; danger?: boolean; onClick: () => void }) {
  return <button type="button" disabled={busy} aria-label={`${label} ${number}`} onClick={onClick} className={`${danger ? dangerButtonClass : secondaryButtonClass} ${rowButton}`}><span aria-hidden="true">{icon}</span> {busy ? 'Aguarde…' : label}</button>;
}

function SignaturePanel({ initial }: { initial: PanelFilters }) {
  const [draft, setDraft] = useState(initial); const [filters, setFilters] = useState(initial); const [page, setPage] = useState(1); const [stamp, setStamp] = useState(0);
  const [outcome, setOutcome] = useState<Outcome | null>(null); const [tenants, setTenants] = useState<Tenant[]>([]);
  const [flash, setFlash] = useState<Flash | null>(null); const [busy, setBusy] = useState(''); const [dialog, setDialog] = useState<Dialog | null>(null);

  // The list is derived from (query, reload counter): no state is set while the request starts, so "loading" is simply "the last answer is not for the current query".
  const key = panelQuery(filters, page);
  useEffect(() => {
    let active = true;
    api<PanelResponse>(`/contracts/signatures?${key}`)
      .then(data => { if (active) setOutcome({ key, stamp, at: Date.now(), data }); })
      .catch(cause => { if (active) setOutcome({ key, stamp, at: Date.now(), error: errorMessage(cause, 'Não foi possível carregar as assinaturas.') }); });
    return () => { active = false; };
  }, [key, stamp]);
  useEffect(() => {
    let active = true;
    api<{ items: Tenant[] }>('/tenants').then(result => { if (active) setTenants(result.items); }).catch(() => undefined);
    return () => { active = false; };
  }, []);
  const loading = !outcome || outcome.key !== key || outcome.stamp !== stamp;
  const data = outcome?.data; const loadedAt = outcome?.at ?? 0;
  const reload = () => setStamp(value => value + 1);

  function apply(next: PanelFilters) {
    const problem = rangeProblem(next.from, next.to);
    if (problem) { setFlash({ text: problem, kind: 'error' }); return; }
    setFlash(null); setFilters(next); setPage(1);
  }
  const clear = () => { setDraft(emptyFilters); apply(emptyFilters); };

  async function run(action: string, work: () => Promise<unknown>) {
    setBusy(action); setFlash(null);
    try { await work(); } catch (cause) { setFlash({ text: errorMessage(cause, 'Falha na operação.'), kind: 'error' }); } finally { setBusy(''); }
  }
  const copyLink = (row: SignaturePanelRow) => run(`link:${row.id}`, async () => {
    const { link } = await api<{ link: string }>(`/contracts/${row.contractId}/copy-link`, { method: 'POST' });
    setFlash(await copyText(link) ? { text: `Link de assinatura de ${row.contract.number} copiado.`, kind: 'success' } : { text: `Não foi possível copiar automaticamente. Copie o link: ${link}`, kind: 'error' });
  });
  const cancelRequest = (row: SignaturePanelRow, reason: string) => run(`cancel:${row.id}`, async () => {
    await api(`/contracts/${row.contractId}/signatures/${row.id}/cancel`, { method: 'POST', body: JSON.stringify({ reason }) });
    setFlash({ text: `Solicitação de ${row.contract.number} cancelada: o link enviado ao cliente deixou de funcionar.`, kind: 'success' }); reload();
  });

  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  return <AppShell title="Gestão de assinaturas">
    <PageHeader title="Gestão de assinaturas" subtitle="Acompanhe o envio, a leitura e a assinatura eletrônica de contratos e aditivos, reenvie convites e consulte as evidências de cada assinatura." actions={<>
      <button type="button" className={secondaryButtonClass} disabled={loading} onClick={reload}>{loading ? 'Atualizando…' : '↻ Atualizar'}</button>
      <Link href="/contracts" className={secondaryButtonClass}>Contratos</Link>
    </>} />
    {flash && <Notice message={flash.text} kind={flash.kind} />}

    {data && <section aria-label="Indicadores" className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-3 2xl:grid-cols-6">
      {indicators.map(item => {
        const active = filters.situation === item.situation;
        return <button key={item.key} type="button" aria-pressed={active} onClick={() => { const next = { ...draft, situation: item.situation }; setDraft(next); apply(next); }} className="block h-full rounded-2xl text-left transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 hover:-translate-y-0.5 [&>div]:h-full">
          <StatCard icon={item.icon} label={item.label} value={data.summary[item.key]} hint={item.hint} tone={active ? 'dark' : 'default'} />
        </button>;
      })}
    </section>}

    <form aria-label="Filtros" onSubmit={event => { event.preventDefault(); apply(draft); }} className={`${panelClass} mb-4`}>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <div className="xl:col-span-2">
          <Select label="Cliente" value={draft.tenantId} onChange={event => setDraft({ ...draft, tenantId: event.target.value })}>
            <option value="">Todos os clientes</option>{[...tenants].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')).map(tenant => <option key={tenant.id} value={tenant.id}>{tenantLabel(tenant)}</option>)}
          </Select>
        </div>
        <Field label="CNPJ" placeholder="00.000.000/0000-00" autoComplete="off" value={draft.cnpj} onChange={event => setDraft({ ...draft, cnpj: maskCnpj(event.target.value) })} />
        <Select label="Situação" value={draft.situation} onChange={event => setDraft({ ...draft, situation: parseSituation(event.target.value) })}>
          {situations.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
        </Select>
        <Field label="Período: de" type="date" value={draft.from} max={draft.to || undefined} onChange={event => setDraft({ ...draft, from: event.target.value })} />
        <Field label="Período: até" type="date" value={draft.to} min={draft.from || undefined} onChange={event => setDraft({ ...draft, to: event.target.value })} />
        <div className="flex flex-wrap items-end gap-2 sm:col-span-2"><button type="submit" className={buttonClass}>Filtrar</button><button type="button" className={secondaryButtonClass} onClick={clear}>Limpar filtros</button></div>
      </div>
    </form>

    {!data && loading ? <PanelSkeleton lines={8} label="Carregando assinaturas…" />
      : !data ? <div><Notice message={outcome?.error ?? 'Não foi possível carregar as assinaturas.'} /><button type="button" className={secondaryButtonClass} onClick={reload}>Tentar novamente</button></div>
      : data.items.length === 0 ? <EmptyState icon="✍️" title="Nenhuma solicitação de assinatura encontrada" hint="Ajuste os filtros, ou envie um contrato ou aditivo para assinatura em Contratos." action={<button type="button" className={secondaryButtonClass} onClick={clear}>Limpar filtros</button>} />
      : <div aria-busy={loading} className={loading ? 'opacity-60 transition' : 'transition'}>
        <DataTable columns={[{ label: 'Contrato / cliente' }, { label: 'Signatário' }, { label: 'Situação' }, { label: 'Ações' }]} footer={`${data.total} solicitação(ões) · atualizado às ${new Date(loadedAt).toLocaleTimeString('pt-BR')}`}>
          {data.items.map(row => {
            const number = row.contract.number; const reason = resendReason(row, loadedAt);
            return <tr key={row.id} className="align-top">
              <td>
                <Link href={`/contracts/${row.contractId}`} className="font-semibold text-slate-900 underline decoration-brand-500 underline-offset-2 hover:text-brand-700" aria-label={`Abrir contrato ${number}`}>{number}</Link>
                <div className="text-xs text-slate-500">{row.contract.kind === 'ADDENDUM' ? 'Aditivo' : 'Contrato'} · versão {row.version.version}</div>
                <div className="mt-1">{row.contract.clientName}</div>
                <div className="text-xs text-slate-500">{maskCnpj(row.contract.clientCnpj)}</div>
              </td>
              <td>
                <div>{row.signerName}</div>
                <div className="break-all text-xs text-slate-500">{row.signerEmail}</div>
                {row.signerCpfMasked && <div className="text-xs text-slate-500">CPF {row.signerCpfMasked}</div>}
              </td>
              <td>
                <SignatureBadge status={row.status} />
                {reason && <p className="mt-1 text-xs font-semibold text-amber-700">⚠ {reason}</p>}
                <ul className="mt-1.5 space-y-0.5 text-xs text-slate-500">
                  <li>{row.sentAt ? `Enviado em ${dateTimeBr(row.sentAt)}${row.sendCount > 1 ? ` · ${row.sendCount} envios` : ''}` : 'Ainda não enviado'}</li>
                  <li>{row.viewedAt ? `Visualizado em ${dateTimeBr(row.viewedAt)} (${row.viewCount}×)` : 'Ainda não visualizado'}</li>
                  {row.status === 'PENDING' && <li>Válido até {dateTimeBr(row.expiresAt)}</li>}
                  {row.status === 'EXPIRED' && <li>Expirou em {dateTimeBr(row.expiresAt)}</li>}
                  {row.status === 'SIGNED' && <li className="font-medium text-emerald-700">Assinado em {dateTimeBr(row.signedAt)}</li>}
                  {row.status === 'REFUSED' && <li>Recusado em {dateTimeBr(row.refusedAt)}{row.refusalReason ? ` — “${row.refusalReason}”` : ''}</li>}
                  {row.status === 'CANCELLED' && <li>Cancelado em {dateTimeBr(row.cancelledAt)}{row.cancelReason ? ` — “${row.cancelReason}”` : ''}</li>}
                </ul>
              </td>
              <td>
                <div className="flex max-w-sm flex-wrap gap-1.5">
                  <RowAction icon="👁️" label="Visualizar" number={number} onClick={() => setDialog({ kind: 'view', row })} />
                  <RowAction icon="🖨️" label="Imprimir" number={number} busy={busy === `print:${row.id}`} onClick={() => void run(`print:${row.id}`, () => printPdf(pdfOf(row)))} />
                  <RowAction icon="⬇️" label="Baixar PDF" number={number} busy={busy === `download:${row.id}`} onClick={() => void run(`download:${row.id}`, () => downloadPdf(pdfOf(row, true), `${number}${signed(row) ? '-assinado' : ''}.pdf`))} />
                  {canResend(row) && <RowAction icon="✉️" label="Reenviar" number={number} onClick={() => setDialog({ kind: 'resend', row })} />}
                  {canCopyLink(row) && <RowAction icon="🔗" label="Copiar link" number={number} busy={busy === `link:${row.id}`} onClick={() => void copyLink(row)} />}
                  <RowAction icon="🕘" label="Consultar histórico" number={number} onClick={() => setDialog({ kind: 'history', row })} />
                  <RowAction icon="🛡️" label="Consultar evidências" number={number} onClick={() => setDialog({ kind: 'evidence', row })} />
                  {canCancelRequest(row) && <RowAction icon="✖" label="Cancelar solicitação" number={number} danger busy={busy === `cancel:${row.id}`} onClick={() => setDialog({ kind: 'cancel', row })} />}
                </div>
              </td>
            </tr>;
          })}
        </DataTable>
        <nav aria-label="Paginação" className="mt-4 flex items-center justify-between gap-3 text-sm text-slate-500">
          <button type="button" className={secondaryButtonClass} disabled={loading || page <= 1} onClick={() => setPage(page - 1)}>‹ Anterior</button>
          <span>Página {data.page} de {pages}</span>
          <button type="button" className={secondaryButtonClass} disabled={loading || page >= pages} onClick={() => setPage(page + 1)}>Próxima ›</button>
        </nav>
      </div>}

    {dialog?.kind === 'view' && <ViewerDialog target={targetOf(dialog.row)} onClose={() => setDialog(null)} />}
    {dialog?.kind === 'history' && <HistoryDialog target={targetOf(dialog.row)} onClose={() => setDialog(null)} />}
    {dialog?.kind === 'evidence' && <EvidenceDialog contract={targetOf(dialog.row)} signature={dialog.row} onClose={() => setDialog(null)} />}
    {dialog?.kind === 'resend' && <SendDialog mode="resend" target={{ ...targetOf(dialog.row), signerEmail: dialog.row.signerEmail }} defaultEmail={dialog.row.signerEmail} onClose={() => setDialog(null)} onDone={reload} />}
    {dialog?.kind === 'cancel' && <ReasonDialog title={`Cancelar solicitação — ${dialog.row.contract.number}`} confirmLabel="Cancelar solicitação" danger onCancel={() => setDialog(null)} onConfirm={reason => { const row = dialog.row; setDialog(null); return cancelRequest(row, reason); }}>
      <p className="text-sm text-slate-600">O link enviado ao cliente deixa de funcionar e o documento volta para “Em elaboração”. A ação fica registrada no histórico.</p>
    </ReasonDialog>}
  </AppShell>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ?status= (PENDING, SIGNED, ... or NEEDS_RESEND) and ?tenantId= open the panel already filtered (links from the menu, the contract and the company screens).
function SignaturesRoute() {
  const params = useSearchParams();
  const tenantId = params.get('tenantId') ?? '';
  return <SignaturePanel key={params.toString()} initial={{ ...emptyFilters, situation: parseSituation(params.get('status')), tenantId: UUID.test(tenantId) ? tenantId : '' }} />;
}

export default function SignaturesPage() {
  return <Suspense fallback={null}><SignaturesRoute /></Suspense>;
}
