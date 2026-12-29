'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from '../../components/nav-link';
import { AppShell } from '../../components/app-shell';
import { api, Employee, errorMessage, ListResponse, Unit } from '../../lib/api';
import { rmGhostButton, rmPanel, rmPanelInset, rmPrimaryButton } from '../../components/rm-central';
import { RmEmptyState, RmFormInput, RmFormSelect, RmInlineError, RmKpiCard, RmQuickActions, RmSectionCard, RmSkeleton } from '../../components/rm-ui';

type Shift = { id: string; employeeId?: string; status?: string; startsAt?: string; endsAt?: string; employee?: { fullName?: string } };

const POSITIONS = ['Gerente', 'Cozinheiro', 'Auxiliar de Cozinha', 'Atendente', 'Caixa', 'Entregador', 'Barman', 'Outro'];

export default function EmployeesPage() {
  const [items, setItems] = useState<Employee[]>([]);
  const [units, setUnits] = useState<Unit[]>([]);
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [form, setForm] = useState({ fullName: '', position: '', phone: '', email: '', unitId: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ text: string; kind: 'success' | 'error' } | null>(null);

  const load = useCallback(async () => {
    setLoading(true); setError('');
    const [people, locations, shiftRes] = await Promise.allSettled([
      api<ListResponse<Employee>>('/employees'),
      api<ListResponse<Unit>>('/units'),
      api<ListResponse<Shift>>('/shifts'),
    ]);
    if (people.status === 'fulfilled') setItems(people.value.items ?? []);
    else setError(errorMessage(people.reason, 'Não foi possível carregar a equipe.'));
    if (locations.status === 'fulfilled') setUnits(locations.value.items ?? []);
    if (shiftRes.status === 'fulfilled') setShifts(shiftRes.value.items ?? []);
    setLoading(false);
  }, []);

  useEffect(() => { void load(); }, [load]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter(item => `${item.fullName} ${item.position ?? ''} ${item.phone ?? ''} ${item.email ?? ''}`.toLowerCase().includes(q));
  }, [items, query]);

  const active = items.filter(item => String(item.status ?? '').toUpperCase() !== 'INACTIVE' && String(item.status ?? '').toUpperCase() !== 'INATIVO').length;
  const openShifts = shifts.filter(shift => !shift.endsAt && String(shift.status ?? '').toUpperCase() !== 'CLOSED').length;

  function validate() {
    const next: Record<string, string> = {};
    if (form.fullName.trim().length < 3) next.fullName = 'Informe o nome completo (mínimo 3 caracteres).';
    if (form.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email)) next.email = 'E-mail inválido.';
    if (form.phone && form.phone.replace(/\D/g, '').length < 8) next.phone = 'Telefone incompleto.';
    setErrors(next);
    return Object.keys(next).length === 0;
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setNotice(null);
    if (!validate()) return;
    setSaving(true);
    try {
      await api('/employees', { method: 'POST', body: JSON.stringify({ ...form, email: form.email || undefined, unitId: form.unitId || undefined }) });
      setForm({ fullName: '', position: '', phone: '', email: '', unitId: '' });
      setErrors({});
      setNotice({ text: 'Funcionário cadastrado com sucesso.', kind: 'success' });
      await load();
    } catch (cause) {
      setNotice({ text: errorMessage(cause, 'Não foi possível cadastrar o funcionário.'), kind: 'error' });
    } finally { setSaving(false); }
  }

  return <AppShell title="RM Pessoas">
    <div className="min-h-screen bg-[#0b0a08] p-4 text-amber-50 lg:p-6" style={{ backgroundImage: 'radial-gradient(1200px 500px at 15% -10%, rgba(217,164,65,0.14), transparent 60%), radial-gradient(900px 400px at 90% 0%, rgba(217,164,65,0.07), transparent 55%)' }}>
      <header className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-amber-300/80">Gestão de colaboradores, equipes e desempenho</p>
          <h1 className="mt-1 text-2xl font-black tracking-tight text-white sm:text-3xl"><span className="text-amber-300">RM</span> Pessoas</h1>
          <p className="mt-1 max-w-xl text-sm text-amber-100/60">Equipe cadastrada, escalas abertas e acessos por unidade em um só lugar.</p>
        </div>
        <button type="button" onClick={() => void load()} disabled={loading} className={rmGhostButton}><span aria-hidden="true">↻</span> {loading ? 'Atualizando…' : 'Atualizar'}</button>
      </header>

      {error && <div className="mb-4"><RmInlineError message={error} onRetry={() => void load()} /></div>}

      <div className="mb-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {loading && items.length === 0 ? [0, 1, 2, 3].map(i => <div key={i} className={rmPanel}><RmSkeleton rows={2} /></div>) : <>
          <RmKpiCard icon="users" label="Colaboradores" value={items.length} delta="Equipe cadastrada" deltaTone="flat" />
          <RmKpiCard icon="check" label="Ativos" value={active} delta={`${items.length - active} inativos`} deltaTone={active === items.length ? 'up' : 'flat'} tone="emerald" />
          <RmKpiCard icon="clock" label="Escalas em aberto" value={openShifts} delta="Turnos sem encerramento" deltaTone="flat" tone="sky" />
          <RmKpiCard icon="bag" label="Unidades" value={units.length} delta="Locais disponíveis" deltaTone="flat" tone="amber" />
        </>}
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <RmSectionCard title={`Equipe (${filtered.length})`} icon="users" action={<input aria-label="Buscar colaborador" placeholder="Buscar por nome, cargo ou contato" value={query} onChange={event => setQuery(event.target.value)} className="w-full rounded-lg border border-amber-400/20 sm:w-56 bg-black/50 px-3 py-1.5 text-xs text-amber-50 placeholder:text-amber-100/35 focus:border-amber-400 focus:outline-none" />}>
            {loading && items.length === 0 ? <RmSkeleton rows={5} /> : items.length === 0 ? <RmEmptyState title="Nenhum colaborador cadastrado" hint="Cadastre o primeiro membro da equipe ao lado para começar a montar escalas e comissões." /> : filtered.length === 0 ? <RmEmptyState title="Nenhum resultado para a busca" hint="Tente outro nome, cargo ou telefone." action={<button type="button" className={rmGhostButton} onClick={() => setQuery('')}>Limpar busca</button>} /> : <div>
              <table className="w-full text-left text-sm">
                <thead className="text-[11px] uppercase tracking-wide text-amber-100/45"><tr><th className="px-2 py-2 sm:px-3">Nome</th><th className="hidden px-3 py-2 sm:table-cell">Cargo</th><th className="hidden px-3 py-2 md:table-cell">Contato</th><th className="px-2 py-2 text-right sm:px-3 sm:text-left">Status</th></tr></thead>
                <tbody>{filtered.map(item => <tr key={item.id} className="border-t border-amber-400/10 hover:bg-amber-400/5">
                  <td className="px-2 py-2.5 sm:px-3"><div className="flex items-center gap-2.5"><span aria-hidden="true" className="grid h-8 w-8 shrink-0 place-items-center rounded-full border border-amber-400/30 bg-amber-400/10 text-[11px] font-black text-amber-200">{item.fullName.trim().split(/\s+/).slice(0, 2).map(part => part[0]).join('').toUpperCase()}</span><span className="font-semibold text-white">{item.fullName}</span><span className="text-[11px] text-amber-100/50 sm:hidden">{item.position || '—'}</span></div></td>
                  <td className="hidden px-3 py-2.5 text-amber-100/75 sm:table-cell">{item.position || '—'}</td>
                  <td className="hidden px-3 py-2.5 text-amber-100/65 md:table-cell">{item.phone || item.email || '—'}</td>
                  <td className="px-2 py-2.5 text-right sm:px-3 sm:text-left"><span className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase ${String(item.status ?? '').toUpperCase() === 'ACTIVE' || String(item.status ?? '').toUpperCase() === 'ATIVO' ? 'border-emerald-400/40 bg-emerald-500/10 text-emerald-300' : 'border-amber-400/30 bg-black/40 text-amber-200'}`}>{item.status || 'Ativo'}</span></td>
                </tr>)}</tbody>
              </table>
            </div>}
          </RmSectionCard>
        </div>

        <div className="space-y-4">
          <RmSectionCard title="Novo colaborador" icon="plus">
            {notice && <div role="status" className={`mb-3 rounded-lg border px-3 py-2 text-xs ${notice.kind === 'success' ? 'border-emerald-400/40 bg-emerald-500/10 text-emerald-200' : 'border-rose-400/40 bg-rose-500/10 text-rose-200'}`}>{notice.text}</div>}
            <form onSubmit={submit} noValidate className="space-y-3">
              <RmFormInput label="Nome completo" required aria-invalid={Boolean(errors.fullName)} value={form.fullName} onChange={event => setForm({ ...form, fullName: event.target.value })} />
              {errors.fullName && <p className="text-[11px] font-semibold text-rose-300">{errors.fullName}</p>}
              <RmFormSelect label="Cargo" value={form.position} onChange={event => setForm({ ...form, position: event.target.value })}>
                <option value="">Selecione o cargo</option>
                {POSITIONS.map(position => <option key={position} value={position}>{position}</option>)}
              </RmFormSelect>
              <div className="grid gap-3 sm:grid-cols-2">
                <div><RmFormInput label="Telefone" aria-invalid={Boolean(errors.phone)} value={form.phone} onChange={event => setForm({ ...form, phone: event.target.value })} />{errors.phone && <p className="mt-1 text-[11px] font-semibold text-rose-300">{errors.phone}</p>}</div>
                <div><RmFormInput label="E-mail" type="email" aria-invalid={Boolean(errors.email)} value={form.email} onChange={event => setForm({ ...form, email: event.target.value })} />{errors.email && <p className="mt-1 text-[11px] font-semibold text-rose-300">{errors.email}</p>}</div>
              </div>
              <RmFormSelect label="Unidade" value={form.unitId} onChange={event => setForm({ ...form, unitId: event.target.value })}>
                <option value="">Unidade padrão do acesso</option>
                {units.map(unit => <option key={unit.id} value={unit.id}>{unit.name}</option>)}
              </RmFormSelect>
              <button type="submit" className={`${rmPrimaryButton} w-full justify-center`} disabled={saving}>{saving ? 'Cadastrando…' : 'Cadastrar colaborador'}</button>
            </form>
          </RmSectionCard>

          <RmQuickActions
            title="Gestão de pessoas"
            actions={[
              { href: '/shifts', icon: 'clock', label: 'Escalas', hint: `${openShifts} em aberto` },
              { href: '/commissions', icon: 'moneybag', label: 'Comissões', hint: 'Regras e fechamentos' },
              { href: '/users', icon: 'gear', label: 'Usuários', hint: 'Acessos e permissões' },
              { href: '/network', icon: 'columns', label: 'Rede', hint: 'Unidades e comparação' },
            ]}
          />
          <div className={`${rmPanelInset} p-3 text-xs text-amber-100/60`}>
            <p className="font-bold text-amber-200">Precisa de mais detalhes?</p>
            <p className="mt-1">Veja o desempenho individual em <Link href="/commissions" className="text-amber-300 hover:underline">Comissões</Link> e as escalas em <Link href="/shifts" className="text-amber-300 hover:underline">Escalas</Link>.</p>
          </div>
        </div>
      </div>
    </div>
  </AppShell>;
}
