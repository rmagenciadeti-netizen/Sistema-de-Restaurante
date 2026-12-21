'use client';

import { useCallback, useEffect, useState } from 'react';
import { api, errorMessage, formatDateTime } from '../../lib/api';
import { buildCredentialPayload, credentialSummary, homologationLabel, type MarketplaceProviderInfo } from '../../lib/marketplace-credentials';
import { BrandMark } from './brand-mark';
import { Badge } from '../ui';

// Outbound marketplace credentials (e.g. iFood app credentials), sealed at rest by the API. The screen never
// receives the stored values: inputs start empty, placeholders only confirm that a value exists and removal is
// explicit. Only providers with a registered adapter appear here (the API refuses the others).
export function MarketplaceCredentialsPanel() {
  const [providers, setProviders] = useState<MarketplaceProviderInfo[] | null>(null);
  const [inputs, setInputs] = useState<Record<string, Record<string, string>>>({});
  const [cleared, setCleared] = useState<Record<string, string[]>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; kind: 'success' | 'error' } | null>(null);

  const load = useCallback(async () => {
    try {
      const list = await api<{ items: MarketplaceProviderInfo[] }>('/integrations/marketplace/providers');
      setProviders(list.items);
      setInputs(current => {
        const next: Record<string, Record<string, string>> = {};
        for (const item of list.items) next[item.provider] = current[item.provider] ?? {};
        return next;
      });
    } catch (error) { setNotice({ text: errorMessage(error, 'Erro ao carregar as credenciais de marketplace'), kind: 'error' }); }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const save = async (provider: string) => {
    const item = providers?.find(entry => entry.provider === provider);
    if (!item) return;
    setBusy(provider); setNotice(null);
    try {
      const payload = buildCredentialPayload(item.fields, inputs[provider] ?? {}, cleared[provider] ?? []);
      const result = await api<{ provider: string; configuredKeys: string[] }>(`/integrations/marketplace/${provider}/credentials`, { method: 'PUT', body: JSON.stringify(payload) });
      setNotice({ text: `Credenciais de ${provider} salvas (${result.configuredKeys.length} campo(s) cadastrado(s)).`, kind: 'success' });
      setInputs(current => ({ ...current, [provider]: {} })); setCleared(current => ({ ...current, [provider]: [] }));
      await load();
    } catch (error) { setNotice({ text: errorMessage(error, 'Erro ao salvar as credenciais'), kind: 'error' }); }
    finally { setBusy(null); }
  };

  const clearAll = async (provider: string) => {
    if (!window.confirm(`Remover TODAS as credenciais cadastradas de ${provider}? As integrações deixam de enviar dados ao provedor até novo cadastro.`)) return;
    setBusy(provider); setNotice(null);
    try {
      await api(`/integrations/marketplace/${provider}/credentials`, { method: 'DELETE' });
      setNotice({ text: `Credenciais de ${provider} removidas.`, kind: 'success' });
      setInputs(current => ({ ...current, [provider]: {} })); setCleared(current => ({ ...current, [provider]: [] }));
      await load();
    } catch (error) { setNotice({ text: errorMessage(error, 'Erro ao remover as credenciais'), kind: 'error' }); }
    finally { setBusy(null); }
  };

  return <section id="marketplace-credentials" className="mt-8 rounded-3xl bg-[#14130e]/80 p-6 ring-1 ring-brand-500/25 backdrop-blur-sm">
    <h2 className="text-lg font-semibold text-white">Credenciais de saída (marketplaces)</h2>
    <p className="mt-1 mb-4 text-sm text-slate-400">Credenciais do seu aplicativo junto ao marketplace, guardadas criptografadas (AES-256-GCM) e nunca exibidas de novo. Sem credenciais cadastradas, nada é enviado ao provedor.</p>
    {notice && <div className="mb-4 rounded-xl border border-white/10 bg-white/5 p-3 text-sm"><span className={notice.kind === 'success' ? 'text-emerald-300' : 'text-red-300'}>{notice.text}</span></div>}
    {!providers ? <p className="text-sm text-slate-400">Carregando…</p> : providers.map(item => <ProviderCredentials key={item.provider} item={item} inputs={inputs[item.provider] ?? {}} cleared={cleared[item.provider] ?? []} busy={busy === item.provider}
      onInput={(key, value) => setInputs(current => ({ ...current, [item.provider]: { ...current[item.provider], [key]: value } }))}
      onClear={(key) => setCleared(current => ({ ...current, [item.provider]: [...(current[item.provider] ?? []), key] }))}
      onSave={() => void save(item.provider)} onClearAll={() => void clearAll(item.provider)} />)}
  </section>;
}

function ProviderCredentials({ item, inputs, cleared, busy, onInput, onClear, onSave, onClearAll }: {
  item: MarketplaceProviderInfo;
  inputs: Record<string, string>;
  cleared: string[];
  busy: boolean;
  onInput: (key: string, value: string) => void;
  onClear: (key: string) => void;
  onSave: () => void;
  onClearAll: () => void;
}) {
  const summary = credentialSummary(item, formatDateTime);
  const homologation = homologationLabel(item);
  const hasInput = item.fields.some(field => (inputs[field.key] ?? '').trim() !== '');
  return <div className="mb-4 rounded-2xl border border-white/10 bg-white/5 p-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex items-center gap-3">
        <BrandMark provider={item.provider} />
        <div>
          <h3 className="font-bold text-white">{item.label} <span className="text-xs font-normal text-slate-400">({item.provider})</span></h3>
          <p className="mt-1 text-xs text-slate-400">{summary.text}</p>
          <p className="mt-0.5 text-[10px] text-amber-300/90">{homologation.text}</p>
        </div>
      </div>
      <div className="flex items-center gap-2">
        <Badge tone={summary.tone}>{item.missingRequired.length > 0 ? 'Incompleto' : item.configuredKeys.length > 0 ? 'Cadastrado' : 'Aguardando'}</Badge>
        {item.configuredKeys.length > 0 && <button className="rounded-lg border border-red-400/30 bg-red-400/10 px-3 py-1.5 text-xs font-bold text-red-300 hover:bg-red-400/20" onClick={onClearAll} disabled={busy}>Remover todas</button>}
        <button className="rounded-lg bg-brand-500 px-4 py-1.5 text-xs font-black text-black transition-transform hover:scale-105 disabled:opacity-50" onClick={onSave} disabled={busy || (!hasInput && cleared.length === 0)}>{busy ? 'Salvando…' : 'Salvar'}</button>
      </div>
    </div>
    <div className="mt-4 grid gap-3 md:grid-cols-2">
      {item.fields.map(field => {
        const configured = item.configuredKeys.includes(field.key);
        const willRemove = cleared.includes(field.key);
        return <label key={field.key} className="block">
          <span className="mb-1 block text-xs font-semibold text-slate-300">{field.label}{field.required && <span className="text-red-300"> *</span>}</span>
          <input
            type={field.secret ? 'password' : 'text'}
            autoComplete="off"
            className="w-full rounded-lg border border-white/10 bg-black/40 px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:border-brand-500 focus:outline-none"
            placeholder={configured ? 'cadastrado — digite para trocar' : field.hint ?? ''}
            value={inputs[field.key] ?? ''}
            onChange={event => onInput(field.key, event.target.value)}
          />
          {configured && <span className="mt-1 block text-[10px] text-slate-500">
            {willRemove ? 'Será REMOVIDO ao salvar' : <>Deixe em branco para manter o valor salvo · <button type="button" className="font-bold text-red-300 hover:underline" onClick={() => onClear(field.key)}>remover</button></>}
          </span>}
        </label>;
      })}
    </div>
  </div>;
}