'use client';

import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type InputHTMLAttributes, type ReactNode, type Ref } from 'react';
import { useParams } from 'next/navigation';
import { DocView } from '../../../components/contracts/doc-view';
import { RmLogo } from '../../../components/rm-logo';
import { PanelSkeleton } from '../../../components/ui';
import { publicApi } from '../../../lib/api';
import { digitsOnly, isValidCpf, maskCpf } from '../../../lib/contracts';
import { brDateTime, brTime, CODE_COOLDOWN_SECONDS, CODE_LENGTH, classifyFailure, CONSENT_TEXT, cooldownLeft, identityReady, listText, normalizeCode, pdfHref, PROVIDER_FALLBACK, publicPath, REFUSAL_MAX, REFUSAL_MIN, signingProblems, type Failure } from '../../../lib/signing';
import type { PublicContractView } from '../../../lib/types-contracts';

// Public electronic-signature page. The individual link is the credential: nothing here uses the staff session (publicApi never sends it), the browser storage or any third party.
// The page keeps its own black / gold / white identity: the content sits on white sheets (data-theme="light") whatever theme the host app uses.
type SignResult = { signed: true; signedAt: string; signatureHash: string; documentHash: string; copySent: boolean };
type CodeResult = { sentTo: string; validityMinutes: number };
type Loaded = { view: PublicContractView; failure?: undefined; at: number } | { view?: undefined; failure: Failure; at: number } | null;
type Answer = { view: PublicContractView } | { failure: Failure };
const fetchView = (token: string): Promise<Answer> => publicApi<PublicContractView>(publicPath(token)).then(view => ({ view }), cause => ({ failure: classifyFailure(cause) }));

const inputClass = 'mt-1 block w-full rounded-xl border border-slate-300 bg-white px-3 py-3 text-base text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-500/30 disabled:opacity-60';
const goldButton = 'rm-btn rm-btn-gold inline-flex min-h-12 items-center justify-center rounded-xl bg-brand-500 px-5 py-3 text-base font-semibold text-neutral-950 disabled:cursor-not-allowed disabled:opacity-50';
const lightButton = 'inline-flex min-h-12 items-center justify-center rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm font-semibold text-slate-800 transition hover:border-brand-500 hover:bg-brand-50 disabled:cursor-not-allowed disabled:opacity-50';
const darkLink = 'inline-flex min-h-10 items-center rounded-lg border border-brand-400/60 px-3 py-2 text-xs font-semibold text-brand-300 transition hover:bg-brand-500/15';
const alertBase = 'rounded-xl border border-[#fecaca] bg-[#fef2f2] px-4 py-3 text-sm font-medium text-[#991b1b]';
const kindLabel = (kind: 'CONTRACT' | 'ADDENDUM') => (kind === 'ADDENDUM' ? 'Aditivo contratual' : 'Contrato');

function Frame({ view, children }: { view?: PublicContractView; children: ReactNode }) {
  const provider = view?.provider.name || PROVIDER_FALLBACK;
  const when = view?.state === 'PENDING' ? `Prazo para assinar: até ${brDateTime(view.expiresAt)}` : view?.state === 'SIGNED' ? `Assinado em ${brDateTime(view.signedAt)}` : null;
  return <>
    <header className="border-b border-brand-500/50 bg-neutral-950">
      <div className="mx-auto flex w-full max-w-4xl flex-wrap items-center gap-x-4 gap-y-3 px-4 py-4 sm:px-6">
        <RmLogo variant="mark" className="h-11 w-12 shrink-0 text-white" />
        <div className="min-w-0 flex-1 basis-56">
          <p className="truncate text-[11px] font-bold uppercase tracking-[0.2em] text-brand-300">{provider}</p>
          <h1 className="text-xl font-bold tracking-tight text-white sm:text-2xl">Assinatura eletrônica</h1>
        </div>
        {view && <dl className="text-xs text-neutral-300 sm:text-right">
          <div><dt className="sr-only">Documento</dt><dd className="text-sm font-semibold text-white">{kindLabel(view.contract.kind)} nº {view.contract.number}</dd></div>
          {when && <div><dt className="sr-only">Prazo</dt><dd>{when}</dd></div>}
        </dl>}
      </div>
      <div className="rm-gold-line" />
    </header>
    <div role="main" className="mx-auto w-full max-w-4xl px-3 py-5 sm:px-6 sm:py-8">{children}</div>
    <footer className="mx-auto w-full max-w-4xl px-4 pb-8 text-center text-xs text-neutral-400">
      <p>Este link é pessoal e intransferível: não o compartilhe.</p>
      <p className="mt-1">{provider} · assinatura eletrônica com registro de data, hora, endereço IP e código de integridade.</p>
    </footer>
  </>;
}

// Numbered black card with a gold frame and a white sheet inside (the layout of the contract PDF).
function Step({ n, title, subtitle, actions, id, children }: { n: number | string; title: string; subtitle?: string; actions?: ReactNode; id?: string; children: ReactNode }) {
  const titleId = useId();
  return <section id={id} aria-labelledby={titleId} className="rm-gold-card mb-5 scroll-mt-4 bg-neutral-950/90 p-2 text-white">
    <header className="flex flex-wrap items-center justify-between gap-3 px-3 py-2.5">
      <div className="flex min-w-0 items-center gap-3">
        <span aria-hidden="true" className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-gradient-to-b from-brand-300 to-brand-600 text-sm font-extrabold text-neutral-950 ring-2 ring-brand-400/40">{n}</span>
        <div className="min-w-0"><h2 id={titleId} className="text-base font-bold text-white">{title}</h2>{subtitle && <p className="text-xs text-neutral-400">{subtitle}</p>}</div>
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </header>
    <div data-theme="light" data-primary="gold" className="rounded-xl bg-white p-4 text-slate-900 sm:p-5">{children}</div>
  </section>;
}

// Full-width message (terminal states, errors). Its heading takes the focus so screen readers announce the new situation.
function Message({ tone, icon, title, children, actions }: { tone: 'gold' | 'red'; icon: string; title: string; children: ReactNode; actions?: ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);
  return <section className="rm-gold-card bg-neutral-950/90 px-5 py-8 text-center sm:px-10">
    <span aria-hidden="true" className={`mx-auto grid h-14 w-14 place-items-center rounded-full text-2xl ${tone === 'gold' ? 'bg-gradient-to-b from-brand-300 to-brand-600 font-extrabold text-neutral-950' : 'border border-red-400/50 bg-red-500/15 text-red-200'}`}>{icon}</span>
    <h2 ref={heading} tabIndex={-1} className="mt-4 text-xl font-bold text-white outline-none sm:text-2xl">{title}</h2>
    <div className="mx-auto mt-2 max-w-xl space-y-2 text-sm leading-relaxed text-neutral-300">{children}</div>
    {actions && <div className="mt-5 flex flex-wrap justify-center gap-2">{actions}</div>}
  </section>;
}

function TextField({ id, label, hint, error, inputRef, className = '', ...props }: InputHTMLAttributes<HTMLInputElement> & { id: string; label: string; hint?: string; error?: string; inputRef?: Ref<HTMLInputElement> }) {
  return <div>
    <label htmlFor={id} className="block text-sm font-semibold text-slate-800">{label}</label>
    <input id={id} ref={inputRef} aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-error` : hint ? `${id}-hint` : undefined} className={`${inputClass} ${className}`} {...props} />
    {error ? <p id={`${id}-error`} className="mt-1 text-xs font-medium text-[#b91c1c]">{error}</p> : hint ? <p id={`${id}-hint`} className="mt-1 text-xs text-slate-500">{hint}</p> : null}
  </div>;
}

// Native modal dialog: focus is trapped inside, Escape and the page behind are handled by the browser, and focus returns to the button that opened it.
function RefuseDialog({ provider, busy, error, onCancel, onConfirm }: { provider: string; busy: boolean; error: string; onCancel: () => void; onConfirm: (reason: string) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [reason, setReason] = useState('');
  useEffect(() => {
    const element = dialog.current; const opener = document.activeElement as HTMLElement | null;
    if (element && !element.open) element.showModal();
    // React removes the dialog before this cleanup runs, so the browser can no longer give the focus back by itself.
    return () => { if (element?.open) element.close(); opener?.focus(); };
  }, []);
  const clean = reason.trim(); const valid = clean.length >= REFUSAL_MIN;
  return <dialog ref={dialog} data-theme="light" data-primary="gold" aria-labelledby="refuse-title" onCancel={event => { event.preventDefault(); if (!busy) onCancel(); }} className="w-[calc(100%-1.5rem)] max-w-md rounded-2xl border border-brand-500/50 bg-white p-0 text-slate-900 shadow-2xl backdrop:bg-black/70">
    <form onSubmit={event => { event.preventDefault(); if (valid && !busy) onConfirm(clean); }} className="space-y-4 p-5">
      <h2 id="refuse-title" className="text-lg font-bold">Recusar o documento</h2>
      <p className="text-sm text-slate-600">Informe o motivo. A recusa encerra este convite: o documento não será assinado e, para assinar depois, será preciso pedir um novo convite à {provider}.</p>
      <div>
        <label htmlFor="refuse-reason" className="block text-sm font-semibold text-slate-800">Motivo da recusa</label>
        <textarea id="refuse-reason" required rows={4} maxLength={REFUSAL_MAX} value={reason} onChange={event => setReason(event.target.value)} aria-describedby="refuse-count" className={`${inputClass} resize-y`} />
        <p id="refuse-count" className="mt-1 text-xs text-slate-500">{clean.length < REFUSAL_MIN ? `Escreva pelo menos ${REFUSAL_MIN} caracteres.` : `${clean.length}/${REFUSAL_MAX} caracteres`}</p>
      </div>
      {error && <p role="alert" className={alertBase}>{error}</p>}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <button type="button" disabled={busy} onClick={onCancel} className={lightButton}>Voltar</button>
        <button type="submit" disabled={!valid || busy} className="inline-flex min-h-12 items-center justify-center rounded-xl bg-[#b91c1c] px-4 py-3 text-sm font-semibold text-white transition hover:bg-[#991b1b] disabled:cursor-not-allowed disabled:opacity-50">{busy ? 'Registrando…' : 'Confirmar recusa'}</button>
      </div>
    </form>
  </dialog>;
}

function Signing({ token, view, loadedAt, refresh, onSigned, onRefused }: { token: string; view: PublicContractView; loadedAt: number; refresh: () => Promise<void>; onSigned: (result: SignResult) => void; onRefused: () => void }) {
  const [fullName, setFullName] = useState(''); const [cpf, setCpf] = useState(''); const [code, setCode] = useState(''); const [accepted, setAccepted] = useState(false);
  const [busy, setBusy] = useState<'' | 'code' | 'sign' | 'refuse'>('');
  const [codeInfo, setCodeInfo] = useState<{ sentTo: string; minutes: number; at: string } | null>(() => (view.codeSentAt ? { sentTo: view.signer.emailMasked, minutes: view.codeValidityMinutes, at: brTime(view.codeSentAt) } : null));
  const [cooldown, setCooldown] = useState(() => cooldownLeft(view.codeSentAt, loadedAt));
  const [codeError, setCodeError] = useState(''); const [signError, setSignError] = useState('');
  const [refusing, setRefusing] = useState(false); const [refuseError, setRefuseError] = useState('');
  const codeInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setTimeout(() => setCooldown(value => Math.max(0, value - 1)), 1000);
    return () => window.clearTimeout(timer);
  }, [cooldown]);

  const identityOk = identityReady({ fullName, cpf });
  const problems = signingProblems({ fullName, cpf, code, accepted });
  const cpfError = digitsOnly(cpf).length === 11 && !isValidCpf(cpf) ? 'CPF inválido. Confira os números.' : undefined;
  // The server answers 409/410 when the invitation is no longer open (signed in another tab, expired, cancelled...): reload to show the real situation.
  const reloadIfClosed = async (failure: Failure) => { if (failure.kind === 'closed' || failure.kind === 'not-found') await refresh(); };

  async function sendCode() {
    if (!identityOk || busy || cooldown > 0) return;
    setBusy('code'); setCodeError('');
    try {
      const result = await publicApi<CodeResult>(publicPath(token, '/code'), { method: 'POST' });
      setCodeInfo({ sentTo: result.sentTo, minutes: result.validityMinutes, at: brTime(new Date().toISOString()) });
      setCooldown(CODE_COOLDOWN_SECONDS); setSignError(''); setCode('');
      codeInput.current?.focus();
    } catch (cause) {
      const failure = classifyFailure(cause);
      if (failure.kind === 'cooldown') setCooldown(failure.wait ?? CODE_COOLDOWN_SECONDS);
      setCodeError(failure.message);
      await reloadIfClosed(failure);
    } finally { setBusy(''); }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (problems.length > 0 || busy) return;
    setBusy('sign'); setSignError('');
    try {
      onSigned(await publicApi<SignResult>(publicPath(token, '/sign'), { method: 'POST', body: JSON.stringify({ fullName: fullName.trim(), cpf: digitsOnly(cpf), code, acceptTerms: true }) }));
    } catch (cause) {
      const failure = classifyFailure(cause);
      setSignError(failure.message);
      if (failure.kind === 'needs-code' || failure.kind === 'locked' || (failure.kind === 'identity' && failure.attemptsLeft === 0)) { setCode(''); setCodeInfo(null); }
      await reloadIfClosed(failure);
    } finally { setBusy(''); }
  }

  async function refuse(reason: string) {
    setBusy('refuse'); setRefuseError('');
    try { await publicApi(publicPath(token, '/refuse'), { method: 'POST', body: JSON.stringify({ reason }) }); onRefused(); }
    catch (cause) {
      const failure = classifyFailure(cause);
      if (failure.kind === 'closed' || failure.kind === 'not-found') { setRefusing(false); await refresh(); } else setRefuseError(failure.message);
    } finally { setBusy(''); }
  }

  const provider = view.provider.name || PROVIDER_FALLBACK;
  return <>
    <Step n={1} title="Leia o documento" subtitle={`${kindLabel(view.contract.kind)} nº ${view.contract.number} · versão ${view.contract.version}`} actions={<>
      <a href={pdfHref(token)} target="_blank" rel="noopener noreferrer" className={darkLink}>Abrir PDF</a>
      <a href={pdfHref(token, true)} className={darkLink}>Baixar PDF</a>
    </>}>
      <p className="mb-3 text-sm text-slate-600"><strong className="text-slate-900">{view.contract.title}</strong> — contratante: {view.contract.clientName} (CNPJ {view.contract.clientCnpj}). Leia todas as cláusulas antes de assinar; o PDF é o mesmo documento.</p>
      {view.document
        ? <div role="region" aria-label="Texto do documento" tabIndex={0} className="rounded-xl border border-slate-300 bg-white p-4 sm:max-h-[70vh] sm:overflow-y-auto sm:p-6"><DocView blocks={view.document.blocks} /></div>
        : <p className="rounded-xl border border-slate-300 p-4 text-sm text-slate-600">O texto não está disponível nesta tela. Abra ou baixe o PDF para ler o documento.</p>}
      <p className="mt-3 text-sm"><a href="#identidade" className="font-semibold text-slate-900 underline decoration-brand-500 underline-offset-4">Já li o documento: ir para a assinatura ↓</a></p>
    </Step>

    <form onSubmit={submit} noValidate>
      <Step n={2} id="identidade" title="Confirme sua identidade" subtitle="Nome completo, CPF e código enviado por e-mail">
        <p className="text-sm text-slate-600">Olá, <strong className="text-slate-900">{view.signer.firstName}</strong>. Informe o nome completo e o CPF do responsável legal, como constam no cadastro da empresa, e peça o código de verificação.</p>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <TextField id="signer-name" label="Nome completo" autoComplete="name" autoCapitalize="words" spellCheck={false} value={fullName} onChange={event => setFullName(event.target.value)} />
          <TextField id="signer-cpf" label="CPF" inputMode="numeric" autoComplete="off" placeholder="000.000.000-00" value={cpf} onChange={event => setCpf(maskCpf(event.target.value))} error={cpfError} hint={view.signer.cpfMasked ? `CPF cadastrado: ${view.signer.cpfMasked}` : undefined} />
        </div>
        <div className="mt-5 rounded-xl border border-slate-300 bg-slate-50 p-4">
          <p className="text-sm font-semibold text-slate-800">Código de verificação por e-mail</p>
          <p role="status" className="mt-1 text-sm text-slate-600">{codeInfo ? `Código enviado às ${codeInfo.at} para ${codeInfo.sentTo}. Ele vale por ${codeInfo.minutes} minutos; se não o encontrar, confira a caixa de spam.` : `Enviaremos um código de ${CODE_LENGTH} dígitos para ${view.signer.emailMasked}.`}</p>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <button type="button" onClick={() => void sendCode()} disabled={!identityOk || busy !== '' || cooldown > 0} aria-describedby="code-hint" className={codeInfo ? lightButton : goldButton}>
              {busy === 'code' ? 'Enviando…' : codeInfo ? (cooldown > 0 ? `Reenviar código (${cooldown} s)` : 'Reenviar código') : 'Enviar código por e-mail'}
            </button>
            <p id="code-hint" className="text-xs text-slate-500">{identityOk ? (cooldown > 0 ? 'Aguarde para pedir outro código.' : '') : 'Informe o nome completo e um CPF válido para receber o código.'}</p>
          </div>
          {codeError && <p role="alert" className={`mt-4 ${alertBase}`}>{codeError}</p>}
        </div>
      </Step>

      <Step n={3} title="Assine o documento" subtitle="Código recebido e aceite das cláusulas">
        <div className="max-w-xs">
          <TextField id="signer-code" label="Código de 6 dígitos" inputRef={codeInput} inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]*" placeholder="000000" value={code} onChange={event => setCode(normalizeCode(event.target.value))} className="text-center font-mono text-2xl tracking-[0.4em]" />
        </div>
        <label className="mt-4 flex cursor-pointer items-start gap-3 rounded-xl border border-slate-300 bg-white p-3 text-sm leading-relaxed text-slate-800 hover:border-brand-500">
          <input type="checkbox" checked={accepted} onChange={event => setAccepted(event.target.checked)} className="mt-0.5 h-5 w-5 shrink-0 accent-brand-600" />
          <span>{CONSENT_TEXT}</span>
        </label>
        {signError && <p role="alert" className={`mt-4 ${alertBase}`}>{signError}</p>}
        <div className="mt-5 flex flex-col gap-3 sm:flex-row sm:items-center">
          <button type="submit" disabled={problems.length > 0 || busy !== ''} aria-describedby="sign-hint" className={`${goldButton} w-full sm:w-auto`}>{busy === 'sign' ? 'Assinando…' : 'Assinar eletronicamente'}</button>
          <p id="sign-hint" className="text-xs text-slate-600">{problems.length > 0 ? `Para assinar, informe ${listText(problems)}.` : 'Ao assinar, registramos a data, a hora, o endereço IP e o dispositivo, e o documento recebe um código de integridade.'}</p>
        </div>
      </Step>
    </form>

    <section className="rounded-2xl border border-white/15 bg-white/5 p-4 text-sm text-neutral-300">
      <h2 className="font-semibold text-white">Não concorda com o documento?</h2>
      <p className="mt-1">Você pode recusar a assinatura informando o motivo. A {provider} será avisada e nada será assinado.</p>
      <button type="button" onClick={() => { setRefuseError(''); setRefusing(true); }} className="mt-3 inline-flex min-h-11 items-center rounded-xl border border-red-400/50 px-4 py-2 text-sm font-semibold text-red-200 transition hover:bg-red-500/15">Recusar documento</button>
    </section>
    {refusing && <RefuseDialog provider={provider} busy={busy === 'refuse'} error={refuseError} onCancel={() => setRefusing(false)} onConfirm={reason => void refuse(reason)} />}
  </>;
}

function Receipt({ token, view, copySent }: { token: string; view: PublicContractView; copySent: boolean | null }) {
  const provider = view.provider.name || PROVIDER_FALLBACK;
  const rows: { label: string; value: string; hash?: boolean }[] = [
    { label: 'Documento', value: `${kindLabel(view.contract.kind)} nº ${view.contract.number} · versão ${view.contract.version}` },
    { label: 'Contratante', value: `${view.contract.clientName} · CNPJ ${view.contract.clientCnpj}` },
    { label: 'Signatário', value: `${view.signer.firstName}${view.signer.cpfMasked ? ` · CPF ${view.signer.cpfMasked}` : ''}` },
    { label: 'Data e hora da assinatura', value: `${brDateTime(view.signedAt, true)} (horário de Brasília)` },
    ...(view.integrity?.documentHash ? [{ label: 'Código de integridade do PDF assinado (SHA-256)', value: view.integrity.documentHash, hash: true }] : []),
    ...(view.integrity?.signatureHash ? [{ label: 'Código da assinatura (SHA-256)', value: view.integrity.signatureHash, hash: true }] : []),
  ];
  return <>
    <div className="mb-5">
      <Message tone="gold" icon="✓" title="Documento assinado">
        <p>O {kindLabel(view.contract.kind).toLowerCase()} nº {view.contract.number} foi assinado eletronicamente em {brDateTime(view.signedAt, true)} (horário de Brasília). Você já pode fechar esta página.</p>
        <p>{copySent === true ? `Enviamos uma cópia assinada, em PDF, para ${view.signer.emailMasked}.` : copySent === false ? `Não foi possível enviar a cópia por e-mail agora. Baixe o PDF assinado abaixo e guarde-o; a ${provider} também pode reenviá-lo.` : `Guarde o PDF assinado. Se você não recebeu a cópia por e-mail, baixe-a abaixo ou fale com a ${provider}.`}</p>
      </Message>
    </div>
    <Step n="✓" title="Comprovante da assinatura" subtitle="O PDF assinado inclui o certificado com data, hora, IP e hash">
      <div className="flex flex-col gap-2 sm:flex-row">
        <a href={pdfHref(token, true)} className={`${goldButton} w-full sm:w-auto`}>Baixar PDF assinado</a>
        <a href={pdfHref(token)} target="_blank" rel="noopener noreferrer" className={`${lightButton} w-full sm:w-auto`}>Abrir PDF</a>
      </div>
      <dl className="mt-5 overflow-hidden rounded-xl border border-slate-200 text-sm">
        {rows.map(row => <div key={row.label} className="grid gap-1 border-b border-slate-100 px-4 py-2.5 last:border-0 sm:grid-cols-[15rem_1fr]"><dt className="font-semibold text-slate-600">{row.label}</dt><dd className={row.hash ? 'break-all font-mono text-xs text-slate-900' : 'break-words text-slate-900'}>{row.value}</dd></div>)}
      </dl>
      {view.document && <details className="mt-4 rounded-xl border border-slate-300">
        <summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-slate-900">Ver o texto do documento assinado</summary>
        <div className="border-t border-slate-200 p-4"><DocView blocks={view.document.blocks} /></div>
      </details>}
    </Step>
  </>;
}

// REFUSED, EXPIRED, CANCELLED and SUPERSEDED: nothing can be signed with this link any more.
function Closed({ view }: { view: PublicContractView }) {
  const provider = view.provider.name || PROVIDER_FALLBACK;
  const again = `fale com a ${provider} para receber um novo convite`;
  const copy = view.state === 'REFUSED' ? { icon: '✕', title: 'Documento recusado', text: `Você recusou este documento${view.refusedAt ? ` em ${brDateTime(view.refusedAt)}` : ''}. Nenhuma assinatura foi registrada. Se foi um engano ou se quiser reavaliar, ${again}.` }
    : view.state === 'EXPIRED' ? { icon: '⌛', title: 'O prazo para assinar terminou', text: `Este convite venceu em ${brDateTime(view.expiresAt)} e o documento não pode mais ser assinado por este link. Para assinar, ${again}.` }
    : view.state === 'CANCELLED' ? { icon: '⛔', title: 'Solicitação de assinatura cancelada', text: `A ${provider} cancelou esta solicitação e o link não pode mais ser usado. Se você ainda precisa assinar este documento, ${again}.` }
    : { icon: '↻', title: 'Convite substituído', text: `Este convite foi substituído por uma versão mais recente do documento (ou o contrato mudou depois do envio) e não pode mais ser usado. Para assinar, ${again}.` };
  return <Message tone="red" icon={copy.icon} title={copy.title}>
    <p>{copy.text}</p>
    <p className="text-xs text-neutral-400">{kindLabel(view.contract.kind)} nº {view.contract.number} · {view.contract.clientName}</p>
  </Message>;
}

export default function SigningPage() {
  const { token } = useParams<{ token: string }>();
  const [loaded, setLoaded] = useState<Loaded>(null);
  const [copySent, setCopySent] = useState<boolean | null>(null);
  // A failed reload keeps what is on screen, except for an unknown link.
  const settle = useCallback((next: Answer) => {
    const at = Date.now();
    setLoaded(current => ('view' in next ? { view: next.view, at } : current?.view && next.failure.kind !== 'not-found' ? current : { failure: next.failure, at }));
  }, []);
  useEffect(() => {
    let active = true;
    void fetchView(token).then(next => { if (active) settle(next); });
    return () => { active = false; };
  }, [token, settle]);
  const refresh = useCallback(async () => settle(await fetchView(token)), [token, settle]);

  // After a successful answer the page shows the new situation at once (from what the server just returned) and then confirms it by reloading the view.
  const signed = (result: SignResult) => {
    setCopySent(result.copySent);
    setLoaded(current => (current?.view ? { view: { ...current.view, state: 'SIGNED', signedAt: result.signedAt, integrity: { signatureHash: result.signatureHash, documentHash: result.documentHash } }, at: current.at } : current));
    void refresh();
  };
  const refused = () => {
    const refusedAt = new Date().toISOString();
    setLoaded(current => (current?.view ? { view: { ...current.view, state: 'REFUSED', refusedAt, document: null }, at: current.at } : current));
    void refresh();
  };
  const retry = () => { setLoaded(null); void refresh(); };

  let body: ReactNode;
  if (!loaded) body = <div className="rm-gold-card bg-neutral-950/90 p-6"><PanelSkeleton lines={6} label="Carregando o documento…" /></div>;
  else if (loaded.view) {
    const { view } = loaded;
    body = view.state === 'PENDING' ? <Signing token={token} view={view} loadedAt={loaded.at} refresh={refresh} onSigned={signed} onRefused={refused} />
      : view.state === 'SIGNED' ? <Receipt token={token} view={view} copySent={copySent} /> : <Closed view={view} />;
  } else body = loaded.failure.kind === 'not-found'
    ? <Message tone="red" icon="🔗" title="Link inválido ou expirado"><p>Não encontramos esta solicitação de assinatura. Confira se você abriu o link completo, exatamente como veio no e-mail.</p><p>Se o problema continuar, fale com a {PROVIDER_FALLBACK} para receber um novo convite.</p></Message>
    : <Message tone="red" icon="!" title="Não foi possível carregar o documento" actions={<button type="button" onClick={retry} className={goldButton}>Tentar novamente</button>}><p>{loaded.failure.message}</p></Message>;
  return <Frame view={loaded?.view}>{body}</Frame>;
}
