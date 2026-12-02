'use client';

import { useState } from 'react';
import { formatMoney } from '../../lib/api';
import type { StoreProduct } from '../../lib/types-store';
import { currentPrice, isFractional, lineProblem, lineQuantity, lineUnitPrice, maxFor, onSale, parseWeight, round2, soldOut, validWeight, type LineDraft, type Mods } from '../../lib/storefront/cart';
import { productImageUrl } from '../../lib/storefront/urls';
import type { GlyphName } from '../../lib/storefront/category-icon';
import { Glyph } from './glyphs';
import { Icon } from './icons';
import { Dialog, Photo } from './parts';

// Details of one product and everything the customer may choose before adding it: add-ons, weight or fractional amount, packaging, a remark and the quantity.
export function ProductSheet({ product, slug, glyph, onClose, onAdd }: { product: StoreProduct; slug: string; glyph: GlyphName; onClose: () => void; onAdd: (draft: LineDraft) => void }) {
  const [quantity, setQuantity] = useState<number | string>(1);
  const [weight, setWeight] = useState('');
  const [notes, setNotes] = useState('');
  const [mods, setMods] = useState<Mods>({});
  const [packaging, setPackaging] = useState(false);
  const [error, setError] = useState('');
  const out = soldOut(product); const sale = onSale(product);
  const groups = product.modifierGroups ?? [];
  const fractional = isFractional(product);
  const draft: LineDraft = { productId: product.id, quantity, weight, notes, mods, withPackaging: packaging };
  const unit = lineUnitPrice(product, draft);
  const qty = lineQuantity(product, draft) ?? 0;
  const total = round2(unit * qty);

  function setOption(groupId: string, optionId: string, next: number) {
    const group = groups.find(item => item.id === groupId)!;
    setMods(current => {
      const copy = { ...current };
      if (group.maxSelect === 1) group.options.forEach(option => { delete copy[option.id]; });
      if (next > 0) copy[optionId] = next; else delete copy[optionId];
      return copy;
    });
  }
  const count = (groupId: string) => groups.find(item => item.id === groupId)!.options.reduce((sum, option) => sum + (mods[option.id] ?? 0), 0);

  function submit() {
    const problem = lineProblem(product, { id: 'draft', ...draft });
    if (problem) { setError(problem.replace(`${product.name}: `, '')); return; }
    onAdd(draft);
  }

  return <Dialog label={`Detalhes de ${product.name}`} title={<span>{product.name}</span>} onClose={onClose} footer={<>
    {error && <div role="alert" className="sf-alert sf-alert-error">{error}</div>}
    <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
      {fractional
        ? <label className="sf-field" style={{ width: 120 }}><span className="sr-only">Quantidade</span><input inputMode="decimal" aria-label={`Quantidade de ${product.name}`} value={quantity} onChange={event => setQuantity(event.target.value)} /></label>
        : !product.soldByWeight && <div className="sf-stepper" style={{ margin: 0 }}>
          <button type="button" className="sf-round" aria-label="Diminuir quantidade" disabled={Number(quantity) <= 1} onClick={() => setQuantity(Math.max(1, Number(quantity) - 1))}><Icon name="minus" size={16} /></button>
          <output aria-live="polite" style={{ minWidth: 24 }}>{String(quantity)}</output>
          <button type="button" className="sf-round" aria-label="Aumentar quantidade" disabled={Number(quantity) >= maxFor(product)} onClick={() => setQuantity(Math.min(maxFor(product), Number(quantity) + 1))}><Icon name="plus" size={16} /></button>
        </div>}
      <button type="button" className="sf-btn sf-btn-gold sf-btn-lg" style={{ flex: 1 }} disabled={out} onClick={submit}><Icon name="cart" size={18} />{out ? 'Esgotado' : `Adicionar · ${formatMoney(total)}`}</button>
    </div>
  </>}>
    <div className="sf-product-hero"><Photo src={productImageUrl(slug, product.id, product.imageVersion)} alt={product.name} fallback={<Glyph name={glyph} />} />{out && <span className="sf-soldout-tag">Esgotado</span>}{sale && <span className="sf-flag sf-flag-red">Oferta{product.promoName ? ` · ${product.promoName}` : ''}</span>}</div>
    <div>
      {product.description && <p style={{ color: '#d8d1c0', lineHeight: 1.5 }}>{product.description}</p>}
      {product.isCombo && (product.comboComponents?.length ?? 0) > 0 && <p className="sf-muted" style={{ marginTop: 8, fontSize: '.88rem' }}>Inclui: {product.comboComponents!.map(component => `${component.quantity}× ${component.product.name}`).join(', ')}</p>}
      <div className="sf-price" style={{ marginTop: 10 }}>{sale && <s>{formatMoney(product.price)}</s>}<b>{formatMoney(currentPrice(product))}</b>{product.soldByWeight && <small>/kg</small>}</div>
      {!out && product.stock?.left != null && <p className="sf-stock-note" style={{ marginTop: 6 }}>{product.stock.left === 1 ? 'Resta 1 unidade' : `Restam ${String(product.stock.left).replace('.', ',')}`}</p>}
    </div>

    {product.soldByWeight && <label className="sf-field">Peso desejado (kg)
      <input inputMode="decimal" placeholder="0,350" value={weight} onChange={event => setWeight(event.target.value)} aria-invalid={weight !== '' && !validWeight(weight)} />
      <small>Informe em quilos, com até 3 casas (0,001 kg = 1 g).{validWeight(weight) ? ` Valor estimado: ${formatMoney(round2(currentPrice(product) * parseWeight(weight)))}.` : ''}</small>
    </label>}

    {groups.map(group => <fieldset key={group.id} className="sf-group">
      <legend>{group.name} <small>({group.minSelect > 0 ? 'obrigatório, ' : ''}{group.minSelect === group.maxSelect ? `escolha ${group.maxSelect}` : `${group.minSelect}–${group.maxSelect}`}) · {count(group.id)} selecionado(s)</small></legend>
      {group.options.map(option => {
        const chosen = mods[option.id] ?? 0; const price = Number(option.price) > 0 ? `+ ${formatMoney(option.price)}` : '';
        return group.maxSelect === 1
          ? <div key={option.id} className="sf-choice"><label><input type={group.minSelect === 0 ? 'checkbox' : 'radio'} name={`group-${group.id}`} checked={chosen > 0} onChange={event => setOption(group.id, option.id, event.target.checked ? 1 : 0)} />{option.name}</label><em>{price}</em></div>
          : <div key={option.id} className="sf-choice"><span>{option.name} <em>{price}</em></span><span className="sf-stepper" style={{ margin: 0 }}>
            <button type="button" className="sf-round" aria-label={`Remover ${option.name}`} disabled={chosen === 0} onClick={() => setOption(group.id, option.id, chosen - 1)}><Icon name="minus" size={14} /></button>
            <output>{chosen}</output>
            <button type="button" className="sf-round" aria-label={`Adicionar ${option.name}`} disabled={count(group.id) >= group.maxSelect || chosen >= 20} onClick={() => setOption(group.id, option.id, chosen + 1)}><Icon name="plus" size={14} /></button>
          </span></div>;
      })}
    </fieldset>)}

    {product.packagingEnabled && <label className="sf-check"><input type="checkbox" checked={packaging} onChange={event => setPackaging(event.target.checked)} /><span>Adicionar embalagem {Number(product.packagingPrice) > 0 && <b className="sf-gold">(+{formatMoney(product.packagingPrice)})</b>}</span></label>}
    {product.allowNotes !== false && <label className="sf-field">Observação (opcional)<input maxLength={200} placeholder="Ex.: sem cebola" value={notes} onChange={event => setNotes(event.target.value)} /></label>}
  </Dialog>;
}
