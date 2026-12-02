'use client';

import { useId, useState } from 'react';
import type { Unit } from '../../lib/api';
import { customRoles, groupColors, groupIcons, roleLabels, unitScopeHints, unitScopeLabels, type GroupFormValues } from '../../lib/access-ui';
import type { AccessGroup, UnitScope } from '../../lib/types-access';
import { buttonClass, Field, secondaryButtonClass, Select } from '../app-shell';
import { Toggle, textareaClass } from '../ui';

type Props = {
  mode: 'create' | 'edit';
  initial: GroupFormValues;
  // The group being edited (null when creating): decides which settings are locked.
  group: AccessGroup | null;
  groups: AccessGroup[];
  units: Unit[];
  saving: boolean;
  readOnly?: boolean;
  onSubmit: (values: GroupFormValues) => void;
  onCancel?: () => void;
};

// Name, look, base profile, status and unit reach of a group (the permissions themselves are edited in the tree).
export function GroupForm({ mode, initial, group, groups, units, saving, readOnly = false, onSubmit, onCancel }: Props) {
  const [values, setValues] = useState<GroupFormValues>(initial);
  const colorId = useId(); const iconId = useId();
  const set = <K extends keyof GroupFormValues>(key: K, value: GroupFormValues[K]) => setValues(current => ({ ...current, [key]: value }));
  const fullAccess = Boolean(group?.fullAccess);
  const standard = Boolean(group?.systemKey);
  const toggleUnit = (id: string, on: boolean) => set('unitIds', on ? Array.from(new Set([...values.unitIds, id])) : values.unitIds.filter(item => item !== id));
  const locked = readOnly || saving;

  return <form onSubmit={event => { event.preventDefault(); onSubmit(values); }} className="grid gap-4">
    <div className="grid gap-4 md:grid-cols-2">
      <Field label="Nome do grupo" required minLength={2} maxLength={60} disabled={locked} value={values.name} onChange={event => set('name', event.target.value)} />
      <Select label="Perfil base" disabled={locked || fullAccess || standard} value={fullAccess ? 'ADMIN' : values.baseRole} onChange={event => set('baseRole', event.target.value)}>
        {fullAccess ? <option value="ADMIN">{roleLabels.ADMIN}</option> : customRoles.map(role => <option key={role} value={role}>{roleLabels[role]}</option>)}
      </Select>
    </div>
    <label className="block text-sm font-medium text-slate-700">Descrição (opcional)
      <textarea rows={2} maxLength={300} disabled={locked} value={values.description} onChange={event => set('description', event.target.value)} className={textareaClass} placeholder="Para que serve este grupo? Ex.: equipe que cuida do estoque e das compras." />
    </label>
    <div className="grid gap-4 md:grid-cols-2">
      <fieldset disabled={locked}><legend id={colorId} className="text-sm font-medium text-slate-700">Cor</legend>
        <div role="radiogroup" aria-labelledby={colorId} className="mt-2 flex flex-wrap items-center gap-2">
          {groupColors.map(color => <button key={color} type="button" role="radio" aria-checked={values.color === color} aria-label={`Cor ${color}`} onClick={() => set('color', color)} style={{ backgroundColor: color }} className={`h-8 w-8 rounded-full border-2 transition ${values.color === color ? 'scale-110 border-neutral-950 ring-2 ring-brand-400' : 'border-white shadow'}`} />)}
          <input type="color" aria-label="Outra cor" value={values.color} onChange={event => set('color', event.target.value.toUpperCase())} className="h-8 w-10 cursor-pointer rounded border border-slate-300 bg-white p-0.5" />
        </div>
      </fieldset>
      <fieldset disabled={locked}><legend id={iconId} className="text-sm font-medium text-slate-700">Ícone</legend>
        <div role="radiogroup" aria-labelledby={iconId} className="mt-2 flex flex-wrap gap-1.5">
          {groupIcons.map(icon => <button key={icon} type="button" role="radio" aria-checked={values.icon === icon} aria-label={`Ícone ${icon}`} onClick={() => set('icon', icon)} className={`grid h-9 w-9 place-items-center rounded-lg border text-lg ${values.icon === icon ? 'border-brand-500 bg-brand-50 ring-2 ring-brand-400' : 'border-slate-200 bg-white hover:border-brand-300'}`}>{icon}</button>)}
        </div>
      </fieldset>
    </div>
    {mode === 'create' && <Select label="Começar a partir de" disabled={locked} value={values.copyFromGroupId} onChange={event => set('copyFromGroupId', event.target.value)}>
      <option value="">Grupo em branco (sem permissões)</option>
      {groups.map(item => <option key={item.id} value={item.id}>Copiar as permissões de “{item.name}”</option>)}
    </Select>}
    {!fullAccess && <>
      <Toggle label="Grupo ativo" hint="Grupos desativados não recebem novos usuários. Para desativar um grupo com usuários, escolha para onde eles vão." checked={values.active} disabled={locked} onChange={value => set('active', value)} />
      <section className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
        <h3 className="text-sm font-bold text-slate-800">Alcance por unidade</h3>
        <div className="mt-3 grid gap-4 md:grid-cols-2">
          <Select label="Onde o grupo atua" disabled={locked} value={values.unitScope} onChange={event => set('unitScope', event.target.value as UnitScope)}>
            {(Object.keys(unitScopeLabels) as UnitScope[]).map(scope => <option key={scope} value={scope}>{unitScopeLabels[scope]}</option>)}
          </Select>
          <p className="self-end text-xs text-slate-500">{unitScopeHints[values.unitScope]}</p>
        </div>
        {values.unitScope === 'SELECTED_UNITS' && <fieldset disabled={locked} className="mt-3"><legend className="text-sm font-medium text-slate-700">Unidades liberadas</legend>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            {units.map(unit => <label key={unit.id} className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm"><input type="checkbox" className="h-4 w-4 accent-brand-600" checked={values.unitIds.includes(unit.id)} onChange={event => toggleUnit(unit.id, event.target.checked)} />{unit.name}</label>)}
            {units.length === 0 && <p className="text-sm text-slate-500">Nenhuma unidade cadastrada.</p>}
          </div>
        </fieldset>}
        <div className="mt-3 grid gap-3 md:grid-cols-2">
          <Toggle label="Consultar outras unidades" hint="Só leitura: o grupo vê dados de outras unidades, sem alterá-los." checked={values.crossUnitRead} disabled={locked || values.unitScope === 'ALL_UNITS'} onChange={value => set('crossUnitRead', value)} />
          <Toggle label="Relatórios consolidados" hint="Permite totais e comparativos que somam várias unidades." checked={values.consolidatedReports} disabled={locked || values.unitScope === 'ALL_UNITS'} onChange={value => set('consolidatedReports', value)} />
        </div>
      </section>
    </>}
    {fullAccess && <p className="rounded-xl border border-brand-300 bg-brand-50 px-4 py-3 text-sm text-slate-700">O grupo Administrador sempre tem acesso completo, em todas as unidades, e não pode ser desativado nem restringido.</p>}
    {!readOnly && <div className="flex flex-wrap gap-2">
      <button className={buttonClass} disabled={saving || values.name.trim().length < 2 || (values.unitScope === 'SELECTED_UNITS' && values.unitIds.length === 0)}>{saving ? 'Salvando…' : mode === 'create' ? 'Criar grupo' : 'Salvar dados do grupo'}</button>
      {onCancel && <button type="button" className={secondaryButtonClass} onClick={onCancel} disabled={saving}>Cancelar</button>}
    </div>}
  </form>;
}
