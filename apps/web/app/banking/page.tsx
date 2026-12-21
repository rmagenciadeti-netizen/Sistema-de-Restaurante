'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, errorMessage, formatMoney, ListResponse } from '../../lib/api';
import { useAutoLoad } from '../../lib/use-auto-load';
import { AppShell } from '../../components/app-shell';
import { accountBalance, bankInstitution, BANK_INSTITUTIONS, connectionState, matchBankInstitution } from '../../lib/banking';
import { DdaPanel, OpenFinancePanel } from '../../components/banking/dda-panel';

// RM Conexão Bancária — own identity (dark + gold, per the approved reference). Everything on this screen is real:
// accounts are bookkeeping rows (BankAccount), balances are computed from PAID movements, and the reconciliation
// reuses the existing OFX/CSV import. No bank is shown as connected/syncing: automatic connections depend on an
// external accreditation (Open Finance directory) that no institution has yet.

type Account = { id: string; name: string; bank: string; agency: string | null; accountNumber: string | null; initialBalance: number; initialBalanceAt: string | null; active: boolean; income: number; expense: number; balance: number; entries: number; unreconciled: number };
type Entry = { id: string; description: string; type: 'INCOME' | 'EXPENSE'; status: 'OPEN' | 'PAID'; amount: string; paidAmount: string; settledAt: string | null; reconciledAt: string | null; dueAt: string | null };

const gold = 'text-amber-400';
const panel = 'rounded-2xl border border-amber-500/15 bg-[#12100c]/90 shadow-lg shadow-black/40';
const sectionTitle = 'text-sm font-bold uppercase tracking-wider text-amber-400';
const inputClass = 'w-full rounded-lg border border-amber-500/20 bg-black/50 px-3 py-2 text-sm text-amber-50 placeholder:text-amber-100/30 focus:border-amber-400 focus:outline-none';
const primaryButton = 'rounded-lg bg-gradient-to-b from-amber-400 to-amber-500 px-4 py-2 text-xs font-black text-black transition-transform hover:scale-[1.03] disabled:opacity-50';
const ghostButton = 'rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs font-bold text-amber-200 hover:bg-amber-500/20';

function BrandTile({ label, accent, logo, size = 'md' }: { label: string; accent: string | null; logo: string | null; size?: 'sm' | 'md' | 'lg' }) {
  const box = size === 'lg' ? 'h-14 w-14' : 'h-9 w-9';
  return <span className={`inline-flex shrink-0 items-center justify-center overflow-hidden rounded-xl bg-white ring-1 ring-black/20 ${box}`} aria-label={label}>
    {logo ? <img src={logo} alt={label} className="h-[58%] w-[76%] object-contain" />
      : <span className="max-w-full truncate px-1.5 text-center text-[10px] font-black uppercase leading-tight tracking-tight" style={{ color: accent ?? '#334155' }}>{label}</span>}
  </span>;
}

function Tag({ tone, label }: { tone: 'green' | 'slate' | 'amber'; label: string }) {
  const tones = { green: 'bg-emerald-500/20 text-emerald-300 ring-emerald-400/30', slate: 'bg-white/5 text-amber-100/70 ring-white/10', amber: 'bg-amber-400/20 text-amber-200 ring-amber-400/30' } as const;
  return <span className={`rounded-full px-2 py-0.5 text-[9px] font-black uppercase tracking-wider ring-1 ${tones[tone]}`}>{label}</span>;
}

const scrollTo = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });

export default function BankingPage() {
  const [accounts, setAccounts] = useState<Account[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [notice, setNotice] = useState<{ text: string; kind: 'success' | 'error' } | null>(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ name: '', bank: 'Itaú', agency: '', accountNumber: '', initialBalance: '0', initialBalanceAt: '' });
  const ok = (text: string) => setNotice({ text, kind: 'success' });
  const fail = (error: unknown, fallback: string) => setNotice({ text: errorMessage(error, fallback), kind: 'error' });

  const load = useCallback(async () => {
    try {
      const list = await api<ListResponse<Account>>('/financial/bank-accounts/balances');
      setAccounts(list.items);
      setSelected(current => (current && list.items.some(account => account.id === current) ? current : list.items[0]?.id ?? null));
    } catch (error) { fail(error, 'Erro ao carregar as contas bancárias'); }
  }, []);
  useAutoLoad(load);

  useEffect(() => {
    if (!selected) { setEntries(null); return; }
    let stale = false;
    api<ListResponse<Entry>>(`/financial/entries?bankAccountId=${selected}&pageSize=15`)
      .then(list => { if (!stale) setEntries(list.items); })
      .catch(error => { if (!stale) fail(error, 'Erro ao carregar as movimentações'); });
    return () => { stale = true; };
  }, [selected, accounts]);

  const totals = useMemo(() => (accounts ?? []).reduce(({ income, expense, balance }, account) => ({ income: income + account.income, expense: expense + account.expense, balance: balance + account.balance }), { income: 0, expense: 0, balance: 0 }), [accounts]);

  const create = async (event: React.FormEvent) => {
    event.preventDefault(); setBusy(true); setNotice(null);
    try {
      await api('/financial/bank-accounts', { method: 'POST', body: JSON.stringify({ ...form, initialBalance: Number(form.initialBalance || 0), initialBalanceAt: form.initialBalanceAt ? new Date(form.initialBalanceAt).toISOString() : undefined }) });
      setForm({ name: '', bank: 'Itaú', agency: '', accountNumber: '', initialBalance: '0', initialBalanceAt: '' });
      ok('Conta cadastrada. Ela entra nos saldos reais a partir dos lançamentos vinculados.');
      await load();
    } catch (error) { fail(error, 'Erro ao cadastrar a conta'); } finally { setBusy(false); }
  };
  const toggle = async (account: Account) => {
    try { await api(`/financial/bank-accounts/${account.id}`, { method: 'PATCH', body: JSON.stringify({ active: !account.active }) }); ok(`Conta ${account.active ? 'desativada' : 'reativada'}.`); await load(); }
    catch (error) { fail(error, 'Erro ao atualizar a conta'); }
  };
  const remove = async (account: Account) => {
    if (!window.confirm(`Excluir a conta "${account.name}"? Só é possível quando não há lançamentos vinculados.`)) return;
    try { await api(`/financial/bank-accounts/${account.id}`, { method: 'DELETE' }); ok('Conta excluída.'); await load(); }
    catch (error) { fail(error, 'Erro ao excluir a conta'); }
  };
  const slugOf = (account: Account) => matchBankInstitution(account.bank);
  const institutionOf = (account: Account) => bankInstitution(slugOf(account) ?? '');
  const formatDate = (value: string | null) => {
    if (!value) return '—';
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? '—' : date.toLocaleDateString('pt-BR');
  };

  return <AppShell title="RM Conexão Bancária">
    <div className="min-h-screen bg-[#0b0a08] p-4 text-amber-50 lg:p-8" style={{ backgroundImage: 'radial-gradient(ellipse at top, rgba(217,164,65,0.10), transparent 55%)' }}>
      <header className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-b from-amber-300 to-amber-600 text-2xl shadow-lg shadow-amber-500/20" aria-hidden="true">🏛️</div>
          <div>
            <h1 className="text-2xl font-black tracking-tight text-white lg:text-3xl">RM <span className={gold}>Conexão Bancária</span></h1>
            <p className="text-sm text-amber-100/60">Conecte seu restaurante aos bancos e gerencie suas movimentações.</p>
          </div>
        </div>
        <span className="rounded-xl border border-emerald-400/30 bg-emerald-400/10 px-3 py-2 text-center text-[10px] font-bold uppercase tracking-wider text-emerald-300">
          <span className="mr-1 inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" aria-hidden="true"></span>
          Sistema online · {new Date().toLocaleString('pt-BR')}
        </span>
      </header>

      {notice && <div className={`mb-4 rounded-xl border p-3 text-sm ${notice.kind === 'success' ? 'border-emerald-400/30 bg-emerald-400/10 text-emerald-200' : 'border-red-400/30 bg-red-400/10 text-red-200'}`} role="status">{notice.text}</div>}

      <section aria-label="Instituições financeiras" className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-7">
        {BANK_INSTITUTIONS.map(institution => {
          const own = accounts?.filter(account => slugOf(account) === institution.slug) ?? [];
          const state = connectionState(own.length > 0);
          return <div key={institution.slug} className="flex flex-col gap-2 rounded-2xl border border-amber-500/15 bg-[#12100c]/90 p-3 shadow-lg shadow-black/30">
            <div className="flex items-start justify-between gap-2">
              <BrandTile label={institution.label} accent={institution.accent} logo={institution.logo} />
              <Tag tone={state.tone} label={state.label} />
            </div>
            <p className="text-xs font-bold text-white">{institution.label}</p>
            <p className="text-[10px] leading-snug text-amber-100/50">{own.length > 0 ? `${own.length} conta(s) · saldo ${formatMoney(own.reduce((sum, account) => sum + account.balance, 0))}` : 'Aguardando credenciamento'}</p>
          </div>;
        })}
        <button onClick={() => scrollTo('nova-conta')} className="flex min-h-[92px] flex-col items-center justify-center gap-1 rounded-2xl border border-dashed border-amber-500/40 bg-amber-500/5 text-amber-300 transition-colors hover:bg-amber-500/10" aria-label="Adicionar banco">
          <span className="text-2xl" aria-hidden="true">＋</span>
          <span className="text-xs font-bold">Adicionar Banco</span>
        </button>
      </section>

      <section id="extrato" aria-label="Extrato bancário" className={`${panel} p-5 xl:col-span-2`}>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className={sectionTitle}>Extrato bancário · movimentações registradas</h2>
          <select value={selected ?? ''} onChange={event => setSelected(event.target.value)} className={`${inputClass} max-w-56 text-xs`} aria-label="Conta">
            {(accounts ?? []).map(account => <option key={account.id} value={account.id}>{account.name} · {account.bank}</option>)}
          </select>
        </div>
        <p className="mb-3 text-[11px] text-amber-100/50">Movimentações reais lançadas no RM e vinculadas à conta. O extrato oficial do banco chega por importação (OFX/CSV) até a conexão automática ser credenciada.</p>
        {entries === null ? <p className="text-xs text-amber-100/50">Carregando…</p> : entries.length === 0 ? <p className="text-xs text-amber-100/50">Nenhuma movimentação vinculada a esta conta ainda.</p> : <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] text-left text-xs">
            <thead className="text-[10px] uppercase tracking-wider text-amber-100/40"><tr><th className="pb-2 pr-3">Data</th><th className="pb-2 pr-3">Descrição</th><th className="pb-2 pr-3 text-right">Valor</th><th className="pb-2">Status</th></tr></thead>
            <tbody className="divide-y divide-white/5">
              {entries.map(entry => {
                const income = entry.type === 'INCOME';
                return <tr key={entry.id}>
                  <td className="py-2 pr-3 text-amber-100/70">{formatDate(entry.settledAt ?? entry.dueAt)}</td>
                  <td className="py-2 pr-3 text-white">{entry.description}</td>
                  <td className={`py-2 pr-3 text-right font-bold ${income ? 'text-emerald-300' : 'text-red-300'}`}>{income ? '+' : '−'} {formatMoney(Number(income ? entry.paidAmount || entry.amount : entry.amount))}</td>
                  <td className="py-2">{entry.reconciledAt ? <Tag tone="green" label="Conciliado" /> : <Tag tone={entry.status === 'PAID' ? 'amber' : 'slate'} label={entry.status === 'PAID' ? 'Pago' : 'Em aberto'} />}</td>
                </tr>;
              })}
            </tbody>
          </table>
        </div>}
      </section>

      <section id="movimentacoes" aria-label="Movimentações" className={`${panel} flex flex-col p-5`}>
        <div className="mb-4 flex items-center justify-between">
          <h2 className={sectionTitle}>Movimentações</h2>
          <Tag tone="green" label="Dados reais" />
        </div>
        <dl className="grid gap-3">
          <div className="rounded-xl bg-black/40 p-3 ring-1 ring-white/5"><dt className="text-[10px] font-bold uppercase tracking-wider text-amber-100/50">Total recebido (pago)</dt><dd className="text-xl font-black text-emerald-300">{formatMoney(totals.income)}</dd></div>
          <div className="rounded-xl bg-black/40 p-3 ring-1 ring-white/5"><dt className="text-[10px] font-bold uppercase tracking-wider text-amber-100/50">Total pago</dt><dd className="text-xl font-black text-red-300">{formatMoney(totals.expense)}</dd></div>
          <div className="rounded-xl bg-amber-500/10 p-3 ring-1 ring-amber-400/30"><dt className="text-[10px] font-bold uppercase tracking-wider text-amber-200/80">Saldo consolidado</dt><dd className="text-2xl font-black text-amber-300">{formatMoney(totals.balance)}</dd></div>
        </dl>
        <p className="mt-3 text-[10px] text-amber-100/40">Saldo = saldo inicial + recebimentos pagos − pagamentos efetuados, por conta. Nada é projetado.</p>
        <button className={`${primaryButton} mt-auto w-full`} onClick={() => scrollTo('extrato')}>Ver Detalhes →</button>
      </section>

      <section id="conciliacao" aria-label="Conciliação bancária" className={`${panel} p-5`}>
        <h2 className={sectionTitle}>Conciliação Bancária</h2>
        <p className="mt-2 text-[11px] leading-snug text-amber-100/60">Correspondência entre o extrato importado (OFX/CSV) e os lançamentos pagos. Manual e auditada; confirmar apenas marca o lançamento como conciliado.</p>
        <p className="mt-2 rounded-lg bg-black/40 p-2 text-[10px] text-amber-100/50">Sincronização automática: <span className="font-bold text-amber-200">aguardando credenciamento</span> (Open Finance — Diretório + contrato com a instituição).</p>
        <a href="/bank-reconciliation" className={`${primaryButton} mt-4 inline-block text-center`}>Iniciar Conciliação →</a>
      </section>

      <section id="acoes" aria-label="Ações rápidas" className={`${panel} p-5`}>
        <h2 className={sectionTitle}>Ações Rápidas</h2>
        <div className="mt-3 grid grid-cols-2 gap-2">
          <a href="/bank-reconciliation" className="rounded-xl border border-amber-500/25 bg-black/40 p-3 text-center text-[11px] font-bold text-amber-100 hover:bg-amber-500/10">📄 Conciliar Extrato</a>
          <button onClick={() => scrollTo('contas')} className="rounded-xl border border-amber-500/25 bg-black/40 p-3 text-center text-[11px] font-bold text-amber-100 hover:bg-amber-500/10">📊 Saldo das Contas</button>
          <button onClick={() => scrollTo('nova-conta')} className="rounded-xl border border-amber-500/25 bg-black/40 p-3 text-center text-[11px] font-bold text-amber-100 hover:bg-amber-500/10">⚙️ Configurar Bancos</button>
          <a href="/audit" className="rounded-xl border border-amber-500/25 bg-black/40 p-3 text-center text-[11px] font-bold text-amber-100 hover:bg-amber-500/10">📋 Ver Log</a>
        </div>
      </section>

      <section id="conexoes" aria-label="Status das conexões" className={`${panel} p-5`}>
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className={sectionTitle}>Status das Conexões</h2>
          <button onClick={() => scrollTo('contas')} className="rounded-lg bg-amber-500/15 px-2 py-1 text-[10px] font-bold text-amber-200">Gerenciar →</button>
        </div>
        <ul className="grid gap-1.5">
          {(accounts ?? []).slice(0, 6).map(account => {
            const institution = institutionOf(account);
            return <li key={account.id} className="flex items-center justify-between gap-2 rounded-lg bg-black/30 px-2 py-1.5">
              <span className="flex min-w-0 items-center gap-2">{institution ? <BrandTile label={institution.label} accent={institution.accent} logo={institution.logo} /> : null}<span className="min-w-0"><span className="block truncate text-[11px] font-bold text-white">{account.name}</span><span className="block text-[9px] text-amber-100/50">{account.bank}</span></span></span>
              <span className="flex shrink-0 items-center gap-1.5"><Tag tone="green" label={account.active ? 'Cadastrada' : 'Inativa'} />{account.unreconciled > 0 && <span className="text-[9px] text-amber-300/80">{account.unreconciled} p/ conciliar</span>}</span>
            </li>;
          })}
          {(accounts ?? []).length === 0 && <li className="text-[11px] text-amber-100/50">Nenhuma conta cadastrada ainda.</li>}
        </ul>
        <p className="mt-2 text-[10px] text-amber-100/40">Cadastrada = conta real no RM (contábil + conciliação por importação). &quot;Conectado&quot; só existirá após o credenciamento Open Finance de cada instituição.</p>
      </section>

      <section id="contas" aria-label="Contas cadastradas" className={`${panel} mt-6 p-5`}>
      <h2 className={sectionTitle}>Saldo das contas · gerenciamento</h2>
      <div className="mt-3 grid gap-2">
        {(accounts ?? []).map(account => <div key={account.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-black/40 p-3 ring-1 ring-white/5">
          <div className="min-w-0">
            <p className="truncate text-xs font-bold text-white">{account.name} <span className="font-normal text-amber-100/50">· {account.bank}{account.agency ? ` · ag. ${account.agency}` : ''}{account.accountNumber ? ` · ${account.accountNumber}` : ''}</span></p>
            <p className="text-[10px] text-amber-100/50">{account.entries} movimentação(ões) · recebido {formatMoney(account.income)} · pago {formatMoney(account.expense)}{account.unreconciled > 0 ? ` · ${account.unreconciled} p/ conciliar` : ''}</p>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-sm font-black text-amber-300">{formatMoney(account.balance)}</span>
            <button className={ghostButton} onClick={() => void toggle(account)}>{account.active ? 'Desativar' : 'Ativar'}</button>
            <button className="rounded-lg border border-red-400/30 bg-red-400/10 px-3 py-2 text-xs font-bold text-red-300 hover:bg-red-400/20" onClick={() => void remove(account)}>Excluir</button>
          </div>
        </div>)}
        {(accounts ?? []).length === 0 && <p className="text-xs text-amber-100/50">Nenhuma conta cadastrada. Cadastre a primeira abaixo.</p>}
      </div>

      <form id="nova-conta" onSubmit={create} className="mt-5 grid gap-3 rounded-xl bg-black/40 p-4 ring-1 ring-white/5 md:grid-cols-3" aria-label="Nova conta bancária">
        <label className="text-[11px] font-bold text-amber-100/70">Nome da conta<input required minLength={2} maxLength={60} value={form.name} onChange={event => setForm({ ...form, name: event.target.value })} className={`${inputClass} mt-1`} placeholder="Ex.: Conta matriz" /></label>
        <label className="text-[11px] font-bold text-amber-100/70">Instituição<select value={form.bank} onChange={event => setForm({ ...form, bank: event.target.value })} className={`${inputClass} mt-1`}>{BANK_INSTITUTIONS.map(institution => <option key={institution.slug} value={institution.label}>{institution.label}</option>)}<option value="Outro">Outro</option></select></label>
        <label className="text-[11px] font-bold text-amber-100/70">Saldo inicial (R$)<input required type="number" step="0.01" value={form.initialBalance} onChange={event => setForm({ ...form, initialBalance: event.target.value })} className={`${inputClass} mt-1`} placeholder="0,00" /></label>
        <label className="text-[11px] font-bold text-amber-100/70">Agência<input value={form.agency} onChange={event => setForm({ ...form, agency: event.target.value })} className={`${inputClass} mt-1`} placeholder="Opcional" maxLength={20} /></label>
        <label className="text-[11px] font-bold text-amber-100/70">Número da conta<input value={form.accountNumber} onChange={event => setForm({ ...form, accountNumber: event.target.value })} className={`${inputClass} mt-1`} placeholder="Opcional" maxLength={30} /></label>
        <label className="text-[11px] font-bold text-amber-100/70">Data do saldo inicial<input type="date" value={form.initialBalanceAt} onChange={event => setForm({ ...form, initialBalanceAt: event.target.value })} className={`${inputClass} mt-1`} /></label>
        <div className="md:col-span-3"><button type="submit" disabled={busy} className={primaryButton}>{busy ? 'Salvando…' : 'Cadastrar conta'}</button></div>
      </form>
    </section>

    <DdaPanel />
    <OpenFinancePanel />
    </div>
  </AppShell>;
}