'use client';

import { useCallback, useState } from 'react';
import { api, errorMessage, formatDateTime } from '../../lib/api';
import { useAutoLoad } from '../../lib/use-auto-load';
import { AppShell, buttonClass, Field, Notice, panelClass, secondaryButtonClass } from '../../components/app-shell';
import { Badge, DataTable, EmptyState, PageHeader, StatCard } from '../../components/ui';

type Overview = {
  provider: { status: string; source: string; provider: string | null; model: string | null; validatedAt: string | null; lastError: string | null };
  connections: { id: string; name: string; kind: string; status: string; protocol: string; model: string | null; endpoint: string; lastContactAt: string | null; lastError: string | null }[];
  servers: { id: string; name: string; role: string; host: string; endpoint: string | null; status: string; lastSeenAt: string | null }[];
  agents: { total: number; byStatus: Record<string, number> };
  knowledge: number;
  runs24h: Record<string, number>;
  versions: Record<string, number>;
  provisionings: { id: string; tenantName: string; status: string; trigger: string; startedAt: string; error: string | null }[];
  recentRuns: RunRow[];
  recentFailures: { id: string; tenantId: string; agentKey: string; status: string; error: string | null; createdAt: string }[];
};
type RunRow = { id: string; tenantId: string; tenantName?: string; agentKey: string; operation: string; status: string; question?: string | null; answer?: string | null; model?: string | null; latencyMs: number | null; error: string | null; createdAt: string };
type Connection = { id: string; name: string; kind: string; endpoint: string; protocol: string; model: string | null; hasKey: boolean; apiKeyHint: string | null; status: string; authStatus: string; lastContactAt: string | null; lastError: string | null; version: string | null; homologatedAt: string | null };
type Agent = { id: string; tenantId: string; tenantName: string; key: string; name: string; category: string; module: string | null; channel: string; status: string; version: number; systemPrompt: string | null; model: string | null; connection: { id: string; name: string; status: string } | null; lastRunAt: string | null; lastError: string | null; counts: { runs: number; memories: number; versions: number } };
type Version = { id: string; version: number; changeType: string; status: string; summary: string | null; createdAt: string; publishedAt: string | null };
type Knowledge = { id: string; scope: string; title: string; category: string; content: string; active: boolean; version: number; updatedAt: string };
type TenantOption = { id: string; name: string; slug: string };
type Health = { status: string; checks: { name: string; status: string; detail: string }[] };
type Usage = { days: number; entries: { provider: string | null; model: string | null; calls: number; inputTokens: number; outputTokens: number; estimatedCost: number | null }[]; totals: { calls: number; tokens: number; estimatedCost: number | null; unpricedModels: number }; note: string | null };
type Updates = { versions: { id: string; agentName: string; tenantName: string; version: number; changeType: string; status: string; summary: string | null; createdAt: string }[] };

const STATUS_TEXT: Record<string, string> = {
  CONNECTED: 'Conectada', DISCONNECTED: 'Desconectada', SUSPENDED: 'Suspensa', ERROR: 'Erro', PROVISIONED: 'Provisionado', RUNNING: 'Executando', PAUSED: 'Pausado',
  CANDIDATE: 'Candidata', HOMOLOGATED: 'Homologada', PUBLISHED: 'Publicada', SUPERSEDED: 'Substituída', ROLLED_BACK: 'Revertida', COMPLETED: 'Concluído', FAILED: 'Falhou', ONLINE: 'Online', OFFLINE: 'Offline', OK: 'OK', WARN: 'Atenção', DEGRADED: 'Degradado',
};
const tone = (status: string): 'green' | 'red' | 'amber' | 'blue' | 'neutral' =>
  ['CONNECTED', 'PUBLISHED', 'COMPLETED', 'ONLINE', 'OK', 'SUCCESS'].includes(status) ? 'green'
    : ['ERROR', 'FAILED', 'OFFLINE', 'SUSPENDED', 'DENIED'].includes(status) ? 'red'
      : ['CANDIDATE', 'WARN', 'DEGRADED', 'HOMOLOGATED', 'PAUSED'].includes(status) ? 'amber'
        : ['PROVISIONED', 'RUNNING'].includes(status) ? 'blue' : 'neutral';
const label = (status: string) => STATUS_TEXT[status] ?? status;

// RM Painel Admin: Central de Inteligencia Artificial -> RM AI Core. Master-only screen; connections, servers,
// agents, knowledge, executions and costs of every restaurant. Secrets are never displayed.
export default function AiCorePage() {
  const [tab, setTab] = useState<'overview' | 'connections' | 'servers' | 'agents' | 'knowledge' | 'runs' | 'usage' | 'updates'>('overview');
  const [overview, setOverview] = useState<Overview | null>(null);
  const [health, setHealth] = useState<Health | null>(null);
  const [connections, setConnections] = useState<Connection[]>([]);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [versions, setVersions] = useState<Record<string, Version[]>>({});
  const [knowledge, setKnowledge] = useState<Knowledge[]>([]);
  const [runs, setRuns] = useState<RunRow[]>([]);
  const [usage, setUsage] = useState<Usage | null>(null);
  const [updates, setUpdates] = useState<Updates | null>(null);
  const [tenants, setTenants] = useState<TenantOption[]>([]);
  const [tenantFilter, setTenantFilter] = useState('');
  const [notice, setNotice] = useState<{ text: string; kind: 'error' | 'success' } | null>(null);
  const [busy, setBusy] = useState(false);
  const [connForm, setConnForm] = useState({ name: '', kind: 'EXTERNAL_GATEWAY', protocol: 'OPENAI_COMPATIBLE', endpoint: '', model: '', apiKey: '' });
  const [serverForm, setServerForm] = useState({ name: '', role: 'GATEWAY', host: '', endpoint: '' });
  const [knForm, setKnForm] = useState({ tenantId: '', title: '', category: 'GERAL', content: '' });
  const [testQuestion, setTestQuestion] = useState<Record<string, string>>({});
  const [versionForm, setVersionForm] = useState<Record<string, { summary: string; systemPrompt: string }>>({});

  const fail = (cause: unknown, fallback: string) => setNotice({ text: errorMessage(cause, fallback), kind: 'error' });
  const load = useCallback(async () => {
    try {
      const [ov, hl, cs, ts] = await Promise.all([api<Overview>('/platform/ai-core/overview'), api<Health>('/platform/ai-core/health'), api<{ items: Connection[] }>('/platform/ai-core/connections'), api<{ items: TenantOption[] }>('/platform/ai-core/tenants')]);
      setOverview(ov); setHealth(hl); setConnections(cs.items); setTenants(ts.items);
    } catch (cause) { fail(cause, 'Falha ao carregar o RM AI Core'); }
  }, []);
  useAutoLoad(load, 30_000);

  async function loadTab(next: typeof tab) {
    setTab(next); setNotice(null);
    try {
      if (next === 'agents') setAgents((await api<{ items: Agent[] }>(`/platform/ai-core/agents${tenantFilter ? `?tenantId=${tenantFilter}` : ''}`)).items);
      else if (next === 'knowledge') setKnowledge((await api<{ items: Knowledge[] }>(`/platform/ai-core/knowledge${tenantFilter ? `?tenantId=${tenantFilter}` : ''}`)).items);
      else if (next === 'runs') setRuns((await api<{ items: RunRow[] }>(`/platform/ai-core/runs${tenantFilter ? `?tenantId=${tenantFilter}` : ''}`)).items);
      else if (next === 'usage') setUsage(await api<Usage>('/platform/ai-core/usage?days=7'));
      else if (next === 'updates') setUpdates(await api<Updates>('/platform/ai-core/updates'));
    } catch (cause) { fail(cause, 'Falha ao carregar a aba'); }
  }

  async function run(action: () => Promise<string>, then?: () => Promise<void>) {
    setBusy(true); setNotice(null);
    try { const text = await action(); if (then) await then(); setNotice({ text, kind: 'success' }); } catch (cause) { fail(cause, 'A operação falhou'); } finally { setBusy(false); await load(); }
  }
  const refreshTab = async () => { await loadTab(tab); };

  const createConnection = (event: React.FormEvent) => {
    event.preventDefault();
    return run(async () => {
      await api('/platform/ai-core/connections', { method: 'POST', body: JSON.stringify({ ...connForm, model: connForm.model || null, apiKey: connForm.apiKey || null }) });
      setConnForm({ name: '', kind: 'EXTERNAL_GATEWAY', protocol: 'OPENAI_COMPATIBLE', endpoint: '', model: '', apiKey: '' });
      return 'Conexão externa cadastrada. Use "Testar" para validar com uma chamada real.';
    }, async () => { setConnections((await api<{ items: Connection[] }>('/platform/ai-core/connections')).items); });
  };
  const connectionAction = (id: string, action: 'test' | 'suspend' | 'reactivate' | 'disconnect' | 'delete') => run(async () => {
    if (action === 'delete') { await api(`/platform/ai-core/connections/${id}`, { method: 'DELETE' }); return 'Conexão removida.'; }
    if (action === 'test') { const result = await api<{ ok: boolean; probe: { detail: string; latencyMs: number; models: string[] } }>(`/platform/ai-core/connections/${id}/test`, { method: 'POST' }); return `${result.probe.detail} (${result.probe.latencyMs} ms${result.probe.models.length ? `, ${result.probe.models.length} modelo(s)` : ''})`; }
    await api(`/platform/ai-core/connections/${id}/state`, { method: 'POST', body: JSON.stringify({ action }) });
    return 'Estado da conexão atualizado.';
  }, async () => { setConnections((await api<{ items: Connection[] }>('/platform/ai-core/connections')).items); });

  const createServer = (event: React.FormEvent) => {
    event.preventDefault();
    return run(async () => { await api('/platform/ai-core/servers', { method: 'POST', body: JSON.stringify({ ...serverForm, endpoint: serverForm.endpoint || null }) }); setServerForm({ name: '', role: 'GATEWAY', host: '', endpoint: '' }); return 'Servidor cadastrado.'; }, refreshTab);
  };
  const serverAction = (id: string, action: 'check' | 'delete') => run(async () => {
    if (action === 'delete') { await api(`/platform/ai-core/servers/${id}`, { method: 'DELETE' }); return 'Servidor removido.'; }
    const result = await api<{ ok: boolean; detail: string; latencyMs: number }>(`/platform/ai-core/servers/${id}/check`, { method: 'POST' });
    return `${result.detail} (${result.latencyMs} ms)`;
  }, refreshTab);

  const agentAction = (id: string, action: 'pause' | 'resume' | 'test' | 'versions') => run(async () => {
    if (action === 'pause') { await api(`/platform/ai-core/agents/${id}`, { method: 'PATCH', body: JSON.stringify({ status: 'PAUSED' }) }); return 'Agente pausado.'; }
    if (action === 'resume') { await api(`/platform/ai-core/agents/${id}`, { method: 'PATCH', body: JSON.stringify({ status: 'PROVISIONED' }) }); return 'Agente reativado.'; }
    if (action === 'versions') { setVersions(current => ({ ...current, [id]: current[id] ?? [] })); setVersions(current => ({ ...current })); const items = (await api<{ items: Version[] }>(`/platform/ai-core/agents/${id}/versions`)).items; setVersions(current => ({ ...current, [id]: items })); return 'Versões carregadas.'; }
    const result = await api<{ ok: boolean; result: { answer: string; source: string; latencyMs: number } }>(`/platform/ai-core/agents/${id}/test`, { method: 'POST', body: JSON.stringify({ question: testQuestion[id] || undefined }) });
    return result.result.answer;
  }, refreshTab);

  const createVersion = (agentId: string) => {
    const form = versionForm[agentId] ?? { summary: '', systemPrompt: '' };
    return run(async () => {
      await api(`/platform/ai-core/agents/${agentId}/versions`, { method: 'POST', body: JSON.stringify({ summary: form.summary || 'Ajuste do prompt', changeType: 'PROMPT', ...(form.systemPrompt ? { systemPrompt: form.systemPrompt } : {}) }) });
      setVersionForm(current => ({ ...current, [agentId]: { summary: '', systemPrompt: '' } }));
      const items = (await api<{ items: Version[] }>(`/platform/ai-core/agents/${agentId}/versions`)).items;
      setVersions(current => ({ ...current, [agentId]: items }));
      return 'Versão candidata criada. Homologue e publique para aplicar.';
    });
  };
  const versionAction = (agentId: string, versionId: string, action: 'homologate' | 'publish' | 'rollback') => run(async () => {
    await api(`/platform/ai-core/versions/${versionId}/${action}`, { method: 'POST' });
    const items = (await api<{ items: Version[] }>(`/platform/ai-core/agents/${agentId}/versions`)).items;
    setVersions(current => ({ ...current, [agentId]: items }));
    return action === 'homologate' ? 'Versão homologada.' : action === 'publish' ? 'Versão publicada no agente.' : 'Versão anterior restaurada.';
  }, refreshTab);

  const createKnowledge = (event: React.FormEvent) => {
    event.preventDefault();
    return run(async () => {
      await api('/platform/ai-core/knowledge', { method: 'POST', body: JSON.stringify({ ...knForm, tenantId: knForm.tenantId || null }) });
      setKnForm({ tenantId: knForm.tenantId, title: '', category: 'GERAL', content: '' });
      setKnowledge((await api<{ items: Knowledge[] }>(`/platform/ai-core/knowledge${tenantFilter ? `?tenantId=${tenantFilter}` : ''}`)).items);
      return 'Conteúdo salvo na base de conhecimento.';
    });
  };
  const knowledgeAction = (id: string, action: 'toggle' | 'delete', active?: boolean) => run(async () => {
    if (action === 'delete') await api(`/platform/ai-core/knowledge/${id}`, { method: 'DELETE' });
    else await api(`/platform/ai-core/knowledge/${id}`, { method: 'PATCH', body: JSON.stringify({ active: !active }) });
    setKnowledge((await api<{ items: Knowledge[] }>(`/platform/ai-core/knowledge${tenantFilter ? `?tenantId=${tenantFilter}` : ''}`)).items);
    return action === 'delete' ? 'Conteúdo removido.' : 'Conteúdo atualizado.';
  });

  const provision = (tenantId?: string) => run(async () => {
    if (tenantId) {
      const result = await api<{ ok: boolean; result: { created: string[]; existing: string[]; suspended: string[] } }>('/platform/ai-core/provision', { method: 'POST', body: JSON.stringify({ tenantId }) });
      return `Provisionamento: ${result.result.created.length} criado(s), ${result.result.existing.length} existente(s), ${result.result.suspended.length} suspenso(s).`;
    }
    const result = await api<{ ok: boolean; tenants: number; completed: number; failed: number }>('/platform/ai-core/provision', { method: 'POST', body: JSON.stringify({}) });
    return `Provisionamento executado em ${result.tenants} empresa(s): ${result.completed} concluída(s), ${result.failed} falha(s).`;
  });

  const tabs: { key: typeof tab; text: string }[] = [
    { key: 'overview', text: 'Visão geral' }, { key: 'connections', text: 'Conexões externas' }, { key: 'servers', text: 'Servidores' }, { key: 'agents', text: 'Agentes' },
    { key: 'knowledge', text: 'Conhecimento' }, { key: 'runs', text: 'Execuções e logs' }, { key: 'usage', text: 'Consumo e custos' }, { key: 'updates', text: 'Atualizações e homologação' },
  ];

  return <AppShell title="RM AI Core">
    <PageHeader title="Central de Inteligência Artificial — RM AI Core" subtitle="Conexões externas, servidores, agentes por restaurante, memória, conhecimento, homologação, execuções e consumo. Uso exclusivo do administrador master; chaves nunca são exibidas." />
    {notice && <Notice message={notice.text} kind={notice.kind} />}
    <div className="mb-4 flex flex-wrap gap-2">{tabs.map(item => <button key={item.key} type="button" className={tab === item.key ? buttonClass : secondaryButtonClass} onClick={() => void loadTab(item.key)}>{item.text}</button>)}</div>

    {tab === 'overview' && <div className="grid gap-4">
      <section className={panelClass}>
        <div className="mb-3 flex flex-wrap items-center gap-3"><h2 className="text-base font-bold">Saúde do RM AI Core</h2>{health && <Badge tone={health.status === 'OK' ? 'green' : 'amber'}>{label(health.status)}</Badge>}</div>
        {health ? <ul className="grid gap-2 text-sm">{health.checks.map(check => <li key={check.name} className="flex flex-wrap items-center gap-2"><Badge tone={tone(check.status)}>{label(check.status)}</Badge><strong>{check.name}</strong><span className="text-slate-600">{check.detail}</span></li>)}</ul> : <EmptyState title="Carregando…" />}
      </section>
      {overview && <>
        <div className="grid gap-3 sm:grid-cols-4">
          <StatCard label="Agentes provisionados" value={overview.agents.total} />
          <StatCard label="Conexões externas" value={overview.connections.length} />
          <StatCard label="Conteúdos na base" value={overview.knowledge} />
          <StatCard label="Execuções (24 h)" value={Object.values(overview.runs24h).reduce((sum, value) => sum + value, 0)} />
        </div>
        <section className={panelClass}>
          <h2 className="mb-2 text-base font-bold">Provedor RM de IA</h2>
          <p className="text-sm text-slate-600">{overview.provider.source === 'none' ? 'Nenhum modelo configurado em Serviços da plataforma; a inteligência responde com análises determinísticas.' : `${overview.provider.provider ?? 'RM'}${overview.provider.model ? ` / ${overview.provider.model}` : ''} — ${label(overview.provider.status)}${overview.provider.lastError ? ` (último erro: ${overview.provider.lastError})` : ''}`}</p>
          <p className="mt-1 text-xs text-slate-500">O modelo é configurado exclusivamente em "Inteligência do RM e WhatsApp"; o cliente não gerencia provedor, chaves nem servidores.</p>
        </section>
        <section className={panelClass}>
          <div className="mb-3 flex flex-wrap items-center gap-2"><h2 className="text-base font-bold">Provisionamento automático</h2><button type="button" className={buttonClass} disabled={busy} onClick={() => void provision()}>Provisionar todas as empresas</button></div>
          {overview.provisionings.length === 0 ? <EmptyState title="Nenhum provisionamento registrado" /> : <DataTable columns={[{ label: 'Empresa' }, { label: 'Situação' }, { label: 'Origem' }, { label: 'Início' }, { label: 'Erro' }]}>
            {overview.provisionings.map(item => <tr key={item.id}><td>{item.tenantName}</td><td><Badge tone={tone(item.status)}>{label(item.status)}</Badge></td><td>{item.trigger}</td><td>{formatDateTime(item.startedAt)}</td><td className="text-xs">{item.error ?? '—'}</td></tr>)}
          </DataTable>}
        </section>
        <section className={panelClass}>
          <h2 className="mb-2 text-base font-bold">Falhas recentes (24 h)</h2>
          {overview.recentFailures.length === 0 ? <EmptyState title="Nenhuma falha recente" /> : <ul className="grid gap-1 text-sm">{overview.recentFailures.map(item => <li key={item.id}>{formatDateTime(item.createdAt)} — {item.agentKey} ({label(item.status)}): {item.error ?? 'sem detalhe'}</li>)}</ul>}
        </section>
      </>}
    </div>}

    {tab === 'connections' && <div className="grid gap-4">
      <section className={panelClass}>
        <h2 className="mb-3 text-base font-bold">Nova conexão externa de IA</h2>
        <form onSubmit={createConnection} className="grid gap-3 sm:grid-cols-2">
          <Field label="Nome" required value={connForm.name} onChange={event => setConnForm({ ...connForm, name: event.target.value })} />
          <Field label="Endereço (https://...)" required placeholder="https://ia.suaempresa.com.br/v1" value={connForm.endpoint} onChange={event => setConnForm({ ...connForm, endpoint: event.target.value })} />
          <label className="grid gap-1 text-sm"><span>Tipo</span><select value={connForm.kind} onChange={event => setConnForm({ ...connForm, kind: event.target.value })} className="rounded-lg border border-slate-300 px-3 py-2"><option value="EXTERNAL_GATEWAY">Gateway externo</option><option value="OLLAMA_VPS">Ollama em VPS</option><option value="CUSTOM_AGENT">Agente personalizado</option><option value="RM_INFERENCE">Inferência RM</option></select></label>
          <label className="grid gap-1 text-sm"><span>Protocolo</span><select value={connForm.protocol} onChange={event => setConnForm({ ...connForm, protocol: event.target.value })} className="rounded-lg border border-slate-300 px-3 py-2"><option value="OPENAI_COMPATIBLE">Compatível com OpenAI</option><option value="OLLAMA">Ollama</option><option value="RM_GATEWAY">Gateway RM</option></select></label>
          <Field label="Modelo (opcional)" value={connForm.model} onChange={event => setConnForm({ ...connForm, model: event.target.value })} />
          <Field label="Chave de API (opcional, fica criptografada)" type="password" autoComplete="off" value={connForm.apiKey} onChange={event => setConnForm({ ...connForm, apiKey: event.target.value })} />
          <div className="sm:col-span-2"><button className={buttonClass} disabled={busy}>Cadastrar conexão</button></div>
        </form>
        <p className="mt-2 text-xs text-slate-500">A chave é selada no servidor e nunca volta na resposta; teste com uma chamada real antes de vincular agentes.</p>
      </section>
      <section className={panelClass}>
        <h2 className="mb-3 text-base font-bold">Conexões cadastradas</h2>
        {connections.length === 0 ? <EmptyState title="Nenhuma conexão externa cadastrada" /> : <DataTable columns={[{ label: 'Conexão' }, { label: 'Situação' }, { label: 'Autenticação' }, { label: 'Último contato' }, { label: 'Ações' }]}>
          {connections.map(item => <tr key={item.id}><td>{item.name}<div className="text-xs text-slate-500">{item.kind} · {item.endpoint}{item.model ? ` · ${item.model}` : ''}{item.hasKey ? ` · chave ${item.apiKeyHint}` : ''}</div></td><td><Badge tone={tone(item.status)}>{label(item.status)}</Badge>{item.lastError && <div className="text-xs text-red-600">{item.lastError}</div>}</td><td>{item.authStatus}</td><td>{item.lastContactAt ? formatDateTime(item.lastContactAt) : '—'}</td><td className="flex flex-wrap gap-1"><button type="button" className={secondaryButtonClass} disabled={busy} onClick={() => void connectionAction(item.id, 'test')}>Testar</button><button type="button" className={secondaryButtonClass} disabled={busy} onClick={() => void connectionAction(item.id, item.status === 'SUSPENDED' ? 'reactivate' : 'suspend')}>{item.status === 'SUSPENDED' ? 'Reativar' : 'Suspender'}</button><button type="button" className={secondaryButtonClass} disabled={busy} onClick={() => void connectionAction(item.id, 'disconnect')}>Desconectar</button><button type="button" className={secondaryButtonClass} disabled={busy} onClick={() => void connectionAction(item.id, 'delete')}>Remover</button></td></tr>)}
        </DataTable>}
      </section>
    </div>}

    {tab === 'servers' && <div className="grid gap-4">
      <section className={panelClass}>
        <h2 className="mb-3 text-base font-bold">Novo servidor</h2>
        <form onSubmit={createServer} className="grid gap-3 sm:grid-cols-2">
          <Field label="Nome" required value={serverForm.name} onChange={event => setServerForm({ ...serverForm, name: event.target.value })} />
          <Field label="Host" required placeholder="ia.suaempresa.com.br" value={serverForm.host} onChange={event => setServerForm({ ...serverForm, host: event.target.value })} />
          <label className="grid gap-1 text-sm"><span>Papel</span><select value={serverForm.role} onChange={event => setServerForm({ ...serverForm, role: event.target.value })} className="rounded-lg border border-slate-300 px-3 py-2"><option value="GATEWAY">Gateway</option><option value="INFERENCE">Inferência</option><option value="QUEUE">Fila</option><option value="DATABASE">Banco</option><option value="OTHER">Outro</option></select></label>
          <Field label="Endpoint de saúde (opcional)" placeholder="https://ia.suaempresa.com.br/health" value={serverForm.endpoint} onChange={event => setServerForm({ ...serverForm, endpoint: event.target.value })} />
          <div className="sm:col-span-2"><button className={buttonClass} disabled={busy}>Cadastrar servidor</button></div>
        </form>
      </section>
      <section className={panelClass}>
        <h2 className="mb-3 text-base font-bold">Servidores monitorados</h2>
        {(overview?.servers ?? []).length === 0 ? <EmptyState title="Nenhum servidor cadastrado" /> : <DataTable columns={[{ label: 'Servidor' }, { label: 'Situação' }, { label: 'Último sinal' }, { label: 'Ações' }]}>
          {overview!.servers.map(item => <tr key={item.id}><td>{item.name}<div className="text-xs text-slate-500">{item.role} · {item.host}{item.endpoint ? ` · ${item.endpoint}` : ''}</div></td><td><Badge tone={tone(item.status)}>{label(item.status)}</Badge></td><td>{item.lastSeenAt ? formatDateTime(item.lastSeenAt) : '—'}</td><td className="flex gap-1"><button type="button" className={secondaryButtonClass} disabled={busy} onClick={() => void serverAction(item.id, 'check')}>Verificar</button><button type="button" className={secondaryButtonClass} disabled={busy} onClick={() => void serverAction(item.id, 'delete')}>Remover</button></td></tr>)}
        </DataTable>}
      </section>
    </div>}

    {tab === 'agents' && <div className="grid gap-4">
      <section className={panelClass}>
        <div className="mb-3 flex flex-wrap items-end gap-2"><label className="grid gap-1 text-sm"><span>Empresa</span><select value={tenantFilter} onChange={event => { setTenantFilter(event.target.value); }} className="rounded-lg border border-slate-300 px-3 py-2"><option value="">Todas</option>{tenants.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label><button type="button" className={buttonClass} onClick={() => void loadTab('agents')}>Carregar agentes</button>{tenantFilter && <button type="button" className={secondaryButtonClass} disabled={busy} onClick={() => void provision(tenantFilter)}>Provisionar empresa</button>}</div>
        {agents.length === 0 ? <EmptyState title="Nenhum agente provisionado" /> : <div className="grid gap-3">{agents.map(agent => <article key={agent.id} className="rounded-xl border border-slate-200 p-3">
          <div className="flex flex-wrap items-center gap-2"><strong>{agent.name}</strong><span className="text-xs text-slate-500">{agent.tenantName} · {agent.key} · {agent.module ?? 'plataforma'} · v{agent.version}</span><Badge tone={tone(agent.status)}>{label(agent.status)}</Badge>{agent.connection && <Badge tone={tone(agent.connection.status)}>{agent.connection.name}</Badge>}</div>
          <div className="mt-1 text-xs text-slate-500">Execuções: {agent.counts.runs} · memórias: {agent.counts.memories} · versões: {agent.counts.versions}{agent.lastRunAt ? ` · última ${formatDateTime(agent.lastRunAt)}` : ''}{agent.lastError ? ` · erro: ${agent.lastError}` : ''}</div>
          <div className="mt-2 flex flex-wrap items-center gap-2"><input className="rounded-lg border border-slate-300 px-3 py-1 text-sm" placeholder="Pergunta de teste (opcional)" value={testQuestion[agent.id] ?? ''} onChange={event => setTestQuestion({ ...testQuestion, [agent.id]: event.target.value })} /><button type="button" className={secondaryButtonClass} disabled={busy} onClick={() => void agentAction(agent.id, 'test')}>Testar</button>{agent.status === 'PAUSED' || agent.status === 'SUSPENDED' ? <button type="button" className={secondaryButtonClass} disabled={busy} onClick={() => void agentAction(agent.id, 'resume')}>Reativar</button> : <button type="button" className={secondaryButtonClass} disabled={busy} onClick={() => void agentAction(agent.id, 'pause')}>Pausar</button>}<button type="button" className={secondaryButtonClass} disabled={busy} onClick={() => void agentAction(agent.id, 'versions')}>Versões</button></div>
          <details className="mt-2"><summary className="cursor-pointer text-sm">Nova versão (homologação)</summary><div className="mt-2 grid gap-2"><Field label="Resumo da mudança" value={versionForm[agent.id]?.summary ?? ''} onChange={event => setVersionForm({ ...versionForm, [agent.id]: { summary: event.target.value, systemPrompt: versionForm[agent.id]?.systemPrompt ?? '' } })} /><label className="grid gap-1 text-sm"><span>Prompt (opcional)</span><textarea rows={3} className="rounded-lg border border-slate-300 px-3 py-2" value={versionForm[agent.id]?.systemPrompt ?? ''} onChange={event => setVersionForm({ ...versionForm, [agent.id]: { summary: versionForm[agent.id]?.summary ?? '', systemPrompt: event.target.value } })} /></label><button type="button" className={secondaryButtonClass} disabled={busy} onClick={() => void createVersion(agent.id)}>Criar candidata</button></div></details>
          {(versions[agent.id]?.length ?? 0) > 0 && <ul className="mt-2 grid gap-1 text-xs">{versions[agent.id].map(version => <li key={version.id} className="flex flex-wrap items-center gap-2">v{version.version} <Badge tone={tone(version.status)}>{label(version.status)}</Badge> {version.summary ?? ''} {version.status === 'CANDIDATE' && <button type="button" className={secondaryButtonClass} disabled={busy} onClick={() => void versionAction(agent.id, version.id, 'homologate')}>Homologar</button>}{version.status === 'HOMOLOGATED' && <button type="button" className={secondaryButtonClass} disabled={busy} onClick={() => void versionAction(agent.id, version.id, 'publish')}>Publicar</button>}{version.status === 'PUBLISHED' && <button type="button" className={secondaryButtonClass} disabled={busy} onClick={() => void versionAction(agent.id, version.id, 'rollback')}>Reverter</button>}</li>)}</ul>}
        </article>)}</div>}
      </section>
    </div>}

    {tab === 'knowledge' && <div className="grid gap-4">
      <section className={panelClass}>
        <h2 className="mb-3 text-base font-bold">Novo conteúdo de conhecimento</h2>
        <form onSubmit={createKnowledge} className="grid gap-3 sm:grid-cols-2">
          <label className="grid gap-1 text-sm"><span>Empresa (vazio = base global do RM)</span><select value={knForm.tenantId} onChange={event => setKnForm({ ...knForm, tenantId: event.target.value })} className="rounded-lg border border-slate-300 px-3 py-2"><option value="">Global do RM</option>{tenants.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
          <label className="grid gap-1 text-sm"><span>Categoria</span><select value={knForm.category} onChange={event => setKnForm({ ...knForm, category: event.target.value })} className="rounded-lg border border-slate-300 px-3 py-2"><option value="GERAL">Geral</option><option value="PRODUTO">Produto</option><option value="PROCESSO">Processo</option><option value="TECNICO">Técnico</option><option value="OPERACAO">Operação</option><option value="TREINAMENTO">Treinamento</option><option value="SEGURANCA">Segurança</option></select></label>
          <Field label="Título" required value={knForm.title} onChange={event => setKnForm({ ...knForm, title: event.target.value })} />
          <label className="grid gap-1 text-sm sm:col-span-2"><span>Conteúdo</span><textarea rows={4} required className="rounded-lg border border-slate-300 px-3 py-2" value={knForm.content} onChange={event => setKnForm({ ...knForm, content: event.target.value })} /></label>
          <div className="sm:col-span-2"><button className={buttonClass} disabled={busy}>Salvar conteúdo</button></div>
        </form>
      </section>
      <section className={panelClass}>
        <h2 className="mb-3 text-base font-bold">Base de conhecimento</h2>
        {knowledge.length === 0 ? <EmptyState title="Nenhum conteúdo carregado" /> : <div className="grid gap-2">{knowledge.map(item => <article key={item.id} className="rounded-xl border border-slate-200 p-3"><div className="flex flex-wrap items-center gap-2"><strong>{item.title}</strong><Badge tone={item.scope === 'tenant' ? 'blue' : 'neutral'}>{item.scope === 'tenant' ? 'Empresa' : 'Global'}</Badge><Badge tone={item.active ? 'green' : 'neutral'}>{item.active ? 'Ativo' : 'Inativo'}</Badge><span className="text-xs text-slate-500">{item.category} · v{item.version} · {formatDateTime(item.updatedAt)}</span></div><p className="mt-1 text-sm text-slate-600">{item.content.slice(0, 240)}{item.content.length > 240 ? '…' : ''}</p><div className="mt-2 flex gap-1"><button type="button" className={secondaryButtonClass} disabled={busy} onClick={() => void knowledgeAction(item.id, 'toggle', item.active)}>{item.active ? 'Desativar' : 'Ativar'}</button><button type="button" className={secondaryButtonClass} disabled={busy} onClick={() => void knowledgeAction(item.id, 'delete')}>Remover</button></div></article>)}</div>}
      </section>
    </div>}

    {tab === 'runs' && <section className={panelClass}>
      <div className="mb-3 flex flex-wrap items-end gap-2"><h2 className="text-base font-bold">Execuções e logs</h2><select value={tenantFilter} onChange={event => setTenantFilter(event.target.value)} className="rounded-lg border border-slate-300 px-3 py-2"><option value="">Todas as empresas</option>{tenants.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select><button type="button" className={secondaryButtonClass} onClick={() => void loadTab('runs')}>Filtrar</button></div>
      {runs.length === 0 ? <EmptyState title="Nenhuma execução registrada" /> : <DataTable columns={[{ label: 'Quando' }, { label: 'Empresa / Agente' }, { label: 'Operação' }, { label: 'Situação' }, { label: 'Tempo' }, { label: 'Pergunta / Resposta' }]}>
        {runs.map(item => <tr key={item.id}><td>{formatDateTime(item.createdAt)}</td><td>{item.tenantName ?? item.tenantId}<div className="text-xs text-slate-500">{item.agentKey}</div></td><td>{item.operation}</td><td><Badge tone={tone(item.status)}>{label(item.status)}</Badge></td><td>{item.latencyMs ?? '—'} ms</td><td className="max-w-md text-xs">{item.question ? <div><strong>P:</strong> {item.question.slice(0, 160)}</div> : null}{item.answer ? <div><strong>R:</strong> {item.answer.slice(0, 200)}</div> : null}{item.error ? <div className="text-red-600">{item.error}</div> : null}</td></tr>)}
      </DataTable>}
    </section>}

    {tab === 'usage' && <section className={panelClass}>
      <h2 className="mb-3 text-base font-bold">Consumo e custos (últimos {usage?.days ?? 7} dias)</h2>
      {!usage ? <EmptyState title="Carregando…" /> : usage.entries.length === 0 ? <EmptyState title="Nenhuma chamada de modelo no período" /> : <>
        <div className="mb-4 grid gap-3 sm:grid-cols-3"><StatCard label="Chamadas" value={usage.totals.calls} /><StatCard label="Tokens" value={usage.totals.tokens} /><StatCard label="Custo estimado" value={usage.totals.estimatedCost === null ? '—' : `R$ ${usage.totals.estimatedCost.toFixed(2)}`} /></div>
        <DataTable columns={[{ label: 'Provedor / Modelo' }, { label: 'Chamadas' }, { label: 'Tokens entrada' }, { label: 'Tokens saída' }, { label: 'Custo estimado' }]}>
          {usage.entries.map((entry, index) => <tr key={`${entry.provider}-${entry.model}-${index}`}><td>{entry.provider ?? '—'} / {entry.model ?? '—'}</td><td>{entry.calls}</td><td>{entry.inputTokens}</td><td>{entry.outputTokens}</td><td>{entry.estimatedCost === null ? 'sem preço cadastrado' : `R$ ${entry.estimatedCost.toFixed(2)}`}</td></tr>)}
        </DataTable>
        {usage.note && <p className="mt-2 text-xs text-slate-500">{usage.note}</p>}
      </>}
    </section>}

    {tab === 'updates' && <section className={panelClass}>
      <h2 className="mb-3 text-base font-bold">Atualizações e homologações</h2>
      {!updates ? <EmptyState title="Carregando…" /> : updates.versions.length === 0 ? <EmptyState title="Nenhuma versão aguardando homologação ou publicada recentemente" /> : <DataTable columns={[{ label: 'Empresa / Agente' }, { label: 'Versão' }, { label: 'Mudança' }, { label: 'Situação' }, { label: 'Resumo' }, { label: 'Criada em' }]}>
        {updates.versions.map(item => <tr key={item.id}><td>{item.tenantName}<div className="text-xs text-slate-500">{item.agentName}</div></td><td>v{item.version}</td><td>{item.changeType}</td><td><Badge tone={tone(item.status)}>{label(item.status)}</Badge></td><td>{item.summary ?? '—'}</td><td>{formatDateTime(item.createdAt)}</td></tr>)}
      </DataTable>}
    </section>}
  </AppShell>;
}
