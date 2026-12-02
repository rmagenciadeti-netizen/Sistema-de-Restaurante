'use client';

import type { ReactNode } from 'react';
import { formatMoney } from '../../lib/api';
import { Field, Select, secondaryButtonClass } from '../app-shell';
import { Badge } from '../ui';
import {
  MODEL_DEFINITIONS, OTHER_TYPE, blankOption, blankRecipeLine, blankSize, modelBasePrice, quantityOf, recipeCost, sizeLabelOf, sizePreview, suggestedPrice,
  type GroupForm, type IngredientOption, type ModelForm, type ModelKey, type OptionRow, type SectionDef, type SizeRow,
} from '../../lib/product-models';

type Named = { id: string; name: string };
const cellInput = 'w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-500/15';
const chipClass = 'rounded-full border border-brand-500/60 bg-white px-3 py-1 text-xs font-semibold text-slate-800 transition hover:bg-brand-50 disabled:cursor-default disabled:border-slate-200 disabled:bg-slate-100 disabled:text-slate-500';
const panel = 'rounded-xl border border-slate-200 bg-white p-4';
const ROW_COLUMNS = 'md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1.1fr)_minmax(0,1.5fr)_minmax(0,0.8fr)_auto]';

// On small screens every cell shows its own title; from md up a single header row names the columns.
function Cell({ title, children }: { title: string; children: ReactNode }) {
  return <div className="min-w-0"><span aria-hidden="true" className="mb-1 block text-xs font-medium text-slate-500 md:hidden">{title}</span>{children}</div>;
}
function HeaderRow({ columns }: { columns: string[] }) {
  return <div aria-hidden="true" className={`hidden gap-2 px-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500 md:grid ${ROW_COLUMNS}`}>{columns.map(column => <span key={column}>{column}</span>)}<span className="w-8" /></div>;
}

// One option (size, flavor, topping...): name, its own price, the sector that produces it and the stock it consumes when sold.
function OptionLine({ row, index, what, priceLabel, sectors, ingredients, onChange, onRemove, extra, note }: {
  row: OptionRow; index: number; what: string; priceLabel: string; sectors: Named[]; ingredients: IngredientOption[];
  onChange: (next: OptionRow) => void; onRemove: () => void; extra?: ReactNode; note?: ReactNode;
}) {
  const name = `${what} ${index + 1}`;
  return <div className="rounded-lg border border-slate-100 bg-slate-50/60 p-2">
    <div className={`grid items-end gap-2 ${ROW_COLUMNS}`}>
      <Cell title="Nome"><div className="flex gap-2">{extra}<input aria-label={`${name}: nome`} className={cellInput} maxLength={100} placeholder="Nome" value={row.name} onChange={event => onChange({ ...row, name: event.target.value })} /></div></Cell>
      <Cell title={priceLabel}><input aria-label={`${name}: ${priceLabel}`} className={cellInput} type="number" inputMode="decimal" min="0" step="0.01" placeholder="0,00" value={row.price} onChange={event => onChange({ ...row, price: event.target.value })} /></Cell>
      <Cell title="Setor de produção"><select aria-label={`${name}: setor de produção`} className={cellInput} value={row.sectorId} onChange={event => onChange({ ...row, sectorId: event.target.value })}><option value="">Do produto</option>{sectors.map(sector => <option key={sector.id} value={sector.id}>{sector.name}</option>)}</select></Cell>
      <Cell title="Baixa no estoque"><select aria-label={`${name}: ingrediente do estoque`} className={cellInput} value={row.ingredientId} onChange={event => onChange({ ...row, ingredientId: event.target.value, ingredientQuantity: event.target.value ? row.ingredientQuantity : '' })}><option value="">Sem baixa</option>{ingredients.map(item => <option key={item.id} value={item.id}>{item.name} ({item.unitOfMeasure})</option>)}</select></Cell>
      <Cell title="Quantidade"><input aria-label={`${name}: quantidade baixada do estoque`} className={cellInput} type="number" inputMode="decimal" min="0.001" step="0.001" placeholder="Qtd." disabled={!row.ingredientId} value={row.ingredientQuantity} onChange={event => onChange({ ...row, ingredientQuantity: event.target.value })} /></Cell>
      <button type="button" aria-label={`Remover ${name}`} title="Remover" className="h-9 w-9 rounded-lg border border-slate-300 bg-white text-slate-600 transition hover:border-red-300 hover:bg-red-50 hover:text-red-700" onClick={onRemove}>×</button>
    </div>
    {note && <p className="mt-1 px-1 text-xs text-slate-600">{note}</p>}
  </div>;
}

function Presets({ title, names, present, customLabel, onAdd, onAddCustom }: { title: string; names: string[]; present: (name: string) => boolean; customLabel: string; onAdd: (name: string) => void; onAddCustom: () => void }) {
  return <div role="group" aria-label={title} className="flex flex-wrap items-center gap-2">
    {names.map(name => <button key={name} type="button" className={chipClass} aria-pressed={present(name)} disabled={present(name)} onClick={() => onAdd(name)}>{present(name) ? `✓ ${name}` : `+ ${name}`}</button>)}
    <button type="button" className={`${chipClass} border-dashed`} onClick={onAddCustom}>+ {customLabel}</button>
  </div>;
}
const has = (rows: { name: string }[], name: string) => rows.some(row => row.name.trim().toLocaleLowerCase('pt-BR') === name.toLocaleLowerCase('pt-BR'));

type EditorProps = { form: ModelForm; onChange: (next: ModelForm) => void; sectors: Named[]; ingredients: IngredientOption[] };

function SizesEditor({ modelKey, form, onChange, sectors, ingredients }: EditorProps & { modelKey: ModelKey }) {
  const def = MODEL_DEFINITIONS[modelKey]; const preview = sizePreview(form);
  const setRow = (index: number, next: SizeRow) => onChange({ ...form, sizes: form.sizes.map((row, i) => (i === index ? next : row)) });
  const differenceOf = (row: SizeRow) => preview.rows.find(item => item.label === sizeLabelOf(row))?.difference;
  return <section aria-labelledby="model-sizes" className={panel}>
    <div className="flex flex-wrap items-start justify-between gap-2"><div><h3 id="model-sizes" className="text-base font-semibold text-slate-900">Tamanhos e preços <Badge tone="gold">Obrigatório</Badge></h3><p className="mt-1 text-sm text-slate-600">{def.sizeHint}</p></div>
      {preview.base !== null && <p className="rounded-lg bg-neutral-950 px-3 py-2 text-sm text-white">No cardápio: <strong className="text-brand-300">a partir de {formatMoney(preview.base)}</strong></p>}</div>
    <p className="mt-2 rounded-lg border border-brand-200 bg-brand-50 p-2 text-xs text-slate-700">Como o preço funciona: cada tamanho tem o seu <strong>preço final</strong>. O produto é vendido “a partir de” o menor preço e os demais tamanhos são cobrados como <strong>acréscimo</strong> sobre ele (ex.: se o menor custa R$ 15,00 e outro R$ 21,00, o cliente paga +R$ 6,00 ao escolhê-lo). Se o preço do produto for alterado depois, todos os tamanhos acompanham.</p>
    <div className="mt-3 space-y-2">
      <HeaderRow columns={[def.usesMl ? 'Tamanho (ml) e nome' : 'Tamanho', 'Preço final (R$)', 'Setor de produção', 'Baixa no estoque', 'Quantidade']} />
      {form.sizes.map((row, index) => {
        const difference = differenceOf(row);
        return <OptionLine key={row.key} row={row} index={index} what="Tamanho" priceLabel="Preço final (R$)" sectors={sectors} ingredients={ingredients} onChange={next => setRow(index, { ...row, ...next })} onRemove={() => onChange({ ...form, sizes: form.sizes.filter((_, i) => i !== index) })}
          extra={def.usesMl ? <input aria-label={`Tamanho ${index + 1}: volume em ml`} className={`${cellInput} w-24 shrink-0`} type="number" inputMode="numeric" min="1" max="100000" step="1" placeholder="ml" value={row.ml} onChange={event => setRow(index, { ...row, ml: event.target.value })} /> : undefined}
          note={difference === undefined ? undefined : difference === 0 ? 'Menor preço: é o preço “a partir de” do produto.' : `Cobrado como +${formatMoney(difference)} sobre o menor tamanho.`} />;
      })}
      {form.sizes.length === 0 && <p className="rounded-lg border border-dashed border-slate-300 p-3 text-sm text-slate-600">Nenhum tamanho. Adicione ao menos um.</p>}
    </div>
    <div className="mt-3 flex flex-wrap items-center gap-2">
      <Presets title="Tamanhos sugeridos" names={def.sizePresets.map(preset => preset.name || `${preset.ml} ml`)} present={name => form.sizes.some(row => sizeLabelOf(row).toLocaleLowerCase('pt-BR') === name.toLocaleLowerCase('pt-BR'))} customLabel={def.usesMl ? 'Tamanho personalizado' : 'Outro tamanho'}
        onAdd={name => { const preset = def.sizePresets.find(item => (item.name || `${item.ml} ml`) === name)!; onChange({ ...form, sizes: [...form.sizes, blankSize(preset.name, preset.ml)] }); }} onAddCustom={() => onChange({ ...form, sizes: [...form.sizes, blankSize()] })} />
    </div>
  </section>;
}

function GroupEditor({ section, group, onChange, sectors, ingredients }: { section: SectionDef; group: GroupForm; onChange: (next: GroupForm) => void; sectors: Named[]; ingredients: IngredientOption[] }) {
  const setRow = (index: number, next: OptionRow) => onChange({ ...group, options: group.options.map((row, i) => (i === index ? next : row)) });
  const id = `model-${section.role}`;
  return <section aria-labelledby={id} className={panel}>
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0"><h3 id={id} className="text-base font-semibold text-slate-900">{section.title} {section.required ? <Badge tone="gold">Obrigatório</Badge> : <Badge>Opcional</Badge>}</h3><p className="mt-1 text-sm text-slate-600">{section.hint}</p></div>
      <div className="flex items-end gap-2">
        <label className="text-xs font-medium text-slate-600">Mínimo de escolhas<input aria-label={`${section.title}: mínimo de escolhas`} className={`${cellInput} mt-1 w-20`} type="number" min={section.required ? 1 : 0} max="50" value={group.minSelect} onChange={event => onChange({ ...group, minSelect: event.target.value })} /></label>
        <label className="text-xs font-medium text-slate-600">Máximo de escolhas<input aria-label={`${section.title}: máximo de escolhas`} className={`${cellInput} mt-1 w-20`} type="number" min="1" max="50" value={group.maxSelect} onChange={event => onChange({ ...group, maxSelect: event.target.value })} /></label>
      </div>
    </div>
    <div className="mt-3"><Presets title={`Sugestões de ${section.title.toLocaleLowerCase('pt-BR')}`} names={section.presets} present={name => has(group.options, name)} customLabel={section.customLabel} onAdd={name => onChange({ ...group, options: [...group.options, blankOption(name)] })} onAddCustom={() => onChange({ ...group, options: [...group.options, blankOption()] })} /></div>
    <div className="mt-3 space-y-2">
      {group.options.length > 0 && <HeaderRow columns={[section.itemLabel[0].toLocaleUpperCase('pt-BR') + section.itemLabel.slice(1), section.priceLabel, 'Setor de produção', 'Baixa no estoque', 'Quantidade']} />}
      {group.options.map((row, index) => <OptionLine key={row.key} row={row} index={index} what={section.itemLabel[0].toLocaleUpperCase('pt-BR') + section.itemLabel.slice(1)} priceLabel={section.priceLabel} sectors={sectors} ingredients={ingredients} onChange={next => setRow(index, next)} onRemove={() => onChange({ ...group, options: group.options.filter((_, i) => i !== index) })} />)}
      {group.options.length === 0 && <p className="rounded-lg border border-dashed border-slate-300 p-3 text-sm text-slate-600">{section.required ? 'Escolha as sugestões acima ou adicione o seu.' : 'Nenhuma opção: este grupo não aparece para o cliente.'}</p>}
    </div>
  </section>;
}

// The "Modelo" tab: everything specific to the chosen model, loaded as soon as the model is picked.
export function ModelSections({ modelKey, form, onChange, sectors, ingredients }: EditorProps & { modelKey: ModelKey }) {
  const def = MODEL_DEFINITIONS[modelKey];
  return <div className="space-y-5 md:col-span-2 xl:col-span-3">
    {def.types.length > 0 && <div className="grid gap-3 sm:grid-cols-2">
      <Select label="Tipo de pastel" value={form.type} onChange={event => onChange({ ...form, type: event.target.value })}><option value="">Não informado</option>{def.types.map(type => <option key={type} value={type}>{type}</option>)}</Select>
      {form.type === OTHER_TYPE && <Field label="Tipo personalizado" maxLength={40} placeholder="Ex.: Pastel integral" value={form.customType} onChange={event => onChange({ ...form, customType: event.target.value })} />}
    </div>}
    <SizesEditor modelKey={modelKey} form={form} onChange={onChange} sectors={sectors} ingredients={ingredients} />
    {def.sections.map(section => <GroupEditor key={section.role} section={section} group={form.groups[section.role]} sectors={sectors} ingredients={ingredients} onChange={next => onChange({ ...form, groups: { ...form.groups, [section.role]: next } })} />)}
    <p className="text-xs text-slate-500">Todas as opções aparecem no PDV, no cardápio digital (QR Code da mesa), na loja virtual e no delivery, com o preço de cada uma. O setor escolhido recebe o item na cozinha, e a baixa no estoque acontece quando o pedido entra em preparo.</p>
  </div>;
}

// Moves the price of the cheapest size (or of the first one) to `price`; used by "usar o preço sugerido".
export function withBasePrice(form: ModelForm, price: number): ModelForm {
  const priced = form.sizes.map((row, index) => ({ index, value: Number(row.price) })).filter(item => item.value > 0 || form.sizes[item.index].price.trim() !== '');
  const target = priced.length ? priced.reduce((best, item) => (item.value < best.value ? item : best)).index : 0;
  return { ...form, sizes: form.sizes.map((row, index) => (index === target ? { ...row, price: price.toFixed(2) } : row)) };
}

// The "Ficha técnica" tab: fixed ingredients of the product, the production cost they add up to and the margin that gives the suggested price.
export function ModelRecipe({ form, onChange, ingredients, cost, onCostChange, defaultMarginPercent, canSeeCosts = true }: {
  form: ModelForm; onChange: (next: ModelForm) => void; ingredients: IngredientOption[]; cost: string; onCostChange: (value: string) => void; defaultMarginPercent: number; canSeeCosts?: boolean;
}) {
  const known = new Set(ingredients.map(item => item.id));
  const options = [...ingredients, ...form.recipeLines.filter(line => line.ingredientId && !known.has(line.ingredientId)).map(line => ({ id: line.ingredientId, name: line.label ?? 'Ingrediente', unitOfMeasure: '' }))];
  const summary = recipeCost(form, ingredients);
  const marginValue = form.margin.trim() === '' ? defaultMarginPercent : Number(form.margin.replace(',', '.'));
  const suggestion = suggestedPrice(Number(cost || 0), marginValue); const base = modelBasePrice(form);
  const setLine = (index: number, next: Partial<ModelForm['recipeLines'][number]>) => onChange({ ...form, recipeLines: form.recipeLines.map((line, i) => (i === index ? { ...line, ...next } : line)) });
  return <div className="space-y-5 md:col-span-2 xl:col-span-3">
    <section aria-labelledby="model-recipe" className={panel}>
      <h3 id="model-recipe" className="text-base font-semibold text-slate-900">Ingredientes e ficha técnica</h3>
      <p className="mt-1 text-sm text-slate-600">Ingredientes fixos do produto, baixados do estoque a cada venda (quando o pedido entra em preparo) e devolvidos se o pedido for cancelado. O que depende do tamanho ou de um adicional é baixado pelo vínculo de estoque de cada opção, na aba Modelo.</p>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <Field label="Rendimento da ficha (porções)" type="number" min="0.001" step="0.001" value={form.recipeYield} onChange={event => onChange({ ...form, recipeYield: event.target.value })} />
        <label className="block text-sm font-medium text-slate-700">Observações da ficha técnica<input className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-slate-900 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/15" maxLength={1000} value={form.recipeNotes} onChange={event => onChange({ ...form, recipeNotes: event.target.value })} /></label>
      </div>
      <div className="mt-3 space-y-2">
        {form.recipeLines.map((line, index) => {
          const ingredient = ingredients.find(item => item.id === line.ingredientId); const lineCost = Number(ingredient?.averageCost ?? 0) * (quantityOf(line.quantity) ?? 0);
          return <div key={line.key} className="grid items-end gap-2 rounded-lg border border-slate-100 bg-slate-50/60 p-2 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_auto]">
            <Cell title="Ingrediente"><select aria-label={`Ingrediente ${index + 1} da ficha técnica`} className={cellInput} value={line.ingredientId} onChange={event => setLine(index, { ingredientId: event.target.value })}><option value="">Selecione</option>{options.map(item => <option key={item.id} value={item.id}>{item.name}{item.unitOfMeasure ? ` (${item.unitOfMeasure})` : ''}</option>)}</select></Cell>
            <Cell title="Quantidade para o rendimento"><input aria-label={`Quantidade do ingrediente ${index + 1} da ficha técnica`} className={cellInput} type="number" inputMode="decimal" min="0.001" step="0.001" placeholder="Quantidade" value={line.quantity} onChange={event => setLine(index, { quantity: event.target.value })} /></Cell>
            <Cell title="Custo da linha"><p className="px-1 py-2 text-sm text-slate-700">{canSeeCosts && lineCost > 0 ? formatMoney(lineCost) : '—'}</p></Cell>
            <button type="button" aria-label={`Remover ingrediente ${index + 1} da ficha técnica`} title="Remover" className="h-9 w-9 rounded-lg border border-slate-300 bg-white text-slate-600 transition hover:border-red-300 hover:bg-red-50 hover:text-red-700" onClick={() => onChange({ ...form, recipeLines: form.recipeLines.filter((_, i) => i !== index) })}>×</button>
          </div>;
        })}
        {form.recipeLines.length === 0 && <p className="rounded-lg border border-dashed border-slate-300 p-3 text-sm text-slate-600">Nenhum ingrediente. Sem ficha técnica o produto não baixa estoque de ingredientes por conta própria.</p>}
      </div>
      <button type="button" className={`${secondaryButtonClass} mt-3`} onClick={() => onChange({ ...form, recipeLines: [...form.recipeLines, blankRecipeLine()] })}>Adicionar ingrediente</button>
      {ingredients.length === 0 && <p className="mt-2 text-xs text-amber-700">Nenhum ingrediente cadastrado. Cadastre-os em Estoque e fichas para montar a ficha técnica.</p>}
    </section>
    {canSeeCosts && <section aria-labelledby="model-cost" className={panel}>
      <h3 id="model-cost" className="text-base font-semibold text-slate-900">Custo de produção e margem</h3>
      <p className="mt-1 text-sm text-slate-600">O custo informado vale para o menor tamanho e alimenta os relatórios de lucro e a formação de preço (aba Custos e margens, depois de salvar).</p>
      {summary.perPortion !== null && <p className="mt-2 text-sm text-slate-700">Custo da ficha por porção: <strong>{formatMoney(summary.perPortion)}</strong>{!summary.complete && <span className="text-amber-700"> (incompleto: sem custo médio em {summary.missing.join(', ')})</span>} {Number(cost || 0) !== summary.perPortion && summary.complete && <button type="button" className="font-semibold text-brand-700 underline" onClick={() => onCostChange(summary.perPortion!.toFixed(2))}>usar como custo de produção</button>}</p>}
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <Field label="Custo de produção (R$)" type="number" min="0" step="0.01" value={cost} onChange={event => onCostChange(event.target.value)} />
        <Field label="Margem de lucro desejada (%)" type="number" min="0" max="1000" step="0.1" placeholder={`Padrão da empresa: ${defaultMarginPercent}%`} value={form.margin} onChange={event => onChange({ ...form, margin: event.target.value })} />
      </div>
      {suggestion !== null && <p className="mt-2 text-sm text-slate-700">Preço sugerido para o menor tamanho: <strong>{formatMoney(suggestion)}</strong>{base !== null && ` (hoje ${formatMoney(base)})`} <button type="button" className="font-semibold text-brand-700 underline" onClick={() => onChange(withBasePrice(form, suggestion))}>usar no menor tamanho</button></p>}
    </section>}
  </div>;
}
