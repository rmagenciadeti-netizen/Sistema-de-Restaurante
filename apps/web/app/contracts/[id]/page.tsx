'use client';

import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from '../../../components/nav-link';
import { api, errorMessage } from '../../../lib/api';
import { maskCnpj } from '../../../lib/cnpj';
import { contractPdfPath, dateBr, dateTimeBr, moneyBr, periodLabels } from '../../../lib/contracts';
import type { ContractDetail, IntegrityReport, SendResult, SignatureRow } from '../../../lib/types-contracts';
import { AppShell, buttonClass, Notice, secondaryButtonClass } from '../../../components/app-shell';
import { Badge, DataTable, GoldCard, PageHeader, PanelSkeleton } from '../../../components/ui';
import { ReasonDialog } from '../../../components/commercial/common';
import { EventList, EvidenceDialog, SendDialog, SignatureBadge, StatusBadge, ViewerDialog } from '../../../components/contracts/dialogs';
import { copyText, downloadPdf, printPdf, savePdfAs } from '../../../components/contracts/pdf-actions';

const sectionLabels: Record<string, string> = { empresa: 'Dados da empresa', endereco: 'Endereço', responsavel: 'Responsável legal', financeiro: 'Responsável financeiro', comercial: 'Condições comerciais e licença', modelo: 'Modelo do contrato' };
const actionButton = `${secondaryButtonClass} text-xs font-semibold uppercase tracking-wide`;

export default function ContractDetailPage() {
  const { id } = useParams<{ id: string }>();
  const [detail, setDetail] = useState<ContractDetail | null>(null); const [message, setMessage] = useState(''); const [ok, setOk] = useState(false); const [busy, setBusy] = useState('');
  const [viewer, setViewer] = useState<{ version?: number; signed?: boolean } | null>(null); const [evidence, setEvidence] = useState<SignatureRow | null>(null);
  const [send, setSend] = useState<'send' | 'resend' | null>(null); const [cancel, setCancel] = useState<{ request?: SignatureRow } | null>(null); const [report, setReport] = useState<IntegrityReport | null>(null);

  const load = useCallback(async () => {
    try { setDetail(await api<ContractDetail>(`/contracts/${id}`)); } catch (cause) { setOk(false); setMessage(errorMessage(cause, 'Erro ao carregar o contrato.')); }
  }, [id]);
  useEffect(() => { void load(); }, [load]);

  if (!detail) return <AppShell title="Gestão de contratos"><PageHeader title="Contrato" backHref="/contracts" />{message ? <Notice message={message} /> : <PanelSkeleton lines={8} label="Carregando o contrato…" />}</AppShell>;

  const signed = detail.status === 'SIGNED';
  const kindLabel = detail.kind === 'ADDENDUM' ? 'Aditivo' : 'Contrato';
  const pdfPath = (download = false) => contractPdfPath(detail.id, { variant: signed ? 'signed' : undefined, version: signed ? undefined : detail.currentVersion, download });
  const pdfName = `${detail.number}${signed ? '-assinado' : `-v${detail.currentVersion}`}.pdf`;
  const pending = detail.signatures.find(item => item.status === 'PENDING'); const lastSignature = detail.signatures[0];
  const snapshot = detail.terms.snapshot;
  const notify = (text: string, success = true) => { setOk(success); setMessage(text); };
  async function run(key: string, action: () => Promise<void>) { setBusy(key); setMessage(''); try { await action(); } catch (cause) { notify(errorMessage(cause, 'Falha na operação.'), false); } finally { setBusy(''); } }
  const afterSend = async (result: SendResult) => { await load(); notify(result.emailSent ? 'E-mail enviado ao signatário.' : `${result.emailError ?? 'O e-mail não foi enviado.'} Use COPIAR LINK DE ASSINATURA para entregar o link manualmente.`, result.emailSent); };
  const sendDisabledReason = detail.actions.canSend ? undefined : detail.divergence ? 'A licença mudou: gere uma nova versão.' : !detail.legalReviewed ? 'O modelo precisa da revisão jurídica aprovada e de uma nova versão.' : detail.readiness && !detail.readiness.ready ? 'Há informações obrigatórias pendentes.' : 'Indisponível nesta situação.';

  return <AppShell title="Gestão de contratos">
    <PageHeader backHref="/contracts" title={`${kindLabel} ${detail.number}`} subtitle={`${detail.clientName} — CNPJ ${detail.clientCnpj.length === 14 ? maskCnpj(detail.clientCnpj) : detail.clientCnpj}`} actions={<StatusBadge status={detail.status} />} />
    {message && <Notice message={message} kind={ok ? 'success' : 'error'} />}

    {detail.divergence && <div role="alert" className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900"><span><strong>Documento desatualizado.</strong> {detail.divergence}</span>
      {detail.actions.canRegenerate && <button type="button" className={buttonClass} disabled={busy !== ''} onClick={() => void run('regenerate', async () => { const r = await api<{ version: number; changed: boolean }>(`/contracts/${id}/regenerate`, { method: 'POST' }); await load(); notify(r.changed ? `Nova versão gerada (v${r.version}).` : 'A versão atual já reflete o cadastro.'); })}>Gerar nova versão</button>}</div>}
    {!detail.legalReviewed && detail.actions.canRegenerate && <div role="alert" className="mb-4 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900"><strong>Esta versão é uma minuta.</strong> O modelo do contrato ainda não tem a revisão jurídica aprovada ou foi alterado depois da geração. <Link className="font-semibold underline" href="/contracts?tab=template">Aprovar o modelo</Link>, depois use “Gerar nova versão”.</div>}
    {detail.readiness && !detail.readiness.ready && <div role="alert" className="mb-4 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900"><p className="font-semibold">Informações obrigatórias pendentes — o envio está bloqueado:</p>
      <ul className="ml-4 mt-1 list-disc">{detail.readiness.problems.map(problem => <li key={problem.field}><span className="font-medium">{sectionLabels[problem.section] ?? problem.section}:</span> {problem.message}</li>)}</ul>
      <p className="mt-2 text-xs"><Link className="font-semibold underline" href={`/companies?edit=${detail.tenantId}`}>Abrir cadastro da empresa</Link> · <Link className="font-semibold underline" href="/licenses">Clientes e assinaturas</Link> · <Link className="font-semibold underline" href="/contracts?tab=template">Modelo do contrato</Link></p></div>}
    {pending?.lastSendError && <div role="alert" className="mb-4 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800"><strong>O e-mail não foi entregue:</strong> {pending.lastSendError} Use REENVIAR CONTRATO ou COPIAR LINK DE ASSINATURA.</div>}

    <GoldCard title="Ações do documento" subtitle={signed ? 'Documento assinado: o PDF final com certificado é o que é visualizado, impresso e baixado' : `Versão ${detail.currentVersion} — o mesmo arquivo é visualizado, impresso, baixado e enviado`}>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={actionButton} onClick={() => setViewer({ version: detail.currentVersion, signed })}>👁 Visualizar contrato</button>
        <button type="button" className={actionButton} disabled={busy !== ''} onClick={() => void run('print', () => printPdf(pdfPath()))}>🖨️ Imprimir contrato</button>
        <button type="button" className={actionButton} disabled={busy !== ''} onClick={() => void run('download', async () => { await downloadPdf(pdfPath(true), pdfName); notify('PDF baixado.'); })}>⬇️ Baixar PDF</button>
        <button type="button" className={actionButton} disabled={busy !== ''} onClick={() => void run('save', async () => { const result = await savePdfAs(pdfPath(true), pdfName); if (result !== 'cancelled') notify(result === 'picked' ? 'PDF salvo no local escolhido.' : 'PDF salvo na pasta de downloads.'); })}>💾 Salvar PDF</button>
        <button type="button" className={actionButton} disabled={!detail.actions.canResend || busy !== ''} title={detail.actions.canResend ? undefined : 'Envie o documento para assinatura primeiro.'} onClick={() => setSend('resend')}>📨 Reenviar contrato</button>
        <button type="button" className={buttonClass} disabled={!detail.actions.canSend || busy !== ''} title={sendDisabledReason} onClick={() => setSend('send')}>✍️ Enviar para assinatura</button>
        <button type="button" className={actionButton} disabled={!detail.actions.canCopyLink || busy !== ''} title={detail.actions.canCopyLink ? undefined : 'Disponível enquanto aguarda assinatura.'} onClick={() => void run('link', async () => { const r = await api<{ link: string; expiresAt: string }>(`/contracts/${id}/copy-link`, { method: 'POST' }); const copied = await copyText(r.link); notify(copied ? `Link copiado (válido até ${dateTimeBr(r.expiresAt)}).` : `Copie o link: ${r.link}`, copied); await load(); })}>🔗 Copiar link de assinatura</button>
        <button type="button" className={actionButton} disabled={!lastSignature} title={lastSignature ? undefined : 'Ainda não há solicitação de assinatura.'} onClick={() => lastSignature && setEvidence(lastSignature)}>🔎 Consultar assinatura</button>
        <button type="button" className={actionButton} onClick={() => document.getElementById('historico')?.scrollIntoView({ behavior: 'smooth' })}>🕓 Ver histórico</button>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-slate-100 pt-3 text-xs">
        {detail.actions.canRegenerate && <button type="button" className="font-semibold text-brand-700 underline" disabled={busy !== ''} onClick={() => void run('regenerate', async () => { const r = await api<{ version: number; changed: boolean }>(`/contracts/${id}/regenerate`, { method: 'POST' }); await load(); notify(r.changed ? `Nova versão gerada (v${r.version}).` : 'Nada mudou: a versão atual já reflete o cadastro, o modelo e a licença.'); })}>Gerar nova versão a partir do cadastro</button>}
        <button type="button" className="font-semibold text-brand-700 underline" disabled={busy !== ''} onClick={() => void run('verify', async () => { setReport(await api<IntegrityReport>(`/contracts/${id}/verify`)); })}>Verificar integridade dos arquivos</button>
        {pending && <button type="button" className="font-semibold text-red-700 underline" onClick={() => setCancel({ request: pending })}>Cancelar solicitação de assinatura</button>}
        {detail.actions.canCancel && <button type="button" className="font-semibold text-red-700 underline" onClick={() => setCancel({})}>Cancelar {kindLabel.toLowerCase()}</button>}
      </div>
      {report && <div className="mt-3 rounded-lg bg-slate-50 p-3 text-xs" aria-live="polite"><p className={`font-semibold ${report.ok ? 'text-emerald-700' : 'text-red-700'}`}>{report.ok ? '✔ Arquivos e evidências conferem com os hashes registrados.' : '✖ Divergência encontrada: não utilize o documento até apurar.'}</p><ul className="mt-1 space-y-0.5">{report.checks.map(check => <li key={check.label} className={check.ok ? 'text-slate-600' : 'font-semibold text-red-700'}>{check.ok ? '✔' : '✖'} {check.label}{check.detail ? ` — ${check.detail}` : ''}</li>)}</ul></div>}
    </GoldCard>

    <GoldCard title="Dados do documento">
      <dl className="grid gap-x-8 gap-y-3 text-sm sm:grid-cols-2 xl:grid-cols-3">
        {([['Número', detail.number], ['Cliente', detail.clientName], ['CNPJ', detail.clientCnpj.length === 14 ? maskCnpj(detail.clientCnpj) : detail.clientCnpj], ['Versão do documento', `v${detail.currentVersion} (${detail.versions.length} versão(ões))`], ['Data de criação', dateTimeBr(detail.createdAt)], ['Criado por', detail.createdByName ?? '—'],
          ['Data de envio', dateTimeBr(detail.sentAt)], ['Data de assinatura', dateTimeBr(detail.signedAt)], ['Início da vigência', dateBr(detail.startsAt)], ['Término da vigência', detail.endsAt ? dateBr(detail.endsAt) : detail.kind === 'CONTRACT' ? 'Prazo indeterminado' : '—']] as [string, string][]).map(([label, value]) => <div key={label}><dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</dt><dd className="mt-0.5 font-medium text-slate-900">{value}</dd></div>)}
        {detail.parent && <div><dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">Contrato original</dt><dd className="mt-0.5"><Link className="font-medium text-brand-700 underline" href={`/contracts/${detail.parent.id}`}>{detail.parent.number}</Link> <StatusBadge status={detail.parent.status} /></dd></div>}
        {detail.addenda.length > 0 && <div className="sm:col-span-2"><dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">Aditivos</dt><dd className="mt-1 flex flex-wrap gap-2">{detail.addenda.map(item => <Link key={item.id} href={`/contracts/${item.id}`} className="inline-flex items-center gap-2 rounded-lg border border-slate-200 px-2 py-1 text-xs font-medium text-brand-700 hover:bg-brand-50">{item.number} <StatusBadge status={item.status} /></Link>)}</dd></div>}
        {detail.status === 'CANCELLED' && <div className="sm:col-span-2"><dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">Cancelamento</dt><dd className="mt-0.5 text-slate-900">{dateTimeBr(detail.cancelledAt)} — {detail.cancelReason}</dd></div>}
      </dl>
    </GoldCard>

    <GoldCard title="Condições comerciais do documento" subtitle="Cópia exata do que consta no PDF desta versão (licença, módulos e condições cadastrados no momento da geração)">
      {detail.terms.addendum && <div className="mb-4 rounded-xl border border-brand-300 bg-brand-50 p-3 text-sm"><p className="font-semibold text-slate-900">Aditivo de inclusão de módulos — vigência a partir de {dateBr(detail.terms.addendum.effectiveDate)}</p><p className="text-slate-700">Mensalidade anterior {moneyBr(detail.terms.addendum.previousMonthly)} → nova mensalidade {moneyBr(snapshot.recurring.monthly)}. {detail.terms.addendum.blockedKeys.length > 0 ? `Módulos liberados somente após a assinatura: ${detail.terms.addendum.blockedKeys.join(', ')}.` : 'Módulos liberados imediatamente.'}</p></div>}
      <div className="grid gap-4 lg:grid-cols-[2fr_1fr]">
        <DataTable columns={[{ label: 'Módulo' }, { label: 'Contratado' }, { label: 'Valor mensal', className: 'text-right' }, { label: 'Situação' }]}>
          {snapshot.modules.map(item => <tr key={item.key}><td className="font-medium">{item.name}</td><td>{item.contracted ? <Badge tone="green">Sim</Badge> : <Badge>Não</Badge>}</td><td className="text-right">{!item.contracted ? '—' : item.included ? 'Incluso' : item.value ? moneyBr(item.value) : item.note || moneyBr(0)}</td><td className="text-xs">{item.status}</td></tr>)}
        </DataTable>
        <dl className="space-y-2 rounded-xl border border-slate-200 p-4 text-sm">
          {([['Plano', snapshot.plan.name], ['Periodicidade', periodLabels[snapshot.period] ?? snapshot.period], ['Implantação (final)', moneyBr(snapshot.setup.final)], ['Mensalidade total', moneyBr(snapshot.recurring.monthly)], ['Valor por período', moneyBr(snapshot.recurring.totalPerPeriod)], ['Vencimento', snapshot.recurring.dueDay ? `Dia ${snapshot.recurring.dueDay}` : '—'], ['Pagamento', snapshot.recurring.paymentMethod || '—'], ['Fidelidade', snapshot.loyalty.enabled ? `${snapshot.loyalty.months} meses (multa ${String(snapshot.loyalty.penaltyPercent).replace('.', ',')}%)` : 'Sem fidelidade']] as [string, string][]).map(([label, value]) => <div key={label} className="flex justify-between gap-3"><dt className="text-slate-500">{label}</dt><dd className="text-right font-semibold">{value}</dd></div>)}
        </dl>
      </div>
    </GoldCard>

    <GoldCard title="Versões do documento" subtitle="Cada versão é gerada uma única vez e nunca é alterada; versões anteriores continuam disponíveis">
      <DataTable columns={[{ label: 'Versão' }, { label: 'Gerada em' }, { label: 'Motivo' }, { label: 'SHA-256 do PDF' }, { label: 'Ações', className: 'text-right' }]}>
        {detail.versions.map(version => <tr key={version.id}><td className="font-semibold">v{version.version}{version.version === detail.currentVersion && <span className="ml-2"><Badge tone="gold">atual</Badge></span>}</td><td className="whitespace-nowrap text-xs">{dateTimeBr(version.createdAt)}<div className="text-slate-500">{version.createdByName ?? ''}</div></td><td className="text-xs">{version.reason ?? '—'}</td><td className="font-mono text-[11px] text-slate-500" title={version.pdfHash}>{version.pdfHash.slice(0, 16)}…</td>
          <td className="whitespace-nowrap text-right"><button type="button" className="mr-3 text-xs font-semibold text-brand-700 underline" onClick={() => setViewer({ version: version.version })}>Ver</button><button type="button" className="text-xs font-semibold text-brand-700 underline" onClick={() => void run(`v${version.version}`, () => downloadPdf(contractPdfPath(detail.id, { version: version.version, download: true }), `${detail.number}-v${version.version}.pdf`))}>PDF</button></td></tr>)}
      </DataTable>
    </GoldCard>

    <GoldCard title="Solicitações de assinatura" subtitle="Cada envio gera um link individual; o status volta sozinho para o painel quando o cliente assina, recusa ou o prazo vence">
      {detail.signatures.length === 0 ? <p className="text-sm text-slate-500">Nenhuma solicitação ainda. Use “Enviar para assinatura” quando o documento estiver conferido.</p> :
        <DataTable columns={[{ label: 'Situação' }, { label: 'Signatário' }, { label: 'Versão' }, { label: 'Envios' }, { label: 'Visualizações' }, { label: 'Validade' }, { label: 'Ações', className: 'text-right' }]}>
          {detail.signatures.map(item => <tr key={item.id}><td><SignatureBadge status={item.status} />{item.signedAt && <div className="mt-0.5 text-xs text-slate-500">{dateTimeBr(item.signedAt)}</div>}</td><td className="text-sm"><div className="font-medium">{item.signerName}</div><div className="text-xs text-slate-500">{item.signerEmail}</div></td>
            <td>v{detail.versions.find(version => version.id === item.versionId)?.version ?? '—'}</td><td>{item.sendCount}</td><td>{item.viewCount}{item.viewedAt && <div className="text-xs text-slate-500">{dateTimeBr(item.viewedAt)}</div>}</td><td className="whitespace-nowrap text-xs">{dateTimeBr(item.expiresAt)}</td>
            <td className="whitespace-nowrap text-right"><button type="button" className="mr-3 text-xs font-semibold text-brand-700 underline" onClick={() => setEvidence(item)}>Evidências</button>{item.status === 'PENDING' && <button type="button" className="text-xs font-semibold text-red-700 underline" onClick={() => setCancel({ request: item })}>Cancelar</button>}</td></tr>)}
        </DataTable>}
    </GoldCard>

    <section id="historico" className="scroll-mt-24"><GoldCard title="Histórico de eventos" subtitle="Quem fez o quê, quando e de onde — somente leitura">
      <EventList events={detail.events} />
    </GoldCard></section>

    {viewer && <ViewerDialog target={{ id: detail.id, number: detail.number, version: viewer.version, signed: viewer.signed }} onClose={() => setViewer(null)} />}
    {evidence && <EvidenceDialog contract={{ id: detail.id, number: detail.number }} signature={evidence} onClose={() => setEvidence(null)} />}
    {send && <SendDialog mode={send} target={{ id: detail.id, number: detail.number, signerEmail: pending?.signerEmail ?? lastSignature?.signerEmail, signed }} defaultEmail="" onClose={() => setSend(null)} onDone={result => void afterSend(result)} />}
    {cancel && <ReasonDialog danger title={cancel.request ? 'Cancelar solicitação de assinatura' : `Cancelar ${kindLabel.toLowerCase()} ${detail.number}`} confirmLabel={cancel.request ? 'Cancelar solicitação' : 'Cancelar documento'} onCancel={() => setCancel(null)}
      onConfirm={async reason => { try { await api(cancel.request ? `/contracts/${id}/signatures/${cancel.request.id}/cancel` : `/contracts/${id}/cancel`, { method: 'POST', body: JSON.stringify({ reason }) }); setCancel(null); await load(); notify(cancel.request ? 'Solicitação cancelada: o link deixou de funcionar.' : 'Documento cancelado.'); } catch (cause) { setCancel(null); notify(errorMessage(cause, 'Não foi possível cancelar.'), false); } }}>
      <p className="text-sm text-slate-600">{cancel.request ? 'O link enviado ao cliente deixa de funcionar e o documento volta para “Em elaboração”.' : 'O documento fica cancelado de forma definitiva (o histórico é preservado). Documentos assinados não podem ser cancelados.'}</p>
    </ReasonDialog>}
  </AppShell>;
}
