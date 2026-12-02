'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { formatMoney } from '../../lib/api';
import type { StoreCategory, StoreData, StoreProduct } from '../../lib/types-store';
import { currentPrice, needsChoices, onSale, soldOut } from '../../lib/storefront/cart';
import { categoryGlyph, type GlyphName } from '../../lib/storefront/category-icon';
import { DEFAULT_HERO } from '../../lib/storefront/models';
import type { Slide } from '../../lib/storefront/slides';
import { productImageUrl } from '../../lib/storefront/urls';
import { Glyph } from './glyphs';
import { Icon } from './icons';
import { Photo } from './parts';

export const categoryKey = (category: StoreCategory) => category.id ?? 'none';

export function ProductCard({ product, slug, glyph, onOpen, onAdd }: { product: StoreProduct; slug: string; glyph: GlyphName; onOpen: (product: StoreProduct) => void; onAdd: (product: StoreProduct) => void }) {
  const out = soldOut(product); const sale = onSale(product);
  const flag = sale ? <span className="sf-flag sf-flag-red">Oferta</span> : product.bestSeller ? <span className="sf-flag sf-flag-gold">Mais pedido</span> : null;
  return <article className={`sf-card${out ? ' sf-soldout' : ''}`}>
    <button type="button" className="sf-card-media" onClick={() => onOpen(product)} aria-label={`Ver detalhes de ${product.name}`}>
      <Photo src={productImageUrl(slug, product.id, product.imageVersion)} alt={product.name} fallback={<Glyph name={glyph} />} />
      {flag}
      {sale && product.bestSeller && <span className="sf-flag sf-flag-soft">Mais pedido</span>}
      {out && <span className="sf-soldout-tag">Esgotado</span>}
    </button>
    <div className="sf-card-body">
      <button type="button" className="sf-card-name" onClick={() => onOpen(product)}>{product.name}</button>
      {product.description && <p className="sf-card-desc">{product.description}</p>}
      {product.isCombo && (product.comboComponents?.length ?? 0) > 0 && <p className="sf-card-desc">Inclui: {product.comboComponents!.map(component => `${component.quantity}× ${component.product.name}`).join(', ')}</p>}
      {!out && product.stock?.left != null && <span className="sf-stock-note">{product.stock.left === 1 ? 'Resta 1 unidade' : `Restam ${String(product.stock.left).replace('.', ',')}`}</span>}
      <div className="sf-price">{sale && <s>{formatMoney(product.price)}</s>}<b>{formatMoney(currentPrice(product))}</b>{product.soldByWeight && <small>/kg</small>}</div>
      <button type="button" className="sf-btn sf-btn-gold sf-btn-block" disabled={out} onClick={() => (needsChoices(product) ? onOpen(product) : onAdd(product))} aria-label={`${needsChoices(product) ? 'Escolher' : 'Adicionar'} ${product.name}`}>
        <Icon name="cart" size={18} />{out ? 'Esgotado' : needsChoices(product) ? 'Escolher' : 'Adicionar'}
      </button>
    </div>
  </article>;
}

export function CategoryBar({ categories, slug, selected, onSelect }: { categories: StoreCategory[]; slug: string; selected: string; onSelect: (key: string) => void }) {
  if (categories.length < 2) return null;
  return <nav className="sf-cats sf-block-cats" aria-label="Categorias do cardápio">
    <button type="button" className="sf-cat" aria-pressed={selected === 'all'} onClick={() => onSelect('all')}><span className="sf-cat-img"><span className="sf-ph"><Glyph name="cloche" /></span></span>Todos</button>
    {categories.map(category => <button key={categoryKey(category)} type="button" className="sf-cat" aria-pressed={selected === categoryKey(category)} onClick={() => onSelect(categoryKey(category))}>
      <span className="sf-cat-img"><Photo src={category.imageProductId ? productImageUrl(slug, category.imageProductId, category.imageVersion) : null} alt="" fallback={<Glyph name={categoryGlyph(category.name)} />} /></span>{category.name}
    </button>)}
  </nav>;
}

// Thin gold light curves across the banner (the "luxury glow" of the reference): decoration only.
function Swirl() {
  return <svg className="sf-swirl" viewBox="0 0 1200 300" preserveAspectRatio="none" aria-hidden="true" focusable="false">
    <defs>
      <linearGradient id="sfw1" x1="0" x2="1" y1="0" y2="0"><stop offset="0" stopColor="var(--sf-accent)" stopOpacity="0" /><stop offset=".45" stopColor="var(--sf-accent-hi)" stopOpacity=".9" /><stop offset="1" stopColor="var(--sf-accent)" stopOpacity="0" /></linearGradient>
      <linearGradient id="sfw2" x1="0" x2="1" y1="0" y2="0"><stop offset="0" stopColor="var(--sf-accent-hi)" stopOpacity="0" /><stop offset=".6" stopColor="var(--sf-accent)" stopOpacity=".65" /><stop offset="1" stopColor="var(--sf-accent-hi)" stopOpacity="0" /></linearGradient>
    </defs>
    <path d="M-20 250C220 120 470 300 720 190S1040 60 1240 150" fill="none" stroke="url(#sfw1)" strokeWidth="2.5" />
    <path d="M-20 285C260 190 500 310 760 230S1060 110 1240 190" fill="none" stroke="url(#sfw2)" strokeWidth="1.6" />
    <path d="M300 300C520 215 700 270 900 170S1130 120 1240 70" fill="none" stroke="url(#sfw1)" strokeWidth="1.2" opacity=".7" />
  </svg>;
}

const SLIDE_MS = 7000;

export function Hero({ data, slides, arts, table, status, onOrder, onOffers, onAccount, infoLines }: {
  data: StoreData; slides: Slide[]; arts: string[]; table: string | null; status: ReactNode; onOrder: () => void; onOffers: () => void; onAccount: () => void; infoLines: { icon: 'pin' | 'clock'; text: string }[];
}) {
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const count = slides.length;
  const current = count > 0 ? index % count : 0;
  useEffect(() => {
    if (count < 2 || paused || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return undefined;
    const timer = setTimeout(() => setIndex(value => (value + 1) % count), SLIDE_MS);
    return () => clearTimeout(timer);
  }, [count, current, paused]);
  const go = (delta: number) => setIndex(value => (value + delta + count) % count);
  const trustIcons = { bike: 'bike', bag: 'bag', shield: 'shield', table: 'table', clock: 'clock' } as const;
  const body = (slide: Slide): ReactNode => {
    if (slide.kind === 'main') return <>
      <h2 className="sf-headline sf-script">{slide.headline}</h2>
      <p className="sf-subline">{slide.subline}</p>
      <div className="sf-hero-status">{status}</div>
      <div className="sf-trust">{slide.trust.map(badge => <span key={badge.label}><Icon name={trustIcons[badge.icon]} size={20} />{badge.label}</span>)}</div>
      <div className="sf-hero-info">{infoLines.map(line => <div key={line.text}><Icon name={line.icon} size={20} /><span>{line.text}</span></div>)}</div>
      <div className="sf-slide-cta"><button type="button" className="sf-btn sf-btn-gold sf-btn-lg" onClick={onOrder}><Icon name="cart" size={20} />{table ? 'Ver cardápio' : 'Fazer Pedido'}</button></div>
    </>;
    if (slide.kind === 'offers') return <>
      <h2 className="sf-headline sf-script" style={{ fontSize: 'clamp(2.6rem, 6vw, 4rem)' }}>{slide.title}</h2>
      <p className="sf-subline">{slide.subline}</p>
      <div className="sf-offers">{slide.items.map(item => <div key={item.id} className="sf-offer"><span className="sf-offer-img"><Photo src={productImageUrl(data.restaurant.slug, item.id, item.imageVersion)} alt="" fallback={<Glyph name="pizza" />} /></span><div><b>{item.name}</b><s>{formatMoney(item.price)}</s><span className="sf-offer-price">{formatMoney(currentPrice(item))}</span></div></div>)}</div>
      <div className="sf-slide-cta"><button type="button" className="sf-btn sf-btn-gold sf-btn-lg" onClick={onOffers}><Icon name="tag" size={20} />Ver ofertas</button></div>
    </>;
    return <>
      <h2 className="sf-headline sf-script" style={{ fontSize: 'clamp(2.6rem, 6vw, 4rem)' }}>{slide.title}</h2>
      <p className="sf-subline" style={{ fontWeight: 600, fontSize: '1.3rem', color: '#f3eee1' }}>{slide.subline}</p>
      <div className="sf-slide-cta">{slide.kind === 'loyalty'
        ? <button type="button" className="sf-btn sf-btn-gold sf-btn-lg" onClick={onAccount}><Icon name="gift" size={20} />Minha Conta</button>
        : <button type="button" className="sf-btn sf-btn-gold sf-btn-lg" onClick={onOrder}><Icon name="bike" size={20} />Pedir agora</button>}</div>
    </>;
  };
  return <section id="inicio" className="sf-hero" data-fixed={arts.length > 1 || arts[0] === DEFAULT_HERO} aria-roledescription="carrossel" aria-label="Destaques da loja" onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)} onFocus={() => setPaused(true)} onBlur={() => setPaused(false)}>
    {slides.map((slide, position) => <div key={`${slide.kind}-${position}`} className="sf-slide" data-kind={slide.kind} data-active={position === current} aria-hidden={position !== current}>
      <div className="sf-slide-art">{arts.length > 0 ? <Photo src={arts[position % arts.length]} alt="" fallback="" /> : null}</div>
      <Swirl />
      <div className="sf-slide-body">{position === current && body(slide)}</div>
    </div>)}
    {count > 1 && <>
      <button type="button" className="sf-hero-nav sf-hero-prev" aria-label="Destaque anterior" onClick={() => go(-1)}><Icon name="chevL" size={22} /></button>
      <button type="button" className="sf-hero-nav sf-hero-next" aria-label="Próximo destaque" onClick={() => go(1)}><Icon name="chevR" size={22} /></button>
      <div className="sf-dots">{slides.map((slide, position) => <button key={`${slide.kind}-${position}`} type="button" className="sf-dot" aria-label={`Ir para o destaque ${position + 1}`} aria-current={position === current} onClick={() => setIndex(position)} />)}</div>
    </>}
  </section>;
}
