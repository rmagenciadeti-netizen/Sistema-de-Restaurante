'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, errorMessage, formatDateTime } from '../../lib/api';
import { periodLabels, statusLabels, type ModuleRow, type Period, type PlanRow } from '../commercial/common';

type Role = 'NONE' | 'INCLUDED' | 'OPTIONAL';
type SaveMode = 'save' | 'publish';
type View = 'form' | 'history';
type PlanSnapshot = {
  name?: string; description?: string | null; headline?: string | null; status?: string; highlight?: string | null; displayOrder?: number; conditions?: string | null;
  benefits?: string[]; trialDays?: number; maxUnits?: number | null; maxUsers?: number | null;
  originalPrice?: string | number | null; promoPrice?: string | number | null; activationFee?: string | number | null; setupFee?: string | number | null;
  prices?: { period: string; amount: string | number }[]; modules?: string[]; optionalModules?: string[];
};
type HistoryEvent = { id: string; action: string; createdAt: string; metadata: Record<string, unknown> | null; actor: { name: string | null } | null };
const historyLabels: Record<string, string> = { SAAS_PLAN_CREATED: 'Plano criado', SAAS_PLAN_UPDATED: 'Plano atualizado', SAAS_PLAN_STATUS_CHANGED: 'Situação alterada', SAAS_PLAN_PUBLISHED: 'Publicado no site', SAAS_PLAN_UNPUBLISHED: 'Despublicado do site' };
const moneyText = (value: string | number | null | undefined) => value === null || value === undefined || value === '' ? '—' : `R$ ${Number(value).toFixed(2).replace('.', ',')}`;
const pricesText = (prices?: PlanSnapshot['prices']) => (prices ?? []).map(price => `${periodLabels[price.period as Period] ?? price.period}: ${moneyText(price.amount)}`).join(' · ') || 'sem preço';
function SnapshotDiff({ before, after }: { before: PlanSnapshot; after: PlanSnapshot }) {
  const rows: [string, string, string][] = [];
  const add = (label: string, from: string, to: string) => { if (from !== to) rows.push([label, from, to]); };
  add('Nome', before.name ?? '—', after.name ?? '—');
  add('Situação', before.status ? (statusLabels[before.status] ?? before.status) : '—', after.status ? (statusLabels[after.status] ?? after.status) : '—');
  add('Preços', pricesText(before.prices), pricesText(after.prices));
  add('Módulos incluídos', (before.modules ?? []).join(', ') || '—', (after.modules ?? []).join(', ') || '—');
  add('Módulos opcionais', (before.optionalModules ?? []).join(', ') || '—', (after.optionalModules ?? []).join(', ') || '—');
  add('Limite de unidades', before.maxUnits?.toString() ?? 'sem limite', after.maxUnits?.toString() ?? 'sem limite');
  add('Limite de usuários', before.maxUsers?.toString() ?? 'sem limite', after.maxUsers?.toString() ?? 'sem limite');
  add('Dias de teste', String(before.trialDays ?? 0), String(after.trialDays ?? 0));
  add('Preço original', moneyText(before.originalPrice), moneyText(after.originalPrice));
  add('Preço promocional', moneyText(before.promoPrice), moneyText(after.promoPrice));
  add('Funcionalidades', `${before.benefits?.length ?? 0} item(ns)`, `${after.benefits?.length ?? 0} item(ns)`);
  add('Condições comerciais', before.conditions ?? '—', after.conditions ?? '—');
  if (rows.length === 0) return <p className="mt-2 text-xs text-[#8f8778]">Sem alteração de valores neste registro.</p>;
  return <div className="mt-2 overflow-x-auto"><table className="w-full text-left text-xs"><thead><tr className="text-[#a79f91]"><th className="py-1 pr-3">Campo</th><th className="py-1 pr-3">Antes</th><th className="py-1">Depois</th></tr></thead><tbody>{rows.map(([label, from, to]) => <tr key={label} className="border-t border-[#2a251c]"><td className="py-1 pr-3 font-medium text-[#cbb98d]">{label}</td><td className="py-1 pr-3 text-[#f4efe4]">{from}</td><td className="py-1 text-[#f0d58f]">{to}</td></tr>)}</tbody></table></div>;
}

const periods = Object.keys(periodLabels) as Period[];
const inputClass = 'mt-1 w-full rounded-lg border border-[#3d3528] bg-[#14120d] px-3 py-2 text-sm text-[#f4efe4] placeholder:text-[#8a8172] outline-none transition focus:border-[#d8b25a] focus:ring-2 focus:ring-[#d8b25a]/25 disabled:cursor-not-allowed disabled:opacity-60';
const labelClass = 'text-[11px] font-semibold uppercase tracking-wider text-[#cbb98d]';

type Props = {
  planId: string;
  planName: string;
  published: boolean;
  initialView?: View;
  onClose: () => void;
  onSaved: (message: string) => Promise<void> | void;
};

export function PlanEditModal({ planId, planName, published, initialView = 'form', onClose, onSaved }: Props) {
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [catalog, setCatalog] = useState<ModuleRow[]>([]);
  const [plan, setPlan] = useState<PlanRow | null>(null);
  const [busy, setBusy] = useState<SaveMode | null>(null);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [view, setView] = useState<View>(initialView);
  const [history, setHistory] = useState<HistoryEvent[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState('');

  const [name, setName] = useState('');
  const [headline, setHeadline] = useState('');
  const [description, setDescription] = useState('');
  const [highlight, setHighlight] = useState('');
  const [displayOrder, setDisplayOrder] = useState('0');
  const [benefits, setBenefits] = useState('');
  const [conditions, setConditions] = useState('');
  const [trialDays, setTrialDays] = useState('0');
  const [maxUnits, setMaxUnits] = useState('');
  const [maxUsers, setMaxUsers] = useState('');
  const [activationFee, setActivationFee] = useState('0');
  const [setupFee, setSetupFee] = useState('0');
  const [originalPrice, setOriginalPrice] = useState('');
  const [promoPrice, setPromoPrice] = useState('');
  const [prices, setPrices] = useState<Record<Period, string>>(() => Object.fromEntries(periods.map(period => [period, ''])) as Record<Period, string>);
  const [roles, setRoles] = useState<Record<string, Role>>({});
  const [overrides, setOverrides] = useState<Record<string, string>>({});
  const [reason, setReason] = useState('');

  useEffect(() => {
    document.documentElement.classList.add('rm-plan-modal-open');
    return () => document.documentElement.classList.remove('rm-plan-modal-open');
  }, []);

  const applyPlan = useCallback((item: PlanRow) => {
    setPlan(item);
    setName(item.name);
    setHeadline(item.headline ?? '');
    setDescription(item.description ?? '');
    setHighlight(item.highlight ?? '');
    setDisplayOrder(String(item.displayOrder));
    setBenefits(item.benefits.join('\n'));
    setConditions(item.conditions ?? '');
    setTrialDays(String(item.trialDays));
    setMaxUnits(item.maxUnits?.toString() ?? '');
    setMaxUsers(item.maxUsers?.toString() ?? '');
    setActivationFee(String(item.activationFee));
    setSetupFee(String(item.setupFee));
    setOriginalPrice(item.originalPrice === null ? '' : String(item.originalPrice));
    setPromoPrice(item.promoPrice === null ? '' : String(item.promoPrice));
    setPrices(Object.fromEntries(periods.map(period => [period, String(item.prices.find(price => price.period === period)?.amount ?? '')])) as Record<Period, string>);
    setRoles({
      ...Object.fromEntries(item.modules.map(key => [key, 'INCLUDED'])),
      ...Object.fromEntries(item.optionalModules.map(entry => [entry.key, 'OPTIONAL'])),
    } as Record<string, Role>);
    setOverrides(Object.fromEntries(item.optionalModules.filter(entry => entry.priceOverride !== null).map(entry => [entry.key, String(entry.priceOverride)])));
  }, []);

  useEffect(() => {
    let active = true;
    setLoading(true); setLoadError('');
    Promise.all([api<{ items: PlanRow[] }>('/plans'), api<{ items: ModuleRow[] }>('/commercial/modules')])
      .then(([planList, moduleList]) => {
        if (!active) return;
        const found = planList.items.find(item => item.id === planId);
        if (!found) { setLoadError('Plano não encontrado no catálogo.'); return; }
        setCatalog(moduleList.items);
        applyPlan(found);
      })
      .catch(cause => { if (active) setLoadError(errorMessage(cause, 'Falha ao carregar os dados do plano.')); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [planId, applyPlan]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape' && !busy) onClose(); };
    document.addEventListener('keydown', onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = previous; };
  }, [onClose, busy]);

  const byKey = useMemo(() => new Map(catalog.map(item => [item.key, item])), [catalog]);
  const visibleModules = useMemo(() => catalog.filter(item => {
    const role = roles[item.key] ?? 'NONE';
    if (role !== 'NONE') return true;
    if (!item.featureLinked) return false;
    if (item.status === 'ARCHIVED' || item.status === 'INACTIVE') return item.status !== 'ARCHIVED';
    return item.status === 'ACTIVE';
  }), [catalog, roles]);
  const orderedModules = useMemo(() => {
    const keys = new Set(visibleModules.map(item => item.key));
    const roots = visibleModules.filter(item => !item.dependsOn.some(key => keys.has(key)));
    const children = visibleModules.filter(item => item.dependsOn.some(key => keys.has(key)));
    const result: ModuleRow[] = [];
    for (const root of roots) {
      result.push(root);
      result.push(...children.filter(child => child.dependsOn.includes(root.key) && !result.includes(child)));
    }
    for (const child of children) if (!result.includes(child)) result.push(child);
    return result;
  }, [visibleModules]);
  const includedCount = visibleModules.filter(item => roles[item.key] === 'INCLUDED').length;
  const optionalCount = visibleModules.filter(item => roles[item.key] === 'OPTIONAL').length;
  const dependencyProblems = useMemo(() => visibleModules.flatMap(item => {
    const role = roles[item.key] ?? 'NONE';
    if (role === 'NONE') return [];
    const allowed = role === 'INCLUDED' ? ['INCLUDED'] : ['INCLUDED', 'OPTIONAL'];
    return item.dependsOn.filter(dependency => !allowed.includes(roles[dependency] ?? 'NONE')).map(dependency => `${item.name} depende de ${byKey.get(dependency)?.name ?? dependency}`);
  }), [visibleModules, roles, byKey]);
  const publishReady = name.trim().length >= 2 && includedCount > 0 && dependencyProblems.length === 0 && periods.some(period => prices[period].trim() !== '');

  const loadHistory = useCallback(async () => {
    setHistoryLoading(true); setHistoryError('');
    try { setHistory((await api<{ items: HistoryEvent[] }>(`/plans/${planId}/history`)).items); }
    catch (cause) { setHistoryError(errorMessage(cause, 'Falha ao carregar o histórico do plano.')); }
    finally { setHistoryLoading(false); }
  }, [planId]);

  useEffect(() => { if (view === 'history') void loadHistory(); }, [view, loadHistory]);

  function setRole(key: string, role: Role) {
    setRoles(current => ({ ...current, [key]: role }));
  }

  function setPrice(period: Period, value: string) {
    setPrices(current => ({ ...current, [period]: value }));
  }

  async function submit(mode: SaveMode) {
    if (!plan) return;
    setError(''); setSuccess('');
    const trimmedName = name.trim();
    if (trimmedName.length < 2) { setError('Informe o nome do plano (mínimo 2 caracteres).'); return; }
    const benefitLines = benefits.split('\n').map(line => line.trim()).filter(Boolean);
    if (benefitLines.length > 30) { setError('Informe no máximo 30 funcionalidades.'); return; }
    if (benefitLines.some(line => line.length > 160)) { setError('Cada funcionalidade pode ter no máximo 160 caracteres.'); return; }
    if (dependencyProblems.length > 0) { setError(`Ajuste os módulos: ${dependencyProblems[0]}.`); return; }
    const parsedPrices = periods
      .filter(period => prices[period].trim() !== '')
      .map(period => ({ period, amount: Math.round(Number(prices[period].replace(',', '.')) * 100) / 100 }));
    if (parsedPrices.some(price => !Number.isFinite(price.amount) || price.amount < 0)) { setError('Verifique os preços informados.'); return; }
    if (parsedPrices.length === 0) { setError('Informe ao menos um preço para o plano.'); return; }
    const included = visibleModules.filter(item => roles[item.key] === 'INCLUDED').map(item => item.key);
    const optionalModules = visibleModules.filter(item => roles[item.key] === 'OPTIONAL').map(item => ({
      key: item.key,
      priceOverride: overrides[item.key]?.trim() ? Math.round(Number(overrides[item.key].replace(',', '.')) * 100) / 100 : null,
    }));
    if (optionalModules.some(item => item.priceOverride !== null && (!Number.isFinite(item.priceOverride) || item.priceOverride < 0))) { setError('Verifique os preços dos módulos opcionais.'); return; }
    if (included.length === 0) { setError('Inclua pelo menos um módulo no plano.'); return; }
    const numberOrNull = (value: string) => (value.trim() === '' ? null : Math.round(Number(value.replace(',', '.')) * 100) / 100);
    const integerOrNull = (value: string) => (value.trim() === '' ? null : Math.trunc(Number(value)));
    const body = {
      key: plan.key,
      name: trimmedName,
      description: description.trim() || null,
      headline: headline.trim() || null,
      benefits: benefitLines,
      highlight: highlight.trim() || null,
      displayOrder: Math.max(0, Math.trunc(Number(displayOrder) || 0)),
      status: plan.status,
      active: plan.active,
      trialDays: Math.max(0, Math.trunc(Number(trialDays) || 0)),
      maxUnits: integerOrNull(maxUnits),
      maxUsers: integerOrNull(maxUsers),
      activationFee: numberOrNull(activationFee) ?? 0,
      setupFee: numberOrNull(setupFee) ?? 0,
      originalPrice: numberOrNull(originalPrice),
      promoPrice: numberOrNull(promoPrice),
      conditions: conditions.trim() || null,
      modules: included,
      optionalModules,
      prices: parsedPrices,
      reason: reason.trim() || undefined,
    };
    setBusy(mode);
    try {
      await api(`/plans/${plan.id}`, { method: 'PUT', body: JSON.stringify(body) });
      if (mode === 'publish') {
        await api(`/site-admin/plans/${plan.id}/publish`, { method: 'POST' });
        await onSaved(`Plano "${trimmedName}" editado e publicado no site.`);
        setSuccess('Alterações salvas e publicadas no site.');
      } else {
        await onSaved(`Plano "${trimmedName}" atualizado.${published ? ' Publique no site para atualizar a vitrine.' : ''}`);
        setSuccess(published ? 'Alterações salvas. Use "Publicar no site" para atualizar a vitrine.' : 'Alterações salvas.');
      }
      setReason('');
    } catch (cause) {
      setError(errorMessage(cause, 'Falha ao salvar o plano.'));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="rm-plan-modal fixed inset-0 z-[70] flex items-start justify-center overflow-y-auto bg-black/75 p-3 backdrop-blur-sm sm:items-center sm:p-6" onMouseDown={event => { if (event.target === event.currentTarget && !busy) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-labelledby="plan-edit-title" className="my-auto w-full max-w-4xl overflow-hidden rounded-2xl border border-[#d8b25a]/40 bg-[#0b0a08] text-[#f4efe4] shadow-2xl shadow-black/60">
        <div className="flex items-start justify-between gap-4 border-b border-[#d8b25a]/20 px-5 py-4 sm:px-6">
          <div className="min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-[#d8b25a]">Planos e publicação</p>
            <h2 id="plan-edit-title" className="mt-1 truncate text-xl font-semibold sm:text-2xl">Editar {planName}</h2>
            {plan && <p className="mt-1 text-xs text-[#a79f91]">Chave: <span className="font-mono text-[#d8b25a]">{plan.key}</span> · Situação: {statusLabels[plan.status] ?? plan.status} · {published ? 'Publicado no site' : 'Não publicado'}</p>}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button type="button" onClick={() => setView(current => current === 'history' ? 'form' : 'history')} disabled={Boolean(busy)} className="rm-plan-btn rm-plan-btn-ghost px-3">{view === 'history' ? 'Voltar à edição' : 'Histórico'}</button>
            <button type="button" onClick={onClose} disabled={Boolean(busy)} aria-label="Fechar edição do plano" className="rm-plan-btn rm-plan-btn-ghost px-3">Fechar</button>
          </div>
        </div>

        {loading ? (
          <div className="px-6 py-14 text-center text-sm text-[#a79f91]">Carregando configurações do plano...</div>
        ) : loadError ? (
          <div className="px-6 py-10">
            <p className="rounded-xl border border-red-500/40 bg-red-950/40 px-4 py-3 text-sm text-red-200">{loadError}</p>
            <div className="mt-5 flex justify-end"><button type="button" onClick={onClose} className="rm-plan-btn rm-plan-btn-gold">Fechar</button></div>
          </div>
        ) : view === 'history' ? (
          <div className="max-h-[68vh] space-y-3 overflow-y-auto px-5 py-5 sm:px-6">
            {historyError && <div role="alert" className="rounded-xl border border-red-500/40 bg-red-950/40 px-4 py-3 text-sm text-red-200">{historyError}</div>}
            {historyLoading ? <p className="py-8 text-center text-sm text-[#a79f91]">Carregando histórico...</p> : history.length === 0 ? <p className="py-8 text-center text-sm text-[#a79f91]">Nenhuma alteração registrada para este plano.</p> : (
              <ol className="space-y-3">
                {history.map(event => {
                  const meta = (event.metadata ?? {}) as { before?: PlanSnapshot; after?: PlanSnapshot; reason?: string | null; version?: number; publicationsClosed?: number };
                  const before = meta.before; const after = meta.after;
                  return <li key={event.id} className="rounded-xl border border-[#2a251c] bg-[#100e0a] p-4 text-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <strong className="text-[#f0d58f]">{historyLabels[event.action] ?? event.action}</strong>
                      <span className="text-xs text-[#a79f91]">{formatDateTime(event.createdAt)}</span>
                    </div>
                    <p className="mt-1 text-xs text-[#a79f91]">Por {event.actor?.name ?? 'sistema'}{meta.reason ? ` · Motivo: ${meta.reason}` : ''}{meta.version ? ` · Versão ${meta.version}` : ''}{meta.publicationsClosed ? ` · ${meta.publicationsClosed} versão(ões) encerrada(s)` : ''}</p>
                    {before && after && <SnapshotDiff before={before} after={after} />}
                  </li>;
                })}
              </ol>
            )}
          </div>
        ) : (
          <form onSubmit={event => { event.preventDefault(); void submit('save'); }} noValidate>
            <div className="max-h-[68vh] space-y-7 overflow-y-auto px-5 py-5 sm:px-6">
              {(error || success) && (
                <div role={error ? 'alert' : 'status'} className={`rounded-xl border px-4 py-3 text-sm ${error ? 'border-red-500/40 bg-red-950/40 text-red-200' : 'border-[#d8b25a]/40 bg-[#d8b25a]/10 text-[#f0d58f]'}`}>{error || success}</div>
              )}

              <section>
                <h3 className="text-xs font-bold uppercase tracking-[0.18em] text-[#d8b25a]">Identificação e vitrine</h3>
                <div className="mt-3 grid gap-4 sm:grid-cols-2">
                  <label className="text-sm sm:col-span-2"><span className={labelClass}>Nome do plano</span><input className={inputClass} value={name} onChange={event => setName(event.target.value)} maxLength={120} required /></label>
                  <label className="text-sm sm:col-span-2"><span className={labelClass}>Chamada / headline</span><input className={inputClass} value={headline} onChange={event => setHeadline(event.target.value)} maxLength={200} placeholder="Frase curta exibida abaixo do nome" /></label>
                  <label className="text-sm sm:col-span-2"><span className={labelClass}>Descrição</span><textarea className={`${inputClass} min-h-[80px]`} value={description} onChange={event => setDescription(event.target.value)} maxLength={1000} /></label>
                  <label className="text-sm"><span className={labelClass}>Destaque do plano</span><input className={inputClass} value={highlight} onChange={event => setHighlight(event.target.value)} maxLength={40} placeholder="Ex.: Mais escolhido" /></label>
                  <label className="text-sm"><span className={labelClass}>Ordem de exibição no site</span><input type="number" min={0} max={9999} className={inputClass} value={displayOrder} onChange={event => setDisplayOrder(event.target.value)} /></label>
                </div>
              </section>

              <section>
                <h3 className="text-xs font-bold uppercase tracking-[0.18em] text-[#d8b25a]">Preços</h3>
                <div className="mt-3 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  {periods.map(period => (
                    <label key={period} className="text-sm"><span className={labelClass}>Preço {periodLabels[period].toLowerCase()} (R$)</span>
                      <input type="number" min={0} step="0.01" className={inputClass} value={prices[period]} onChange={event => setPrice(period, event.target.value)} placeholder={period === 'ANNUAL' ? 'Opcional' : period === 'MONTHLY' ? '0,00' : 'Opcional'} />
                    </label>
                  ))}
                  <label className="text-sm"><span className={labelClass}>Preço original (riscado)</span><input type="number" min={0} step="0.01" className={inputClass} value={originalPrice} onChange={event => setOriginalPrice(event.target.value)} placeholder="Opcional" /></label>
                  <label className="text-sm"><span className={labelClass}>Preço promocional</span><input type="number" min={0} step="0.01" className={inputClass} value={promoPrice} onChange={event => setPromoPrice(event.target.value)} placeholder="Opcional" /></label>
                  <label className="text-sm"><span className={labelClass}>Taxa de ativação (R$)</span><input type="number" min={0} step="0.01" className={inputClass} value={activationFee} onChange={event => setActivationFee(event.target.value)} /></label>
                  <label className="text-sm"><span className={labelClass}>Taxa de setup (R$)</span><input type="number" min={0} step="0.01" className={inputClass} value={setupFee} onChange={event => setSetupFee(event.target.value)} /></label>
                </div>
              </section>

              <section>
                <h3 className="text-xs font-bold uppercase tracking-[0.18em] text-[#d8b25a]">Limites, funcionalidades e restrições</h3>
                <div className="mt-3 grid gap-4 sm:grid-cols-3">
                  <label className="text-sm"><span className={labelClass}>Dias de teste grátis</span><input type="number" min={0} max={365} className={inputClass} value={trialDays} onChange={event => setTrialDays(event.target.value)} /></label>
                  <label className="text-sm"><span className={labelClass}>Limite de unidades</span><input type="number" min={1} className={inputClass} value={maxUnits} onChange={event => setMaxUnits(event.target.value)} placeholder="Sem limite" /></label>
                  <label className="text-sm"><span className={labelClass}>Limite de usuários</span><input type="number" min={1} className={inputClass} value={maxUsers} onChange={event => setMaxUsers(event.target.value)} placeholder="Sem limite" /></label>
                  <label className="text-sm sm:col-span-3"><span className={labelClass}>Funcionalidades e recursos liberados (uma por linha)</span>
                    <textarea className={`${inputClass} min-h-[110px] font-mono text-[13px]`} value={benefits} onChange={event => setBenefits(event.target.value)} placeholder={'Cardápio digital\nPDV completo\nRelatórios gerenciais'} />
                    <span className="mt-1 block text-[11px] normal-case tracking-normal text-[#8f8778]">{benefits.split('\n').map(line => line.trim()).filter(Boolean).length}/30 recursos · cada item até 160 caracteres</span>
                  </label>
                  <label className="text-sm sm:col-span-3"><span className={labelClass}>Permissões, restrições e condições comerciais</span>
                    <textarea className={`${inputClass} min-h-[80px]`} value={conditions} onChange={event => setConditions(event.target.value)} maxLength={1000} placeholder="Ex.: obrigatório plano anual para múltiplas unidades" />
                  </label>
                </div>
              </section>

              <section>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-bold uppercase tracking-[0.18em] text-[#d8b25a]">Módulos incluídos e opcionais</h3>
                  <p className="text-xs text-[#a79f91]">{includedCount} incluído(s) · {optionalCount} opcional(is)</p>
                </div>
                <p className="mt-1 text-xs text-[#8f8778]">Defina quais módulos e funcionalidades ficam liberados para quem contratar este plano. Contratos já assinados mantêm os direitos adquiridos.</p>
                {dependencyProblems.length > 0 && (
                  <ul className="mt-3 space-y-1 rounded-xl border border-amber-500/40 bg-amber-950/30 px-4 py-2 text-xs text-amber-200">
                    {dependencyProblems.map(problem => <li key={problem}>{problem}</li>)}
                  </ul>
                )}
                <div className="mt-3 space-y-2">
                  {orderedModules.map(item => {
                    const role = roles[item.key] ?? 'NONE';
                    const unavailable = !item.featureLinked || item.status === 'DRAFT' || item.status === 'ARCHIVED';
                    const isSubmodule = item.dependsOn.length > 0;
                    const parentNames = item.dependsOn.map(key => byKey.get(key)?.name ?? key).join(', ');
                    const parentsInPlan = item.dependsOn.some(key => ['INCLUDED', 'OPTIONAL'].includes(roles[key] ?? 'NONE'));
                    const parentsIncluded = item.dependsOn.some(key => (roles[key] ?? 'NONE') === 'INCLUDED');
                    return (
                      <div key={item.key} className={`rounded-xl border px-3 py-2.5 transition ${isSubmodule ? 'ml-4 border-l-4 sm:ml-6' : ''} ${role === 'NONE' ? 'border-[#2a251c] bg-[#100e0a]' : 'border-[#d8b25a]/35 bg-[#17140f]'}`}>
                        <div className="flex flex-wrap items-center gap-3">
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-semibold text-[#f4efe4]">{isSubmodule && <span className="mr-1 text-[10px] font-semibold uppercase tracking-wider text-[#d8b25a]">Submódulo</span>}{item.name}</p>
                            <p className="mt-0.5 text-[11px] text-[#a79f91]">{item.category}{item.status !== 'ACTIVE' ? ` · ${statusLabels[item.status] ?? item.status}` : ''}{isSubmodule ? ` · submódulo de ${parentNames}` : ''}</p>
                            {isSubmodule && role === 'NONE' && !parentsInPlan && <p className="mt-1 text-[11px] text-amber-300">Inclua {parentNames} neste plano para liberar este submódulo.</p>}
                          </div>
                          <select
                            aria-label={`Módulo ${item.name} no plano`}
                            className={`${inputClass} mt-0 w-auto min-w-[140px]`}
                            value={role}
                            disabled={unavailable && role === 'NONE'}
                            onChange={event => setRole(item.key, event.target.value as Role)}
                          >
                            <option value="NONE">Fora do plano</option>
                            <option value="INCLUDED" disabled={isSubmodule && !parentsIncluded && role !== 'INCLUDED'}>Incluído</option>
                            <option value="OPTIONAL" disabled={isSubmodule && !parentsInPlan && role !== 'OPTIONAL'}>Opcional</option>
                          </select>
                          {role === 'OPTIONAL' && (
                            <label className="flex items-center gap-2 text-xs text-[#cbb98d]">Preço (R$)
                              <input type="number" min={0} step="0.01" className={`${inputClass} mt-0 w-28`} value={overrides[item.key] ?? ''} onChange={event => setOverrides(current => ({ ...current, [item.key]: event.target.value }))} placeholder={String(item.monthlyPrice)} />
                            </label>
                          )}
                        </div>
                      </div>
                    );
                  })}
                  {visibleModules.length === 0 && <p className="rounded-xl border border-[#2a251c] px-4 py-6 text-center text-sm text-[#a79f91]">Nenhum módulo disponível no catálogo.</p>}
                </div>
              </section>

              <section>
                <label className="block text-sm"><span className={labelClass}>Motivo da alteração (registro de auditoria)</span>
                  <input className={inputClass} value={reason} onChange={event => setReason(event.target.value)} maxLength={300} placeholder="Opcional" />
                </label>
              </section>
            </div>

            <div className="flex flex-col-reverse gap-2 border-t border-[#d8b25a]/20 bg-[#0f0d0a] px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
              <p className="text-[11px] text-[#8f8778]">As alterações são gravadas no banco de dados e valem para novas contratações.{!publishReady && ' A publicação fica bloqueada enquanto faltar nome, módulo incluído, preço ou dependência de submódulo.'}</p>
              <div className="flex flex-wrap items-center justify-end gap-2">
                <button type="button" onClick={onClose} disabled={Boolean(busy)} className="rm-plan-btn rm-plan-btn-ghost">Cancelar</button>
                <button type="submit" disabled={Boolean(busy)} className="rm-plan-btn rm-plan-btn-outline">{busy === 'save' ? 'Salvando...' : 'Salvar alterações'}</button>
                <button type="button" onClick={() => void submit('publish')} disabled={Boolean(busy) || !publishReady} className="rm-plan-btn rm-plan-btn-gold">{busy === 'publish' ? 'Salvando e publicando...' : 'Salvar e publicar no site'}</button>
              </div>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
