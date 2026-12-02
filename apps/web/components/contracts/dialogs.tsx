'use client';

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { api, errorMessage } from '../../lib/api';
import { contractPdfPath, dateTimeBr, eventLabel, metadataText, signatureLabels, signatureTones, statusLabels, statusTones } from '../../lib/contracts';
import type { ContractEvent, ContractStatus, IntegrityReport, Page, SendResult, SignatureRow, SignatureStatus } from '../../lib/types-contracts';
import type { DocBlock, DocMeta } from '../../lib/types-contracts';
import { buttonClass, Field, Notice, secondaryButtonClass } from '../app-shell';
import { Badge, PanelSkeleton, Tabs, textareaClass } from '../ui';
import { DocView } from './doc-view';
import { copyText, downloadPdf, pdfObjectUrl, printPdf, savePdfAs } from './pdf-actions';

export const StatusBadge = ({ status }: { status: ContractStatus }) => <Badge tone={statusTones[status]}>{statusLabels[status]}</Badge>;
export const SignatureBadge = ({ status }: { status: SignatureStatus }) => <Badge tone={signatureTones[status]}>{signatureLabels[status]}</Badge>;

export function Modal({ title, onClose, wide, children, footer }: { title: string; onClose: () => void; wide?: boolean; children: ReactNode; footer?: ReactNode }) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey); const previous = document.body.style.overflow; document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = previous; };
  }, [onClose]);
  return <div role="dialog" aria-modal="true" aria-label={title} className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-black/60 p-3 sm:p-4" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className={`flex max-h-[94vh] w-full flex-col rounded-2xl border border-brand-500/40 bg-white text-slate-900 shadow-2xl ${wide ? 'max-w-5xl' : 'max-w-lg'}`}>
      <header className="flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-3"><h2 className="truncate text-base font-bold">{title}</h2><button type="button" onClick={onClose} aria-label="Fechar" className="rounded-lg px-2 py-1 text-xl leading-none text-slate-500 hover:bg-slate-100">×</button></header>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
      {footer && <footer className="flex flex-wrap justify-end gap-2 border-t border-slate-200 px-5 py-3">{footer}</footer>}
    </div>
  </div>;
}

type Target = { id: string; number: string; version?: number; signed?: boolean };
const fileName = (target: Target) => `${target.number}${target.signed ? '-assinado' : ''}.pdf`;

// VISUALIZAR CONTRATO: the stored PDF itself (what is signed and printed) plus the clauses as text for small screens.
export function ViewerDialog({ target, onClose }: { target: Target; onClose: () => void }) {
  const [tab, setTab] = useState<'pdf' | 'text'>('pdf');
  const [url, setUrl] = useState(''); const [doc, setDoc] = useState<{ meta: DocMeta; blocks: DocBlock[] } | null>(null); const [error, setError] = useState(''); const [busy, setBusy] = useState('');
  const path = contractPdfPath(target.id, { variant: target.signed ? 'signed' : undefined, version: target.signed ? undefined : target.version });
  useEffect(() => {
    let active = true; let created = '';
    pdfObjectUrl(path).then(next => { created = next; if (active) setUrl(next); else URL.revokeObjectURL(next); }).catch(cause => { if (active) setError(errorMessage(cause, 'Não foi possível abrir o PDF.')); });
    api<{ document: { meta: DocMeta; blocks: DocBlock[] } }>(`/contracts/${target.id}/document${target.version ? `?version=${target.version}` : ''}`).then(result => { if (active) setDoc(result.document); }).catch(() => undefined);
    return () => { active = false; if (created) URL.revokeObjectURL(created); };
  }, [path, target.id, target.version]);
  const run = async (key: string, action: () => Promise<unknown>) => { setBusy(key); setError(''); try { await action(); } catch (cause) { setError(errorMessage(cause, 'Falha na operação.')); } finally { setBusy(''); } };
  return <Modal wide title={`${target.signed ? 'Documento assinado' : 'Contrato'} ${target.number}${target.version && !target.signed ? ` · v${target.version}` : ''}`} onClose={onClose} footer={<>
    <button type="button" className={secondaryButtonClass} disabled={busy !== ''} onClick={() => void run('print', () => printPdf(path))}>{busy === 'print' ? 'Abrindo…' : '🖨️ Imprimir'}</button>
    <button type="button" className={secondaryButtonClass} disabled={busy !== ''} onClick={() => void run('download', () => downloadPdf(contractPdfPath(target.id, { variant: target.signed ? 'signed' : undefined, version: target.signed ? undefined : target.version, download: true }), fileName(target)))}>⬇️ Baixar PDF</button>
    <button type="button" className={buttonClass} onClick={onClose}>Fechar</button>
  </>}>
    {error && <Notice message={error} />}
    {doc && !doc.meta.legalReviewed && !target.signed && <Notice message="Esta versão é uma minuta: o modelo do contrato ainda não teve a revisão jurídica aprovada, por isso ela não pode ser enviada." />}
    <Tabs tabs={[{ key: 'pdf' as const, label: 'Documento (PDF)' }, { key: 'text' as const, label: 'Texto das cláusulas' }]} value={tab} onChange={setTab} label="Formato" />
    {tab === 'pdf' && (url ? <iframe title={`PDF ${target.number}`} src={url} className="h-[68vh] w-full rounded-lg border border-slate-200" /> : error ? null : <PanelSkeleton lines={6} label="Carregando o PDF…" />)}
    {tab === 'text' && (doc ? <div className="mx-auto max-w-3xl"><DocView blocks={doc.blocks} /></div> : <PanelSkeleton lines={8} />)}
  </Modal>;
}

// CONSULTAR ASSINATURA / consultar evidências: who, when, from where, hashes and the integrity check of everything stored.
export function EvidenceDialog({ contract, signature, onClose }: { contract: Target; signature: SignatureRow; onClose: () => void }) {
  const [report, setReport] = useState<IntegrityReport | null>(null); const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const verify = useCallback(async () => { setBusy(true); setError(''); try { setReport(await api<IntegrityReport>(`/contracts/${contract.id}/verify`)); } catch (cause) { setError(errorMessage(cause, 'Não foi possível verificar.')); } finally { setBusy(false); } }, [contract.id]);
  const rows: [string, string][] = [
    ['Situação', signatureLabels[signature.status]], ['Signatário', signature.signerName], ['E-mail', signature.signerEmail], ['CPF', signature.signerCpfMasked ?? '—'], ['Enviado em', dateTimeBr(signature.sentAt)], ['Envios / reenvios', String(signature.sendCount)],
    ['Visualizado em', signature.viewedAt ? `${dateTimeBr(signature.viewedAt)} (${signature.viewCount}×)` : 'Ainda não visualizado'], ['Validade do link', dateTimeBr(signature.expiresAt)],
    ...(signature.status === 'SIGNED' ? [['Assinado em', dateTimeBr(signature.signedAt)], ['Endereço IP', signature.signerIp ?? '—'], ['Dispositivo', signature.signerUserAgent ?? '—'], ['Hash da assinatura (SHA-256)', signature.signatureHash ?? '—'], ['Selo de integridade (HMAC)', signature.evidenceSeal ?? '—'], ['Hash do PDF assinado (SHA-256)', signature.signedPdfHash ?? '—']] as [string, string][] : []),
    ...(signature.status === 'REFUSED' ? [['Recusado em', dateTimeBr(signature.refusedAt)], ['Motivo', signature.refusalReason ?? '—']] as [string, string][] : []),
    ...(signature.status === 'CANCELLED' ? [['Cancelado em', dateTimeBr(signature.cancelledAt)], ['Motivo', signature.cancelReason ?? '—']] as [string, string][] : []),
    ...(signature.lastSendError ? [['Último erro de envio', signature.lastSendError]] as [string, string][] : []),
  ];
  return <Modal wide title={`Assinatura — ${contract.number}`} onClose={onClose} footer={<>
    {signature.status === 'SIGNED' && <button type="button" className={secondaryButtonClass} onClick={() => void downloadPdf(contractPdfPath(contract.id, { variant: 'signed', download: true }), `${contract.number}-assinado.pdf`).catch(cause => setError(errorMessage(cause, 'Falha ao baixar.')))}>⬇️ PDF assinado com certificado</button>}
    <button type="button" className={secondaryButtonClass} disabled={busy} onClick={() => void verify()}>{busy ? 'Verificando…' : '🛡️ Verificar integridade'}</button>
    <button type="button" className={buttonClass} onClick={onClose}>Fechar</button>
  </>}>
    {error && <Notice message={error} />}
    <dl className="overflow-hidden rounded-xl border border-slate-200 text-sm">{rows.map(([label, value]) => <div key={label} className="grid gap-1 border-b border-slate-100 px-4 py-2 last:border-0 sm:grid-cols-[14rem_1fr]"><dt className="font-semibold text-slate-600">{label}</dt><dd className="break-all">{value}</dd></div>)}</dl>
    {report && <section className="mt-4" aria-live="polite">
      <p className={`mb-2 text-sm font-semibold ${report.ok ? 'text-emerald-700' : 'text-red-700'}`}>{report.ok ? '✔ Todos os arquivos e evidências conferem com os hashes registrados.' : '✖ Foi encontrada divergência: não utilize este documento até apurar.'}</p>
      <ul className="space-y-1 text-xs">{report.checks.map(check => <li key={check.label} className={check.ok ? 'text-slate-700' : 'font-semibold text-red-700'}>{check.ok ? '✔' : '✖'} {check.label}{check.detail ? ` — ${check.detail}` : ''}</li>)}</ul>
    </section>}
  </Modal>;
}

export function EventList({ events }: { events: ContractEvent[] }) {
  if (events.length === 0) return <p className="text-sm text-slate-500">Nenhum evento registrado.</p>;
  return <ol className="relative space-y-3 border-l-2 border-brand-300 pl-5">{events.map(event => <li key={event.id} className="text-sm">
    <span aria-hidden="true" className="absolute -left-[7px] mt-1.5 h-3 w-3 rounded-full border-2 border-white bg-brand-500" />
    <p className="font-semibold text-slate-900">{eventLabel(event.type)}</p>
    <p className="text-xs text-slate-500">{dateTimeBr(event.createdAt)} · {event.actorType === 'USER' ? event.actorName ?? 'Administrador' : event.actorType === 'SIGNER' ? `Signatário${event.actorLabel ? ` (${event.actorLabel})` : ''}` : 'Sistema'}{event.ip ? ` · IP ${event.ip}` : ''}</p>
    {metadataText(event.metadata) && <p className="mt-0.5 break-words text-xs text-slate-500">{metadataText(event.metadata)}</p>}
  </li>)}</ol>;
}

// VER HISTÓRICO
export function HistoryDialog({ target, onClose }: { target: Target; onClose: () => void }) {
  const [events, setEvents] = useState<ContractEvent[] | null>(null); const [error, setError] = useState('');
  useEffect(() => { api<Page<ContractEvent>>(`/contracts/events?contractId=${target.id}&pageSize=100`).then(result => setEvents(result.items)).catch(cause => setError(errorMessage(cause, 'Erro ao carregar o histórico.'))); }, [target.id]);
  return <Modal wide title={`Histórico — ${target.number}`} onClose={onClose} footer={<button type="button" className={buttonClass} onClick={onClose}>Fechar</button>}>
    {error && <Notice message={error} />}{!events && !error ? <PanelSkeleton lines={6} /> : events && <EventList events={events} />}
  </Modal>;
}

// ENVIAR PARA ASSINATURA / REENVIAR CONTRATO. The link is always shown, so the administrator can deliver it by hand if the e-mail fails.
export function SendDialog({ target, mode, defaultEmail, onClose, onDone }: { target: Target & { signerEmail?: string }; mode: 'send' | 'resend'; defaultEmail: string; onClose: () => void; onDone: (result: SendResult) => void }) {
  const [email, setEmail] = useState(target.signerEmail ?? defaultEmail); const [days, setDays] = useState(''); const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const [result, setResult] = useState<SendResult | null>(null); const [copied, setCopied] = useState(false);
  async function submit(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setError('');
    try {
      const body = { ...(email.trim() ? { signerEmail: email.trim() } : {}), ...(days ? (mode === 'send' ? { validityDays: Number(days) } : { extendDays: Number(days) }) : {}), ...(message.trim() ? { message: message.trim() } : {}) };
      const sent = await api<SendResult>(`/contracts/${target.id}/${mode}`, { method: 'POST', body: JSON.stringify(body) });
      setResult(sent); onDone(sent);
    } catch (cause) { setError(errorMessage(cause, 'Não foi possível enviar.')); } finally { setBusy(false); }
  }
  return <Modal title={`${mode === 'send' ? 'Enviar para assinatura' : 'Reenviar contrato'} — ${target.number}`} onClose={onClose}>
    {!result ? <form onSubmit={submit} className="space-y-3">
      {error && <Notice message={error} />}
      <p className="text-sm text-slate-600">{mode === 'send' ? 'O responsável legal recebe um e-mail com o PDF e um link individual e seguro para ler, confirmar a identidade e assinar.' : 'O convite é reenviado com o mesmo link (nenhum contrato novo é criado). Documentos assinados são reenviados em PDF final.'}</p>
      <Field label="E-mail do signatário" type="email" placeholder="Padrão: e-mail do responsável legal cadastrado" value={email} onChange={event => setEmail(event.target.value)} />
      {mode === 'send' && <Field label="Validade do link (dias)" type="number" min={1} max={90} placeholder="Padrão do modelo" value={days} onChange={event => setDays(event.target.value)} />}
      {mode === 'resend' && target.signed !== true && <Field label="Prorrogar a validade por (dias, opcional)" type="number" min={1} max={90} value={days} onChange={event => setDays(event.target.value)} />}
      {mode === 'send' && <label className="block text-sm font-medium text-slate-700">Mensagem ao cliente (opcional)<textarea className={textareaClass} rows={3} maxLength={500} value={message} onChange={event => setMessage(event.target.value)} /></label>}
      <div className="flex justify-end gap-2"><button type="button" className={secondaryButtonClass} onClick={onClose}>Cancelar</button><button className={buttonClass} disabled={busy}>{busy ? 'Enviando…' : mode === 'send' ? 'Enviar para assinatura' : 'Reenviar'}</button></div>
    </form> : <div className="space-y-3">
      {result.emailSent ? <Notice kind="success" message={`E-mail enviado para ${result.to ?? email}.`} /> : <Notice message={`${result.emailError ?? 'O e-mail não foi enviado.'} O link está disponível abaixo para envio manual.`} />}
      {result.link && <div><p className="text-xs font-semibold text-slate-600">Link individual de assinatura</p><p className="mt-1 break-all rounded-lg bg-slate-100 p-2 text-xs">{result.link}</p>
        <button type="button" className={`${secondaryButtonClass} mt-2`} onClick={() => void copyText(result.link!).then(ok => { setCopied(ok); setTimeout(() => setCopied(false), 2500); })}>{copied ? '✔ Copiado' : '📋 Copiar link'}</button></div>}
      {result.expiresAt && <p className="text-xs text-slate-500">Válido até {dateTimeBr(result.expiresAt)}.</p>}
      <div className="flex justify-end"><button type="button" className={buttonClass} onClick={onClose}>Concluir</button></div>
    </div>}
  </Modal>;
}
