'use client';

import type { ReactNode } from 'react';
import { formatMoney } from '../../lib/api';
import type { StoreProduct } from '../../lib/types-store';
import { isFractional, lineQuantity, lineTotal, maxFor, parseWeight, type CartLine } from '../../lib/storefront/cart';
import { productImageUrl } from '../../lib/storefront/urls';
import type { GlyphName } from '../../lib/storefront/category-icon';
import { Glyph } from './glyphs';
import { Icon } from './icons';
import { Photo } from './parts';

export type PanelTotals = {
  subtotal: number; discount: number; delivery: { label: string; value: string; free: boolean } | null; service: { label: string; value: number } | null; total: number;
  free: { min: number; remaining: number | null } | null;
};

export function CartPanel({ lines, byId, slug, glyph, totals, notices, busy, heading, action, onStep, onRemove, secure = true }: {
  lines: CartLine[]; byId: Record<string, StoreProduct>; slug: string; glyph: (product: StoreProduct) => GlyphName; totals: PanelTotals; notices: string[]; busy: boolean; heading: ReactNode;
  action: { label: string; disabled: boolean; onClick: () => void } | null; onStep: (line: CartLine, delta: number) => void; onRemove: (line: CartLine) => void; secure?: boolean;
}) {
  const shown = lines.filter(line => byId[line.productId]);
  return <div className="sf-panel" aria-label="Carrinho">
    <div className="sf-panel-head"><Icon name="cart" size={22} />{heading}</div>
    {shown.length === 0
      ? <div className="sf-cart-empty"><Icon name="cart" size={44} /><b style={{ fontSize: '1.25rem' }}>Seu carrinho está vazio</b><span>Escolha seus itens no cardápio e eles aparecem aqui.</span></div>
      : <>
        <div className="sf-lines">{shown.map(line => {
          const product = byId[line.productId]; const quantity = lineQuantity(product, line) ?? 0; const fractional = isFractional(product);
          const options = (product.modifierGroups ?? []).flatMap(group => group.options).filter(option => line.mods[option.id]);
          return <div key={line.id} className="sf-line">
            <span className="sf-line-thumb"><Photo src={productImageUrl(slug, product.id, product.imageVersion)} alt="" fallback={<Glyph name={glyph(product)} />} /></span>
            <div style={{ minWidth: 0 }}>
              <div className="sf-line-name">{product.name}</div>
              <div className="sf-line-sub">
                {product.soldByWeight && <div>{String(parseWeight(line.weight)).replace('.', ',')} kg</div>}
                {options.map(option => <div key={option.id}>+ {line.mods[option.id]}× {option.name}</div>)}
                {line.withPackaging && <div>Com embalagem</div>}
                {line.notes.trim() && <div>Obs.: {line.notes.trim()}</div>}
              </div>
              <div className="sf-line-price">{formatMoney(lineTotal(product, line))}</div>
              {!product.soldByWeight && <div className="sf-stepper">
                <button type="button" className="sf-round" aria-label={`Diminuir ${product.name}`} onClick={() => onStep(line, fractional ? -0.5 : -1)}><Icon name="minus" size={14} /></button>
                <output aria-live="polite">{String(quantity).replace('.', ',')}</output>
                <button type="button" className="sf-round" aria-label={`Aumentar ${product.name}`} disabled={quantity >= maxFor(product)} onClick={() => onStep(line, fractional ? 0.5 : 1)}><Icon name="plus" size={14} /></button>
              </div>}
            </div>
            <button type="button" className="sf-trash" aria-label={`Remover ${product.name}`} onClick={() => onRemove(line)}><Icon name="trash" size={18} /></button>
          </div>;
        })}</div>
        {totals.free && totals.free.remaining !== null && totals.free.min > 0 && <div className="sf-free-hint" style={{ marginTop: 8 }}>
          Faltam <b className="sf-gold">{formatMoney(totals.free.remaining)}</b> para a entrega grátis.
          <div className="sf-free-bar"><i style={{ width: `${Math.max(4, Math.min(100, ((totals.free.min - totals.free.remaining) / totals.free.min) * 100))}%` }} /></div>
        </div>}
        <div className="sf-totals">
          <div><span className="sf-muted">Subtotal</span><span>{formatMoney(totals.subtotal)}</span></div>
          {totals.discount > 0 && <div className="sf-discount"><span>Desconto</span><span>− {formatMoney(totals.discount)}</span></div>}
          {totals.delivery && <div><span className="sf-muted">{totals.delivery.label}</span><span className={totals.delivery.free ? 'sf-discount' : ''}>{totals.delivery.value}</span></div>}
          {totals.service && <div><span className="sf-muted">{totals.service.label}</span><span>{formatMoney(totals.service.value)}</span></div>}
          <div className="sf-total"><span>Total</span><b>{formatMoney(totals.total)}</b></div>
        </div>
        {notices.length > 0 && <div style={{ padding: '0 18px 8px', display: 'grid', gap: 6 }}>{notices.map(text => <div key={text} role="status" className="sf-alert" style={{ padding: '8px 12px', fontSize: '.82rem' }}>{text}</div>)}</div>}
        {action && <div className="sf-panel-foot">
          <button type="button" className="sf-btn sf-btn-gold sf-btn-lg sf-btn-block" disabled={action.disabled || busy} onClick={action.onClick}><Icon name="lock" size={18} />{action.label}<Icon name="arrow" size={18} /></button>
          {secure && <div className="sf-secure"><Icon name="lock" size={14} />Pedido Seguro</div>}
        </div>}
      </>}
  </div>;
}
