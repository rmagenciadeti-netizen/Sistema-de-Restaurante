'use client';

import { useEffect, useRef, useState } from 'react';
import { api, errorMessage, formatDateTime } from '../../lib/api';
import { buttonClass, Field, Notice, panelClass, Select, secondaryButtonClass } from '../app-shell';
import { Badge, Toggle } from '../ui';
import { KIND_LABEL, SEVERITY_TONE, type AiAsk, type AiDomainKey, type AiToolResult } from '../../lib/types-ai';

export const monthAgo = () => new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10);
export const today = () => new Date().toISOString().slice(0, 10);

type SpeechResultEvent = { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }>> };
type SpeechRecognitionLike = { lang: string; interimResults: boolean; continuous: boolean; start(): void; stop(): void; onresult: ((event: SpeechResultEvent) => void) | null; onerror: ((event: { error?: string }) => void) | null; onend: (() => void) | null };
type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

export function VoiceButton({ onText, disabled, label = 'Falar' }: { onText: (text: string) => void; disabled?: boolean; label?: string }) {
  const [supported, setSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const [voiceError, setVoiceError] = useState('');
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  useEffect(() => {
    const speechWindow = window as unknown as { SpeechRecognition?: SpeechRecognitionCtor; webkitSpeechRecognition?: SpeechRecognitionCtor };
    setSupported(Boolean(speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition));
    return () => { recognitionRef.current?.stop(); recognitionRef.current = null; };
  }, []);
  function toggle() {
    if (listening) { recognitionRef.current?.stop(); setListening(false); return; }
    const speechWindow = window as unknown as { SpeechRecognition?: SpeechRecognitionCtor; webkitSpeechRecognition?: SpeechRecognitionCtor };
    const Recognition = speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition;
    if (!Recognition) return;
    setVoiceError('');
    const recognition = new Recognition();
    recognition.lang = 'pt-BR'; recognition.interimResults = false; recognition.continuous = false;
    recognition.onresult = event => {
      let transcript = '';
      for (let index = event.resultIndex; index < event.results.length; index += 1) {
        const part = event.results[index]?.[0]?.transcript?.trim();
        if (part) transcript = `${transcript} ${part}`.trim();
      }
      if (transcript) onText(transcript);
    };
    recognition.onerror = event => {
      const code = event.error ?? '';
      setVoiceError(code === 'not-allowed' || code === 'service-not-allowed' ? 'Permissão de microfone negada. Libere o microfone no navegador e tente de novo.' : code === 'no-speech' ? 'Nenhuma fala detectada. Tente novamente.' : 'Não foi possível capturar a voz neste navegador.');
      setListening(false);
    };
    recognition.onend = () => setListening(false);
    try { recognition.start(); recognitionRef.current = recognition; setListening(true); }
    catch { setVoiceError('Não foi possível iniciar a captura de voz.'); setListening(false); }
  }
  if (!supported) return null;
  return <span className="inline-flex flex-wrap items-center gap-2">
    <button type="button" className={secondaryButtonClass} disabled={disabled} aria-pressed={listening} onClick={toggle}>{listening ? '⏹ Parar voz' : `🎤 ${label}`}</button>
    {voiceError && <span role="alert" className="text-xs text-rose-700">{voiceError}</span>}
  </span>;
}

export function ListenButton({ text }: { text: string }) {
  const [supported, setSupported] = useState(false);
  useEffect(() => {
    setSupported(typeof window !== 'undefined' && 'speechSynthesis' in window);
    return () => { if (typeof window !== 'undefined' && 'speechSynthesis' in window) window.speechSynthesis.cancel(); };
  }, []);
  if (!supported || !text.trim()) return null;
  function speak() {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text.replace(/\s+/g, ' ').trim().slice(0, 2_000));
    utterance.lang = 'pt-BR';
    window.speechSynthesis.speak(utterance);
  }
  return <button type="button" className={secondaryButtonClass} onClick={speak}>🔊 Ouvir resposta</button>;
}

export function PeriodBar({ from, to, setFrom, setTo, unit, setUnit, units }: { from: string; to: string; setFrom: (value: string) => void; setTo: (value: string) => void; unit: string; setUnit: (value: string) => void; units: { id: string; name: string }[] | null }) {
  return <div className="mb-4 flex flex-wrap items-end gap-3">
    <Field label="De" type="date" value={from} onChange={event => setFrom(event.target.value)} /><Field label="Até" type="date" value={to} onChange={event => setTo(event.target.value)} />
    {units && <Select label="Unidade" value={unit} onChange={event => setUnit(event.target.value)}><option value="">Todas as unidades autorizadas</option>{units.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</Select>}
  </div>;
}
export const periodQuery = (from: string, to: string, unit: string) => new URLSearchParams({ from: new Date(`${from}T00:00:00Z`).toISOString(), to: new Date(`${to}T23:59:59Z`).toISOString(), ...(unit ? { unitId: unit } : {}) }).toString();

// Period, unit, source and kind of every result, plus alerts, limitations and where the answer came from (computed now / cache).
export function Insight({ result, reuse }: { result: AiToolResult; reuse?: string }) {
  return <div className="mb-4 space-y-3">
    {result.alerts.length > 0 && <div className="space-y-2">{result.alerts.map((alert, index) => <div key={index} role="note" className={`rounded-xl border px-4 py-2 text-sm ${alert.severity === 'critical' ? 'border-red-300 bg-red-50 text-red-800' : alert.severity === 'warning' ? 'border-amber-300 bg-amber-50 text-amber-900' : 'border-sky-200 bg-sky-50 text-sky-900'}`}><Badge tone={SEVERITY_TONE[alert.severity]}>{alert.severity === 'critical' ? 'Crítico' : alert.severity === 'warning' ? 'Atenção' : 'Info'}</Badge> {alert.message}</div>)}</div>}
    <ul className="list-disc space-y-1 pl-5 text-sm text-slate-700">{result.highlights.map(line => <li key={line}>{line}</li>)}</ul>
    <p className="text-xs text-slate-500">
      <Badge tone={result.kind === 'FACT' ? 'green' : 'amber'}>{KIND_LABEL[result.kind]}</Badge> Período: {formatDateTime(result.period.from)} a {formatDateTime(result.period.to)} · Unidade: {result.unit ?? '—'} · Fonte: {result.source}{reuse ? ` · ${reuse === 'cache' ? 'resultado reaproveitado (dados inalterados)' : reuse === 'deduplicated' ? 'cálculo compartilhado com requisição simultânea' : 'calculado agora'}` : ''}
    </p>
    {result.limitations.length > 0 && <details className="text-xs text-slate-600"><summary className="cursor-pointer font-medium">Limitações e premissas</summary><ul className="mt-1 list-disc pl-5">{result.limitations.map(line => <li key={line}>{line}</li>)}</ul></details>}
  </div>;
}

export function AskBox({ domain, from, to, unit, placeholder }: { domain?: AiDomainKey; from: string; to: string; unit: string; placeholder: string }) {
  const [question, setQuestion] = useState(''); const [useAi, setUseAi] = useState(false); const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const [estimate, setEstimate] = useState<string>('');
  const [answer, setAnswer] = useState<AiAsk | null>(null); const [conversationId, setConversationId] = useState<string | undefined>();
  const appendVoice = (text: string) => setQuestion(current => `${current}${current ? ' ' : ''}${text}`.trim().slice(0, 300));
  // Nothing is sent or recorded: only a character-based estimate and whether a model call would be allowed now.
  async function estimateCall() {
    if (question.trim().length < 3) return; setError('');
    try {
      const r = await api<{ domains: { name: string }[]; estimate: { inputTokens: number; inputTokensMax: number; maxOutputTokens: number }; modelCallAllowed: boolean; reason: string | null }>('/ai/estimate', { method: 'POST', body: JSON.stringify({ question }) });
      setEstimate(`Estimativa (não é consumo real): ${r.estimate.inputTokens}–${r.estimate.inputTokensMax} tokens de entrada e até ${r.estimate.maxOutputTokens} de saída. ${r.modelCallAllowed ? 'A chamada ao modelo seria permitida agora.' : `Sem chamada ao modelo: ${r.reason ?? 'indisponível'}`}`);
    } catch (cause) { setError(errorMessage(cause, 'Falha ao estimar')); }
  }
  async function submit(event: React.FormEvent) {
    event.preventDefault(); if (question.trim().length < 3) return;
    setBusy(true); setError('');
    try {
      const response = await api<AiAsk>('/ai/ask', { method: 'POST', body: JSON.stringify({ question, useAi, conversationId, domain, from: new Date(`${from}T00:00:00Z`).toISOString(), to: new Date(`${to}T23:59:59Z`).toISOString(), ...(unit ? { unitId: unit } : {}) }) });
      setAnswer(response); setConversationId(response.conversationId);
    } catch (cause) { setError(errorMessage(cause, 'Falha ao consultar')); } finally { setBusy(false); }
  }
  return <section className={`${panelClass} mb-6`}>
    <form onSubmit={submit} className="space-y-3">
      <Field label={domain ? 'Pergunte a este especialista' : 'Pergunte à SUPER IA RM Intelligence'} placeholder={placeholder} maxLength={300} value={question} onChange={event => setQuestion(event.target.value)} />
      <div className="flex flex-wrap items-center gap-4"><button className={buttonClass} disabled={busy}>{busy ? 'Consultando…' : 'Perguntar'}</button>
        <VoiceButton onText={appendVoice} disabled={busy} />
        <button type="button" className={secondaryButtonClass} onClick={() => void estimateCall()}>Estimar consumo</button>
        <Toggle label="Pedir explicação à IA do RM" hint="Usa o modelo hospedado pelo RM, com números agregados." checked={useAi} onChange={setUseAi} /></div>
    </form>
    {estimate && <p className="mt-2 text-xs text-slate-600">{estimate}</p>}
    {error && <div className="mt-3"><Notice message={error} /></div>}
    {answer && <div className="mt-4 space-y-3 text-sm">
      {answer.needsClarification && <Notice message={answer.answer} />}
      {answer.denied.map(item => <Notice key={item.key} message={item.reason} />)}
      {answer.results.length > 0 && <pre className="whitespace-pre-wrap rounded-xl bg-slate-50 p-3 font-sans text-slate-800">{answer.answer}</pre>}
      {answer.ai && <div className="rounded-xl border border-brand-500/40 p-3"><p className="whitespace-pre-wrap text-slate-800">{answer.ai.text}</p><p className="mt-1 text-xs text-slate-500">{answer.ai.note}{answer.ai.model ? ` Modelo: ${answer.ai.model}.` : ''}</p></div>}
      {answer.aiNote && <p className="text-xs text-slate-500">{answer.aiNote}</p>}
      {answer.domains.length > 0 && <p className="text-xs text-slate-500">Especialistas consultados: {answer.domains.map(item => item.name).join('; ')}.</p>}
      {answer.results.map(result => <p key={result.tool} className="text-xs text-slate-500">{result.title}: {KIND_LABEL[result.kind]} · {result.unit} · {result.source}</p>)}
      <ListenButton text={[answer.answer, answer.ai?.text ?? ''].join(' ')} />
    </div>}
  </section>;
}

export function SupportBox() {
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [answer, setAnswer] = useState<{ answer: string; summary: string; references: { id: string; title: string; category: string }[] } | null>(null);
  const appendVoice = (text: string) => setQuestion(current => `${current}${current ? ' ' : ''}${text}`.trim().slice(0, 1_000));
  async function submit(event: React.FormEvent) {
    event.preventDefault(); if (question.trim().length < 3) return;
    setBusy(true); setError('');
    try { setAnswer(await api<{ answer: string; summary: string; references: { id: string; title: string; category: string }[] }>('/ai/support/ask', { method: 'POST', body: JSON.stringify({ question }) })); }
    catch (cause) { setError(errorMessage(cause, 'Falha ao falar com o suporte')); } finally { setBusy(false); }
  }
  return <section className={panelClass}>
    <h3 className="mb-2 font-semibold">🛟 Suporte e coordenação</h3>
    <p className="mb-3 text-sm text-slate-600">Descreva uma dúvida ou problema: o agente explica com a base do RM, reúne indicadores permitidos e indica o especialista ou a tela adequada. Ele não executa ações críticas sem confirmação explícita. Para acompanhar chamados, use <a href="/support" className="font-semibold text-brand-700 underline">Suporte</a>.</p>
    <form onSubmit={submit} className="flex flex-wrap items-center gap-2">
      <input className="min-w-[240px] flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm" aria-label="Descreva sua dúvida ou problema" placeholder="Ex.: Como faço para abrir um chamado? Meu PDV não imprime a comanda." required minLength={3} maxLength={1000} value={question} onChange={event => setQuestion(event.target.value)} />
      <button className={buttonClass} disabled={busy}>{busy ? 'Analisando…' : 'Enviar ao suporte'}</button>
      <VoiceButton onText={appendVoice} disabled={busy} label="Falar com o suporte" />
    </form>
    {error && <div className="mt-3"><Notice message={error} /></div>}
    {answer && <div className="mt-4 space-y-3">
      <div className="whitespace-pre-line rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm text-slate-800">{answer.answer}</div>
      <div className="flex flex-wrap items-center gap-3">
        <ListenButton text={answer.answer} />
        {answer.references.length > 0 && <p className="text-xs text-slate-500">Fontes da base do RM: {answer.references.map(ref => ref.title).join(' · ')}</p>}
      </div>
    </div>}
  </section>;
}
