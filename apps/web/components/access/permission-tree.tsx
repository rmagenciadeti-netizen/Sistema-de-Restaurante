'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { permissionLabel } from '../../lib/access';
import { allPermissions, checkState, countSelected, diffSets, filterTree, permissionsOf, setKey, setNode, setReadOnly, unmetRequirements, type Check } from '../../lib/access-ui';
import type { CatalogFeature, CatalogNode, CatalogResponse } from '../../lib/types-access';

type Props = {
  catalog: CatalogResponse;
  // The permissions as they are being edited (draft) and as they were when loaded: the difference is marked as "not saved yet".
  selected: ReadonlySet<string>;
  baseline: ReadonlySet<string>;
  onChange: (next: Set<string>) => void;
  // Editing one person's permissions: what the person's group gives. Anything that differs from it is an individual exception (extra = given only to this person, missing = taken away).
  groupSet?: ReadonlySet<string>;
  readOnly?: boolean;
  // Permissions the editor cannot give because the signed-in user does not hold them (nobody grants more than they have).
  locked?: (key: string) => boolean;
};

function TriCheck({ state, label, disabled, onChange }: { state: Check; label: string; disabled?: boolean; onChange: (on: boolean) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { if (ref.current) ref.current.indeterminate = state === 'some'; }, [state]);
  return <input ref={ref} type="checkbox" aria-label={label} checked={state === 'all'} disabled={disabled} onChange={event => onChange(event.target.checked)} className="h-4 w-4 shrink-0 accent-brand-600 disabled:cursor-not-allowed" />;
}

const chevron = (open: boolean) => <svg aria-hidden="true" viewBox="0 0 24 24" className={`h-4 w-4 shrink-0 transition ${open ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" strokeWidth="2"><path d="m6 9 6 6 6-6" /></svg>;

// One permission as a toggle chip. Gold = allowed; amber ring = changed and not saved yet; a blue ring marks a permission given only to this person and a red strike
// a permission taken away from this person (individual exceptions); a dashed grey chip is one the signed-in user cannot give.
function ActionChip({ featureLabel, action, on, changed, locked, readOnly, exception, onToggle }: { featureLabel: string; action: CatalogFeature['actions'][number]; on: boolean; changed: boolean; locked: boolean; readOnly: boolean; exception: 'grant' | 'deny' | null; onToggle: (on: boolean) => void }) {
  const unavailable = locked && !on;
  const look = unavailable ? 'cursor-not-allowed border-dashed border-slate-300 bg-slate-100 text-slate-400'
    : on ? 'border-brand-500 bg-brand-500 text-neutral-950 shadow-sm' : exception === 'deny' ? 'border-red-400 bg-red-50 text-red-700 line-through' : 'border-slate-300 bg-white text-slate-600 hover:border-brand-400';
  const title = [action.hint ?? action.label, unavailable ? 'Você não possui esta permissão e por isso não pode concedê-la.' : '', exception === 'grant' ? 'Exceção: liberada só para este usuário.' : '', exception === 'deny' ? 'Exceção: retirada só deste usuário.' : '', changed ? 'Alteração ainda não salva.' : ''].filter(Boolean).join(' ');
  return <label title={title} className={`relative inline-flex min-h-9 select-none items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold transition focus-within:ring-2 focus-within:ring-brand-500/40 ${look} ${changed ? 'ring-2 ring-amber-400' : ''} ${exception === 'grant' ? 'outline outline-2 outline-offset-1 outline-sky-500' : ''} ${readOnly || unavailable ? '' : 'cursor-pointer'}`}>
    <input type="checkbox" className="sr-only" aria-label={`${featureLabel}: ${action.label}`} checked={on} disabled={readOnly || unavailable} onChange={event => onToggle(event.target.checked)} />
    <span aria-hidden="true" className={`grid h-3.5 w-3.5 place-items-center rounded-sm border text-[9px] leading-none ${on ? 'border-neutral-950/70 bg-neutral-950 text-brand-300' : 'border-slate-400 bg-white text-transparent'}`}>✓</span>
    {action.label}
    {changed && <span aria-hidden="true" className="ml-0.5 text-amber-600">●</span>}
    {unavailable && <span aria-hidden="true">🔒</span>}
  </label>;
}

type RowProps = { node: CatalogNode; selected: ReadonlySet<string>; baseline: ReadonlySet<string>; groupSet?: ReadonlySet<string>; readOnly: boolean; locked: (key: string) => boolean; onChange: (next: Set<string>) => void };
function FeatureRow({ node, selected, baseline, groupSet, readOnly, locked, onChange }: RowProps) {
  const feature = node.feature!;
  const unmet = unmetRequirements(node, selected);
  const grantable = unmet.filter(key => !locked(key));
  return <div role="group" aria-label={node.label} className="grid gap-2 border-t border-slate-100 py-3 first:border-t-0 sm:grid-cols-[minmax(0,1fr),auto] sm:items-start sm:gap-4">
    <div className="min-w-0">
      <p className="text-sm font-semibold text-slate-900">{node.label}</p>
      {feature.description && <p className="mt-0.5 text-xs text-slate-500">{feature.description}</p>}
      {unmet.length > 0 && !readOnly && <p className="mt-1 text-xs text-amber-800">
        Para funcionar na prática, costuma precisar também de: {unmet.slice(0, 4).map(permissionLabel).join('; ')}{unmet.length > 4 ? ` e mais ${unmet.length - 4}` : ''}.
        {grantable.length > 0 && <> <button type="button" className="font-semibold text-brand-700 underline" onClick={() => onChange(grantable.reduce((next, key) => setKey(next, key, true), new Set(selected)))}>Incluir</button></>}
      </p>}
    </div>
    <div className="flex flex-wrap gap-1.5 sm:justify-end">
      {feature.actions.map(action => {
        const on = selected.has(action.key);
        const exception = groupSet ? (on && !groupSet.has(action.key) ? 'grant' : !on && groupSet.has(action.key) ? 'deny' : null) : null;
        return <ActionChip key={action.key} featureLabel={node.label} action={action} on={on} changed={on !== baseline.has(action.key)} locked={locked(action.key)} readOnly={readOnly} exception={exception} onToggle={next => onChange(setKey(selected, action.key, next))} />;
      })}
    </div>
  </div>;
}

// The hierarchical permission editor: module > menu > screen/function > action. Every level has a checkbox (all / some / none), a "somente visualização" shortcut and a counter.
export function PermissionTree({ catalog, selected, baseline, onChange, groupSet, readOnly = false, locked = () => false }: Props) {
  const [query, setQuery] = useState('');
  const [openModules, setOpenModules] = useState<Set<string>>(() => new Set(catalog.modules.slice(0, 1).map(module => module.key)));
  const [closedMenus, setClosedMenus] = useState<Set<string>>(() => new Set());
  const searchId = useId();
  const searching = query.trim() !== '';
  const modules = useMemo(() => filterTree(catalog.modules, query), [catalog.modules, query]);
  const everything = useMemo<CatalogNode>(() => ({ key: 'all', label: 'Todas as permissões', children: catalog.modules }), [catalog.modules]);
  const hasLocked = useMemo(() => allPermissions(catalog.modules).some(locked), [catalog.modules, locked]);
  const pending = diffSets(baseline, selected);
  const flip = (setter: typeof setOpenModules, key: string) => setter(current => { const next = new Set(current); if (next.has(key)) next.delete(key); else next.add(key); return next; });
  const rowProps = { selected, baseline, groupSet, readOnly, locked, onChange };

  // A plain function (not a component): its markup keeps its identity between renders, so ticking a box never remounts the tree or steals the focus.
  function renderBranch(node: CatalogNode, level: 'module' | 'menu') {
    const isModule = level === 'module';
    const isOpen = searching || (isModule ? openModules.has(node.key) : !closedMenus.has(node.key));
    const keys = permissionsOf(node);
    const changedHere = keys.filter(key => selected.has(key) !== baseline.has(key)).length;
    return <section key={node.key} className={isModule ? 'rm-surface overflow-hidden rounded-2xl border border-brand-500/40 bg-white' : 'rounded-xl border border-slate-200 bg-slate-50/60'}>
      <header className={`flex flex-wrap items-center gap-2 px-3 py-2.5 ${isModule ? 'bg-neutral-950 text-white' : ''}`}>
        {!readOnly && <TriCheck state={checkState(node, selected, locked)} label={`Marcar tudo em ${node.label}`} disabled={keys.length === 0} onChange={on => onChange(setNode(selected, node, on, locked))} />}
        <button type="button" onClick={() => flip(isModule ? setOpenModules : setClosedMenus, node.key)} aria-expanded={isOpen} className="flex min-w-0 flex-1 items-center gap-2 text-left">
          {node.icon && <span aria-hidden="true" className="text-lg">{node.icon}</span>}
          <span className={`min-w-0 flex-1 truncate ${isModule ? 'text-sm font-bold' : 'text-sm font-semibold text-slate-800'}`}>{node.label}</span>
          <span className={`shrink-0 text-xs ${isModule ? 'text-brand-300' : 'text-slate-500'}`}>{countSelected(node, selected)}/{keys.length}</span>
          {changedHere > 0 && <span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800">{changedHere} alterada{changedHere > 1 ? 's' : ''}</span>}
          {chevron(isOpen)}
        </button>
        {!readOnly && isOpen && <button type="button" onClick={() => onChange(setReadOnly(selected, node, catalog.readActions, locked))} className={`shrink-0 rounded-lg border px-2.5 py-1 text-[11px] font-semibold ${isModule ? 'border-white/25 text-neutral-200 hover:bg-white/10' : 'border-slate-300 bg-white text-slate-600 hover:border-brand-400'}`}>Somente visualização</button>}
      </header>
      {isOpen && <div className={isModule ? 'space-y-3 p-3 sm:p-4' : 'px-3 pb-1'}>
        {node.children.map(child => child.feature ? <FeatureRow key={child.key} node={child} {...rowProps} /> : renderBranch(child, 'menu'))}
      </div>}
    </section>;
  }

  return <div className="space-y-3">
    <div className="flex flex-wrap items-end gap-2 rounded-2xl border border-brand-500/40 bg-neutral-950 p-3 text-white">
      <div className="min-w-0 flex-1 basis-56">
        <label htmlFor={searchId} className="text-[11px] font-semibold uppercase tracking-wider text-brand-300">Buscar permissão</label>
        <input id={searchId} type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Ex.: cancelar, estoque, relatórios…" className="mt-1 w-full rounded-xl border border-white/15 bg-black/30 px-3 py-2 text-sm text-white outline-none placeholder:text-neutral-500 focus:border-brand-500" />
      </div>
      <p className="text-xs text-neutral-300" aria-live="polite"><strong className="text-brand-300">{selected.size}</strong> de {catalog.total} permissões marcadas{pending.added.length + pending.removed.length > 0 && <span className="ml-2 font-semibold text-amber-300">· {pending.added.length} a liberar · {pending.removed.length} a retirar</span>}</p>
      <div className="flex flex-wrap gap-1.5">
        <button type="button" className="rounded-lg border border-white/20 px-2.5 py-1.5 text-xs font-semibold hover:bg-white/10" onClick={() => setOpenModules(new Set(catalog.modules.map(module => module.key)))}>Expandir tudo</button>
        <button type="button" className="rounded-lg border border-white/20 px-2.5 py-1.5 text-xs font-semibold hover:bg-white/10" onClick={() => { setOpenModules(new Set()); setQuery(''); }}>Recolher tudo</button>
        {!readOnly && <>
          <button type="button" className="rounded-lg border border-brand-500/60 px-2.5 py-1.5 text-xs font-semibold text-brand-300 hover:bg-white/10" onClick={() => onChange(setNode(selected, everything, true, locked))}>Marcar tudo</button>
          <button type="button" className="rounded-lg border border-white/20 px-2.5 py-1.5 text-xs font-semibold hover:bg-white/10" onClick={() => onChange(setReadOnly(selected, everything, catalog.readActions, locked))}>Somente visualização</button>
          <button type="button" className="rounded-lg border border-red-400/50 px-2.5 py-1.5 text-xs font-semibold text-red-300 hover:bg-white/10" onClick={() => onChange(setNode(selected, everything, false, locked))}>Limpar tudo</button>
        </>}
      </div>
    </div>
    <ul className="flex flex-wrap gap-x-4 gap-y-1 px-1 text-[11px] text-slate-600" aria-label="Legenda">
      <li className="flex items-center gap-1.5"><span aria-hidden="true" className="h-3 w-3 rounded-full bg-brand-500" />Permitida</li>
      <li className="flex items-center gap-1.5"><span aria-hidden="true" className="h-3 w-3 rounded-full border border-slate-300 bg-white" />Não permitida</li>
      {!readOnly && <li className="flex items-center gap-1.5"><span aria-hidden="true" className="h-3 w-3 rounded-full bg-brand-500 ring-2 ring-amber-400" />Alterada, ainda não salva</li>}
      {groupSet && <>
        <li className="flex items-center gap-1.5"><span aria-hidden="true" className="h-3 w-3 rounded-full bg-brand-500 outline outline-2 outline-sky-500" />Exceção: liberada só para este usuário</li>
        <li className="flex items-center gap-1.5"><span aria-hidden="true" className="h-3 w-3 rounded-full border border-red-400 bg-red-50" />Exceção: retirada só deste usuário</li>
      </>}
      {hasLocked && <li className="flex items-center gap-1.5"><span aria-hidden="true">🔒</span>Você não possui — não pode conceder</li>}
    </ul>
    {modules.length === 0 && <p className="rounded-2xl border border-dashed border-slate-300 bg-white px-4 py-8 text-center text-sm text-slate-500">Nenhuma permissão encontrada para “{query}”.</p>}
    {modules.map(module => renderBranch(module, 'module'))}
  </div>;
}
