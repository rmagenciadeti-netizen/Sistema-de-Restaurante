'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from '../../components/nav-link';
import { api, errorMessage, type Tenant } from '../../lib/api';
import { maskCnpj } from '../../lib/cnpj';
import { areaFromQuery, contractAreas, dateBr, dateTimeBr, eventLabel, type ContractArea } from '../../lib/contracts';
import type { ContractCounts, ContractEvent, ContractListRow, Page, Problem } from '../../lib/types-contracts';
import { AppShell, buttonClass, Field, Notice, secondaryButtonClass, Select } from '../../components/app-shell';
import { Badge, DataTable, EmptyState, PageHeader, PanelSkeleton, Tabs } from '../../components/ui';
import { Modal, SignatureBadge, StatusBadge, ViewerDialog } from '../../components/contracts/dialogs';
import { TemplateEditor } from '../../components/contracts/template-editor';

const PAGE_SIZE = 20;
type EventRow = ContractEvent & { contract: { id: string; number: string; kind: string; clientName: string } };
const sectionLabels: Record<string, string> = { empresa: 'Dados da empresa', endereco: 'Endereço', responsavel: 'Responsável legal', financeiro: 'Responsável financeiro', comercial: 'Condições comerciais e licença', modelo: 'Modelo do contrato' };

// Company picker that shows what is still missing before a contract can be generated (same checks the API enforces).
function NewContractDialog({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const [tenants, setTenants] = useState<Tenant[]>([]); const [tenantId, setTenantId] = useState('');
  const [problems, setProblems] = useState<Problem[] | null>(null); const [approved, setApproved] = useState(true); const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  useEffect(() => { api<{ items: Tenant[] }>('/tenants').then(result => setTenants(result.items)).catch(cause => setError(errorMessage(cause, 'Erro ao carregar empresas.'))); }, []);
  async function pick(id: string) {
    setTenantId(id); setProblems(null); setError('');
    if (!id) return;
    try { const result = await api<{ ready: boolean; problems: Problem[]; templateApproved: boolean }>(`/company-registry/${id}/readiness`); setProblems(result.problems); setApproved(result.templateApproved); }
    catch (cause) { setError(errorMessage(cause, 'Erro ao conferir o cadastro.')); }
  }
  async function generate() {
    setBusy(true); setError('');
    try { const result = await api<{ id: string }>('/contracts', { method: 'POST', body: JSON.stringify({ tenantId }) }); router.push(`/contracts/${result.id}`); }
    catch (cause) { setError(errorMessage(cause, 'Não foi possível gerar o contrato.')); setBusy(false); }
  }
  const grouped = (problems ?? []).reduce<Record<string, Problem[]>>((acc, item) => { (acc[item.section] ??= []).push(item); return acc; }, {});
  return <Modal title="Novo contrato" onClose={onClose} footer={<><button type="button" className={secondaryButtonClass} onClick={onClose}>Cancelar</button><button type="button" className={buttonClass} disabled={!tenantId || problems === null || problems.length > 0 || busy} onClick={() => void generate()}>{busy ? 'Gerando…' : 'Gerar contrato'}</button></>}>
    {error && <Notice message={error} />}
    <p className="mb-3 text-sm text-slate-600">O contrato é gerado automaticamente com os dados do cadastro empresarial, a licença e as condições comerciais da empresa, e fica salvo no cadastro dela para conferência antes do envio.</p>
    <Select label="Empresa" value={tenantId} onChange={event => void pick(event.target.value)}><option value="">Selecione…</option>{tenants.map(item => <option key={item.id} value={item.id}>{item.name}{item.company?.document ? ` — ${item.company.document}` : ''}</option>)}</Select>
    {tenantId && problems === null && !error && <div className="mt-4"><PanelSkeleton lines={3} label="Conferindo o cadastro…" /></div>}
    {problems && problems.length === 0 && <Notice kind="success" message={approved ? 'Cadastro completo: o contrato pode ser gerado e enviado.' : 'Cadastro completo. O modelo ainda não teve a revisão jurídica aprovada: o PDF sairá como MINUTA e só poderá ser enviado depois da aprovação.'} />}
    {problems && problems.length > 0 && <div className="mt-4 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm" role="alert">
      <p className="font-semibold text-amber-900">Faltam informações obrigatórias — o contrato não pode ser gerado:</p>
      {Object.entries(grouped).map(([section, items]) => <div key={section} className="mt-3"><p className="text-xs font-bold uppercase tracking-wide text-amber-800">{sectionLabels[section] ?? section}</p><ul className="ml-4 list-disc text-amber-900">{items.map(item => <li key={item.field}>{item.message}</li>)}</ul></div>)}
      <div className="mt-4 flex flex-wrap gap-3 text-xs font-semibold">
        <Link className="text-brand-700 underline" href={`/companies?edit=${tenantId}`}>Abrir cadastro da empresa</Link><Link className="text-brand-700 underline" href="/licenses">Clientes e assinaturas</Link><Link className="text-brand-700 underline" href="/contracts?tab=template">Modelo do contrato</Link>
      </div>
    </div>}
  </Modal>;
}

function ContractsContent({ initial }: { initial: ContractArea }) {
  const [area, setArea] = useState<ContractArea>(initial);
  const [q, setQ] = useState(''); const [from, setFrom] = useState(''); const [to, setTo] = useState(''); const [page, setPage] = useState(1);
  const [data, setData] = useState<Page<ContractListRow> | null>(null); const [counts, setCounts] = useState<ContractCounts | null>(null); const [events, setEvents] = useState<Page<EventRow> | null>(null);
  const [message, setMessage] = useState(''); const [creating, setCreating] = useState(false); const [viewing, setViewing] = useState<ContractListRow | null>(null);

  const load = useCallback(async () => {
    if (area === 'template') return;
    const filters = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE), ...(q.trim() ? { q: q.trim() } : {}), ...(from ? { from } : {}), ...(to ? { to } : {}) });
    try {
      if (area === 'history') { setEvents(await api<Page<EventRow>>(`/contracts/events?${filters}`)); return; }
      const scope = area === 'ADDENDA' ? { kind: 'ADDENDUM' } : { kind: 'CONTRACT', ...(area !== 'ALL' ? { status: area } : {}) };
      const result = await api<Page<ContractListRow> & { counts: ContractCounts }>(`/contracts?${new URLSearchParams({ ...Object.fromEntries(filters), ...scope })}`);
      setData(result); setCounts(result.counts); setMessage('');
    } catch (cause) { setMessage(errorMessage(cause, 'Erro ao carregar os contratos.')); }
  }, [area, page, q, from, to]);
  useEffect(() => { const timer = setTimeout(() => void load(), q ? 250 : 0); return () => clearTimeout(timer); }, [load, q]);

  const tabs = contractAreas.map(item => ({ key: item.key, label: counts && item.key in counts ? `${item.label} (${counts[item.key as keyof ContractCounts]})` : item.label }));
  const filtersVisible = area !== 'template';
  const total = area === 'history' ? events?.total ?? 0 : data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return <AppShell title="Gestão de contratos">
    <PageHeader title="Gestão de contratos" subtitle="Contratos de licenciamento SaaS, aditivos, assinatura eletrônica e histórico documental de cada cliente."
      actions={<><Link href="/signatures" className="rounded-xl border border-brand-400/60 px-3 py-2 text-sm font-semibold text-brand-300 hover:bg-white/10">🖋️ Gestão de assinaturas</Link><button type="button" className={buttonClass} onClick={() => setCreating(true)}>＋ Novo contrato</button></>} />
    {message && <Notice message={message} />}
    <Tabs wrap tabs={tabs} value={area} onChange={key => { setArea(key); setPage(1); setData(null); setEvents(null); window.history.replaceState(null, '', `/contracts?tab=${key}`); }} label="Áreas de contratos" />
    {filtersVisible && <form className="mb-4 grid gap-3 rounded-2xl border border-brand-500/30 bg-white p-4 sm:grid-cols-2 xl:grid-cols-4" onSubmit={event => { event.preventDefault(); setPage(1); void load(); }}>
      <Field label="Cliente, CNPJ ou nº do contrato" value={q} onChange={event => { setQ(event.target.value); setPage(1); }} placeholder="Buscar…" />
      <Field label="Criado a partir de" type="date" value={from} onChange={event => { setFrom(event.target.value); setPage(1); }} />
      <Field label="Criado até" type="date" value={to} onChange={event => { setTo(event.target.value); setPage(1); }} />
      <div className="flex items-end gap-2"><button type="button" className={secondaryButtonClass} onClick={() => { setQ(''); setFrom(''); setTo(''); setPage(1); }}>Limpar filtros</button></div>
    </form>}

    {area === 'template' && <TemplateEditor />}

    {area === 'history' && (events ? (events.items.length === 0 ? <EmptyState icon="🕓" title="Nenhuma alteração registrada" hint="As ações sobre contratos e assinaturas aparecem aqui." /> :
      <DataTable columns={[{ label: 'Data e hora' }, { label: 'Documento' }, { label: 'Evento' }, { label: 'Responsável' }, { label: 'IP' }]} footer={`${events.total} registro(s)`}>
        {events.items.map(item => <tr key={item.id}><td className="whitespace-nowrap">{dateTimeBr(item.createdAt)}</td><td><Link className="font-semibold text-brand-700 underline" href={`/contracts/${item.contract.id}`}>{item.contract.number}</Link><div className="text-xs text-slate-500">{item.contract.clientName}</div></td><td>{eventLabel(item.type)}</td><td>{item.actorType === 'USER' ? item.actorName ?? 'Administrador' : item.actorType === 'SIGNER' ? 'Signatário' : 'Sistema'}</td><td className="text-xs text-slate-500">{item.ip ?? '—'}</td></tr>)}
      </DataTable>) : <PanelSkeleton lines={6} />)}

    {area !== 'template' && area !== 'history' && (data ? (data.items.length === 0 ? <EmptyState icon="📄" title="Nenhum documento nesta área" hint={q || from || to ? 'Ajuste os filtros para ver outros resultados.' : 'Use “Novo contrato” para gerar o contrato de um cliente com cadastro completo.'} action={<button type="button" className={buttonClass} onClick={() => setCreating(true)}>＋ Novo contrato</button>} /> :
      <DataTable columns={[{ label: 'Número' }, { label: 'Cliente' }, { label: 'Versão' }, { label: 'Situação' }, { label: 'Assinatura' }, { label: 'Envio' }, { label: 'Vigência' }, { label: 'Ações', className: 'text-right' }]} footer={`${data.total} documento(s)`}>
        {data.items.map(item => { const sig = item.signatures[0]; return <tr key={item.id}>
          <td className="whitespace-nowrap font-semibold"><Link className="text-brand-700 underline" href={`/contracts/${item.id}`}>{item.number}</Link>{item.kind === 'ADDENDUM' && <div className="text-xs font-normal text-slate-500">Aditivo de {item.parent?.number}</div>}</td>
          <td><div className="font-medium">{item.clientName}</div><div className="text-xs text-slate-500">CNPJ {item.clientCnpj.length === 14 ? maskCnpj(item.clientCnpj) : item.clientCnpj}</div></td>
          <td>v{item.currentVersion}</td><td><StatusBadge status={item.status} /></td>
          <td>{sig ? <><SignatureBadge status={sig.status} /><div className="mt-0.5 text-xs text-slate-500">{sig.status === 'SIGNED' ? dateTimeBr(sig.signedAt) : `até ${dateBr(sig.expiresAt)}`}</div></> : <span className="text-xs text-slate-400">—</span>}</td>
          <td className="whitespace-nowrap text-xs">{item.sentAt ? dateBr(item.sentAt) : <Badge>Não enviado</Badge>}</td>
          <td className="whitespace-nowrap text-xs">{item.startsAt ? `${dateBr(item.startsAt)} → ${item.endsAt ? dateBr(item.endsAt) : 'indeterminado'}` : '—'}</td>
          <td className="whitespace-nowrap text-right"><button type="button" className="mr-3 text-xs font-semibold text-brand-700 underline" onClick={() => setViewing(item)}>Visualizar</button><Link className="text-xs font-semibold text-brand-700 underline" href={`/contracts/${item.id}`}>Abrir</Link></td>
        </tr>; })}
      </DataTable>) : !message && <PanelSkeleton lines={7} />)}

    {area !== 'template' && pages > 1 && <nav aria-label="Paginação" className="mt-4 flex items-center justify-center gap-3 text-sm"><button type="button" className={secondaryButtonClass} disabled={page <= 1} onClick={() => setPage(page - 1)}>‹ Anterior</button><span>Página {page} de {pages}</span><button type="button" className={secondaryButtonClass} disabled={page >= pages} onClick={() => setPage(page + 1)}>Próxima ›</button></nav>}
    {creating && <NewContractDialog onClose={() => setCreating(false)} />}
    {viewing && <ViewerDialog target={{ id: viewing.id, number: viewing.number, version: viewing.currentVersion, signed: viewing.status === 'SIGNED' }} onClose={() => setViewing(null)} />}
  </AppShell>;
}

// Keyed by the sidebar's ?tab= so each entry opens its own area.
function ContractsRoute() {
  const requested = useSearchParams().get('tab');
  return <ContractsContent key={requested ?? ''} initial={areaFromQuery(requested)} />;
}

export default function ContractsPage() { return <Suspense fallback={null}><ContractsRoute /></Suspense>; }
