'use client';

import { useEffect, useState } from 'react';
import { API_BASE, api, errorMessage, formatDateTime } from '../../lib/api';
import { Badge } from '../ui';
import { DarkField as Field, DarkNotice as Notice, darkPanel as panelClass, darkSecondaryButton as secondaryButtonClass } from './dark-controls';

type Credential = { id: string; name: string; keyPrefix: string; mode: 'LIVE' | 'TEST'; scopes: string[]; unitId: string | null; active: boolean; expiresAt: string | null; revokedAt: string | null; lastUsedAt: string | null; rateLimitPerMin: number; createdAt: string; usage: { calls24h: number; errors24h: number } };
type Scope = { key: string; label: string };
type LogItem = { id: string; method: string; path: string; status: number; latencyMs: number; errorCode: string | null; requestId: string; createdAt: string };
type Unit = { id: string; name: string };
const goldButton = 'inline-flex min-h-11 items-center justify-center rounded-xl bg-gradient-to-r from-amber-300 to-amber-500 px-4 text-sm font-bold text-stone-950 transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50';

export function ApiCredentialsPanel() {
  const [items, setItems] = useState<Credential[]>([]);
  const [scopes, setScopes] = useState<Scope[]>([]);
  const [units, setUnits] = useState<Unit[]>([]);
  const [name, setName] = useState('');
  const [mode, setMode] = useState<'LIVE' | 'TEST'>('LIVE');
  const [selected, setSelected] = useState<string[]>(['catalog:read']);
  const [unitId, setUnitId] = useState('');
  const [rateLimitPerMin, setRateLimitPerMin] = useState(120);
  const [createdKey, setCreatedKey] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [openLogs, setOpenLogs] = useState<string | null>(null);
  const [logs, setLogs] = useState<Record<string, LogItem[]>>({});

  const load = async () => {
    try {
      const [list, unitList] = await Promise.all([api<{ items: Credential[]; scopes: Scope[] }>('/api-credentials'), api<{ items: Unit[] }>('/units')]);
      setItems(list.items); setScopes(list.scopes); setUnits(unitList.items);
    } catch (cause) { setError(errorMessage(cause, 'Não foi possível carregar as credenciais.')); }
  };
  useEffect(() => { void load(); }, []);

  const toggleScope = (key: string) => setSelected(prev => (prev.includes(key) ? prev.filter(item => item !== key) : [...prev, key]));

  const create = async (event: React.FormEvent) => {
    event.preventDefault(); setBusy(true); setError(''); setMessage(''); setCreatedKey('');
    try {
      const result = await api<{ credential: Credential; key: string }>('/api-credentials', { method: 'POST', body: JSON.stringify({ name, mode, scopes: selected, unitId: unitId || null, rateLimitPerMin }) });
      setCreatedKey(result.key); setMessage(`Chave "${result.credential.name}" criada. Copie agora: ela não é exibida novamente.`); setName(''); await load();
    } catch (cause) { setError(errorMessage(cause, 'Não foi possível criar a credencial.')); } finally { setBusy(false); }
  };

  const rotate = async (credential: Credential) => {
    setError(''); setMessage(''); setCreatedKey('');
    try {
      const result = await api<{ credential: Credential; key: string }>(`/api-credentials/${credential.id}/rotate`, { method: 'POST' });
      setCreatedKey(result.key); setMessage(`Nova chave gerada para "${credential.name}". A chave anterior deixou de valer imediatamente.`); await load();
    } catch (cause) { setError(errorMessage(cause, 'Não foi possível gerar a nova chave.')); }
  };

  const revoke = async (credential: Credential) => {
    setError(''); setMessage('');
    try {
      await api(`/api-credentials/${credential.id}/revoke`, { method: 'POST' });
      setMessage(`Chave "${credential.name}" revogada.`); await load();
    } catch (cause) { setError(errorMessage(cause, 'Não foi possível revogar a chave.')); }
  };

  const showLogs = async (credential: Credential) => {
    if (openLogs === credential.id) { setOpenLogs(null); return; }
    try {
      const result = await api<{ items: LogItem[] }>(`/api-credentials/${credential.id}/logs?limit=20`);
      setLogs(prev => ({ ...prev, [credential.id]: result.items })); setOpenLogs(credential.id);
    } catch (cause) { setError(errorMessage(cause, 'Não foi possível carregar as chamadas.')); }
  };

  const copy = async (value: string) => {
    try { await navigator.clipboard.writeText(value); setMessage('Chave copiada.'); } catch { setMessage('Não foi possível copiar automaticamente; selecione o texto.'); }
  };

  return (
    <section className={`${panelClass} mb-6`}>
      <h2 className="mb-1 text-lg font-semibold">API pública para parceiros · credenciais</h2>
      <p className="mb-4 text-sm text-slate-300">Chaves com escopo, limite de chamadas por minuto, registro de chamadas e erros. Chaves de homologação (<code>rm_test_</code>) são somente leitura. Todos os acessos ficam registrados no histórico.</p>
      {error && <Notice kind="error" message={error} />}
      {message && <Notice kind="success" message={message} />}
      {createdKey && (
        <div className="mb-4 rounded-xl border border-emerald-400/30 bg-emerald-400/10 p-3 text-sm text-emerald-200">
          Chave: <code className="break-all">{createdKey}</code>{' '}
          <button type="button" className={secondaryButtonClass} onClick={() => void copy(createdKey)}>Copiar chave</button>
        </div>
      )}
      <form onSubmit={(event) => void create(event)} className="mb-5 grid gap-3 rounded-xl border border-white/10 bg-white/[0.03] p-4 md:grid-cols-2">
        <Field label="Nome da credencial" required minLength={2} maxLength={80} value={name} onChange={event => setName(event.target.value)} />
        <label className="block text-sm"><span className="mb-1 block text-slate-300">Ambiente</span>
          <select className="w-full rounded-lg border border-white/15 bg-slate-900 px-3 py-2 text-sm text-white" value={mode} onChange={event => setMode(event.target.value as 'LIVE' | 'TEST')}>
            <option value="LIVE">Produção (rm_live_)</option>
            <option value="TEST">Homologação (rm_test_)</option>
          </select>
        </label>
        <label className="block text-sm"><span className="mb-1 block text-slate-300">Unidade (opcional)</span>
          <select className="w-full rounded-lg border border-white/15 bg-slate-900 px-3 py-2 text-sm text-white" value={unitId} onChange={event => setUnitId(event.target.value)}>
            <option value="">Todas as unidades</option>
            {units.map(unit => <option key={unit.id} value={unit.id}>{unit.name}</option>)}
          </select>
        </label>
        <Field label="Limite por minuto (10 a 1000)" type="number" min={10} max={1000} value={rateLimitPerMin} onChange={event => setRateLimitPerMin(Number(event.target.value))} />
        <fieldset className="md:col-span-2"><legend className="mb-1 text-sm text-slate-300">Escopos</legend>
          <div className="flex flex-wrap gap-2">{scopes.map(scope => (
            <label key={scope.key} className={`inline-flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-1.5 text-xs ${selected.includes(scope.key) ? 'border-amber-400/60 bg-amber-400/10 text-amber-100' : 'border-white/10 text-slate-300'}`}>
              <input type="checkbox" checked={selected.includes(scope.key)} onChange={() => toggleScope(scope.key)} /> {scope.label} <code className="text-slate-400">{scope.key}</code>
            </label>
          ))}</div>
        </fieldset>
        <div className="md:col-span-2"><button type="submit" className={goldButton} disabled={busy || !name.trim() || selected.length === 0}>{busy ? 'Criando…' : 'Criar credencial'}</button></div>
      </form>
      {items.length === 0 ? <p className="text-sm text-slate-400">Nenhuma credencial criada.</p> : (
        <div className="grid gap-3">
          {items.map(item => (
            <article key={item.id} className="rounded-lg border border-white/10 bg-white/[0.03] p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="font-semibold">{item.name} <span className="text-xs font-normal text-slate-400">({item.keyPrefix}…)</span> <Badge tone={item.active ? 'green' : 'red'}>{item.active ? 'ativa' : 'revogada'}</Badge> <Badge tone={item.mode === 'LIVE' ? 'amber' : 'neutral'}>{item.mode === 'LIVE' ? 'Produção' : 'Homologação'}</Badge></h3>
                  <p className="mt-1 text-xs text-slate-400">Escopos: {item.scopes.join(', ')} · limite {item.rateLimitPerMin}/min · último uso: {formatDateTime(item.lastUsedAt)} · chamadas 24h: {item.usage.calls24h} (erros: {item.usage.errors24h})</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button type="button" className={secondaryButtonClass} onClick={() => void showLogs(item)}>{openLogs === item.id ? 'Ocultar chamadas' : 'Chamadas'}</button>
                  <button type="button" className={secondaryButtonClass} onClick={() => void rotate(item)}>Gerar nova chave</button>
                  {item.active && <button type="button" className={secondaryButtonClass} onClick={() => void revoke(item)}>Revogar</button>}
                </div>
              </div>
              {openLogs === item.id && (
                <div className="mt-3 overflow-x-auto">
                  {(logs[item.id] ?? []).length === 0 ? <p className="text-xs text-slate-400">Nenhuma chamada registrada ainda.</p> : (
                    <table className="w-full text-left text-xs text-slate-300"><thead><tr className="text-slate-400"><th className="py-1">Quando</th><th>Método</th><th>Rota</th><th>Status</th><th>Latência</th><th>Erro</th></tr></thead>
                      <tbody>{(logs[item.id] ?? []).map(log => (<tr key={log.id} className="border-t border-white/5"><td className="py-1">{formatDateTime(log.createdAt)}</td><td>{log.method}</td><td><code>{log.path}</code></td><td className={log.status >= 400 ? 'text-red-300' : 'text-emerald-300'}>{log.status}</td><td>{log.latencyMs} ms</td><td>{log.errorCode ?? '—'}</td></tr>))}</tbody>
                    </table>
                  )}
                </div>
              )}
            </article>
          ))}
        </div>
      )}
      <div className="mt-5 rounded-xl border border-white/10 bg-slate-950/60 p-4 text-xs text-slate-300">
        <h3 className="mb-2 text-sm font-semibold text-white">Documentação e teste rápido</h3>
        <p>Contrato OpenAPI: <a className="text-blue-300 underline" href={`${API_BASE}/open/openapi.json`} target="_blank" rel="noreferrer">{API_BASE}/open/openapi.json</a> · Status: <code>{API_BASE}/open/v1/status</code></p>
        <pre className="mt-2 overflow-x-auto rounded-lg bg-black/60 p-3 text-[11px] text-slate-200">{`curl -H "X-API-Key: rm_live_..." "${API_BASE}/open/v1/products?limit=10"\ncurl -H "X-API-Key: rm_live_..." "${API_BASE}/open/v1/orders?status=PREPARING"\ncurl -H "X-API-Key: rm_live_..." "${API_BASE}/open/v1/reports/sales?from=2026-12-01T00:00:00Z&to=2026-12-31T23:59:59Z"`}</pre>
      </div>
    </section>
  );
}
