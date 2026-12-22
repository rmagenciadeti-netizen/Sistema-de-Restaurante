'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { api, errorMessage, formatMoney, ListResponse } from '../../lib/api';
import { useAutoLoad } from '../../lib/use-auto-load';
import { AppShell } from '../../components/app-shell';
import { accountBalance, bankInstitution, BANK_INSTITUTIONS, connectionState, matchBankInstitution } from '../../lib/banking';
import { DdaPanel, OpenFinancePanel } from '../../components/banking/dda-panel';

// RM Conexão Bancária — the owner's financial command screen (master scope §4): the header carries the consolidated
// balance, connected institutions and the pending-work counters; the dashboard answers the selected period with
// REAL movements (income/expense/net, cash-flow series, open payables/receivables, DDA boletos, reconciliation
// counters and the 30-day forecast of booked entries). The operational menu keeps the existing flows: statement
// import (OFX/CSV), balances, reconciliation and the audit log. No bank is shown as connected — Open Finance
// depends on the establishment's own directory accreditation, and the screen says so.

type Account = { id: string; name: string; bank: string; agency: string | null; accountNumber: string | null; initialBalance: number; initialBalanceAt: string | null; active: boolean; income: number; expense: number; balance: number; entries: number; unreconciled: number };
type Entry = { id: string; description: string; type: 'INCOME' | 'EXPENSE'; status: 'OPEN' | 'PAID'; amount: string; paidAmount: string; settledAt: string | null; reconciledAt: string | null; dueAt: string | null };
type Overview = {
  generatedAt: string;
  window: { days: number };
  banking: { accounts: { id: string; name: string; bank: string | null; active: boolean; balance: number }[]; consolidated: number };
  period: { income: number; expense: number; net: number; movements: number | null };
  payables: { open: number; count: number; overdue: number; overdueCount: number; dueSoon: number; dueSoonCount: number };
  receivables: { open: number; count: number; overdue: number; overdueCount: number };
  dda: { pending: number; linked: number; overdue: number; paid: number; pendingTotal: number; overdueTotal: number } | null;
  reconciliation: { unreconciled: number | null; matches30d: number | null };
  forecast: { receivable: number; payable: number; net: number } | null;
  lastUpdatedAt: string | null;
  cashflow: { day: string; income: number; expense: number }[];
  degraded: { section: string; message: string }[];
};
// Histórico de conciliações (§4.6): exatamente o que a auditoria registrou — quem confirmou, quando e quantos
// lançamentos foram conciliados em cada confirmação. Nada é reconstruído por inferência.
type ReconHistory = {
  items: { id: string; createdAt: string; actorName: string | null; count: number | null }[];
  total: number;
  lastReconciledAt: string | null;
  unreconciled: number;
};

const gold = 'text-amber-400';
const panel = 'rounded-2xl border border-amber-500/15 bg-[#12100c]/90 shadow-lg shadow-black/40';
const sectionTitle = 'text-sm font-bold uppercase tracking-wider text-amber-400';
const inputClass = 'w-full rounded-lg border border-amber-500/20 bg-black/50 px-3 py-2 text-sm text-amber-50 placeholder:text-amber-100/30 focus:border-amber-400 focus:outline-none';
const primaryButton = 'rounded-lg bg-gradient-to-b from-amber-400 to-amber-500 px-4 py-2 text-xs font-black text-black transition-transform hover:scale-[1.03] disabled:opacity-50';
const ghostButton = 'rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs font-bold text-amber-200 hover:bg-amber-500/20';

const PERIODS = [
  { key: 'today', label: 'Hoje', days: 1 },
  { key: '7d', label: '7 dias', days: 7 },
  { key: '15d', label: '15 dias', days: 15 },
  { key: '30d', label: '30 dias', days: 30 },
  { key: 'quarter', label: 'Trimestre', days: 90 },
] as const;
type PeriodKey = (typeof PERIODS)[number]['key'];

function BrandTile({ label, accent, logo, size = 'md' }: { label: string; accent: string | null; logo: string | null; size?: 'sm' | 'md' | 'lg' }) {
  const box = size === 'lg' ? 'h-14 w-14' : 'h-9 w-9';
  return <span className={`inline-flex shrink-0 items-center justify-center overflow-hidden rounded-xl bg-white ring-1 ring-black/20 ${box}`} aria-label={label}>
    {logo ? <img src={logo} alt={label} className="h-[58%] w-[76%] object-contain" />
      : <span className="max-w-full truncate px-1.5 text-center text-[10px] font-black uppercase leading-tight tracking-tight" style={{ color: accent ?? '#334155' }}>{label}</span>}
  </span>;
}

function Tag({ tone, label }: { tone: 'green' | 'slate' | 'amber' | 'red'; label: string }) {
  const tones = { green: 'bg-emerald-500/20 text-emerald-300 ring-emerald-400/30', slate: 'bg-white/5 text-amber-100/70 ring-white/10', amber: 'bg-amber-400/20 text-amber-200 ring-amber-400/30', red: 'bg-red-500/20 text-red-300 ring-red-400/30' } as const;
  return <span className={`rounded-full px-2 py-0.5 text-[9px] font-black uppercase tracking-wider ring-1 ${tones[tone]}`}>{label}</span>;
}

const scrollTo = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });

// Cash-flow chart of the dashboard: golden bars for income, red for expense, per-day grid and a hover tooltip.
// Pure SVG — the same approach the RM Central de Comando already uses. `degraded` says the source failed.
function CashflowChart({ points, degraded = false }: { points: { day: string; income: number; expense: number }[] | null; degraded?: boolean }) {
  const [hover, setHover] = useState<number | null>(null);
  if (degraded) return <p className="p-6 text-center text-xs font-bold text-amber-300">⚠️ Fonte de movimentações indisponível neste momento — os demais blocos continuam com dados reais.</p>;
  if (!points || points.length === 0) return <p className="p-6 text-center text-xs text-amber-100/40">Sem movimentações pagas no período.</p>;
  const width = 640; const height = 190; const padX = 30; const padY = 22;
  const max = Math.max(...points.map(point => Math.max(point.income, point.expense)), 1);
  const stepX = points.length > 1 ? (width - padX * 2) / (points.length - 1) : width - padX * 2;
  const xOf = (index: number) => padX + index * stepX;
  const barH = (value: number) => (value / max) * (height - padY * 2);
  const label = (day: string) => day.slice(8, 10) + '/' + day.slice(5, 7);
  const active = hover ?? Math.floor(points.length / 2);
  return <div className="relative">
    <svg viewBox={`0 0 ${width} ${height}`} className="h-48 w-full" role="img" aria-label="Fluxo de caixa do período" onMouseLeave={() => setHover(null)}>
      {[0, max / 2, max].map(value => <g key={value}>
        <line x1={padX} x2={width - padX} y1={height - padY - barH(value)} y2={height - padY - barH(value)} stroke="rgba(255,255,255,0.07)" strokeDasharray="3 5" />
        <text x={padX - 6} y={height - padY - barH(value) + 3} textAnchor="end" fontSize="9" fill="rgba(255,255,255,0.35)">{value >= 1000 ? `R$ ${Math.round(value / 1000)}k` : `R$ ${Math.round(value)}`}</text>
      </g>)}
      {points.map((point, index) => {
        const half = Math.max(stepX * 0.32, 2.5);
        const zero = height - padY;
        // Dates stay readable on ANY period: on long ranges the labels thin out instead of disappearing.
        const labelStep = Math.max(1, Math.ceil(points.length / 10));
        const showLabel = points.length <= 16 || index % labelStep === 0 || index === points.length - 1;
        return <g key={point.day}>
          <rect x={xOf(index) - half} y={zero - barH(point.income)} width={half} height={barH(point.income)} fill="#f5b942" rx="1.5" opacity={hover === null || hover === index ? 0.95 : 0.35} />
          <rect x={xOf(index)} y={zero - barH(point.expense)} width={half} height={barH(point.expense)} fill="#f87171" rx="1.5" opacity={hover === null || hover === index ? 0.8 : 0.25} />
          {showLabel && <text x={xOf(index)} y={height - 6} textAnchor="middle" fontSize="8" fill="rgba(255,255,255,0.4)">{label(point.day)}</text>}
          <rect x={xOf(index) - stepX / 2} y={0} width={Math.max(stepX, 10)} height={height} fill="transparent" onMouseEnter={() => setHover(index)} />
        </g>;
      })}
    </svg>
    <span className="absolute top-1 rounded-full border border-amber-400/40 bg-black/80 px-2 py-0.5 text-[10px] font-black text-amber-300" style={{ left: `${(xOf(active) / width) * 100}%`, transform: 'translateX(-50%)' }}>
      {label(points[active]?.day ?? '')} · +{formatMoney(points[active]?.income ?? 0)} / −{formatMoney(points[active]?.expense ?? 0)}
    </span>
  </div>;
}

export default function BankingPage() {
  const [accounts, setAccounts] = useState<Account[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [history, setHistory] = useState<ReconHistory | null>(null);
  const [period, setPeriod] = useState<PeriodKey>('30d');
  const [tab, setTab] = useState<'dashboard' | 'extrato' | 'conciliacao' | 'automacoes'>('dashboard');
  const [notice, setNotice] = useState<{ text: string; kind: 'success' | 'error' } | null>(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ name: '', bank: 'Itaú', agency: '', accountNumber: '', initialBalance: '0', initialBalanceAt: '' });
  const [aiBusy, setAiBusy] = useState(false);
  const [aiText, setAiText] = useState<string | null>(null);
  const [aiGenerative, setAiGenerative] = useState(false);
  const ok = (text: string) => setNotice({ text, kind: 'success' });
  const fail = (error: unknown, fallback: string) => setNotice({ text: errorMessage(error, fallback), kind: 'error' });
  const days = PERIODS.find(item => item.key === period)?.days ?? 30;

  const load = useCallback(async () => {
    // One settled round: the dashboard, the accounts and the reconciliation history never blank each other on a hiccup.
    const [overviewResult, accountsResult, historyResult] = await Promise.allSettled([
      api<Overview>(`/financial/overview?days=${days}`),
      api<ListResponse<Account>>('/financial/bank-accounts/balances'),
      api<ReconHistory>('/financial/reconciliation/history'),
    ]);
    if (overviewResult.status === 'fulfilled') setOverview(overviewResult.value); else setOverview(null);
    if (accountsResult.status === 'fulfilled') {
      setAccounts(accountsResult.value.items);
      setSelected(current => (current && accountsResult.value.items.some(account => account.id === current) ? current : accountsResult.value.items[0]?.id ?? null));
    } else if (!accounts) setAccounts([]);
    setHistory(historyResult.status === 'fulfilled' ? historyResult.value : null);
  }, [days]);
  useAutoLoad(load);

  useEffect(() => {
    if (!selected) { setEntries(null); return; }
    let stale = false;
    api<ListResponse<Entry>>(`/financial/entries?bankAccountId=${selected}&pageSize=15`)
      .then(list => { if (!stale) setEntries(list.items); })
      .catch(() => { if (!stale) setEntries([]); });
    return () => { stale = true; };
  }, [selected, accounts]);

  // RM Intelligence (the EXISTING ai pipeline — no new API): the deterministic specialist answer carries the real
  // figures it can see; the generative model is optional and only sent when the user asks for it (the backend
  // still enforces the tenant's own external-consent setting before any model call).
  const askIntelligence = async () => {
    setAiBusy(true); setAiText(null);
    try {
      const question = overview && (overview.reconciliation.unreconciled ?? 0) > 0
        ? `Conciliação bancária: ${overview.reconciliation.unreconciled} lançamento(s) pago(s) sem conciliação e ${overview.payables.overdueCount} conta(s) a pagar vencida(s). Explique as divergências mais prováveis e o que conferir primeiro.`
        : 'Conciliação bancária e contas a pagar: resuma a situação atual do caixa, o que está conciliado, o que falta conciliar e os próximos vencimentos.';
      const result = await api<{ answer: string; ai?: { text: string } | null }>('/ai/ask', { method: 'POST', body: JSON.stringify({ question, domain: 'finance', useAi: aiGenerative }) });
      setAiText([result.answer, result.ai?.text].filter(Boolean).join('\n'));
    } catch (error) { setAiText(errorMessage(error, 'A RM Intelligence não conseguiu responder agora.')); }
    finally { setAiBusy(false); }
  };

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
  const totals = overview?.banking ?? { accounts: [], consolidated: 0 };
  const degraded = overview?.degraded ?? [];
  // §4.2: "Adicionar banco" SEMPRE abre o cadastro de conta (nunca o DDA, nunca o Open Finance): rola até o
  // formulário, pré-seleciona a instituição quando vem de um tile da grade e foca o primeiro campo.
  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const openNewAccount = (preselectLabel?: string) => {
    if (preselectLabel) setForm(current => ({ ...current, bank: preselectLabel }));
    scrollTo('nova-conta');
    window.setTimeout(() => nameInputRef.current?.focus(), 140);
  };
  const openAccounts = () => scrollTo('contas');

  return <AppShell title="RM Conexão Bancária">
    <div className="min-h-screen bg-[#0b0a08] p-4 text-amber-50 lg:p-8" style={{ backgroundImage: 'radial-gradient(ellipse at top, rgba(217,164,65,0.10), transparent 55%)' }}>
      <header className="mb-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-b from-amber-300 to-amber-600 text-2xl shadow-lg shadow-amber-500/20" aria-hidden="true">🏛️</div>
          <div>
            <h1 className="text-2xl font-black tracking-tight text-white lg:text-3xl">RM <span className={gold}>Conexão Bancária</span></h1>
            <p className="text-sm text-amber-100/60">Saldo, movimentações, conciliação e boletos — a central financeira do RM Restaurant.</p>
          </div>
        </div>
        <div className="flex flex-col items-end gap-1">
          <span className="rounded-xl border border-emerald-400/30 bg-emerald-400/10 px-3 py-2 text-center text-[10px] font-bold uppercase tracking-wider text-emerald-300">
            <span className="mr-1 inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" aria-hidden="true"></span>
            {overview ? 'Dados carregados' : 'Carregando…'} · {overview ? new Date(overview.generatedAt).toLocaleTimeString('pt-BR') : new Date().toLocaleTimeString('pt-BR')}
          </span>
          {overview?.lastUpdatedAt && <span className="text-[10px] text-amber-100/40">Última movimentação registrada: {formatDate(overview.lastUpdatedAt)}</span>}
        </div>
      </header>

      {notice && <div className={`mb-4 rounded-xl border p-3 text-sm ${notice.kind === 'success' ? 'border-emerald-400/30 bg-emerald-400/10 text-emerald-200' : 'border-red-400/30 bg-red-400/10 text-red-200'}`} role="status">{notice.text}</div>}
      {degraded.length > 0 && <div className="mb-4 rounded-xl border border-amber-400/30 bg-amber-400/10 p-3" role="status">
        <p className="text-xs font-black uppercase tracking-wider text-amber-300">Alguns blocos estão degradados (os demais continuam com dados reais)</p>
        <ul className="mt-1 space-y-0.5 text-[12px] text-amber-100/80">{degraded.map(item => <li key={item.section}><b>{item.section}:</b> {item.message}</li>)}</ul>
      </div>}

      {/* Cabeçalho de indicadores (§4.1) — saldo consolidado, instituições, conciliações, contas e boletos */}
      <section aria-label="Indicadores financeiros" className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
        <div className={`${panel} p-3`}><p className="text-[10px] font-bold uppercase tracking-wider text-amber-100/50">Saldo consolidado</p><p className="mt-1 text-xl font-black text-amber-300">{overview ? formatMoney(totals.consolidated) : '—'}</p><p className="text-[10px] text-amber-100/40">{totals.accounts.length} conta(s) · origem: lançamentos pagos</p></div>
        <div className={`${panel} p-3`}><p className="text-[10px] font-bold uppercase tracking-wider text-amber-100/50">Instituições</p><p className="mt-1 text-xl font-black text-white">{BANK_INSTITUTIONS.length}</p><p className="text-[10px] text-amber-100/40">{new Set((accounts ?? []).map(account => slugOf(account)).filter(Boolean)).size} com conta cadastrada</p></div>
        <div className={`${panel} p-3`}><p className="text-[10px] font-bold uppercase tracking-wider text-amber-100/50">Conciliações pendentes</p><p className={`mt-1 text-xl font-black ${(overview?.reconciliation.unreconciled ?? 0) > 0 ? 'text-amber-300' : 'text-emerald-300'}`}>{overview?.reconciliation.unreconciled ?? '—'}</p><p className="text-[10px] text-amber-100/40">{overview ? `${overview.reconciliation.matches30d ?? 0} correspondência(s) em 30 dias` : ''}</p></div>
        <div className={`${panel} p-3`}><p className="text-[10px] font-bold uppercase tracking-wider text-amber-100/50">Contas a pagar</p><p className="mt-1 text-xl font-black text-red-300">{overview ? formatMoney(overview.payables.open) : '—'}</p><p className="text-[10px] text-amber-100/40">{overview ? `${overview.payables.overdueCount} vencida(s) · ${overview.payables.dueSoonCount} vencem em 7 dias` : ''}</p></div>
        <div className={`${panel} p-3`}><p className="text-[10px] font-bold uppercase tracking-wider text-amber-100/50">Contas a receber</p><p className="mt-1 text-xl font-black text-emerald-300">{overview ? formatMoney(overview.receivables.open) : '—'}</p><p className="text-[10px] text-amber-100/40">{overview ? `${overview.receivables.overdueCount} vencida(s)` : ''}</p></div>
        <div className={`${panel} p-3`}><p className="text-[10px] font-bold uppercase tracking-wider text-amber-100/50">Boletos (DDA)</p><p className="mt-1 text-xl font-black text-white">{overview?.dda ? `${overview.dda.pending + overview.dda.linked} em aberto` : '—'}</p><p className="text-[10px] text-amber-100/40">{overview?.dda ? `${overview.dda.overdue} vencido(s) · ${overview.dda.paid} pago(s)` : ''}</p></div>
      </section>

      {/* Catálogo único de instituições (§4.1/§4.3): o MESMO catálogo alimenta a grade, o cadastro de conta e o
          Open Finance. A ação de cada tile é coerente com o objetivo: com conta → ver as contas; sem conta →
          abrir o cadastro com a instituição pré-selecionada. Cadastrada NUNCA significa conectada. */}
      <section aria-label="Instituições financeiras" className="mb-6">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className={sectionTitle}>Instituições · catálogo único</h2>
          <p className="text-[10px] uppercase tracking-wider text-amber-100/40">Cadastrar conta é diferente de conectar banco — a conexão automática (Open Finance) depende de credenciamento externo</p>
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-7">
          {BANK_INSTITUTIONS.map(institution => {
            const own = (accounts ?? []).filter(account => slugOf(account) === institution.slug);
            const state = connectionState(own.length > 0);
            return <div key={institution.slug} className="flex min-h-[124px] flex-col gap-2 rounded-2xl border border-amber-500/15 bg-[#12100c]/90 p-3.5 shadow-lg shadow-black/30 transition-colors hover:border-amber-500/35">
              <div className="flex items-start justify-between gap-2">
                <BrandTile label={institution.label} accent={institution.accent} logo={institution.logo} />
                <Tag tone={state.tone} label={state.label} />
              </div>
              <p className="text-[13px] font-bold leading-tight text-white">{institution.label}</p>
              <p className="text-[9px] font-bold uppercase tracking-wider text-amber-100/35">{institution.category === 'banco' ? 'Banco' : institution.category === 'fintech' ? 'Fintech' : 'Meios de pagamento'}</p>
              <p className="text-[10px] leading-snug text-amber-100/50">{own.length > 0 ? `${own.length} conta(s) · saldo ${formatMoney(own.reduce((sum, account) => sum + account.balance, 0))}` : state.hint}</p>
              <div className="mt-auto">
                {own.length > 0
                  ? <button type="button" onClick={openAccounts} className="w-full rounded-lg border border-amber-500/30 bg-amber-500/10 px-2 py-1.5 text-[10px] font-black uppercase tracking-wider text-amber-200 hover:bg-amber-500/20">Ver contas</button>
                  : <button type="button" onClick={() => openNewAccount(institution.label)} className="w-full rounded-lg border border-amber-500/30 bg-black/40 px-2 py-1.5 text-[10px] font-black uppercase tracking-wider text-amber-200 hover:bg-amber-500/15">Cadastrar conta</button>}
              </div>
            </div>;
          })}
          <button type="button" onClick={() => openNewAccount()} className="flex min-h-[124px] flex-col items-center justify-center gap-1 rounded-2xl border border-dashed border-amber-500/40 bg-amber-500/5 text-amber-300 transition-colors hover:bg-amber-500/10" aria-label="Adicionar conta bancária">
            <span className="text-2xl" aria-hidden="true">＋</span>
            <span className="text-xs font-bold">Adicionar conta</span>
            <span className="px-2 text-center text-[9px] leading-snug text-amber-100/40">Abre o cadastro de conta bancária — não é conexão nem DDA</span>
          </button>
        </div>
      </section>

      {/* §4.2/§4.3: cadastro e gerenciamento de CONTAS bancárias — fluxo próprio, ANTES do DDA e do Open Finance.
          "Adicionar conta" (grade) rola até aqui com a instituição pré-selecionada; o salvamento usa o endpoint
          oficial POST /financial/bank-accounts (criação, validação, edição e listagem existentes). */}
      <section id="contas" aria-label="Contas bancárias" className={`${panel} mb-6 p-5`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className={sectionTitle}>Contas bancárias · cadastro e gerenciamento</h2>
          <p className="text-[10px] uppercase tracking-wider text-amber-100/40">Cadastro contábil real — não inicia conexão Open Finance nem DDA</p>
        </div>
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
          {(accounts ?? []).length === 0 && <p className="text-xs text-amber-100/50">Nenhuma conta cadastrada ainda — use o formulário abaixo ou o botão “Adicionar conta” da grade de instituições.</p>}
        </div>

        <h3 className="mt-5 text-[11px] font-black uppercase tracking-wider text-amber-200/80">Nova conta bancária</h3>
        <form id="nova-conta" onSubmit={create} className="mt-2 grid gap-3 rounded-xl bg-black/40 p-4 ring-1 ring-white/5 md:grid-cols-3" aria-label="Nova conta bancária">
          <label className="text-[11px] font-bold text-amber-100/70">Instituição (catálogo único)<select value={form.bank} onChange={event => setForm({ ...form, bank: event.target.value })} className={`${inputClass} mt-1`}>{BANK_INSTITUTIONS.map(institution => <option key={institution.slug} value={institution.label}>{institution.label}</option>)}<option value="Outro">Outra instituição</option></select></label>
          <label className="text-[11px] font-bold text-amber-100/70">Apelido da conta (como aparece nos relatórios)<input required minLength={2} maxLength={60} value={form.name} onChange={event => setForm({ ...form, name: event.target.value })} className={`${inputClass} mt-1`} placeholder="Ex.: Conta matriz — titular da empresa" ref={nameInputRef} /></label>
          <label className="text-[11px] font-bold text-amber-100/70">Número · dígito (opcional)<input value={form.accountNumber} onChange={event => setForm({ ...form, accountNumber: event.target.value })} className={`${inputClass} mt-1`} placeholder="Ex.: 12345678-9" maxLength={30} /></label>
          <label className="text-[11px] font-bold text-amber-100/70">Agência (opcional)<input value={form.agency} onChange={event => setForm({ ...form, agency: event.target.value })} className={`${inputClass} mt-1`} placeholder="Ex.: 1234" maxLength={20} /></label>
          <label className="text-[11px] font-bold text-amber-100/70">Saldo inicial (R$)<input required type="number" step="0.01" value={form.initialBalance} onChange={event => setForm({ ...form, initialBalance: event.target.value })} className={`${inputClass} mt-1`} placeholder="0,00" /></label>
          <label className="text-[11px] font-bold text-amber-100/70">Data do saldo inicial (opcional)<input type="date" value={form.initialBalanceAt} onChange={event => setForm({ ...form, initialBalanceAt: event.target.value })} className={`${inputClass} mt-1`} /></label>
          <p className="text-[10px] leading-snug text-amber-100/40 md:col-span-3">Campos marcados como opcionais podem ficar vazios. O cadastro é contábil: o saldo real passa a ser saldo inicial + lançamentos pagos vinculados à conta. O dígito pode ser informado junto do número.</p>
          <div className="md:col-span-3"><button type="submit" disabled={busy} className={primaryButton}>{busy ? 'Salvando…' : 'Cadastrar conta'}</button></div>
        </form>
      </section>

      {/* Dashboard financeiro (§4.3) com filtros de período */}
      <nav className="mb-4 flex flex-wrap items-center gap-2" aria-label="Período do dashboard">
        {PERIODS.map(item => <button key={item.key} type="button" onClick={() => setPeriod(item.key)}
          className={`rounded-lg px-3 py-1.5 text-xs font-black uppercase tracking-wider transition-colors ${period === item.key ? 'bg-gradient-to-b from-amber-400 to-amber-500 text-black' : 'border border-amber-500/25 bg-black/40 text-amber-200 hover:bg-amber-500/10'}`}>
          {item.label}
        </button>)}
        <span className="ml-auto text-[10px] uppercase tracking-wider text-amber-100/40">Período personalizado e exportação ficam no RM Financeiro</span>
      </nav>
      <div className="mb-6 grid gap-4 lg:grid-cols-3">
        <section className={`${panel} p-5 lg:col-span-2`} aria-label="Fluxo de caixa do período">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className={sectionTitle}>Fluxo de caixa · entradas × saídas pagas</h2>
            <div className="flex gap-3 text-[10px] font-bold uppercase tracking-wider"><span className="text-amber-300">■ Entradas</span><span className="text-red-300">■ Saídas</span></div>
          </div>
          <CashflowChart points={overview?.cashflow ?? null} degraded={degraded.some(item => item.section.includes('fluxo de caixa'))} />
          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
            <div className="rounded-xl bg-black/40 p-3"><p className="text-[10px] font-bold uppercase tracking-wider text-amber-100/50">Entradas</p><p className="text-lg font-black text-emerald-300">{overview ? formatMoney(overview.period.income) : '—'}</p></div>
            <div className="rounded-xl bg-black/40 p-3"><p className="text-[10px] font-bold uppercase tracking-wider text-amber-100/50">Saídas</p><p className="text-lg font-black text-red-300">{overview ? formatMoney(overview.period.expense) : '—'}</p></div>
            <div className="rounded-xl bg-black/40 p-3"><p className="text-[10px] font-bold uppercase tracking-wider text-amber-100/50">Resultado</p><p className={`text-lg font-black ${(overview?.period.net ?? 0) >= 0 ? 'text-emerald-300' : 'text-red-300'}`}>{overview ? formatMoney(overview.period.net) : '—'}</p></div>
            <div className="rounded-xl bg-black/40 p-3"><p className="text-[10px] font-bold uppercase tracking-wider text-amber-100/50">Movimentações</p><p className="text-lg font-black text-white">{overview?.period.movements ?? '—'}</p></div>
          </div>
        </section>
        <section className={`${panel} flex flex-col p-5`} aria-label="Previsão financeira">
          <h2 className={sectionTitle}>Previsão (30 dias)</h2>
          {overview?.forecast ? <dl className="mt-3 grid gap-2">
            <div className="rounded-xl bg-black/40 p-3"><dt className="text-[10px] font-bold uppercase tracking-wider text-amber-100/50">A receber (vencendo)</dt><dd className="text-lg font-black text-emerald-300">{formatMoney(overview.forecast.receivable)}</dd></div>
            <div className="rounded-xl bg-black/40 p-3"><dt className="text-[10px] font-bold uppercase tracking-wider text-amber-100/50">A pagar (vencendo)</dt><dd className="text-lg font-black text-red-300">{formatMoney(overview.forecast.payable)}</dd></div>
            <div className="rounded-xl bg-amber-500/10 p-3 ring-1 ring-amber-400/30"><dt className="text-[10px] font-bold uppercase tracking-wider text-amber-200/80">Projeção do saldo</dt><dd className={`text-lg font-black ${overview.forecast.net >= 0 ? 'text-amber-300' : 'text-red-300'}`}>{formatMoney(totals.consolidated + overview.forecast.net)}</dd></div>
          </dl> : <p className="mt-3 text-xs text-amber-100/50">Previsão indisponível neste momento.</p>}
          <p className="mt-3 text-[10px] text-amber-100/40">Considera apenas lançamentos em aberto com vencimento nos próximos 30 dias — nada é presumido como recebimento.</p>
        </section>
      </div>

      {/* Menu operacional (§4.4): Dashboard · Extrato · Conciliação · Automações */}
      <nav className="mb-4 flex flex-wrap items-center gap-2" aria-label="Menu operacional">
        {([['dashboard', 'Dashboard'], ['extrato', 'Extrato'], ['conciliacao', 'Conciliação'], ['automacoes', 'Automações']] as const).map(([key, label]) => (
          <button key={key} type="button" onClick={() => setTab(key)}
            className={`rounded-lg px-3 py-1.5 text-xs font-black uppercase tracking-wider transition-colors ${tab === key ? 'bg-gradient-to-b from-amber-400 to-amber-500 text-black' : 'border border-amber-500/25 bg-black/40 text-amber-200 hover:bg-amber-500/10'}`}>
            {label}
          </button>
        ))}
        <a href="/audit" className="ml-auto rounded-lg border border-amber-500/25 bg-black/40 px-3 py-1.5 text-xs font-bold text-amber-200 hover:bg-amber-500/10">📋 Log de auditoria</a>
      </nav>

      {tab === 'extrato' && <>
        <section id="extrato" aria-label="Extrato bancário" className={`${panel} mb-4 p-5`}>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <h2 className={sectionTitle}>Extrato · movimentações da conta</h2>
            <select value={selected ?? ''} onChange={event => setSelected(event.target.value)} className={`${inputClass} max-w-56 text-xs`} aria-label="Conta">
              {(accounts ?? []).map(account => <option key={account.id} value={account.id}>{account.name} · {account.bank}</option>)}
            </select>
          </div>
          <p className="mb-3 text-[11px] text-amber-100/50">Movimentações reais lançadas no RM e vinculadas à conta. O extrato oficial do banco entra por importação (OFX/CSV) até a conexão automática ser credenciada.</p>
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
        <section aria-label="Importar extrato" className={`${panel} mb-4 p-5`}>
          <h2 className={sectionTitle}>Importar extrato (OFX / CSV)</h2>
          <p className="mt-2 text-[11px] text-amber-100/60">O importador compara o arquivo com os lançamentos pagos e sugere as correspondências — nada é alterado sem confirmação.</p>
          <a href="/bank-reconciliation" className={`${primaryButton} mt-3 inline-block text-center`}>Abrir importação de extrato →</a>
        </section>
      </>}

      {tab === 'conciliacao' && <>
        <section aria-label="Conciliação inteligente" className={`${panel} mb-4 p-5`}>
          <h2 className={sectionTitle}>Conciliação inteligente</h2>
          <p className="mt-2 text-[11px] leading-snug text-amber-100/60">O motor de correspondência compara datas e valores dos lançamentos pagos com o extrato importado e sugere casamentos; a RM Intelligence explica as divergências com os números reais do seu perfil. A baixa definitiva (marcar como conciliado) continua sendo decisão sua, auditada.</p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => void askIntelligence()} disabled={aiBusy} className={primaryButton}>{aiBusy ? 'Analisando…' : '🧠 Explicar divergências com a RM Intelligence'}</button>
            <label className="flex items-center gap-2 text-[11px] text-amber-100/70">
              <input type="checkbox" checked={aiGenerative} onChange={event => setAiGenerative(event.target.checked)} className="h-4 w-4 accent-amber-500" />
              usar IA generativa (respeita o consentimento externo da empresa)
            </label>
            <a href="/bank-reconciliation" className={ghostButton}>Abrir tela de conciliação →</a>
          </div>
          {aiText && <div className="mt-3 whitespace-pre-line rounded-xl border border-amber-500/25 bg-black/50 p-3 text-[12px] leading-snug text-amber-100/90" role="status">{aiText}</div>}
          <dl className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
            <div className="rounded-xl bg-black/40 p-3"><dt className="text-[10px] font-bold uppercase tracking-wider text-amber-100/50">Sem conciliação</dt><dd className="text-lg font-black text-amber-300">{overview?.reconciliation.unreconciled ?? '—'}</dd></div>
            <div className="rounded-xl bg-black/40 p-3"><dt className="text-[10px] font-bold uppercase tracking-wider text-amber-100/50">Correspondências 30d</dt><dd className="text-lg font-black text-emerald-300">{overview?.reconciliation.matches30d ?? '—'}</dd></div>
            <div className="rounded-xl bg-black/40 p-3"><dt className="text-[10px] font-bold uppercase tracking-wider text-amber-100/50">Boletos pendentes</dt><dd className="text-lg font-black text-white">{overview?.dda ? overview.dda.pending + overview.dda.linked : '—'}</dd></div>
            <div className="rounded-xl bg-black/40 p-3"><dt className="text-[10px] font-bold uppercase tracking-wider text-amber-100/50">Boletos vencidos</dt><dd className="text-lg font-black text-red-300">{overview?.dda?.overdue ?? '—'}</dd></div>
          </dl>
        </section>
        <section aria-label="Histórico de conciliações" className={`${panel} mb-4 p-5`}>
          <h2 className={sectionTitle}>Histórico de conciliações</h2>
          <p className="mt-2 text-[11px] text-amber-100/60">Cada confirmação fica registrada na auditoria: quem confirmou, quando e quantos lançamentos foram conciliados. A decisão é humana; o registro é automático.</p>
          {history === null ? <p className="mt-3 text-xs text-amber-100/50">Histórico indisponível neste momento — os demais blocos continuam com dados reais.</p>
            : <>
              <dl className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
                <div className="rounded-xl bg-black/40 p-3"><dt className="text-[10px] font-bold uppercase tracking-wider text-amber-100/50">Última conciliação</dt><dd className="text-lg font-black text-white">{history.lastReconciledAt ? formatDate(history.lastReconciledAt) : '—'}</dd></div>
                <div className="rounded-xl bg-black/40 p-3"><dt className="text-[10px] font-bold uppercase tracking-wider text-amber-100/50">Confirmações registradas</dt><dd className="text-lg font-black text-emerald-300">{history.total}</dd></div>
                <div className="rounded-xl bg-black/40 p-3"><dt className="text-[10px] font-bold uppercase tracking-wider text-amber-100/50">Sem conciliação</dt><dd className="text-lg font-black text-amber-300">{history.unreconciled}</dd></div>
              </dl>
              {history.items.length === 0 ? <p className="mt-3 text-xs text-amber-100/50">Nenhuma confirmação registrada ainda — importe o extrato na aba Extrato e confirme as correspondências.</p>
                : <ul className="mt-3 space-y-1.5">
                  {history.items.map(item => <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-black/40 px-3 py-2 ring-1 ring-white/5">
                    <span className="text-xs text-amber-100/70">{new Date(item.createdAt).toLocaleString('pt-BR')}</span>
                    <span className="text-xs font-bold text-white">{item.actorName ?? 'Operador'}</span>
                    <span className="text-xs font-black text-emerald-300">{item.count ?? '—'} lançamento(s) conciliado(s)</span>
                  </li>)}
                </ul>}
            </>}
        </section>
        <DdaPanel />
      </>}

      {tab === 'automacoes' && <section aria-label="Automações bancárias" className={`${panel} mb-4 p-5`}>
        <h2 className={sectionTitle}>Automações do RM Conexão Bancária</h2>
        <p className="mt-2 text-[11px] leading-snug text-amber-100/60">Regras executadas pelo worker do RM com dedupe idempotente (cada regra avisa no máximo uma vez por dia; a previsão e o lembrete de importação, uma vez por semana) e histórico nas notificações.</p>
        <ul className="mt-3 grid gap-2 text-[11px] sm:grid-cols-2">
          <li className="rounded-xl bg-black/40 p-3"><b className="text-white">Boletos DDA a vencer (7 dias)</b><p className="text-amber-100/60">Avisa boletos com vencimento na semana, com o total a pagar.</p></li>
          <li className="rounded-xl bg-black/40 p-3"><b className="text-white">Boletos DDA vencidos</b><p className="text-amber-100/60">Avisa vencidos sem pagamento, com o total acumulado.</p></li>
          <li className="rounded-xl bg-black/40 p-3"><b className="text-white">Lançamentos pagos sem conciliação</b><p className="text-amber-100/60">Avisa movimentações pagas fora do casamento bancário.</p></li>
          <li className="rounded-xl bg-black/40 p-3"><b className="text-white">Importação de extrato (semanal)</b><p className="text-amber-100/60">Lembre de importar e conferir o extrato OFX/CSV da semana.</p></li>
          <li className="rounded-xl bg-black/40 p-3"><b className="text-white">Previsão bancária (semanal)</b><p className="text-amber-100/60">Saldo atual + a receber/a pagar vencendo em 30 dias (dos lançamentos em aberto).</p></li>
        </ul>
        <p className="mt-3 text-[10px] text-amber-100/40">O resultado e os erros de cada execução ficam no histórico de notificações e no log do worker; a leitura é sempre dos dados reais.</p>
        <a href="/settings?tab=automations" className={`${primaryButton} mt-3 inline-block text-center`}>Configurar automações →</a>
      </section>}

      {/* §4.3: DDA e Open Finance são recursos PRÓPRIOS — rota, formulário e ações independentes do cadastro de
          contas. Nunca são o destino de "Adicionar conta"; os atalhos abaixo deixam isso explícito. */}
      <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-1 text-[10px] uppercase tracking-wider text-amber-100/35">
        <span>DDA e Open Finance têm seção própria abaixo — o cadastro de contas bancárias fica acima</span>
        <button type="button" onClick={() => scrollTo('dda')} className="font-bold text-amber-200/70 hover:text-amber-200">Ir para o DDA ↓</button>
        <button type="button" onClick={() => scrollTo('open-finance')} className="font-bold text-amber-200/70 hover:text-amber-200">Ir para Open Finance ↓</button>
      </div>

      {tab !== 'conciliacao' && <DdaPanel />}
      <OpenFinancePanel />
    </div>
  </AppShell>;
}
