'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError, formatMoney, publicApi } from '../../lib/api';
import type { StoreData, StoreOrderResult, StoreProduct, StoreQuote, TableMenu } from '../../lib/types-store';
import { useAutoLoad } from '../../lib/use-auto-load';
import { addLine, cartCount, cartItems, cartStorageKey, cartSubtotal, lineQuantity, onSale, readLines, reconcile, setQuantity, soldOut, unitsCount, type CartLine, type LineDraft } from '../../lib/storefront/cart';
import { categoryGlyph, type GlyphName } from '../../lib/storefront/category-icon';
import { defaultFulfillment, resolveZone } from '../../lib/storefront/delivery';
import { maskPhone } from '../../lib/storefront/mask';
import type { ReorderPlan } from '../../lib/storefront/account';
import { friendly, problemMessage } from '../../lib/storefront/messages';
import { buildPalette, paletteVars } from '../../lib/storefront/palette';
import { loadMetaPixel } from '../../lib/storefront/pixel';
import { ordersKey, profileKey, readOrders, readProfile, rememberOrder } from '../../lib/storefront/profile';
import { buildSlides, featuredProducts, withBannerSlides } from '../../lib/storefront/slides';
import { heroPictures } from '../../lib/storefront/models';
import { tableName, tableToStore } from '../../lib/storefront/table';
import { weeklyLines, openLabel } from '../../lib/storefront/hours';
import { productImageUrl, storeImageUrl } from '../../lib/storefront/urls';
import { emptyAddress } from '../../lib/storefront/zones';
import { Account } from './account';
import { CartPanel, type PanelTotals } from './cart-panel';
import { categoryKey, CategoryBar, Hero, ProductCard } from './catalog';
import { Checkout } from './checkout';
import { Confirmation } from './confirmation';
import { Header, InfoSections, NAV, type NavTarget, Brand } from './header';
import { Icon } from './icons';
import { Dialog } from './parts';
import { scriptFont, uiFont } from './fonts';
import { ProductSheet } from './product-sheet';
import { TableAccount, TableCheckout, TableConfirmation, type TableOrderResult } from './table-parts';
import type { LoadedStore, OrderDraft, StoreSource } from './types';
import './storefront.css';

const REFRESH_MS = 3 * 60_000;
const emptyDraft: OrderDraft = { fulfillment: null, address: emptyAddress, zoneId: '', name: '', phone: '', document: '', paymentId: '', changeFor: '', coupon: '', notes: '', schedule: false, scheduledAt: '', adult: false, save: true };
const BLOCKING = ['INSUFFICIENT_STOCK', 'PRODUCTS_UNAVAILABLE', 'FULFILLMENT_NOT_ALLOWED'];

function tryStorage<T>(read: () => T, fallback: T): T { try { return read(); } catch { return fallback; } }

export function Storefront({ source }: { source: StoreSource }) {
  const [loaded, setLoaded] = useState<LoadedStore | null>(null);
  const [error, setError] = useState(''); const [loading, setLoading] = useState(true);
  const [lines, setLines] = useState<CartLine[]>([]);
  const [draft, setDraft] = useState<OrderDraft>(emptyDraft);
  const [search, setSearch] = useState(''); const [category, setCategory] = useState('all'); const [onlyOffers, setOnlyOffers] = useState(false);
  const [sheet, setSheet] = useState<StoreProduct | null>(null);
  const [panel, setPanel] = useState<'cart' | 'checkout' | 'menu' | 'account' | null>(null);
  const [confirmation, setConfirmation] = useState<{ result: StoreOrderResult; delivery: boolean; pix: boolean } | null>(null);
  const [tableResult, setTableResult] = useState<TableOrderResult | null>(null);
  const [tableSent, setTableSent] = useState(0);
  const [quote, setQuote] = useState<StoreQuote | null>(null); const [quoting, setQuoting] = useState(false);
  const [toast, setToast] = useState('');
  const [active, setActive] = useState<NavTarget>('inicio');
  // The page's clock: set when the menu is loaded (not read during render), so "opens at…" and the scheduling limits are computed from the same instant.
  const [loadedAt, setLoadedAt] = useState(0);
  const hydrated = useRef(false);

  const isTable = source.kind === 'TABLE';
  const scope = source.kind === 'STORE' ? source.slug : `table-${source.token.slice(0, 24)}`;
  const sourceKey = source.kind === 'STORE' ? source.slug : source.token;

  // Cart and customer data saved on this device are restored once, with the first menu: the cart is reconciled with what is on sale today.
  const hydrate = (next: StoreData) => {
    const index: Record<string, StoreProduct> = {};
    next.categories.forEach(item => item.products.forEach(product => { index[product.id] = product; }));
    const saved = reconcile(tryStorage(() => readLines(localStorage.getItem(cartStorageKey(scope))), []), index);
    const profile = isTable ? null : tryStorage(() => readProfile(localStorage.getItem(profileKey(scope))), null);
    const first = defaultFulfillment(next);
    const startWith = profile?.fulfillment && ((profile.fulfillment === 'DELIVERY' && next.fulfillment.allowDelivery) || (profile.fulfillment === 'TAKEAWAY' && next.fulfillment.allowPickup)) ? profile.fulfillment : first;
    setLines(saved.lines);
    setDraft(current => ({ ...current, fulfillment: startWith, ...(profile ? { name: profile.name, phone: profile.phone, document: profile.document, address: profile.address } : {}) }));
    if (saved.dropped.length > 0) setToast(`${saved.dropped.length === 1 ? `${saved.dropped[0]} saiu` : 'Alguns itens saíram'} do carrinho: não ${saved.dropped.length === 1 ? 'está' : 'estão'} mais disponível.`);
    if (next.metaPixelId) loadMetaPixel(next.metaPixelId);
  };
  const load = useCallback(async () => {
    try {
      const result: LoadedStore = source.kind === 'STORE'
        ? { data: await publicApi<StoreData>(`/public/store/${encodeURIComponent(source.slug)}`), table: null }
        : tableToStore(await publicApi<TableMenu>(`/public/tables/${encodeURIComponent(source.token)}/menu`), source.token);
      if (!hydrated.current) { hydrated.current = true; hydrate(result.data); }
      setLoaded(result); setLoadedAt(Date.now()); setError('');
    } catch (cause) { setError(source.kind === 'TABLE' && cause instanceof ApiError && cause.status === 404 ? 'QR Code inválido ou mesa indisponível. Chame um garçom.' : friendly(cause)); } finally { setLoading(false); }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the source never changes while the page is open
  }, [sourceKey]);
  useAutoLoad(load, REFRESH_MS);

  const data = loaded?.data ?? null; const table = loaded?.table ?? null;
  const slug = data?.restaurant.slug ?? (source.kind === 'STORE' ? source.slug : '');
  const palette = useMemo(() => buildPalette(data?.brandColor), [data?.brandColor]);
  const products = useMemo(() => data?.categories.flatMap(item => item.products) ?? [], [data]);
  const byId = useMemo(() => products.reduce<Record<string, StoreProduct>>((acc, product) => { acc[product.id] = product; return acc; }, {}), [products]);
  const glyphById = useMemo(() => { const map: Record<string, GlyphName> = {}; data?.categories.forEach(item => item.products.forEach(product => { map[product.id] = categoryGlyph(item.name); })); return map; }, [data]);
  const glyph = useCallback((product: StoreProduct): GlyphName => glyphById[product.id] ?? 'cloche', [glyphById]);

  useEffect(() => { if (hydrated.current) tryStorage(() => localStorage.setItem(cartStorageKey(scope), JSON.stringify(lines)), undefined); }, [lines, scope]);
  useEffect(() => { if (data) document.title = `${data.restaurant.name}${isTable && table ? ` · ${tableName(table.label)}` : ''}`; }, [data, isTable, table]);
  useEffect(() => { if (!toast) return undefined; const timer = setTimeout(() => setToast(''), 3200); return () => clearTimeout(timer); }, [toast]);

  const patch = useCallback((change: Partial<OrderDraft>) => setDraft(current => ({ ...current, ...change })), []);
  const zone = useMemo(() => (data ? resolveZone(data, draft) : { zone: null, auto: false, needsChoice: false, singleFee: false, askDistrict: false }), [data, draft]);
  const closedOnly = Boolean(data && !data.open && !data.allowBuyWhenClosed);
  const scheduledIso = data && data.scheduling.enabled && (draft.schedule || closedOnly) && draft.scheduledAt && !Number.isNaN(new Date(draft.scheduledAt).getTime()) ? new Date(draft.scheduledAt).toISOString() : undefined;
  const validLines = useMemo(() => lines.filter(line => byId[line.productId]), [lines, byId]);
  const quoteBody = useMemo(() => (data && !isTable && draft.fulfillment && validLines.length > 0 ? JSON.stringify({
    fulfillment: draft.fulfillment, items: cartItems(validLines, byId), couponCode: draft.coupon.trim() || undefined, deliveryZoneId: draft.fulfillment === 'DELIVERY' && zone.zone ? zone.zone.id : undefined,
    scheduledFor: scheduledIso, paymentMethodId: draft.paymentId || undefined,
  }) : null), [data, isTable, draft.fulfillment, validLines, byId, draft.coupon, zone.zone, scheduledIso, draft.paymentId]);

  // The exact price comes from the restaurant (same engine as the order), a moment after the cart changes.
  useEffect(() => {
    if (!quoteBody) return undefined;
    let stale = false;
    const timer = setTimeout(async () => {
      setQuoting(true);
      try { const result = await publicApi<StoreQuote>(`/public/store/${encodeURIComponent(slug)}/quote`, { method: 'POST', body: quoteBody }); if (!stale) setQuote(result); } catch { /* the estimate on screen stays until the next try */ } finally { if (!stale) setQuoting(false); }
    }, 350);
    return () => { stale = true; clearTimeout(timer); };
  }, [quoteBody, slug]);

  if (loading) return <div className={`sf ${uiFont.variable} ${scriptFont.variable}`} style={paletteVars(palette) as React.CSSProperties}><div style={{ display: 'grid', placeItems: 'center', minHeight: '100dvh', color: 'var(--sf-muted)' }}>Carregando cardápio…</div></div>;
  if (error || !data) return <div className={`sf ${uiFont.variable} ${scriptFont.variable}`} style={paletteVars(palette) as React.CSSProperties}><div style={{ display: 'grid', placeItems: 'center', minHeight: '100dvh', padding: 24 }}><div role="alert" className="sf-alert sf-alert-error" style={{ maxWidth: 380, textAlign: 'center', display: 'block' }}>{error || 'Loja indisponível.'}</div></div></div>;

  const cssVars = paletteVars(palette) as React.CSSProperties;
  const f = data.fulfillment;
  const delivery = draft.fulfillment === 'DELIVERY';
  const liveQuote = validLines.length > 0 ? quote : null;
  const subtotalLocal = cartSubtotal(validLines, byId);
  const problems = liveQuote?.problems ?? [];
  const money = (value: number) => formatMoney(value);

  const serviceFee = isTable && table ? Math.round(subtotalLocal * table.serviceFeePercent) / 100 : 0;
  const totals: PanelTotals = (() => {
    if (isTable && table) return { subtotal: subtotalLocal, discount: 0, delivery: null, service: table.serviceFeePercent > 0 ? { label: `Taxa de serviço estimada (${table.serviceFeePercent}%)`, value: serviceFee } : null, total: subtotalLocal + serviceFee, free: null };
    const q = liveQuote;
    const fee = q ? Number(q.deliveryFee) : 0;
    const deliveryRow = delivery ? (zone.needsChoice ? { label: 'Taxa de Entrega', value: 'Informe o bairro', free: false } : q ? { label: 'Taxa de Entrega', value: q.freeDelivery ? 'Grátis' : money(fee), free: q.freeDelivery } : { label: 'Taxa de Entrega', value: '—', free: false }) : null;
    return {
      subtotal: q ? Number(q.subtotal) : subtotalLocal, discount: q ? Number(q.discount) : 0, delivery: deliveryRow, service: null, total: q ? Number(q.total) : subtotalLocal,
      free: delivery && q && q.freeDeliveryMin > 0 ? { min: q.freeDeliveryMin, remaining: q.freeDeliveryRemaining } : null,
    };
  })();
  const notices = [...problems.filter(problem => BLOCKING.includes(problem.code)).map(problem => problemMessage(problem, money)), ...(closedOnly && !data.scheduling.enabled && !isTable ? [problemMessage({ code: 'STORE_CLOSED' }, money)] : [])];
  const cannotCheckout = validLines.length === 0 || (!isTable && (!draft.fulfillment || (closedOnly && !data.scheduling.enabled))) || problems.some(problem => BLOCKING.includes(problem.code));

  // ----- actions -----
  const goTo = (target: NavTarget) => {
    setActive(target); setPanel(current => (current === 'menu' ? null : current));
    if (target === 'inicio') window.scrollTo({ top: 0, behavior: 'smooth' });
    else setTimeout(() => document.getElementById(target)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 30);
  };
  const addProduct = (product: StoreProduct, draftLine?: LineDraft) => {
    if (soldOut(product)) return;
    setLines(current => addLine(current, product, draftLine ?? { productId: product.id, quantity: 1, weight: '', notes: '', mods: {}, withPackaging: false }));
    setToast(`${product.name} adicionado ao carrinho`);
  };
  const step = (line: CartLine, delta: number) => { const product = byId[line.productId]; if (product) setLines(current => setQuantity(current, product, line.id, (lineQuantity(product, line) ?? 0) + delta)); };
  // "Pedir de novo" from Minha Conta: what can go straight to the cart does; the rest is said plainly.
  const reorder = (plan: ReorderPlan) => {
    plan.add.forEach(entry => setLines(current => addLine(current, entry.product, { productId: entry.product.id, quantity: entry.quantity, weight: '', notes: '', mods: {}, withPackaging: false })));
    const notes = [plan.choose.length > 0 ? `Escolha de novo no cardápio: ${plan.choose.join(', ')}.` : '', plan.missing.length > 0 ? `Indisponível agora: ${plan.missing.join(', ')}.` : ''].filter(Boolean).join(' ');
    setToast(`${plan.add.length > 0 ? `${plan.add.length} ${plan.add.length === 1 ? 'item adicionado' : 'itens adicionados'} ao carrinho.` : 'Nenhum item pôde ser adicionado direto.'} ${notes}`.trim());
    if (plan.add.length > 0) setPanel('cart'); else if (plan.choose.length > 0) goTo('cardapio');
  };
  const useCoupon = (code: string) => { patch({ coupon: code }); setPanel('cart'); setToast(`O cupom ${code} será aplicado ao finalizar o pedido.`); };
  const prefill = (customer: { name: string; phone: string }) => setDraft(current => ({ ...current, name: current.name || customer.name, phone: current.phone || maskPhone(customer.phone) }));
  const remove = (line: CartLine) => setLines(current => current.filter(item => item.id !== line.id));
  const openOffers = () => { setOnlyOffers(true); setCategory('all'); setSearch(''); goTo('cardapio'); };
  const clearFilters = () => { setOnlyOffers(false); setCategory('all'); setSearch(''); };

  function placed(result: StoreOrderResult) {
    if (data!.metaPixelId) window.fbq?.('track', 'Purchase', { value: Number(result.total), currency: 'BRL' });
    tryStorage(() => {
      if (draft.save) localStorage.setItem(profileKey(scope), JSON.stringify({ name: draft.name, phone: draft.phone, document: draft.document, address: draft.address, fulfillment: draft.fulfillment }));
      else localStorage.removeItem(profileKey(scope));
      if (result.trackingToken) localStorage.setItem(ordersKey(scope), JSON.stringify(rememberOrder(readOrders(localStorage.getItem(ordersKey(scope))), { code: result.code, token: result.trackingToken, number: result.number, total: Number(result.total), at: new Date().toISOString() })));
    }, undefined);
    const paidByPix = Boolean(data!.paymentMethods.find(item => item.id === draft.paymentId)?.payOnline);
    setConfirmation({ result, delivery: delivery, pix: paidByPix }); setLines([]); setPanel(null); setQuote(null); patch({ coupon: '', notes: '', changeFor: '', paymentId: '', schedule: false, scheduledAt: '', adult: false });
    void load();
  }
  function tablePlaced(result: TableOrderResult) { setTableResult(result); setLines([]); setPanel(null); setTableSent(value => value + 1); void load(); }

  // ----- derived views -----
  const term = search.trim().toLowerCase();
  const filtered = data.categories.map(item => ({ ...item, products: item.products.filter(product => (!term || `${product.name} ${product.description ?? ''} ${item.name}`.toLowerCase().includes(term)) && (!onlyOffers || onSale(product))) }))
    .filter(item => item.products.length > 0 && (category === 'all' || categoryKey(item) === category));
  const showFeatured = !term && category === 'all' && !onlyOffers;
  const featured = showFeatured ? featuredProducts(products) : [];
  const listMode = data.storeMode === 'MENU';
  const artProduct = products.find(product => product.imageVersion && (product.favorite || product.bestSeller || onSale(product))) ?? products.find(product => product.imageVersion);
  // The banners the restaurant chose (an API that predates them still sends the cover alone).
  const bannerList = data.restaurant.banners ?? (data.restaurant.coverVersion ? [{ kind: 'COVER' as const, version: data.restaurant.coverVersion }] : []);
  const banners = bannerList.map(banner => storeImageUrl(slug, banner.kind, banner.version)).filter((url): url is string => Boolean(url));
  const arts = heroPictures(banners, artProduct ? productImageUrl(slug, artProduct.id, artProduct.imageVersion) : null);
  const slides = withBannerSlides(buildSlides(data, { table: isTable }), banners.length);
  const hoursText = data.hours.mode === 'SCHEDULE' ? weeklyLines(data.hours.weekly)[0] : data.hours.mode === 'OPEN' ? 'Aberto todos os dias' : '';
  const infoLines = [...(data.restaurant.address ? [{ icon: 'pin' as const, text: data.restaurant.address }] : []), ...(hoursText ? [{ icon: 'clock' as const, text: hoursText }] : [])];
  const status = openLabel(data.open, data.hours, new Date(loadedAt));
  const count = cartCount(validLines);
  const units = unitsCount(validLines, byId);

  const cartHeading = <span>Meu Carrinho ({count})</span>;
  const checkoutAction = { label: isTable ? 'Enviar Pedido' : 'Finalizar Pedido', disabled: cannotCheckout, onClick: () => setPanel('checkout') };
  const cart = <CartPanel lines={validLines} byId={byId} slug={slug} glyph={glyph} totals={totals} notices={notices} busy={false} heading={cartHeading} action={validLines.length > 0 ? checkoutAction : null} onStep={step} onRemove={remove} />;

  const statusPill = table
    ? <span className="sf-pill sf-pill-table"><Icon name="table" size={16} />{tableName(table.label)}</span>
    : <span className={`sf-pill ${data.open ? 'sf-pill-open' : 'sf-pill-closed'}`}><i />{status.text}</span>;

  return <div className={`sf ${uiFont.variable} ${scriptFont.variable}`} style={cssVars}>
    <Header data={data} cartCount={count} active={active} table={table?.label ?? null} onNav={goTo} onCart={() => setPanel('cart')} onAccount={() => setPanel('account')} onMenu={() => setPanel('menu')} />
    <main className="sf-wrap">
      <Hero data={data} slides={slides} arts={arts} table={table?.label ?? null} status={statusPill} onOrder={() => goTo('cardapio')} onOffers={openOffers} onAccount={() => setPanel('account')} infoLines={infoLines} />
      <div className="sf-status-row" style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', marginTop: 14 }}>
        {statusPill}
        {!table && status.detail && <span className="sf-muted" style={{ fontSize: '1rem', fontWeight: 700 }}>{status.detail}</span>}
        {table && <span className="sf-muted" style={{ fontSize: '1rem' }}>{table.unit} · {table.awaitingConfirmation ? 'seu pedido é confirmado por um atendente' : 'pedido direto para a cozinha'}</span>}
      </div>
      {!data.open && !table && <div role="status" className="sf-alert" style={{ marginTop: 12 }}><Icon name="clock" size={20} /><div><b>Estamos fechados no momento.</b><br />{closedOnly ? (data.scheduling.enabled ? 'Você ainda pode agendar seu pedido para outro dia ou horário.' : 'Não estamos aceitando pedidos agora. Volte mais tarde.') : 'Mesmo fechados, estamos aceitando pedidos.'}</div></div>}

      <div className="sf-layout">
        <div className="sf-main">
          <section id="cardapio" className="sf-section sf-browse" style={{ marginTop: 18 }}>
            <div className="sf-search sf-block-search"><Icon name="search" size={20} /><label className="sr-only" htmlFor="sf-search">Buscar no cardápio</label>
              <input id="sf-search" type="search" value={search} onChange={event => { setSearch(event.target.value); if (event.target.value) setCategory('all'); }} placeholder={data.storeMode === 'ECOMMERCE' ? 'Buscar produtos…' : 'Buscar no cardápio…'} autoComplete="off" />
              {search && <button type="button" aria-label="Limpar busca" onClick={() => setSearch('')}><Icon name="close" size={16} /></button>}
            </div>
            <CategoryBar categories={data.categories} slug={slug} selected={category} onSelect={key => { setCategory(key); setOnlyOffers(false); setSearch(''); }} />
          </section>

          {featured.length > 0 && <section id="destaques" className="sf-section" aria-labelledby="destaques-title">
            <div className="sf-section-head"><h2 id="destaques-title" className="sf-section-title"><span className="sf-flame"><Icon name="flame" size={26} /></span>Produtos em Destaque</h2><button type="button" className="sf-link sf-nowrap" onClick={() => document.getElementById('menu-completo')?.scrollIntoView({ behavior: 'smooth' })}>Ver todos<Icon name="arrow" size={16} /></button></div>
            <div className="sf-grid">{featured.slice(0, 4).map(product => <ProductCard key={product.id} product={product} slug={slug} glyph={glyph(product)} onOpen={setSheet} onAdd={addProduct} />)}</div>
          </section>}

          <div id="menu-completo" style={{ scrollMarginTop: 90 }}>
            {(term || onlyOffers) && <div className="sf-section-head" style={{ marginTop: 22 }}><span className="sf-muted">{onlyOffers ? 'Mostrando apenas as ofertas.' : `Resultados para “${search.trim()}”.`}</span><button type="button" className="sf-link" onClick={clearFilters}>Limpar filtros</button></div>}
            {filtered.length === 0 && <div className="sf-empty" style={{ marginTop: 22 }}>{term ? 'Nenhum produto encontrado.' : onlyOffers ? 'Nenhuma oferta no momento.' : 'Nenhum produto disponível no momento.'}</div>}
            {filtered.map(item => <section key={categoryKey(item)} id={`cat-${categoryKey(item)}`} className="sf-section" aria-labelledby={`t-${categoryKey(item)}`}>
              <div className="sf-section-head"><h2 id={`t-${categoryKey(item)}`} className="sf-section-title">{item.name}</h2><span className="sf-muted" style={{ fontSize: '.82rem' }}>{item.products.length} {item.products.length === 1 ? 'item' : 'itens'}</span></div>
              <div className={`sf-grid${listMode ? ' sf-list-mobile' : ''}`}>{item.products.map(product => <ProductCard key={product.id} product={product} slug={slug} glyph={glyph(product)} onOpen={setSheet} onAdd={addProduct} />)}</div>
            </section>)}
          </div>

          {isTable && table && <TableAccount key={tableSent} token={table.token} />}
        </div>
        <aside className="sf-aside" aria-label="Carrinho">{cart}</aside>
      </div>

      <InfoSections data={data} table={isTable} />
      <footer className="sf-footer">© {new Date(loadedAt).getFullYear()} {data.restaurant.name} · Loja virtual por RM Restaurant</footer>
    </main>

    {count > 0 && panel === null && <button type="button" className="sf-bar" onClick={() => setPanel('cart')} aria-label={`Ver carrinho, ${count} itens, total ${money(totals.total)}`}><span><Icon name="cart" size={22} />Ver carrinho <em>{units}</em></span><span>{money(totals.total)}</span></button>}
    {toast && <div role="status" className="sf-toast">{toast}</div>}

    {sheet && <ProductSheet key={sheet.id} product={sheet} slug={slug} glyph={glyph(sheet)} onClose={() => setSheet(null)} onAdd={draftLine => { addProduct(sheet, draftLine); setSheet(null); }} />}
    {panel === 'cart' && <Dialog label="Carrinho" drawer title={<><Icon name="cart" size={22} />{cartHeading}</>} onClose={() => setPanel(null)}><div style={{ margin: '-16px -18px -22px' }}>{cart}</div></Dialog>}
    {panel === 'menu' && <Dialog label="Menu" drawer title={<Brand data={data} small />} onClose={() => setPanel(null)}>
      <nav className="sf-drawer-nav" aria-label="Menu">{NAV.map(item => <a key={item.id} href={`#${item.id}`} onClick={event => { event.preventDefault(); goTo(item.id); }}><Icon name={item.icon} size={20} className="sf-gold" />{item.label}</a>)}
        <button type="button" onClick={() => setPanel('account')}><Icon name="user" size={20} className="sf-gold" />Minha Conta</button></nav>
    </Dialog>}
    {panel === 'checkout' && !isTable && <Checkout slug={slug} data={data} lines={validLines} byId={byId} draft={draft} patch={patch} quote={liveQuote} quoting={quoting} zone={zone} loadedAt={loadedAt} fallback={{ subtotal: subtotalLocal, total: subtotalLocal }} onClose={() => setPanel(null)} onPlaced={placed} />}
    {panel === 'checkout' && isTable && table && <TableCheckout table={table} serviceName="Taxa de serviço" lines={validLines} byId={byId} subtotal={subtotalLocal} onClose={() => setPanel(null)} onPlaced={tablePlaced} />}
    {panel === 'account' && <Account scope={scope} slug={slug} data={data} byId={byId} onClose={() => setPanel(null)} onReorder={reorder} onUseCoupon={useCoupon} onSignedIn={prefill} />}
    {confirmation && <Confirmation slug={slug} name={data.restaurant.name} result={confirmation.result} delivery={confirmation.delivery} pix={confirmation.pix} onClose={() => { setConfirmation(null); goTo('inicio'); }} onAccount={() => { setConfirmation(null); setPanel('account'); }} />}
    {tableResult && table && <TableConfirmation table={table} result={tableResult} onClose={() => { setTableResult(null); goTo('cardapio'); }} />}
  </div>;
}
