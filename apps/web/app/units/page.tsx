'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, errorMessage, formatMoney, ListResponse, Unit } from '../../lib/api';
import { AppShell } from '../../components/app-shell';
import { rmGhostButton, rmPanel, rmPanelInset, rmPrimaryButton } from '../../components/rm-central';
import { RmEmptyState, RmFormInput, RmInlineError, RmKpiCard, RmSectionCard, RmSkeleton } from '../../components/rm-ui';

type CompareRow = { id: string; name: string; status: string; revenue: number; orders: number; averageTicket: number; cancelledOrders: number; expenses: number; result: number; employees: number; tables: number };
type Compare = { items: CompareRow[]; totals: { revenue: number; orders: number; expenses: number; averageTicket: number; result: number } };
type RoyaltyRow = { unitId: string; name: string; kind: string; franchiseeName: string | null; royaltyPercent: number | null; revenue: number; orders: number; royaltyDue: number };
type Royalties = { period: { from: string; to: string }; units: RoyaltyRow[]; totals: { revenue: number; royaltyDue: number; franchiseUnits: number } };
type Draft = { fee: string; share: string; kind: string; franchisee: string; royalty: string };
const KIND_LABELS: Record<string, string> = { HEADQUARTERS: 'Matriz', BRANCH: 'Filial', FRANCHISE: 'Franquia' };

export default function UnitsPage() {
  const [items, setItems] = useState<Unit[]>([]);
  const [compare, setCompare] = useState<Compare | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [form, setForm] = useState({ name: '', code: '', address: '' });
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ text: string; kind: 'success' | 'error' } | null>(null);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [royalties, setRoyalties] = useState<Royalties | null>(null);

  const load = useCallback(async () => {
    setLoading(true); setError('');
    const from = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1)).toISOString();
    const to = new Date().toISOString();
    const [unitsRes, compareRes, royaltiesRes] = await Promise.allSettled([
      api<ListResponse<Unit>>('/units'),
      api<Compare>(`/units/compare?${new URLSearchParams({ from, to })}`),
      api<Royalties>(`/network/royalties?${new URLSearchParams({ from, to })}`),
    ]);
    if (unitsRes.status === 'fulfilled') setItems(unitsRes.value.items ?? []);
    else setError(errorMessage(unitsRes.reason, 'Não foi possível carregar as unidades.'));
    if (compareRes.status === 'fulfilled') setCompare(compareRes.value);
    if (royaltiesRes.status === 'fulfilled') setRoyalties(royaltiesRes.value);
    setLoading(false);
  }, []);

  useEffect(() => { void load(); }, [load]);

  const draftOf = (unit: Unit): Draft => drafts[unit.id] ?? { fee: String(Number(unit.serviceFeePercent ?? 0)), share: String(Number(unit.waiterSharePercent ?? 100)), kind: unit.kind || 'BRANCH', franchisee: unit.franchiseeName ?? '', royalty: String(Number(unit.royaltyPercent ?? 0)) };
  const patchDraft = (unit: Unit, patch: Partial<Draft>) => setDrafts({ ...drafts, [unit.id]: { ...draftOf(unit), ...patch } });
  const rows = useMemo(() => new Map((compare?.items ?? []).map(row => [row.id, row])), [compare]);
  const activeUnits = items.filter(unit => String(unit.status ?? '').toUpperCase() !== 'INACTIVE').length;

  async function saveRates(unit: Unit) {
    const draft = draftOf(unit);
    setMessage(null);
    try {
      await api(`/units/${unit.id}`, { method: 'PATCH', body: JSON.stringify({ serviceFeePercent: Number(draft.fee), waiterSharePercent: Number(draft.share), kind: draft.kind, franchiseeName: draft.franchisee.trim() || null, royaltyPercent: Number(draft.royalty) }) });
      setDrafts(current => { const next = { ...current }; delete next[unit.id]; return next; });
      setMessage({ text: `Dados da unidade ${unit.name} atualizados.`, kind: 'success' });
      await load();
    } catch (cause) {
      setMessage({ text: errorMessage(cause, 'Erro ao atualizar taxas.'), kind: 'error' });
    }
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setMessage(null);
    const errors: Record<string, string> = {};
    if (form.name.trim().length < 2) errors.name = 'Informe o nome da unidade.';
    setFormErrors(errors);
    if (Object.keys(errors).length > 0) return;
    setSaving(true);
    try {
      await api('/units', { method: 'POST', body: JSON.stringify(form) });
      setForm({ name: '', code: '', address: '' });
      setMessage({ text: 'Unidade cadastrada com sucesso.', kind: 'success' });
      await load();
    } catch (cause) {
      setMessage({ text: errorMessage(cause, 'Erro ao cadastrar unidade.'), kind: 'error' });
    } finally { setSaving(false); }
  }

  return <AppShell title="RM Multiunidades">
    <div className="min-h-screen bg-[#0b0a08] p-4 text-amber-50 lg:p-6" style={{ backgroundImage: 'radial-gradient(1200px 500px at 15% -10%, rgba(217,164,65,0.14), transparent 60%), radial-gradient(900px 400px at 90% 0%, rgba(217,164,65,0.07), transparent 55%)' }}>
      <header className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-amber-300/80">Controle total de todas as suas lojas e filiais</p>
          <h1 className="mt-1 text-2xl font-black tracking-tight text-white sm:text-3xl"><span className="text-amber-300">RM</span> Multiunidades</h1>
          <p className="mt-1 max-w-xl text-sm text-amber-100/60">Unidades ativas, faturamento consolidado do mês e desempenho comparado entre lojas.</p>
        </div>
        <button type="button" onClick={() => void load()} disabled={loading} className={rmGhostButton}><span aria-hidden="true">↻</span> {loading ? 'Atualizando…' : 'Atualizar'}</button>
      </header>

      {error && <div className="mb-4"><RmInlineError message={error} onRetry={() => void load()} /></div>}

      <div className="mb-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {loading && items.length === 0 ? [0, 1, 2, 3].map(i => <div key={i} className={rmPanel}><RmSkeleton rows={2} /></div>) : <>
          <RmKpiCard icon="bag" label="Unidades ativas" value={`${activeUnits}/${items.length}`} delta="Lojas e filiais cadastradas" deltaTone="up" tone="emerald" />
          <RmKpiCard icon="moneybag" label="Faturamento total" value={formatMoney(compare?.totals.revenue ?? 0)} delta="Mês corrente" deltaTone="up" />
          <RmKpiCard icon="cart" label="Pedidos totais" value={compare?.totals.orders ?? 0} delta="Mês corrente" deltaTone="flat" tone="sky" />
          <RmKpiCard icon="chart" label="Ticket médio" value={formatMoney(compare?.totals.averageTicket ?? 0)} delta={`Resultado ${formatMoney(compare?.totals.result ?? 0)}`} deltaTone={(compare?.totals.result ?? 0) >= 0 ? 'up' : 'down'} tone="amber" />
        </>}
      </div>

      {message && <div role="status" className={`mb-4 rounded-xl border px-4 py-3 text-sm ${message.kind === 'success' ? 'border-emerald-400/40 bg-emerald-500/10 text-emerald-200' : 'border-rose-400/40 bg-rose-500/10 text-rose-200'}`}>{message.text}</div>}

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <RmSectionCard title={`Desempenho por unidade (${items.length})`} icon="columns" action={<span className="text-[11px] text-amber-100/50">Mês corrente · dados reais</span>}>
            {loading && items.length === 0 ? <RmSkeleton rows={4} /> : items.length === 0 ? <RmEmptyState title="Nenhuma unidade cadastrada" hint="Cadastre a primeira unidade ao lado para começar a acompanhar a rede." /> : <>
            <div className="space-y-2 sm:hidden">
              {items.map(unit => {
                const row = rows.get(unit.id);
                return <div key={unit.id} className={`${rmPanelInset} p-3`}>
                  <p className="font-semibold text-white">{unit.name}</p>
                  <p className="text-[11px] text-amber-100/50">{unit.code || 'Sem código'} · {unit.status}</p>
                  <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
                    <div><dt className="text-amber-100/50">Faturamento</dt><dd className="font-bold tabular-nums text-amber-100">{formatMoney(row?.revenue ?? 0)}</dd></div>
                    <div><dt className="text-amber-100/50">Pedidos</dt><dd className="tabular-nums text-amber-100/75">{row?.orders ?? 0}</dd></div>
                    <div><dt className="text-amber-100/50">Ticket</dt><dd className="tabular-nums text-amber-100/75">{formatMoney(row?.averageTicket ?? 0)}</dd></div>
                    <div><dt className="text-amber-100/50">Resultado</dt><dd className={`font-bold tabular-nums ${(row?.result ?? 0) >= 0 ? 'text-emerald-300' : 'text-rose-300'}`}>{formatMoney(row?.result ?? 0)}</dd></div>
                  </dl>
                </div>;
              })}
              <p className="text-[11px] text-amber-100/40">Despesas no mês: {formatMoney(compare?.totals.expenses ?? 0)}</p>
            </div>
            <div className="hidden overflow-x-auto sm:block">
              <table className="w-full min-w-[560px] text-left text-sm">
                <thead className="text-[11px] uppercase tracking-wide text-amber-100/45"><tr><th className="px-3 py-2">Unidade</th><th className="px-3 py-2 text-right">Faturamento</th><th className="px-3 py-2 text-right">Pedidos</th><th className="px-3 py-2 text-right">Ticket</th><th className="px-3 py-2 text-right">Resultado</th></tr></thead>
                <tbody>{items.map(unit => {
                  const row = rows.get(unit.id);
                  return <tr key={unit.id} className="border-t border-amber-400/10 hover:bg-amber-400/5">
                    <td className="px-3 py-2.5"><p className="font-semibold text-white">{unit.name}</p><p className="text-[11px] text-amber-100/50">{unit.code || 'Sem código'} · {unit.status}</p></td>
                    <td className="px-3 py-2.5 text-right font-bold tabular-nums text-amber-100">{formatMoney(row?.revenue ?? 0)}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-amber-100/75">{row?.orders ?? 0}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-amber-100/75">{formatMoney(row?.averageTicket ?? 0)}</td>
                    <td className={`px-3 py-2.5 text-right font-bold tabular-nums ${(row?.result ?? 0) >= 0 ? 'text-emerald-300' : 'text-rose-300'}`}>{formatMoney(row?.result ?? 0)}</td>
                  </tr>;
                })}</tbody>
              </table>
              <p className="mt-2 text-[11px] text-amber-100/40">Despesas no mês: {formatMoney(compare?.totals.expenses ?? 0)}</p>
            </div></>}
          </RmSectionCard>
        </div>

        <div className="space-y-4">
          <RmSectionCard title="Nova unidade" icon="plus">
            <form onSubmit={submit} noValidate className="space-y-3">
              <div><RmFormInput label="Nome" required aria-invalid={Boolean(formErrors.name)} value={form.name} onChange={event => setForm({ ...form, name: event.target.value })} />{formErrors.name && <p className="mt-1 text-[11px] font-semibold text-rose-300">{formErrors.name}</p>}</div>
              <div className="grid gap-3 sm:grid-cols-2">
                <RmFormInput label="Código" value={form.code} onChange={event => setForm({ ...form, code: event.target.value })} />
                <RmFormInput label="Endereço" value={form.address} onChange={event => setForm({ ...form, address: event.target.value })} />
              </div>
              <button type="submit" className={`${rmPrimaryButton} w-full justify-center`} disabled={saving}>{saving ? 'Cadastrando…' : 'Adicionar unidade'}</button>
            </form>
          </RmSectionCard>
          <div className={`${rmPanel} p-4 text-xs text-amber-100/60`}>
            <p className="font-bold text-amber-200">Como funciona</p>
            <p className="mt-1">Cada unidade mantém seus próprios produtos, pedidos, caixa e equipe. Os indicadores acima consolidam apenas os dados que o seu perfil pode acessar.</p>
          </div>
        </div>

        <div className="lg:col-span-3">
          <RmSectionCard title="Royalties de franquias" icon="chart" action={<span className="text-[11px] text-amber-100/50">Mês corrente · {royalties?.totals.franchiseUnits ?? 0} franquia(s) · devido {formatMoney(royalties?.totals.royaltyDue ?? 0)}</span>}>
            {!royalties || royalties.units.filter(row => row.kind === 'FRANCHISE').length === 0 ? <p className="text-xs text-amber-100/50">Nenhuma unidade configurada como franquia. Escolha o tipo "Franquia" em uma unidade abaixo para calcular royalties.</p> : <>
            <div className="space-y-2 sm:hidden">
              {royalties.units.filter(row => row.kind === 'FRANCHISE').map(row => <div key={row.unitId} className={`${rmPanelInset} p-3`}>
                <div className="flex items-start justify-between gap-2">
                  <div><p className="font-semibold text-white">{row.name}</p><p className="text-[11px] text-amber-100/60">{row.franchiseeName || 'Sem franqueado'} · {Number(row.royaltyPercent ?? 0)}%</p></div>
                  <p className="shrink-0 font-bold tabular-nums text-amber-300">{formatMoney(row.royaltyDue)}</p>
                </div>
                <p className="mt-1 text-xs tabular-nums text-amber-100/70">Devido sobre faturamento de {formatMoney(row.revenue)}</p>
              </div>)}
            </div>
            <div className="hidden overflow-x-auto sm:block">
              <table className="w-full min-w-[520px] text-left text-sm">
                <thead className="text-[11px] uppercase tracking-wide text-amber-100/45"><tr><th className="px-3 py-2">Franquia</th><th className="px-3 py-2">Franqueado</th><th className="px-3 py-2 text-right">Royalty</th><th className="px-3 py-2 text-right">Faturamento</th><th className="px-3 py-2 text-right">Devido</th></tr></thead>
                <tbody>{royalties.units.filter(row => row.kind === 'FRANCHISE').map(row => <tr key={row.unitId} className="border-t border-amber-400/10">
                  <td className="px-3 py-2 font-semibold text-white">{row.name}</td>
                  <td className="px-3 py-2 text-amber-100/70">{row.franchiseeName || '—'}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-amber-100/75">{Number(row.royaltyPercent ?? 0)}%</td>
                  <td className="px-3 py-2 text-right tabular-nums text-amber-100/75">{formatMoney(row.revenue)}</td>
                  <td className="px-3 py-2 text-right font-bold tabular-nums text-amber-300">{formatMoney(row.royaltyDue)}</td>
                </tr>)}</tbody>
              </table>
            </div></>}
          </RmSectionCard>
        </div>

        <div className="lg:col-span-3">
          <RmSectionCard title="Unidades da empresa" icon="bag" action={<span className="text-[11px] text-amber-100/50">Tipo, franquia, taxa de serviço e parte do garçom por unidade</span>}>
            {items.length === 0 ? <p className="text-xs text-amber-100/50">Nenhuma unidade para configurar.</p> : <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {items.map(unit => <article key={unit.id} className={`${rmPanelInset} p-4`}>
                <div className="flex items-start justify-between gap-2">
                  <div><h3 className="font-bold text-white">{unit.name}</h3><p className="mt-0.5 text-xs text-amber-100/50">{unit.code || 'Sem código'} · {unit.status}</p></div>
                  <span className="rounded-full border border-amber-400/30 bg-amber-400/10 px-2 py-0.5 text-[10px] font-bold uppercase text-amber-200">{rows.get(unit.id)?.employees ?? 0} pessoas</span>
                </div>
                <p className="mt-2 text-xs text-amber-100/65">{unit.address || 'Endereço não informado'}</p>
                <p className="mt-1 text-[11px] text-amber-100/45">{KIND_LABELS[unit.kind || 'BRANCH'] || 'Filial'}{unit.franchiseeName ? ` · ${unit.franchiseeName}` : ''} · Taxa de serviço {Number(unit.serviceFeePercent ?? 0)}% · parte do garçom {Number(unit.waiterSharePercent ?? 100)}%{unit.kind === 'FRANCHISE' ? ` · royalty ${Number(unit.royaltyPercent ?? 0)}%` : ''}</p>
                <div className="mt-3 flex flex-wrap items-end gap-2">
                  <label className="text-[11px] font-semibold text-amber-100/70">Tipo<select aria-label={`Tipo de ${unit.name}`} className="mt-1 block min-h-10 rounded-lg border border-amber-400/20 bg-black/50 px-2.5 py-1.5 text-sm text-amber-50 focus:border-amber-400 focus:outline-none" value={draftOf(unit).kind} onChange={event => patchDraft(unit, { kind: event.target.value })}><option value="HEADQUARTERS">Matriz</option><option value="BRANCH">Filial</option><option value="FRANCHISE">Franquia</option></select></label>
                  {draftOf(unit).kind === 'FRANCHISE' && <>
                    <label className="text-[11px] font-semibold text-amber-100/70">Franqueado<input type="text" maxLength={120} aria-label={`Franqueado de ${unit.name}`} className="mt-1 block min-h-10 w-40 rounded-lg border border-amber-400/20 bg-black/50 px-2.5 py-1.5 text-sm text-amber-50 focus:border-amber-400 focus:outline-none" value={draftOf(unit).franchisee} onChange={event => patchDraft(unit, { franchisee: event.target.value })} /></label>
                    <label className="text-[11px] font-semibold text-amber-100/70">Royalty (%)<input type="number" min="0" max="100" step="0.01" aria-label={`Royalty de ${unit.name}`} className="mt-1 block min-h-10 w-24 rounded-lg border border-amber-400/20 bg-black/50 px-2.5 py-1.5 text-sm text-amber-50 focus:border-amber-400 focus:outline-none" value={draftOf(unit).royalty} onChange={event => patchDraft(unit, { royalty: event.target.value })} /></label>
                  </>}
                  <label className="text-[11px] font-semibold text-amber-100/70">Taxa (%)<input type="number" min="0" max="30" step="0.01" aria-label={`Taxa de serviço de ${unit.name}`} className="mt-1 block min-h-10 w-24 rounded-lg border border-amber-400/20 bg-black/50 px-2.5 py-1.5 text-sm text-amber-50 focus:border-amber-400 focus:outline-none" value={draftOf(unit).fee} onChange={event => patchDraft(unit, { fee: event.target.value })} /></label>
                  <label className="text-[11px] font-semibold text-amber-100/70">Garçom (%)<input type="number" min="0" max="100" step="0.01" aria-label={`Parte do garçom de ${unit.name}`} className="mt-1 block min-h-10 w-24 rounded-lg border border-amber-400/20 bg-black/50 px-2.5 py-1.5 text-sm text-amber-50 focus:border-amber-400 focus:outline-none" value={draftOf(unit).share} onChange={event => patchDraft(unit, { share: event.target.value })} /></label>
                  <button type="button" className={rmPrimaryButton} onClick={() => void saveRates(unit)} disabled={!drafts[unit.id]}>Salvar</button>
                </div>
              </article>)}
            </div>}
          </RmSectionCard>
        </div>
      </div>
    </div>
  </AppShell>;
}
