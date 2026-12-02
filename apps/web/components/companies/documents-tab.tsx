'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from '../nav-link';
import { api, errorMessage } from '../../lib/api';
import { auditLabels, contractPdfPath, dateBr, dateTimeBr, eventLabel, moneyBr, periodLabels } from '../../lib/contracts';
import type { TenantDocumentRow, TenantDocuments } from '../../lib/types-contracts';
import { Notice, secondaryButtonClass } from '../app-shell';
import { Badge, DataTable, PanelSkeleton } from '../ui';
import { EvidenceDialog, StatusBadge, ViewerDialog } from '../contracts/dialogs';
import { downloadPdf, printPdf } from '../contracts/pdf-actions';

type Row = TenantDocumentRow;
const link = 'text-xs font-semibold text-brand-700 underline';

function Documents({ title, hint, rows, empty, onView, onEvidence, onError }: { title: string; hint?: string; rows: Row[]; empty: string; onView: (row: Row) => void; onEvidence: (row: Row) => void; onError: (message: string) => void }) {
  const path = (row: Row, download = false) => contractPdfPath(row.id, { variant: row.status === 'SIGNED' ? 'signed' : undefined, version: row.status === 'SIGNED' ? undefined : row.currentVersion, download });
  const guard = (action: Promise<unknown>) => void action.catch(cause => onError(errorMessage(cause, 'Falha na operação.')));
  return <section><h4 className="text-sm font-bold text-slate-900">{title}</h4>{hint && <p className="mb-2 text-xs text-slate-500">{hint}</p>}
    {rows.length === 0 ? <p className="mt-1 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-500">{empty}</p> :
      <DataTable columns={[{ label: 'Documento' }, { label: 'Situação' }, { label: 'Assinatura' }, { label: 'Vigência' }, { label: 'Ações', className: 'text-right' }]}>
        {rows.map(row => <tr key={row.id}>
          <td className="whitespace-nowrap font-semibold"><Link className="text-brand-700 underline" href={`/contracts/${row.id}`}>{row.number}</Link><div className="text-xs font-normal text-slate-500">{row.kind === 'ADDENDUM' ? 'Aditivo' : 'Contrato'} · v{row.currentVersion} · {dateBr(row.createdAt)}{row.createdByName ? ` · ${row.createdByName}` : ''}</div></td>
          <td><StatusBadge status={row.status} /></td><td className="whitespace-nowrap text-xs">{row.signedAt ? dateTimeBr(row.signedAt) : row.sentAt ? `Enviado em ${dateBr(row.sentAt)}` : '—'}</td>
          <td className="whitespace-nowrap text-xs">{row.startsAt ? `${dateBr(row.startsAt)} → ${row.endsAt ? dateBr(row.endsAt) : 'indeterminado'}` : '—'}</td>
          <td className="text-right"><div className="flex flex-wrap justify-end gap-x-3 gap-y-1"><button type="button" className={link} onClick={() => onView(row)}>Visualizar</button><button type="button" className={link} onClick={() => guard(printPdf(path(row)))}>Imprimir</button><button type="button" className={link} onClick={() => guard(downloadPdf(path(row, true), `${row.number}.pdf`))}>Baixar</button>{row.signatures.length > 0 && <button type="button" className={link} onClick={() => onEvidence(row)}>Assinatura</button>}</div></td>
        </tr>)}
      </DataTable>}
  </section>;
}

// "CONTRATOS E DOCUMENTOS": everything signed or in progress for the company, the module/value history and every send and resend.
export function DocumentsTab({ tenantId, onClose }: { tenantId: string; onClose?: () => void }) {
  const [data, setData] = useState<TenantDocuments | null>(null); const [message, setMessage] = useState(''); const [ok, setOk] = useState(false); const [busy, setBusy] = useState(false);
  const [viewing, setViewing] = useState<Row | null>(null); const [evidence, setEvidence] = useState<Row | null>(null);
  const load = useCallback(async () => { try { setData(await api<TenantDocuments>(`/contracts/tenants/${tenantId}/documents`)); } catch (cause) { setOk(false); setMessage(errorMessage(cause, 'Erro ao carregar os documentos.')); } }, [tenantId]);
  useEffect(() => { void load(); }, [load]);
  if (!data) return message ? <Notice message={message} /> : <PanelSkeleton lines={8} label="Carregando documentos…" />;
  const none = !data.original && data.inProgress.length === 0;
  // The draft addendum is kept in step with every license change, so while it exists the next action is to review and send it.
  const openAddendum = data.addenda.find(item => item.status === 'DRAFT') ?? null;
  const onError = (text: string) => { setOk(false); setMessage(text); };
  async function addendum() {
    setBusy(true); setMessage('');
    try { const result = await api<{ status: string; number?: string; message?: string }>(`/contracts/tenants/${tenantId}/sync-addendum`, { method: 'POST' }); await load(); setOk(true); setMessage(result.status === 'NO_CHANGE' ? 'Nada a aditar: a licença confere com o último documento assinado.' : `Aditivo ${result.number ?? ''} gerado. Revise e envie para assinatura em Gestão de contratos.`); }
    catch (cause) { onError(errorMessage(cause, 'Não foi possível gerar o aditivo.')); } finally { setBusy(false); }
  }
  const view = (row: Row) => setViewing(row);
  return <div className="space-y-6">
    {message && <Notice message={message} kind={ok ? 'success' : 'error'} />}
    <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-sm text-slate-600">Contrato original, versão vigente, aditivos e documentos anteriores desta empresa. Nada é apagado: documentos assinados são preservados.</p>
      <Link href={`/contracts?tab=ALL`} onClick={onClose} className={`${secondaryButtonClass} text-xs`}>Abrir Gestão de contratos</Link></div>

    {data.drift?.diverged && <div role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
      <p className="font-semibold">A licença atual difere do último documento assinado ({data.drift.lastSignedNumber}).</p>
      <ul className="ml-4 mt-1 list-disc">{data.drift.added.length > 0 && <li>Módulos incluídos: {data.drift.added.map(item => item.name).join(', ')}.</li>}{data.drift.removed.length > 0 && <li>Módulos retirados: {data.drift.removed.map(item => item.name).join(', ')} (a retirada de módulos é tratada por distrato/novo contrato).</li>}
        {Math.abs(data.drift.monthlyNow - data.drift.monthlyBefore) >= 0.01 && <li>Mensalidade: {moneyBr(data.drift.monthlyBefore)} → {moneyBr(data.drift.monthlyNow)}.</li>}{data.drift.periodBefore !== data.drift.periodNow && <li>Periodicidade: {periodLabels[data.drift.periodBefore] ?? data.drift.periodBefore} → {periodLabels[data.drift.periodNow] ?? data.drift.periodNow}.</li>}</ul>
      {data.drift.added.length > 0 && openAddendum && <p className="mt-3 text-xs">O aditivo <Link href={`/contracts/${openAddendum.id}`} onClick={onClose} className="font-semibold underline">{openAddendum.number}</Link> já cobre estes módulos e está em elaboração: confira e envie para assinatura.</p>}
      {data.drift.added.length > 0 && !openAddendum && <button type="button" className={`${secondaryButtonClass} mt-3`} disabled={busy} onClick={() => void addendum()}>{busy ? 'Gerando…' : 'Gerar aditivo agora'}</button>}
    </div>}

    {none && <div className="rounded-xl border border-dashed border-slate-300 p-6 text-center text-sm text-slate-600"><p className="font-semibold text-slate-800">Esta empresa ainda não tem contrato.</p><p className="mt-1">Complete o cadastro e as condições comerciais e gere o contrato em Gestão de contratos.</p><Link className="mt-3 inline-block font-semibold text-brand-700 underline" href="/contracts" onClick={onClose}>Gerar contrato</Link></div>}

    <Documents title="Contrato vigente" hint="Último contrato assinado (os aditivos assinados o complementam)" rows={data.current ? [data.current] : []} empty="Nenhum contrato assinado ainda." onView={view} onEvidence={setEvidence} onError={onError} />
    {data.original && data.original.id !== data.current?.id && <Documents title="Contrato original" rows={[data.original]} empty="" onView={view} onEvidence={setEvidence} onError={onError} />}
    <Documents title="Aditivos" hint="Gerados quando um módulo é liberado; o contrato original nunca é alterado" rows={data.addenda} empty="Nenhum aditivo." onView={view} onEvidence={setEvidence} onError={onError} />
    <Documents title="Contratos e aditivos assinados" rows={data.signed} empty="Nenhum documento assinado." onView={view} onEvidence={setEvidence} onError={onError} />
    <Documents title="Em andamento" hint="Em elaboração ou aguardando assinatura" rows={data.inProgress} empty="Nenhum documento em andamento." onView={view} onEvidence={setEvidence} onError={onError} />
    {data.previous.length > 0 && <Documents title="Contratos anteriores" hint="Recusados, expirados ou cancelados" rows={data.previous} empty="" onView={view} onEvidence={setEvidence} onError={onError} />}

    <section><h4 className="text-sm font-bold text-slate-900">Histórico de valores</h4>
      {data.valueHistory.length === 0 ? <p className="mt-1 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-500">Os valores aparecem aqui a cada documento assinado.</p> :
        <DataTable columns={[{ label: 'Documento' }, { label: 'Assinado em' }, { label: 'Mensalidade', className: 'text-right' }, { label: 'Periodicidade' }, { label: 'Implantação', className: 'text-right' }, { label: 'Módulos' }]}>
          {data.valueHistory.map(item => <tr key={item.number}><td className="font-semibold">{item.number}</td><td className="whitespace-nowrap text-xs">{dateTimeBr(item.signedAt)}</td><td className="text-right font-semibold">{moneyBr(item.monthly)}</td><td className="text-xs">{periodLabels[item.period] ?? item.period}</td><td className="text-right">{moneyBr(item.setup)}</td><td className="text-xs">{item.modules.join(', ')}</td></tr>)}
        </DataTable>}
    </section>

    <section><h4 className="text-sm font-bold text-slate-900">Histórico de módulos e licença</h4>
      {data.moduleHistory.length === 0 ? <p className="mt-1 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-500">Nenhuma alteração de módulos registrada.</p> :
        <ul className="mt-2 divide-y divide-slate-100 rounded-xl border border-slate-200 text-sm">{data.moduleHistory.map(item => { const meta = item.metadata ?? {}; const detail = [meta.moduleKey, Array.isArray(meta.added) && meta.added.length ? `+ ${(meta.added as string[]).join(', ')}` : '', Array.isArray(meta.removed) && meta.removed.length ? `− ${(meta.removed as string[]).join(', ')}` : '', Array.isArray(meta.addedKeys) ? `+ ${(meta.addedKeys as string[]).join(', ')}` : '', meta.reason ? `“${String(meta.reason)}”` : ''].filter(Boolean).join(' · ');
          return <li key={item.id} className="flex flex-wrap justify-between gap-2 px-4 py-2"><span><span className="font-medium">{auditLabels[item.action] ?? item.action}</span>{detail && <span className="text-slate-500"> — {detail}</span>}</span><span className="text-xs text-slate-500">{dateTimeBr(item.at)}{item.by ? ` · ${item.by}` : ''}</span></li>; })}</ul>}
    </section>

    <section><h4 className="text-sm font-bold text-slate-900">Envios e reenvios</h4>
      {data.sendHistory.length === 0 ? <p className="mt-1 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-500">Nenhum envio registrado.</p> :
        <ul className="mt-2 divide-y divide-slate-100 rounded-xl border border-slate-200 text-sm">{data.sendHistory.map(item => <li key={item.id} className="flex flex-wrap justify-between gap-2 px-4 py-2"><span><span className="font-medium">{eventLabel(item.type)}</span> <Badge>{item.contract}</Badge>{item.metadata?.to ? <span className="text-slate-500"> — {String(item.metadata.to)}</span> : null}</span><span className="text-xs text-slate-500">{dateTimeBr(item.at)}{item.by ? ` · ${item.by}` : ''}</span></li>)}</ul>}
    </section>

    {viewing && <ViewerDialog target={{ id: viewing.id, number: viewing.number, version: viewing.currentVersion, signed: viewing.status === 'SIGNED' }} onClose={() => setViewing(null)} />}
    {evidence && evidence.signatures[0] && <EvidenceDialog contract={{ id: evidence.id, number: evidence.number }} signature={evidence.signatures[0]} onClose={() => setEvidence(null)} />}
  </div>;
}
