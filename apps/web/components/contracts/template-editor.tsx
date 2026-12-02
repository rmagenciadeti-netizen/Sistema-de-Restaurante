'use client';

import { useEffect, useMemo, useState } from 'react';
import { api, errorMessage } from '../../lib/api';
import { maskCnpj } from '../../lib/cnpj';
import { dateTimeBr } from '../../lib/contracts';
import type { TemplateClause, TemplateSettings, TemplateView } from '../../lib/types-contracts';
import { buttonClass, Check, Field, Notice, secondaryButtonClass, Select } from '../app-shell';
import { Badge, GoldCard, PanelSkeleton, textareaClass } from '../ui';
import { Modal } from './dialogs';

type Draft = { name: string; settings: TemplateSettings; clauses: TemplateView['clauses'] };
const lines = (value: string) => value.split('\n').map(item => item.trim()).filter(Boolean);
// Paragraphs are separated by a blank line; a paragraph may span several lines.
const paragraphs = (value: string) => value.split(/\n\s*\n/).map(item => item.trim()).filter(Boolean);
const num = (value: string) => (value === '' ? 0 : Number(value));

// A textarea that edits a list of strings. The raw text is kept locally, so a new empty line (Enter) is not swallowed by the parsing; external changes (discard) resynchronize it.
function ListArea({ label, value, onChange, mode, rows = 5, mono }: { label: string; value: string[]; onChange: (next: string[]) => void; mode: 'lines' | 'paragraphs'; rows?: number; mono?: boolean }) {
  const split = mode === 'lines' ? lines : paragraphs; const sep = mode === 'lines' ? '\n' : '\n\n';
  const [text, setText] = useState(value.join(sep));
  useEffect(() => { setText(current => (split(current).join('\n') === value.join('\n') ? current : value.join(sep))); }, [value]); // eslint-disable-line react-hooks/exhaustive-deps
  return <label className="block text-sm font-medium text-slate-700">{label}<textarea className={`${textareaClass} ${mono ? 'font-mono text-xs' : ''}`} rows={rows} value={text} onChange={event => { setText(event.target.value); onChange(split(event.target.value)); }} /></label>;
}

function ClauseEditor({ clause, onChange, onRemove }: { clause: TemplateClause; onChange: (next: TemplateClause) => void; onRemove?: () => void }) {
  return <details className="rounded-xl border border-slate-200 bg-white open:shadow-sm">
    <summary className="cursor-pointer select-none px-4 py-2.5 text-sm font-semibold text-slate-800">{clause.title}</summary>
    <div className="space-y-3 border-t border-slate-100 p-4">
      <Field label="Título da cláusula" value={clause.title} onChange={event => onChange({ ...clause, title: event.target.value })} />
      <ListArea mono mode="paragraphs" label="Texto (um parágrafo por bloco, separados por uma linha em branco)" rows={Math.min(18, Math.max(5, clause.paragraphs.join('\n\n').split('\n').length + 1))} value={clause.paragraphs} onChange={next => onChange({ ...clause, paragraphs: next })} />
      {(clause.items !== undefined || clause.id.startsWith('obrigacoes')) && <ListArea mode="lines" label="Itens (um por linha)" rows={6} value={clause.items ?? []} onChange={next => onChange({ ...clause, items: next })} />}
      {clause.paragraphsNoLoyalty !== undefined && <ListArea mode="paragraphs" label="Texto quando o cliente NÃO possui fidelidade" rows={3} value={clause.paragraphsNoLoyalty} onChange={next => onChange({ ...clause, paragraphsNoLoyalty: next })} />}
      {onRemove && <button type="button" className="text-xs font-semibold text-red-700 underline" onClick={onRemove}>Remover cláusula</button>}
    </div>
  </details>;
}

// "Modelo do contrato": configurable clauses and RM Agência de TI data. Any change raises the version and revokes the legal approval; only an approved template produces documents that can be sent.
export function TemplateEditor() {
  const [view, setView] = useState<TemplateView | null>(null); const [draft, setDraft] = useState<Draft | null>(null);
  const [placeholders, setPlaceholders] = useState<string[]>([]); const [tokens, setTokens] = useState<string[]>([]);
  const [message, setMessage] = useState(''); const [ok, setOk] = useState(false); const [busy, setBusy] = useState(false); const [approving, setApproving] = useState(false);
  const load = async () => {
    try {
      const result = await api<{ template: TemplateView; placeholders: string[]; tokens: string[] }>('/contracts/template');
      setView(result.template); setPlaceholders(result.placeholders); setTokens(result.tokens);
      setDraft({ name: result.template.name, settings: structuredClone(result.template.settings), clauses: structuredClone(result.template.clauses) });
    } catch (cause) { setOk(false); setMessage(errorMessage(cause, 'Erro ao carregar o modelo.')); }
  };
  useEffect(() => { void load(); }, []);
  const dirty = useMemo(() => Boolean(view && draft && JSON.stringify({ name: view.name, settings: view.settings, clauses: view.clauses }) !== JSON.stringify(draft)), [view, draft]);
  if (!view || !draft) return message ? <Notice message={message} /> : <PanelSkeleton lines={8} label="Carregando o modelo…" />;
  const s = draft.settings;
  const setSettings = (patch: Partial<TemplateSettings>) => setDraft({ ...draft, settings: { ...s, ...patch } });
  const setProvider = (patch: Partial<TemplateSettings['provider']>) => setSettings({ provider: { ...s.provider, ...patch } });
  const setClause = (group: 'contract' | 'addendum', index: number, next: TemplateClause) => setDraft({ ...draft, clauses: { ...draft.clauses, [group]: draft.clauses[group].map((item, i) => (i === index ? next : item)) } });

  async function save() {
    if (!draft) return;
    setBusy(true); setMessage('');
    try {
      const result = await api<{ template: TemplateView; changed: boolean }>('/contracts/template', { method: 'PUT', body: JSON.stringify({ name: draft.name, settings: draft.settings, clauses: draft.clauses }) });
      await load(); setOk(true); setMessage(result.changed ? `Modelo salvo (versão ${result.template.version}). A aprovação jurídica foi revogada: aprove novamente para liberar novos envios.` : 'Nada foi alterado.');
    } catch (cause) { setOk(false); setMessage(errorMessage(cause, 'Erro ao salvar o modelo.')); } finally { setBusy(false); }
  }

  return <div className="space-y-5">
    {message && <Notice message={message} kind={ok ? 'success' : 'error'} />}
    <section className={`rounded-2xl border p-4 ${view.approved ? 'border-emerald-300 bg-emerald-50' : 'border-amber-300 bg-amber-50'}`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><p className="flex items-center gap-2 font-semibold text-slate-900">Modelo — versão {view.version} <Badge tone={view.approved ? 'green' : 'amber'}>{view.approved ? 'Revisão jurídica aprovada' : 'Aguardando revisão jurídica'}</Badge></p>
          <p className="mt-1 text-sm text-slate-700">{view.approved ? `Aprovado em ${dateTimeBr(view.reviewedAt)}. ${view.reviewNotes ?? ''}` : 'O modelo deve ser submetido à revisão jurídica antes da utilização definitiva. Enquanto não for aprovado, os PDFs saem marcados como MINUTA e não podem ser enviados.'}</p></div>
        <div className="flex gap-2"><button type="button" className={secondaryButtonClass} disabled={!dirty || busy} onClick={() => setDraft({ name: view.name, settings: structuredClone(view.settings), clauses: structuredClone(view.clauses) })}>Descartar alterações</button>
          <button type="button" className={buttonClass} disabled={!dirty || busy} onClick={() => void save()}>{busy ? 'Salvando…' : 'Salvar modelo'}</button>
          <button type="button" className={`${buttonClass} ${view.approved ? 'opacity-60' : ''}`} disabled={dirty || busy || view.approved} title={dirty ? 'Salve as alterações antes de aprovar' : undefined} onClick={() => setApproving(true)}>Aprovar revisão jurídica</button></div>
      </div>
    </section>

    <GoldCard number={1} title="Dados da RM Agência de TI" subtitle="Preenchem a qualificação da contratada, as comunicações e o foro de todos os contratos">
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        <Field label="Nome fantasia" value={s.provider.name} onChange={event => setProvider({ name: event.target.value })} />
        <Field label="Razão social" value={s.provider.legalName} onChange={event => setProvider({ legalName: event.target.value })} />
        <Field label="CNPJ" inputMode="numeric" placeholder="00.000.000/0000-00" value={s.provider.cnpj} onChange={event => setProvider({ cnpj: maskCnpj(event.target.value) })} />
        <div className="md:col-span-2"><Field label="Endereço completo (sede)" value={s.provider.address} onChange={event => setProvider({ address: event.target.value })} /></div>
        <Field label="Cidade" value={s.provider.city} onChange={event => setProvider({ city: event.target.value })} />
        <Field label="UF" maxLength={2} value={s.provider.state} onChange={event => setProvider({ state: event.target.value.toUpperCase() })} />
        <Field label="Representante legal" value={s.provider.representativeName} onChange={event => setProvider({ representativeName: event.target.value })} />
        <Field label="Cargo do representante" value={s.provider.representativeRole} onChange={event => setProvider({ representativeRole: event.target.value })} />
        <Field label="E-mail de contato" type="email" value={s.provider.email} onChange={event => setProvider({ email: event.target.value })} />
        <Field label="Telefone" value={s.provider.phone} onChange={event => setProvider({ phone: event.target.value })} />
        <Field label="Foro (comarca)" value={s.forumCity} onChange={event => setSettings({ forumCity: event.target.value })} />
        <Field label="Avisos internos (assinaturas e recusas) para" type="email" placeholder="E-mail do administrador" value={s.notifyEmail} onChange={event => setSettings({ notifyEmail: event.target.value })} />
      </div>
    </GoldCard>

    <GoldCard number={2} title="Prazos e condições" subtitle="Valores usados nas cláusulas e no fluxo de assinatura">
      <div className="grid gap-3 md:grid-cols-3 xl:grid-cols-4">
        <Field label="Validade do link de assinatura (dias)" type="number" min={1} max={90} value={s.signatureValidityDays} onChange={event => setSettings({ signatureValidityDays: num(event.target.value) })} />
        <Field label="Validade do código por e-mail (min)" type="number" min={5} max={60} value={s.otpValidityMinutes} onChange={event => setSettings({ otpValidityMinutes: num(event.target.value) })} />
        <Field label="Aviso prévio de cancelamento (dias)" type="number" min={0} max={365} value={s.noticeDays} onChange={event => setSettings({ noticeDays: num(event.target.value) })} />
        <Field label="Dados disponíveis após o encerramento (dias)" type="number" min={0} max={365} value={s.dataAvailabilityDays} onChange={event => setSettings({ dataAvailabilityDays: num(event.target.value) })} />
        <Field label="Multa por atraso (%)" type="number" min={0} max={20} step="0.1" value={s.lateFeePercent} onChange={event => setSettings({ lateFeePercent: num(event.target.value) })} />
        <Field label="Juros de mora (% ao mês)" type="number" min={0} max={10} step="0.1" value={s.lateInterestMonthlyPercent} onChange={event => setSettings({ lateInterestMonthlyPercent: num(event.target.value) })} />
      </div>
      <div className="mt-4 grid gap-3 md:grid-cols-2">
        <ListArea mode="lines" label="Serviços incluídos na implantação (um por linha)" value={s.implantationIncluded} onChange={next => setSettings({ implantationIncluded: next })} />
        <ListArea mode="lines" label="Serviços adicionais, não incluídos (um por linha)" value={s.implantationExtra} onChange={next => setSettings({ implantationExtra: next })} />
      </div>
    </GoldCard>

    <GoldCard number={3} title="Aditivos e liberação de módulos" subtitle="Regra comercial aplicada quando um novo módulo é liberado a um cliente com contrato assinado">
      <div className="grid gap-3 md:grid-cols-2">
        <Select label="Ativação do módulo liberado" value={s.addendum.activationRule} onChange={event => setSettings({ addendum: { ...s.addendum, activationRule: event.target.value as 'IMMEDIATE' | 'AFTER_SIGNATURE' } })}>
          <option value="IMMEDIATE">Imediata (o aditivo é gerado e enviado para assinatura em seguida)</option><option value="AFTER_SIGNATURE">Somente após a assinatura do aditivo</option>
        </Select>
        <div className="flex items-end"><Check label="Enviar o aditivo para assinatura automaticamente (exige modelo aprovado)" checked={s.addendum.autoSend} onChange={event => setSettings({ addendum: { ...s.addendum, autoSend: event.target.checked } })} /></div>
      </div>
    </GoldCard>

    <GoldCard number={4} title="Cláusulas do contrato" subtitle="Texto editável. Campos entre {{chaves}} e blocos entre [[colchetes]] são preenchidos automaticamente.">
      <div className="space-y-2">{draft.clauses.contract.map((clause, index) => <ClauseEditor key={clause.id} clause={clause} onChange={next => setClause('contract', index, next)} />)}</div>
      <details className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600"><summary className="cursor-pointer font-semibold">Campos e blocos disponíveis</summary>
        <p className="mt-2 break-words font-mono">{placeholders.map(item => `{{${item}}}`).join('  ')}</p><p className="mt-2 break-words font-mono">{tokens.map(item => `[[${item}]]`).join('  ')}</p></details>
    </GoldCard>

    <GoldCard number={5} title="Cláusulas do aditivo contratual">
      <div className="space-y-2">{draft.clauses.addendum.map((clause, index) => <ClauseEditor key={clause.id} clause={clause} onChange={next => setClause('addendum', index, next)} />)}</div>
    </GoldCard>

    {approving && <ApproveDialog version={view.version} onClose={() => setApproving(false)} onDone={text => { setApproving(false); setOk(true); setMessage(text); void load(); }} />}
  </div>;
}

function ApproveDialog({ version, onClose, onDone }: { version: number; onClose: () => void; onDone: (message: string) => void }) {
  const [notes, setNotes] = useState(''); const [confirm, setConfirm] = useState(false); const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  async function submit(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setError('');
    try { await api('/contracts/template/approve', { method: 'POST', body: JSON.stringify({ notes: notes.trim(), confirm: true }) }); onDone(`Modelo versão ${version} aprovado. Novos contratos já podem ser enviados; documentos gerados antes da aprovação precisam de uma nova versão.`); }
    catch (cause) { setError(errorMessage(cause, 'Não foi possível aprovar.')); } finally { setBusy(false); }
  }
  return <Modal title="Aprovar revisão jurídica do modelo" onClose={onClose}>
    <form onSubmit={submit} className="space-y-3">
      {error && <Notice message={error} />}
      <p className="text-sm text-slate-600">A aprovação registra que o texto do modelo foi revisado por responsável jurídico (cláusulas de fidelidade e multa, LGPD e assinatura eletrônica). Ela vale para a versão {version}; qualquer alteração futura exige nova aprovação.</p>
      <label className="block text-sm font-medium text-slate-700">Quem revisou e observações (registrado na auditoria)<textarea required minLength={5} maxLength={500} className={textareaClass} rows={3} value={notes} onChange={event => setNotes(event.target.value)} /></label>
      <Check label="Confirmo que a revisão jurídica deste modelo foi concluída" checked={confirm} onChange={event => setConfirm(event.target.checked)} />
      <div className="flex justify-end gap-2"><button type="button" className={secondaryButtonClass} onClick={onClose}>Cancelar</button><button className={buttonClass} disabled={busy || !confirm || notes.trim().length < 5}>{busy ? 'Aprovando…' : 'Aprovar modelo'}</button></div>
    </form>
  </Modal>;
}
