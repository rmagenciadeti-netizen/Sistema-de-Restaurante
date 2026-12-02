'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from '../nav-link';
import { api, errorMessage } from '../../lib/api';
import { dateBr, licenseStatusLabels, loyaltyEndFor, moneyBr, paymentMethods, periodLabels } from '../../lib/contracts';
import type { CommercialTermsForm, CommercialTermsResponse, LoyaltyPenalty } from '../../lib/types-contracts';
import { buttonClass, Check, Field, Notice, secondaryButtonClass, Select } from '../app-shell';
import { Badge, PanelSkeleton, textareaClass } from '../ui';

type State = {
  setupDiscount: string; setupPaymentDate: string; firstMonthlyAmount: string; firstMonthlyDueDate: string; dueDay: string; billingStartsAt: string; paymentMethod: string;
  contractStartsAt: string; indeterminateTerm: boolean; termMonths: string; autoRenew: boolean; hasLoyalty: boolean; loyaltyMonths: string; loyaltyStartsAt: string; loyaltyEndsAt: string; loyaltyPenaltyPercent: string; notes: string;
};
const text = (value: number | string | null | undefined) => (value === null || value === undefined ? '' : String(value));
const toState = (t: CommercialTermsForm): State => ({
  setupDiscount: text(t.setupDiscount), setupPaymentDate: text(t.setupPaymentDate), firstMonthlyAmount: text(t.firstMonthlyAmount), firstMonthlyDueDate: text(t.firstMonthlyDueDate), dueDay: text(t.dueDay), billingStartsAt: text(t.billingStartsAt),
  paymentMethod: t.paymentMethod, contractStartsAt: text(t.contractStartsAt), indeterminateTerm: t.indeterminateTerm, termMonths: text(t.termMonths), autoRenew: t.autoRenew, hasLoyalty: t.hasLoyalty, loyaltyMonths: text(t.loyaltyMonths),
  loyaltyStartsAt: text(t.loyaltyStartsAt), loyaltyEndsAt: text(t.loyaltyEndsAt), loyaltyPenaltyPercent: text(t.loyaltyPenaltyPercent), notes: t.notes,
});
const number = (value: string) => (value.trim() === '' ? null : Number(value.replace(',', '.')));
const day = (value: string) => value || null;
// The loyalty end date is left to the server (start + months − 1 day) unless the administrator typed a different one.
const toPayload = (s: State, endEdited: boolean) => ({
  setupDiscount: number(s.setupDiscount), setupPaymentDate: day(s.setupPaymentDate), firstMonthlyAmount: number(s.firstMonthlyAmount), firstMonthlyDueDate: day(s.firstMonthlyDueDate), dueDay: number(s.dueDay), billingStartsAt: day(s.billingStartsAt),
  paymentMethod: s.paymentMethod || null, contractStartsAt: day(s.contractStartsAt), indeterminateTerm: s.indeterminateTerm, termMonths: s.indeterminateTerm ? null : number(s.termMonths), autoRenew: s.autoRenew, hasLoyalty: s.hasLoyalty,
  loyaltyMonths: s.hasLoyalty ? number(s.loyaltyMonths) : null, loyaltyStartsAt: s.hasLoyalty ? day(s.loyaltyStartsAt) : null, loyaltyEndsAt: s.hasLoyalty && endEdited ? day(s.loyaltyEndsAt) : null,
  loyaltyPenaltyPercent: number(s.loyaltyPenaltyPercent) ?? 30, notes: s.notes.trim() || null,
});

// Negotiated conditions that the license does not hold (discounts, due dates, term, loyalty) + a read-only summary of the license and modules the contract will state.
export function CommercialTermsTab({ tenantId, onChanged }: { tenantId: string; onChanged?: () => void }) {
  const [data, setData] = useState<CommercialTermsResponse | null>(null); const [state, setState] = useState<State | null>(null); const [endEdited, setEndEdited] = useState(false);
  const [message, setMessage] = useState(''); const [ok, setOk] = useState(false); const [busy, setBusy] = useState(false); const [dirty, setDirty] = useState(false);
  const [simDate, setSimDate] = useState(() => new Date().toISOString().slice(0, 10)); const [penalty, setPenalty] = useState<LoyaltyPenalty | null>(null);

  const load = useCallback(async () => {
    try { const result = await api<CommercialTermsResponse>(`/company-registry/${tenantId}/commercial-terms`); setData(result); setState(toState(result.terms)); setEndEdited(false); setDirty(false); }
    catch (cause) { setOk(false); setMessage(errorMessage(cause, 'Erro ao carregar as condições comerciais.')); }
  }, [tenantId]);
  useEffect(() => { void load(); }, [load]);

  if (!data || !state) return message ? <Notice message={message} /> : <PanelSkeleton lines={8} label="Carregando condições comerciais…" />;
  const set = <K extends keyof State>(key: K, value: State[K]) => { setState(current => {
    if (!current) return current;
    const next = { ...current, [key]: value };
    // Keeps the displayed end of the loyalty in step with its start and length until the administrator types a different date.
    if ((key === 'loyaltyStartsAt' || key === 'loyaltyMonths') && !endEdited) next.loyaltyEndsAt = loyaltyEndFor(next.loyaltyStartsAt, Number(next.loyaltyMonths));
    return next;
  }); setDirty(true); setPenalty(null); };
  const c = data.computed;

  async function save(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setMessage('');
    try { const result = await api<CommercialTermsResponse>(`/company-registry/${tenantId}/commercial-terms`, { method: 'PUT', body: JSON.stringify(toPayload(state!, endEdited)) }); setData(result); setState(toState(result.terms)); setEndEdited(false); setDirty(false); setOk(true); setMessage('Condições comerciais salvas.'); onChanged?.(); }
    catch (cause) { setOk(false); setMessage(errorMessage(cause, 'Erro ao salvar as condições comerciais.')); } finally { setBusy(false); }
  }
  async function simulate() {
    try { setPenalty(await api<LoyaltyPenalty>(`/company-registry/${tenantId}/loyalty-penalty?date=${simDate}`)); } catch (cause) { setOk(false); setMessage(errorMessage(cause, 'Erro ao simular a multa.')); }
  }

  return <form onSubmit={save} className="space-y-5">
    {message && <Notice message={message} kind={ok ? 'success' : 'error'} />}
    <section className="rounded-xl border border-brand-300 bg-brand-50/60 p-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-bold text-slate-900">Licença e módulos (vêm de Clientes e assinaturas)</h3><span className="flex gap-3 text-xs font-semibold"><Link className="text-brand-700 underline" href="/licenses">Editar valores e licença</Link><Link className="text-brand-700 underline" href="/modules">Editar módulos</Link></span></div>
      {!data.hasLicense ? <p className="mt-2 text-amber-800">Esta empresa ainda não tem licença cadastrada: defina plano, periodicidade e valores em “Clientes e assinaturas” para poder gerar o contrato.</p> : <>
        <dl className="mt-3 grid gap-x-6 gap-y-2 sm:grid-cols-2 xl:grid-cols-4">
          {([['Plano', c.plan.name], ['Periodicidade', periodLabels[c.period] ?? c.period], ['Mensalidade total', moneyBr(c.recurring.monthly)], ['Implantação (final)', moneyBr(c.setup.final)], ['Valor do plano', moneyBr(c.recurring.planPerPeriod)], ['Módulos adicionais', moneyBr(c.recurring.addonsPerPeriod)], ['Desconto negociado', c.recurring.discountPercent ? `${c.recurring.discountPercent}% (− ${moneyBr(c.recurring.discountAmount)})` : 'Sem desconto'], ['Situação da licença', licenseStatusLabels[c.license.status] ?? c.license.status]] as [string, string][]).map(([label, value]) => <div key={label}><dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{label}</dt><dd className="font-semibold text-slate-900">{value}</dd></div>)}
        </dl>
        <p className="mt-3 flex flex-wrap gap-1.5">{c.modules.filter(item => item.contracted).map(item => <Badge key={item.key} tone={item.blocked ? 'red' : 'green'}>{item.name}</Badge>)}{c.modules.every(item => !item.contracted) && <span className="text-amber-800">Nenhum módulo contratado.</span>}</p></>}
    </section>

    <fieldset className="grid gap-3 md:grid-cols-2 xl:grid-cols-3"><legend className="mb-2 text-sm font-bold text-slate-900">Implantação e cobrança</legend>
      <Field label="Desconto da implantação (R$)" type="number" min="0" step="0.01" value={state.setupDiscount} onChange={event => set('setupDiscount', event.target.value)} />
      <Field label="Data de pagamento da implantação" type="date" value={state.setupPaymentDate} onChange={event => set('setupPaymentDate', event.target.value)} />
      <Select label="Forma de pagamento" value={state.paymentMethod} onChange={event => set('paymentMethod', event.target.value)}><option value="">Selecione…</option>{paymentMethods.map(item => <option key={item}>{item}</option>)}</Select>
      <Field label="Dia de vencimento (1 a 31)" type="number" min="1" max="31" value={state.dueDay} onChange={event => set('dueDay', event.target.value)} />
      <Field label="Início da cobrança" type="date" value={state.billingStartsAt} onChange={event => set('billingStartsAt', event.target.value)} />
      <Field label="Valor da primeira mensalidade (R$, se diferente)" type="number" min="0" step="0.01" value={state.firstMonthlyAmount} onChange={event => set('firstMonthlyAmount', event.target.value)} />
      <Field label="Vencimento da primeira mensalidade" type="date" value={state.firstMonthlyDueDate} onChange={event => set('firstMonthlyDueDate', event.target.value)} />
    </fieldset>

    <fieldset className="grid gap-3 md:grid-cols-2 xl:grid-cols-4"><legend className="mb-2 text-sm font-bold text-slate-900">Vigência</legend>
      <Field label="Início da vigência" type="date" value={state.contractStartsAt} onChange={event => set('contractStartsAt', event.target.value)} />
      <div className="flex items-end"><Check label="Prazo indeterminado" checked={state.indeterminateTerm} onChange={event => set('indeterminateTerm', event.target.checked)} /></div>
      {!state.indeterminateTerm && <Field label="Duração (meses)" type="number" min="1" max="240" value={state.termMonths} onChange={event => set('termMonths', event.target.value)} />}
      {!state.indeterminateTerm && <div className="flex items-end"><Check label="Renovação automática" checked={state.autoRenew} onChange={event => set('autoRenew', event.target.checked)} /></div>}
    </fieldset>

    <fieldset className="space-y-3 rounded-xl border border-slate-200 p-4"><legend className="px-1 text-sm font-bold text-slate-900">Fidelidade</legend>
      <Check label="Possui fidelidade" checked={state.hasLoyalty} onChange={event => set('hasLoyalty', event.target.checked)} />
      {!state.hasLoyalty ? <p className="text-xs text-slate-500">Sem fidelidade, o contrato não traz nenhuma penalidade por quebra de fidelidade.</p> : <>
        <div className="grid gap-3 md:grid-cols-4">
          <Field label="Período (meses)" type="number" min="1" max="120" value={state.loyaltyMonths} onChange={event => set('loyaltyMonths', event.target.value)} />
          <Field label="Início da fidelidade" type="date" value={state.loyaltyStartsAt} onChange={event => set('loyaltyStartsAt', event.target.value)} />
          <Field label="Término (calculado)" type="date" value={state.loyaltyEndsAt} onChange={event => { setEndEdited(true); set('loyaltyEndsAt', event.target.value); }} />
          <Field label="Percentual da multa (%)" type="number" min="0" max="100" step="0.1" value={state.loyaltyPenaltyPercent} onChange={event => set('loyaltyPenaltyPercent', event.target.value)} />
        </div>
        <p className="text-xs text-slate-500">Multa = parcelas restantes × mensalidade contratada × {state.loyaltyPenaltyPercent || 30}%. É proporcional ao saldo da fidelidade e limitada ao que ainda é devido (Código Civil, arts. 412 e 413); a cláusula só vale na medida em que for juridicamente válida.</p>
        <div className="rounded-lg bg-slate-50 p-3">
          <div className="flex flex-wrap items-end gap-3"><Field label="Simular cancelamento com efeito em" type="date" value={simDate} onChange={event => { setSimDate(event.target.value); setPenalty(null); }} />
            <button type="button" className={secondaryButtonClass} disabled={dirty || !data.hasLicense} title={dirty ? 'Salve as condições para simular com os dados atuais' : undefined} onClick={() => void simulate()}>Calcular multa</button></div>
          {penalty && <p className="mt-3 text-sm" aria-live="polite">{penalty.applicable ? <>Parcelas restantes: <strong>{penalty.remainingInstallments}</strong> × mensalidade <strong>{moneyBr(penalty.monthly)}</strong> × <strong>{String(penalty.percent).replace('.', ',')}%</strong> = <strong className="text-base text-red-700">{moneyBr(penalty.amount)}</strong> <span className="text-slate-500">(fidelidade até {dateBr(state.loyaltyEndsAt)})</span></> : <span className="text-slate-700">{penalty.reason}</span>}</p>}
        </div></>}
    </fieldset>

    <label className="block text-sm font-medium text-slate-700">Observações comerciais (internas)<textarea className={textareaClass} rows={3} maxLength={1000} value={state.notes} onChange={event => set('notes', event.target.value)} /></label>

    {data.problems.length > 0 && <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900" role="status"><p className="font-semibold">Para gerar o contrato ainda falta:</p><ul className="ml-4 list-disc">{data.problems.map(item => <li key={item.field}>{item.message}</li>)}</ul></div>}
    <div className="flex justify-end gap-2"><button type="button" className={secondaryButtonClass} disabled={!dirty || busy} onClick={() => void load()}>Descartar</button><button className={buttonClass} disabled={!dirty || busy}>{busy ? 'Salvando…' : 'Salvar condições comerciais'}</button></div>
  </form>;
}
