'use client';

import { useCallback, useEffect, useState } from 'react';
import { api, errorMessage, formatDateTime, formatMoney } from '../../lib/api';
import { useAutoLoad } from '../../lib/use-auto-load';
import { BANK_INSTITUTIONS } from '../../lib/banking';

// RM Bancário · DDA (Débito Direto Autorizado) + Open Finance connections. Everything real: boletos enter through
// the RM Connect bridge webhook or manual registration (dedupe by typeable line), suppliers are matched by
// document, payables are generated into the RM Financeiro with duplicate protection, and settlements only happen
// with an explicit confirmation. Open Finance rows honestly stay AWAITING_DIRECTORY until the establishment's own
// accreditation in the directory exists — the manual OFX/CSV import remains the operational path meanwhile.

type Boleto = {
  id: string; provider: string | null; source: string; beneficiaryName: string | null; beneficiaryDocument: string | null;
  typeableLine: string; ourNumber: string | null; titleId: string | null; originalAmount: string; currentAmount: string | null;
  interestAmount: string; penaltyAmount: string; discountAmount: string; dueAt: string | null; issuedAt: string | null;
  issuerBank: string | null; status: string; statusLabel: string; settled: number; supplierId: string | null;
  supplier?: { id: string; name: string } | null; financialEntryId: string | null; paidAt: string | null; notes: string | null;
};
type Summary = { received: number; pending: number; overdue: number; dueSoon: number; reconciled: number; unidentified: number; duplicates: number; totalPayable: number; totalOverdue: number; totalForecast: number };
type Connection = { id: string; institution: string; status: string; consentId: string | null; expiresAt: string | null; notes: string | null };
type AvailableAccount = { bankConnectionId: string; institution: string; connectionStatus: string; externalAccountId: string; accountLabel: string | null; agency: string | null; accountNumber: string | null; accountType: string | null; holderName: string | null };
type OperationSelection = { operation: string; label: string; selected: { bankConnectionId: string; institution: string; externalAccountId: string; accountLabel: string | null; agency: string | null; accountNumber: string | null } | null };

const STATUS_TONE: Record<string, string> = {
  PENDING: 'bg-slate-500/20 text-slate-200', IDENTIFIED: 'bg-sky-500/20 text-sky-200', LINKED: 'bg-indigo-500/20 text-indigo-200',
  PAID: 'bg-emerald-500/20 text-emerald-200', OVERDUE: 'bg-red-500/20 text-red-200', CANCELLED: 'bg-white/10 text-amber-100/60', DUPLICATE: 'bg-amber-500/20 text-amber-200',
};
const CONNECTION_LABEL: Record<string, string> = {
  AWAITING_DIRECTORY: 'Aguardando credenciamento Open Finance', CONSENT_PENDING: 'Consentimento pendente',
  ACTIVE: 'Conectada', EXPIRED: 'Autorização expirada', REVOKED: 'Revogada',
};

const emptyForm = { typeableLine: '', originalAmount: '', dueAt: '', beneficiaryName: '', beneficiaryDocument: '', issuerBank: '', ourNumber: '' };
const sectionTitle = 'text-sm font-bold uppercase tracking-wider text-amber-400';
const panel = 'rounded-2xl border border-amber-500/15 bg-[#12100c]/90 shadow-lg shadow-black/40';
const inputClass = 'w-full rounded-lg border border-amber-500/20 bg-black/50 px-3 py-2 text-sm text-amber-50 placeholder:text-amber-100/30 focus:border-amber-400 focus:outline-none';
const primaryButton = 'rounded-lg bg-gradient-to-b from-amber-400 to-amber-500 px-4 py-2 text-xs font-black text-black transition-transform hover:scale-[1.03] disabled:opacity-50';
const ghostButton = 'rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs font-bold text-amber-200 hover:bg-amber-500/20';
const FILTER_LABEL: Record<string, string> = { '': 'Todos', PENDING: 'Não identificados', IDENTIFIED: 'Identificados', LINKED: 'Com conta gerada', OVERDUE: 'Vencidos', PAID: 'Pagos', CANCELLED: 'Cancelados' };

export function DdaPanel() {
  const [summary, setSummary] = useState<Summary | null>(null);
  const [boletos, setBoletos] = useState<Boleto[] | null>(null);
  const [filter, setFilter] = useState('');
  const [form, setForm] = useState(emptyForm);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; kind: 'success' | 'error' } | null>(null);
  const [candidates, setCandidates] = useState<{ boletoId: string; sameRoot: { id: string; name: string }[] } | null>(null);

  const load = useCallback(async () => {
    try {
      const [one, two] = await Promise.all([
        api<Summary>('/rm-connect/dda/summary'),
        api<{ items: Boleto[] }>(`/rm-connect/dda/boletos${filter ? `?status=${filter}` : ''}`),
      ]);
      setSummary(one); setBoletos(two.items);
    } catch (error) { setNotice({ text: errorMessage(error, 'Erro ao carregar o DDA'), kind: 'error' }); }
  }, [filter]);
  useAutoLoad(load);

  async function register(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setNotice(null);
    try {
      await api('/rm-connect/dda/boletos', { method: 'POST', body: JSON.stringify({
        typeableLine: form.typeableLine.replace(/\s+/g, ''), originalAmount: Number(form.originalAmount),
        dueAt: form.dueAt ? new Date(`${form.dueAt}T12:00:00`).toISOString() : null,
        beneficiaryName: form.beneficiaryName || null, beneficiaryDocument: form.beneficiaryDocument || null,
        issuerBank: form.issuerBank || null, ourNumber: form.ourNumber || null, source: 'MANUAL',
      }) });
      setForm(emptyForm); setNotice({ text: 'Boleto registrado no DDA. A identificação do fornecedor roda automaticamente por CNPJ/CPF.', kind: 'success' });
      await load();
    } catch (error) { setNotice({ text: errorMessage(error, 'Erro ao registrar o boleto'), kind: 'error' }); }
    finally { setBusy(false); }
  }

  async function identify(id: string) {
    setBusy(true); setNotice(null);
    try {
      const result = await api<{ exact: { id: string; name: string } | null; sameRoot: { id: string; name: string }[] }>(`/rm-connect/dda/boletos/${id}/identify`, { method: 'POST' });
      if (result.exact) {
        await api(`/rm-connect/dda/boletos/${id}/link-supplier`, { method: 'POST', body: JSON.stringify({ supplierId: result.exact.id }) });
        setNotice({ text: `Fornecedor identificado pelo documento: ${result.exact.name}.`, kind: 'success' });
        await load();
      } else if (result.sameRoot.length > 0) setCandidates({ boletoId: id, sameRoot: result.sameRoot });
      else setNotice({ text: 'Nenhum fornecedor com este CNPJ/CPF no cadastro. Vincule um existente ou cadastre com revisão.', kind: 'error' });
    } catch (error) { setNotice({ text: errorMessage(error, 'Erro ao identificar o fornecedor'), kind: 'error' }); }
    finally { setBusy(false); }
  }

  async function action(id: string, action: 'payable' | 'settle' | 'cancel') {
    setBusy(true); setNotice(null);
    try {
      if (action === 'payable') {
        const result = await api<{ entry: { id: string; amount: string } }>(`/rm-connect/dda/boletos/${id}/payable`, { method: 'POST' });
        setNotice({ text: `Conta a pagar gerada no RM Financeiro (${formatMoney(result.entry.amount)}).`, kind: 'success' });
      } else if (action === 'settle') {
        await api(`/rm-connect/dda/boletos/${id}/settle`, { method: 'POST', body: JSON.stringify({}) });
        setNotice({ text: 'Pagamento confirmado: boleto conciliado e conta a pagar baixada.', kind: 'success' });
      } else {
        const reason = window.prompt('Motivo do cancelamento do boleto:');
        if (!reason) { setBusy(false); return; }
        await api(`/rm-connect/dda/boletos/${id}/cancel`, { method: 'POST', body: JSON.stringify({ reason }) });
        setNotice({ text: 'Boleto cancelado.', kind: 'success' });
      }
      await load();
    } catch (error) { setNotice({ text: errorMessage(error, 'Erro na operação do DDA'), kind: 'error' }); }
    finally { setBusy(false); }
  }

  return <section id="dda" aria-label="DDA — Débito Direto Autorizado" className={`${panel} mt-6 p-5`}>
    <h2 className={sectionTitle}>DDA · Débito Direto Autorizado</h2>
    <p className="mt-1 text-[11px] text-amber-100/50">Boletos registrados no CNPJ da empresa: entrada pelo RM Connect Bridge (instituição/provedor credenciado) ou registro manual. Deduplicação por linha digitável; fornecedores identificados por CNPJ/CPF; contas a pagar geradas no RM Financeiro sem duplicar títulos.</p>

    {notice && <div className="mt-3 rounded-xl border p-3 text-xs" role="status"><span className={notice.kind === 'success' ? 'text-emerald-300' : 'text-red-300'}>{notice.text}</span></div>}

    <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-7">
      {summary ? [
        ['Recebidos', String(summary.received)], ['Pendentes', String(summary.pending)], ['Vencidos', String(summary.overdue)],
        ['Vencem em 7d', String(summary.dueSoon)], ['Conciliados', String(summary.reconciled)], ['Não identificados', String(summary.unidentified)],
        ['Total a pagar', formatMoney(summary.totalPayable)],
      ].map(([label, value]) => <div key={label} className="rounded-xl bg-black/40 p-3 ring-1 ring-white/5">
        <p className="text-[9px] font-bold uppercase tracking-wider text-amber-100/40">{label}</p>
        <p className="mt-0.5 text-sm font-black text-white">{value}</p>
      </div>) : <p className="text-xs text-amber-100/50">Carregando indicadores…</p>}
    </div>

    <div className="mt-3 space-y-2">
      {(boletos ?? []).map(boleto => <div key={boleto.id} className="rounded-xl bg-black/40 p-3 ring-1 ring-white/5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="truncate text-xs font-bold text-white">{boleto.beneficiaryName ?? 'Beneficiário não informado'} {boleto.supplier ? <span className="font-normal text-emerald-300">· fornecedor: {boleto.supplier.name}</span> : null}</p>
            <p className="font-mono text-[10px] text-amber-100/40">{boleto.typeableLine}</p>
            <p className="text-[10px] text-amber-100/50">
              Vencimento {boleto.dueAt ? new Date(boleto.dueAt).toLocaleDateString('pt-BR') : '—'} · original {formatMoney(boleto.originalAmount)}
              {Number(boleto.interestAmount) > 0 && ` · juros ${formatMoney(boleto.interestAmount)}`}
              {Number(boleto.penaltyAmount) > 0 && ` · multa ${formatMoney(boleto.penaltyAmount)}`}
              {Number(boleto.discountAmount) > 0 && ` · desconto ${formatMoney(boleto.discountAmount)}`}
              {boleto.issuerBank && ` · ${boleto.issuerBank}`} · entrada {boleto.source === 'BRIDGE' ? 'RM Connect Bridge' : boleto.source.toLowerCase()}
            </p>
          </div>
          <div className="flex shrink-0 flex-col items-end gap-1">
            <span className={`rounded-full px-2 py-0.5 text-[9px] font-black uppercase tracking-wider ${STATUS_TONE[boleto.status] ?? 'bg-white/10'}`}>{boleto.statusLabel}</span>
            <span className="text-sm font-black text-amber-300">{formatMoney(boleto.settled)}</span>
          </div>
        </div>
        <div className="mt-2 flex flex-wrap gap-2">
          {!boleto.supplierId && boleto.status !== 'CANCELLED' && <button className={ghostButton} disabled={busy} onClick={() => void identify(boleto.id)}>Identificar fornecedor</button>}
          {boleto.supplierId && boleto.status !== 'LINKED' && boleto.status !== 'PAID' && boleto.status !== 'CANCELLED' && <button className={ghostButton} disabled={busy} onClick={() => void action(boleto.id, 'payable')}>Gerar conta a pagar</button>}
          {boleto.financialEntryId && boleto.status !== 'PAID' && <button className={ghostButton} disabled={busy} onClick={() => void action(boleto.id, 'settle')}>Confirmar pagamento</button>}
          {boleto.status !== 'PAID' && boleto.status !== 'CANCELLED' && <button className="rounded-lg border border-red-400/30 bg-red-400/10 px-3 py-2 text-xs font-bold text-red-300 hover:bg-red-400/20" disabled={busy} onClick={() => void action(boleto.id, 'cancel')}>Cancelar</button>}
          {boleto.status === 'PAID' && boleto.paidAt && <span className="self-center text-[10px] text-emerald-300">Pago em {formatDateTime(boleto.paidAt)}</span>}
        </div>
        {candidates?.boletoId === boleto.id && <div className="mt-2 rounded-lg bg-black/60 p-2 ring-1 ring-amber-400/20">
          <p className="text-[10px] font-bold text-amber-300">Mesma raiz de CNPJ — confirme antes de vincular:</p>
          <div className="mt-1 flex flex-wrap gap-2">{candidates.sameRoot.map(item => (
            <button key={item.id} className={ghostButton} disabled={busy} onClick={async () => { await api(`/rm-connect/dda/boletos/${boleto.id}/link-supplier`, { method: 'POST', body: JSON.stringify({ supplierId: item.id }) }); setCandidates(null); setNotice({ text: `Fornecedor vinculado: ${item.name}.`, kind: 'success' }); await load(); }}>{item.name}</button>
          ))}</div>
        </div>}
      </div>)}
      {boletos && boletos.length === 0 && <p className="text-xs text-amber-100/50">Nenhum boleto neste filtro.</p>}
    </div>

    <form onSubmit={register} className="mt-5 grid gap-3 rounded-xl bg-black/40 p-4 ring-1 ring-white/5 md:grid-cols-3" aria-label="Registrar boleto no DDA">
      <label className="text-[11px] font-bold text-amber-100/70 md:col-span-2">Linha digitável<input required minLength={36} maxLength={60} value={form.typeableLine} onChange={event => setForm({ ...form, typeableLine: event.target.value })} className={`${inputClass} mt-1`} placeholder="Somente números" /></label>
      <label className="text-[11px] font-bold text-amber-100/70">Valor original (R$)<input required type="number" step="0.01" min="0.01" value={form.originalAmount} onChange={event => setForm({ ...form, originalAmount: event.target.value })} className={`${inputClass} mt-1`} /></label>
      <label className="text-[11px] font-bold text-amber-100/70">Vencimento<input type="date" value={form.dueAt} onChange={event => setForm({ ...form, dueAt: event.target.value })} className={`${inputClass} mt-1`} /></label>
      <label className="text-[11px] font-bold text-amber-100/70">Beneficiário (fornecedor)<input value={form.beneficiaryName} onChange={event => setForm({ ...form, beneficiaryName: event.target.value })} className={`${inputClass} mt-1`} placeholder="Nome conforme o boleto" /></label>
      <label className="text-[11px] font-bold text-amber-100/70">CNPJ/CPF do beneficiário<input value={form.beneficiaryDocument} onChange={event => setForm({ ...form, beneficiaryDocument: event.target.value })} className={`${inputClass} mt-1`} placeholder="Identifica o fornecedor automaticamente" /></label>
      <label className="text-[11px] font-bold text-amber-100/70">Instituição emissora<input value={form.issuerBank} onChange={event => setForm({ ...form, issuerBank: event.target.value })} className={`${inputClass} mt-1`} placeholder="Ex.: Itaú" /></label>
      <label className="text-[11px] font-bold text-amber-100/70">Nosso número<input value={form.ourNumber} onChange={event => setForm({ ...form, ourNumber: event.target.value })} className={`${inputClass} mt-1`} placeholder="Opcional" /></label>
      <div className="md:col-span-3"><button type="submit" disabled={busy} className={primaryButton}>{busy ? 'Registrando…' : 'Registrar boleto no DDA'}</button></div>
    </form>
  </section>;
}

export function OpenFinancePanel() {
  const [items, setItems] = useState<Connection[] | null>(null);
  const [institution, setInstitution] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; kind: 'success' | 'error' } | null>(null);
  const [selection, setSelection] = useState<{ available: AvailableAccount[]; operations: OperationSelection[] } | null>(null);
  const [savingOperation, setSavingOperation] = useState('');

  const load = useCallback(async () => {
    try {
      // Round 15 §4.1: the institution options come from the ONE catalog (apps/web/lib/banking.ts) — the same
      // list the institutions grid and the manual account form use. The API no longer serves a second list.
      const [list, chosen] = await Promise.all([
        api<{ items: Connection[] }>('/rm-connect/bank-connections'),
        api<{ available: AvailableAccount[]; operations: OperationSelection[] }>('/rm-connect/bank-connections/selection'),
      ]);
      setItems(list.items);
      setSelection(chosen);
    } catch (error) { setNotice({ text: errorMessage(error, 'Erro ao carregar as conexões Open Finance'), kind: 'error' }); }
  }, []);
  useAutoLoad(load);

  async function chooseAccount(operation: string, value: string) {
    const [bankConnectionId, externalAccountId] = value.split('::');
    if (!bankConnectionId || !externalAccountId) return;
    setSavingOperation(operation); setNotice(null);
    try {
      await api('/rm-connect/bank-connections/selection', { method: 'PUT', body: JSON.stringify({ operation, bankConnectionId, externalAccountId }) });
      await load();
      setNotice({ text: 'Conta selecionada para a operação. Cada operação usa uma única conta — movimentações de contas diferentes não são misturadas.', kind: 'success' });
    } catch (error) { setNotice({ text: errorMessage(error, 'Erro ao selecionar a conta da operação'), kind: 'error' }); }
    finally { setSavingOperation(''); }
  }

  async function add(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setNotice(null);
    try {
      await api('/rm-connect/bank-connections', { method: 'POST', body: JSON.stringify({ institution }) });
      setInstitution(''); setNotice({ text: 'Fluxo de conexão registrado. O status fica "Aguardando credenciamento Open Finance" até o estabelecimento concluir o credenciamento no diretório.', kind: 'success' });
      await load();
    } catch (error) { setNotice({ text: errorMessage(error, 'Erro ao registrar a conexão'), kind: 'error' }); }
    finally { setBusy(false); }
  }

  async function revoke(id: string) {
    if (!window.confirm('Revogar esta conexão? O consentimento Open Finance será marcado como revogado.')) return;
    setBusy(true);
    try { await api(`/rm-connect/bank-connections/${id}`, { method: 'DELETE' }); await load(); }
    catch (error) { setNotice({ text: errorMessage(error, 'Erro ao revogar'), kind: 'error' }); }
    finally { setBusy(false); }
  }

  return <section id="open-finance" aria-label="Open Finance" className={`${panel} mt-6 p-5`}>
    <h2 className={sectionTitle}>Open Finance · conexões bancárias</h2>
    <p className="mt-1 text-[11px] text-amber-100/50">Fluxo por instituição: seleção → autorização → consentimento do titular → contas → sincronização → renovação/revogação. O credenciamento no diretório Open Finance é do estabelecimento (dependência externa); enquanto não existir, o status fica honesto como &quot;Aguardando credenciamento&quot; e a operação continua pela importação de extrato (OFX/CSV). Nunca solicitamos senha bancária. As instituições listadas são as MESMAS do catálogo único (grade e cadastro de conta) — listá-las aqui não significa conexão ativa.</p>
    {notice && <div className="mt-3 rounded-xl border p-3 text-xs"><span className={notice.kind === 'success' ? 'text-emerald-300' : 'text-red-300'}>{notice.text}</span></div>}
    <div className="mt-3 space-y-2">
      {(items ?? []).map(connection => <div key={connection.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-black/40 p-3 ring-1 ring-white/5">
        <div>
          <p className="text-xs font-bold text-white">{connection.institution}</p>
          <p className="text-[10px] text-amber-100/50">{CONNECTION_LABEL[connection.status] ?? connection.status}{connection.consentId ? ` · consentimento ${connection.consentId.slice(0, 12)}…` : ''}{connection.expiresAt ? ` · válido até ${new Date(connection.expiresAt).toLocaleDateString('pt-BR')}` : ''}</p>
          {connection.notes && <p className="mt-0.5 max-w-xl text-[10px] text-amber-100/40">{connection.notes}</p>}
        </div>
        <button className="rounded-lg border border-red-400/30 bg-red-400/10 px-3 py-2 text-xs font-bold text-red-300 hover:bg-red-400/20" disabled={busy} onClick={() => void revoke(connection.id)}>Revogar</button>
      </div>)}
      {items && items.length === 0 && <p className="text-xs text-amber-100/50">Nenhuma conexão registrada ainda.</p>}
    </div>
    <div className="mt-4 rounded-xl bg-black/40 p-4 ring-1 ring-white/5">
      <h3 className="text-xs font-bold uppercase tracking-wider text-amber-300">Conta por operação</h3>
      <p className="mt-1 text-[11px] text-amber-100/50">Escolha, para cada operação, uma única conta do consentimento ativo (ex.: extrato da conta corrente e extrato Pix de outra conta). Operações sem conta selecionada não sincronizam. A seleção é apagada se o consentimento for revogado ou expirar.</p>
      {selection && selection.available.length === 0 && <p className="mt-2 text-[11px] text-amber-100/50">Nenhuma conta disponível: registre a conexão, aguarde o consentimento ativo com as contas cadastradas para poder selecioná-las.</p>}
      {selection && selection.available.length > 0 && <div className="mt-3 grid gap-2 sm:grid-cols-2">
        {selection.operations.map(item => {
          const value = item.selected ? `${item.selected.bankConnectionId}::${item.selected.externalAccountId}` : '';
          return <label key={item.operation} className="text-[11px] font-bold text-amber-100/70">{item.label}
            <select value={value} disabled={savingOperation === item.operation} onChange={event => void chooseAccount(item.operation, event.target.value)} className={`${inputClass} mt-1`}>
              <option value="">Sem conta selecionada</option>
              {selection.available.map(account => <option key={`${account.bankConnectionId}::${account.externalAccountId}`} value={`${account.bankConnectionId}::${account.externalAccountId}`}>{account.institution} · {account.accountLabel ?? account.externalAccountId}{account.agency ? ` · ag. ${account.agency}` : ''}{account.accountNumber ? ` · cc ${account.accountNumber}` : ''}</option>)}
            </select>
          </label>;
        })}
      </div>}
    </div>
    <form onSubmit={add} className="mt-4 flex flex-wrap items-end gap-3 rounded-xl bg-black/40 p-4 ring-1 ring-white/5">
      <label className="min-w-56 flex-1 text-[11px] font-bold text-amber-100/70">Instituição (catálogo único)<select required value={institution} onChange={event => setInstitution(event.target.value)} className={`${inputClass} mt-1`}><option value="">Selecione</option>{BANK_INSTITUTIONS.map(institutionItem => <option key={institutionItem.slug} value={institutionItem.label}>{institutionItem.label}</option>)}</select></label>
      <button type="submit" disabled={busy || !institution} className={primaryButton}>{busy ? 'Registrando…' : 'Iniciar fluxo de conexão'}</button>
    </form>
  </section>;
}
