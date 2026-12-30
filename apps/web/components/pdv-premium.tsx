'use client';

import Link from './nav-link';
import { useEffect, useMemo, useRef, useState, type Dispatch, type FormEvent, type ReactNode, type RefObject, type SetStateAction } from 'react';
import { api, formatMoney, type Unit } from '../lib/api';
import { canOpen } from '../lib/access';
import { alwaysVisibleHrefs, hrefVisible, menuGroups } from '../lib/menu-catalog';
import { useShellProfile } from '../lib/shell-profile';
import type { TenantSettings } from '../lib/settings';
import type { OpsCashSession, OpsOrder, OpsProduct, OpsTable, OpsZone, PaymentMethodOption } from '../lib/types-ops';
import { orderTitle, statusLabels } from '../lib/types-ops';
import { useAccess } from '../lib/use-access';
import { RmLogo } from './rm-logo';
import { BrandMark } from './brand-mark';
import { RmRobot } from './rm-ui';

export type PremiumCartLine = {
  key: string; product: OpsProduct; quantity: number | string; weightKg: number | null; unitPrice: number | null; withPackaging: boolean; notes: string;
  modifiers: { optionId: string; name: string; price: number; quantity: number }[];
};

export type PdvPremiumProps = {
  settings: TenantSettings; pdv: TenantSettings['pdv'];
  storeName: string; storeAddress: string; operatorName: string; operatorRole: string; unitName: string;
  units: Unit[]; unitId: string; onUnit: (value: string) => void;
  channelsAllowed: { key: string; label: string }[]; channel: string; onChannel: (key: string) => void;
  tables: OpsTable[]; tableId: string; onTable: (value: string) => void; tabLabel: string; onTabLabel: (value: string) => void;
  zones: OpsZone[]; zoneId: string; onZone: (value: string) => void; isTable: boolean;
  sessions: OpsCashSession[] | null; openSession: OpsCashSession | undefined;
  categories: [string, string][]; category: string; onCategory: (value: string) => void; hasFavorites: boolean;
  search: string; onSearch: (value: string) => void; searchRef: RefObject<HTMLInputElement | null>; onSubmitSearch: (event: FormEvent) => void;
  products: OpsProduct[]; shown: OpsProduct[]; unitPrice: (product: OpsProduct) => number; onAddProduct: (product: OpsProduct) => void;
  loading: boolean; loadError: string; onReload: () => void;
  cart: PremiumCartLine[]; setCart: Dispatch<SetStateAction<PremiumCartLine[]>>; lineTotal: (line: PremiumCartLine) => number;
  totals: { subtotal: number; discount: number; surcharge: number; serviceFee: number; couvert: number; deliveryFee: number; total: number; feePercent: number };
  observation: string; onObservation: (value: string) => void;
  couponCode: string; onCoupon: (value: string) => void;
  adjValue: string; onAdjValue: (value: string) => void; adjType: 'FIXED' | 'PERCENT'; onAdjType: (value: 'FIXED' | 'PERCENT') => void;
  adjMode: 'DISCOUNT' | 'SURCHARGE'; onAdjMode: (value: 'DISCOUNT' | 'SURCHARGE') => void;
  methods: PaymentMethodOption[]; methodId: string; onMethod: (id: string) => void;
  busy: boolean; payOpen: boolean; onSubmit: (mode: 'order' | 'sale') => void;
  lastOrder: OpsOrder | null; onPrintLast: () => void; onPrintPickup: () => void; onOpenInutil: () => void;
  fullscreen: boolean; onToggleFullscreen: () => void;
  pdvIdentity: 'ROBOT' | 'LOGO' | 'CROWN' | 'CHEF'; useRobot: boolean; showPdvLogo: boolean; pdvLogoUrl: string | null;
  cartExtras: ReactNode; orderActions: ReactNode; topNotices: ReactNode; dialogs: ReactNode;
  onLogout: () => void;
};

const photoCache = new Map<string, string>();

function PdvPhoto({ product, className = '' }: { product: OpsProduct; className?: string }) {
  const version = product.image?.updatedAt;
  const key = `${product.id}:${version ?? ''}`;
  const holder = useRef<HTMLDivElement>(null);
  const [src, setSrc] = useState<string | null>(photoCache.get(key) ?? null);
  useEffect(() => {
    if (!version || photoCache.has(key) || !holder.current) return;
    const node = holder.current;
    let active = true;
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      observer.disconnect();
      api<{ dataUrl: string }>(`/products/${product.id}/image`).then(result => { photoCache.set(key, result.dataUrl); if (active) setSrc(result.dataUrl); }).catch(() => undefined);
    });
    observer.observe(node);
    return () => { active = false; observer.disconnect(); };
  }, [key, product.id, version]);
  const initials = product.name.trim().split(/\s+/).slice(0, 2).map(part => part[0]?.toUpperCase() ?? '').join('');
  return <div ref={holder} className={`pdv-photo ${className}`}>
    {src ? <img src={src} alt={product.name} loading="lazy" className="h-full w-full object-cover" /> : <span aria-hidden="true" className="pdv-photo-fallback">{initials || 'RM'}</span>}
  </div>;
}

const ICON_PATHS: Record<string, string> = {
  cart: 'M3 4h2l2.4 11.2a2 2 0 0 0 2 1.6h7.7a2 2 0 0 0 2-1.6L21 8H6.2M9 20a1 1 0 1 0 0 .01M18 20a1 1 0 1 0 0 .01',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14ZM20 20l-4-4',
  gear: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6ZM19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z',
  exit: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9',
  trash: 'M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3',
  print: 'M6 9V3h12v6M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2M6 14h12v7H6z',
  note: 'M4 4h16v12l-4 4H4zM8 8h8M8 12h6',
  tag: 'M20.6 13.4 12 22l-9-9V4h9l8.6 8.6a1 1 0 0 1 0 1.4ZM7.5 8.5a1 1 0 1 0 0 .01',
  check: 'M4 12l5 5L20 6',
  cash: 'M2 6h20v12H2zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM6 12h.01M18 12h.01',
  card: 'M2 6h20v12H2zM2 10h20M6 15h4',
  pix: 'M12 3l9 9-9 9-9-9zM8 12h8M12 8v8',
  plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM12 7v5l3 2',
  user: 'M20 21a8 8 0 0 0-16 0M12 13a5 5 0 1 0 0-10 5 5 0 0 0 0 10Z',
  refresh: 'M21 12a9 9 0 1 1-2.6-6.4M21 3v6h-6',
  fullscreen: 'M8 3H3v5M16 3h5v5M8 21H3v-5M16 21h5v-5',
  ban: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM5.6 5.6l12.8 12.8',
  back: 'M15 18l-6-6 6-6',
};

function Icon({ name, className = 'h-[18px] w-[18px]' }: { name: keyof typeof ICON_PATHS | string; className?: string }) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}><path d={ICON_PATHS[name] ?? ICON_PATHS.cart} /></svg>;
}

const CATEGORY_ICONS: [RegExp, string][] = [
  [/pastel/i, '🥟'], [/hamb|burger|lanche/i, '🍔'], [/pizza/i, '🍕'], [/a[çc]a[íi]/i, '🍧'], [/bebida|refri|suco|drink|água|agua/i, '🥤'],
  [/sobremesa|doce|sorvete/i, '🍰'], [/por[çc]/i, '🍟'], [/adicional|extra/i, '➕'], [/prato|executiv|almo[çc]o|jantar/i, '🍽️'],
  [/combo/i, '🍱'], [/caf[eé]/i, '☕'], [/cerveja|chopp/i, '🍺'], [/salada/i, '🥗'], [/sandu[íi]che|tapioca|crepe/i, '🥪'],
];
const categoryIcon = (name: string) => CATEGORY_ICONS.find(([pattern]) => pattern.test(name))?.[1] ?? '🍴';
const methodIcon = (equivalent: PaymentMethodOption['equivalent']) => equivalent === 'CASH' ? 'cash' : equivalent === 'PIX' ? 'pix' : equivalent === 'CREDIT_CARD' || equivalent === 'DEBIT_CARD' ? 'card' : 'tag';

export function PdvPremium(props: PdvPremiumProps) {
  const { pdv, settings, cart, setCart, totals, methods, methodId } = props;
  const profile = useShellProfile(true);
  const access = useAccess();
  const [now, setNow] = useState<Date | null>(null);
  const [online, setOnline] = useState(true);
  const [promoOnly, setPromoOnly] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const observationRef = useRef<HTMLTextAreaElement>(null);
  const discountRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setNow(new Date());
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener('online', update); window.addEventListener('offline', update);
    return () => { window.removeEventListener('online', update); window.removeEventListener('offline', update); };
  }, []);

  const navItems = useMemo(() => {
    const seen = new Set<string>();
    return menuGroups.flatMap(group => group.items).filter(item => {
      if (item.masterOnly || seen.has(item.href)) return false;
      if (!canOpen(access, item.href)) return false;
      if (!alwaysVisibleHrefs.includes(item.href) && profile.menuHidden?.includes(item.href)) return false;
      if (!hrefVisible(item.href, { enabledModules: profile.enabledModules, access, aiDomains: profile.aiDomains })) return false;
      seen.add(item.href);
      return true;
    });
  }, [access, profile.enabledModules, profile.aiDomains, profile.menuHidden]);

  const shown = promoOnly ? props.shown.filter(product => props.unitPrice(product) < Number(product.price)) : props.shown;
  const selectedMethod = methods.find(item => item.id === methodId) ?? methods[0];
  const sessionLabel = props.sessions === null ? 'Não habilitado' : props.openSession ? 'Aberto' : 'Fechado';
  const sessionOk = props.sessions === null || Boolean(props.openSession);
  const operationOk = online && sessionOk;
  const channelLabel = props.channelsAllowed.find(option => option.key === props.channel)?.label ?? 'Balcão';
  const saleBlocked = props.busy || cart.length === 0 || props.sessions === null || (props.sessions !== null && !props.openSession && !(pdv.showPixOnTerminal && methods.some(item => item.equivalent === 'PIX')));
  const quickMethods = ['CASH', 'CREDIT_CARD', 'DEBIT_CARD', 'PIX'].map(equivalent => methods.find(item => item.equivalent === equivalent)).filter((item): item is PaymentMethodOption => Boolean(item));
  const initials = (props.operatorName || 'RM').trim().split(/\s+/).slice(0, 2).map(part => part[0]?.toUpperCase() ?? '').join('');
  const timeText = now ? now.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '--:--';
  const dateText = now ? now.toLocaleDateString('pt-BR') : '';
  const lastOrderTotal = props.lastOrder?.total ?? 0;

  function quickPay(method: PaymentMethodOption) {
    props.onMethod(method.id);
    if (cart.length > 0 && !saleBlocked) props.onSubmit('sale');
  }
  function focusObservation() { observationRef.current?.focus(); observationRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
  function focusDiscount() { discountRef.current?.focus(); discountRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
  function focusProducts() { props.searchRef.current?.focus(); props.searchRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
  function cancelLast() { setCart(current => current.slice(0, -1)); }

  return <div className={`rm-pdv ${props.fullscreen ? 'pdv-fullscreen' : ''}`}>
    <div className="pdv-shell">
      <aside className={`pdv-side pdv-panel ${sidebarOpen ? 'pdv-side-open' : ''}`} aria-label="Navegação do sistema">
        <div className="pdv-side-brand">
          <RmLogo variant="full" className="h-12 w-auto text-[var(--pdv-gold)]" />
          <button type="button" className="pdv-side-toggle" aria-label={sidebarOpen ? 'Fechar menu' : 'Abrir menu'} aria-expanded={sidebarOpen} onClick={() => setSidebarOpen(open => !open)}><Icon name="back" className={`h-5 w-5 transition ${sidebarOpen ? 'rotate-180' : ''}`} /></button>
        </div>
        <nav className="pdv-nav pdv-scroll" aria-label="Módulos">
          {navItems.map(item => <Link key={item.href} href={item.href} onClick={() => setSidebarOpen(false)} className={`pdv-nav-item ${item.href === '/pdv' ? 'pdv-nav-active' : ''}`} aria-current={item.href === '/pdv' ? 'page' : undefined}>
            <span aria-hidden="true" className="pdv-nav-icon">{item.icon}</span><span className="min-w-0 leading-snug">{item.label}</span>
          </Link>)}
        </nav>
        <div className="pdv-side-foot">
          <span className="pdv-brand-badge" aria-hidden="true">RM</span>
          <div className="min-w-0"><p className="truncate text-xs font-bold text-white">RM Restaurant</p><p className="text-[10px] uppercase tracking-[0.18em] text-[var(--pdv-muted)]">Premium</p></div>
        </div>
      </aside>

      <div className="pdv-main" role="main">
        <header className="pdv-head pdv-panel">
          <div className="flex min-w-0 items-center gap-3">
            {props.showPdvLogo && props.pdvLogoUrl
              ? <span className="pdv-logo-frame"><img src={props.pdvLogoUrl} alt={`Logo de ${props.storeName}`} className="h-full w-full object-contain" /></span>
              : <span className="pdv-logo-frame"><BrandMark identity={props.pdvIdentity === 'CHEF' ? 'CHEF' : props.pdvIdentity === 'CROWN' ? 'CROWN' : 'ROBOT'} variant="mark" className="h-8 w-auto text-[var(--pdv-gold)]" alt={`Marca de ${props.storeName}`} /></span>}
            <div className="min-w-0">
              <p className="truncate text-base font-black leading-tight text-white sm:text-lg">{props.storeName}</p>
              <p className="truncate text-xs text-[var(--pdv-muted)]">{props.storeAddress || props.unitName || 'Ponto de venda'}</p>
            </div>
          </div>
          <div className="pdv-title-pill hidden xl:flex" aria-hidden="true">
            <Icon name="cart" className="h-5 w-5" />
            <div><p className="text-sm font-black leading-tight">RM PDV — Frente de Caixa</p><p className="text-[11px] text-[var(--pdv-gold-soft)]">Vendas rápidas, atendimento ágil!</p></div>
          </div>
          <div className="flex items-center gap-2 sm:gap-3">
            <div className={`pdv-status ${operationOk ? 'pdv-status-ok' : 'pdv-status-warn'}`}>
              <span aria-hidden="true" className="pdv-dot" />
              <div><p className="text-xs font-bold leading-tight">{operationOk ? 'Operação Normal' : !online ? 'Sem conexão' : 'Caixa fechado'}</p><p className="text-[11px] tabular-nums leading-tight text-[var(--pdv-muted)]">{timeText}{dateText ? ` · ${dateText}` : ''}</p></div>
            </div>
            <div className="hidden items-center gap-2 sm:flex">
              <span className="pdv-avatar" aria-hidden="true">{initials}</span>
              <div className="hidden md:block"><p className="max-w-[9rem] truncate text-sm font-bold leading-tight text-white">{props.operatorName || 'Operador'}</p><p className="text-[11px] text-[var(--pdv-muted)]">{props.operatorRole || 'Operador'}</p></div>
            </div>
            <div className="flex items-center gap-1">
              <Link href="/settings?tab=pdv" title="Configurações do PDV" aria-label="Configurações do PDV" className="pdv-icon-btn"><Icon name="gear" /></Link>
              <button type="button" title="Recarregar" aria-label="Recarregar produtos e configurações" onClick={props.onReload} className="pdv-icon-btn"><Icon name="refresh" /></button>
              <button type="button" title={props.fullscreen ? 'Sair da tela cheia' : 'Tela cheia'} aria-label={props.fullscreen ? 'Sair da tela cheia' : 'Tela cheia'} aria-pressed={props.fullscreen} onClick={props.onToggleFullscreen} className="pdv-icon-btn hidden lg:grid"><Icon name="fullscreen" /></button>
              <button type="button" title="Sair" aria-label="Sair do sistema" onClick={props.onLogout} className="pdv-icon-btn pdv-icon-danger"><Icon name="exit" /></button>
            </div>
          </div>
        </header>

        {props.topNotices}

        <div className="pdv-grid">
          <section className="pdv-id pdv-panel" aria-label="Identidade e status do PDV">
            <div className="pdv-id-visual">
              {props.useRobot
                ? <RmRobot className="pdv-robot" />
                : props.showPdvLogo && props.pdvLogoUrl
                  ? <div className="pdv-id-logo"><img src={props.pdvLogoUrl} alt={`Logo de ${props.storeName}`} className="h-full w-full object-contain" /></div>
                  : <BrandMark identity={props.pdvIdentity === 'CHEF' ? 'CHEF' : props.pdvIdentity === 'CROWN' ? 'CROWN' : 'ROBOT'} variant="full" className="h-20 w-auto text-[var(--pdv-gold)]" alt={`Marca de ${props.storeName}`} />}
            </div>
            <div className="pdv-id-text">
              <h1 className="text-2xl font-black tracking-tight text-white">RM PDV</h1>
              <p className="text-xs font-semibold text-[var(--pdv-gold-soft)]">Sabor em cada detalhe • Vendas Rápidas!</p>
            </div>
            <dl className="pdv-id-chips">
              <div><dt>Caixa</dt><dd>{sessionLabel}</dd></div>
              <div><dt>Operador</dt><dd>{props.operatorName || '—'}</dd></div>
              <div><dt>Status</dt><dd className={sessionOk && online ? 'text-[var(--pdv-ok)]' : 'text-[var(--pdv-danger)]'}>{online ? (sessionOk ? 'Aberto' : 'Fechado') : 'Offline'}</dd></div>
            </dl>
            <div className="pdv-last-sale">
              <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.14em] text-[var(--pdv-gold)]"><Icon name="clock" className="h-3.5 w-3.5" />Última Venda</p>
              {props.lastOrder
                ? <><p className="mt-1 text-xs tabular-nums text-[var(--pdv-muted)]">{props.lastOrder.createdAt ? new Date(props.lastOrder.createdAt).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : orderTitle(props.lastOrder)} | {formatMoney(lastOrderTotal)}</p>
                  <p className="mt-1 flex items-center gap-1 text-xs font-semibold text-[var(--pdv-ok)]"><Icon name="check" className="h-3.5 w-3.5" />{statusLabels[props.lastOrder.status] ?? props.lastOrder.status}</p>
                  <div className="mt-2 flex flex-wrap gap-2"><Link href={`/cash?orderId=${encodeURIComponent(props.lastOrder.id)}#pagamento`} className="text-[11px] font-semibold text-[var(--pdv-gold-soft)] underline-offset-2 hover:underline">Pagar no caixa</Link>{settings.ticket.enabled && <button type="button" onClick={props.onPrintPickup} className="text-[11px] font-semibold text-[var(--pdv-gold-soft)] underline-offset-2 hover:underline">Ticket de retirada</button>}</div></>
                : <p className="mt-1 text-xs text-[var(--pdv-muted)]">Nenhuma venda registrada neste terminal ainda.</p>}
            </div>
          </section>

          <section className="pdv-catalog pdv-panel" aria-label="Produtos">
            <div className="pdv-categories pdv-scroll" role="group" aria-label="Categorias">
              <button type="button" aria-pressed={props.category === 'ALL'} onClick={() => { props.onCategory('ALL'); setPromoOnly(false); }} className={`pdv-cat ${props.category === 'ALL' && !promoOnly ? 'pdv-cat-active' : ''}`}><span aria-hidden="true">🍽️</span>Todos</button>
              {props.hasFavorites && <button type="button" aria-pressed={props.category === 'FAV'} onClick={() => { props.onCategory('FAV'); setPromoOnly(false); }} className={`pdv-cat ${props.category === 'FAV' ? 'pdv-cat-active' : ''}`}><span aria-hidden="true">⭐</span>Favoritos</button>}
              {props.categories.map(([id, name]) => <button key={id} type="button" aria-pressed={props.category === id} onClick={() => { props.onCategory(id); setPromoOnly(false); }} className={`pdv-cat ${props.category === id && !promoOnly ? 'pdv-cat-active' : ''}`}><span aria-hidden="true">{categoryIcon(name)}</span>{name}</button>)}
            </div>

            <form onSubmit={props.onSubmitSearch} className="pdv-search-row" role="search">
              <div className="pdv-search">
                <Icon name="search" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--pdv-muted)]" />
                <input ref={props.searchRef} type="search" aria-label="Buscar produto ou ler código de barras" placeholder="Buscar produto por nome ou código (F3)..." value={props.search} onChange={event => props.onSearch(event.target.value)} className="pdv-input !pl-9" />
              </div>
              <div className="pdv-filters" role="group" aria-label="Filtros rápidos">
                {props.hasFavorites && <button type="button" aria-pressed={props.category === 'FAV'} onClick={() => { props.onCategory('FAV'); setPromoOnly(false); }} className={`pdv-filter ${props.category === 'FAV' ? 'pdv-filter-active' : ''}`}>⭐ Favoritos</button>}
                <button type="button" aria-pressed={promoOnly} onClick={() => setPromoOnly(value => !value)} className={`pdv-filter ${promoOnly ? 'pdv-filter-active' : ''}`}>🔥 Promoções</button>
              </div>
            </form>

            {props.loading
              ? <div className="pdv-products" aria-busy="true" aria-label="Carregando produtos">{Array.from({ length: 8 }).map((_, index) => <div key={index} className="pdv-card pdv-skeleton"><span className="pdv-skeleton-photo" /><span className="pdv-skeleton-line w-3/4" /><span className="pdv-skeleton-line w-1/2" /></div>)}</div>
              : props.loadError && props.products.length === 0
                ? <div className="pdv-empty" role="alert"><p className="text-sm font-semibold text-white">Não foi possível carregar o catálogo.</p><p className="text-xs text-[var(--pdv-muted)]">{props.loadError}</p><button type="button" onClick={props.onReload} className="pdv-ghost-btn"><Icon name="refresh" className="h-4 w-4" />Tentar novamente</button></div>
                : <div className="pdv-products pdv-scroll">
                  {shown.map(product => {
                    const price = props.unitPrice(product);
                    const promo = price < Number(product.price);
                    const soldOut = Boolean(product.stockControlled && Number(product.stockQuantity ?? 0) <= 0);
                    return <button key={product.id} type="button" disabled={soldOut} onClick={() => props.onAddProduct(product)} className={`pdv-card ${soldOut ? 'pdv-card-off' : ''}`}>
                      <div className="relative">
                        <PdvPhoto product={product} className="pdv-card-photo" />
                        {promo && !soldOut && <span className="pdv-badge pdv-badge-promo">Promo</span>}
                        {soldOut && <span className="pdv-badge pdv-badge-off">Esgotado</span>}
                        {product.allowFreePrice && !product.soldByWeight && !soldOut && <span className="pdv-badge pdv-badge-info">Preço livre</span>}
                      </div>
                      <span className="mt-2 line-clamp-2 text-[13px] font-bold leading-tight text-white">{product.name}</span>
                      {product.alwaysShowDescription && product.description && <span className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-[var(--pdv-muted)]">{product.description}</span>}
                      <span className="mt-auto flex items-baseline gap-1.5 pt-2">
                        {promo && <s className="text-[11px] tabular-nums text-[var(--pdv-muted)]">{formatMoney(product.price)}</s>}
                        <strong className="text-base font-black tabular-nums text-[var(--pdv-gold-soft)]">{formatMoney(price)}</strong>
                        {product.soldByWeight && <span className="text-[10px] font-semibold text-[var(--pdv-muted)]">/kg</span>}
                      </span>
                      {(product.stockControlled || product.code) && <span className="mt-0.5 text-[10px] tabular-nums text-[var(--pdv-muted)]">{product.code || ''}{product.stockControlled ? `${product.code ? ' · ' : ''}Saldo: ${Number(product.stockQuantity ?? 0)}` : ''}</span>}
                    </button>;
                  })}
                  {shown.length === 0 && <div className="pdv-empty col-span-full">
                    <p className="text-sm font-semibold text-white">{props.products.length ? 'Nenhum produto encontrado para esta busca.' : 'Nenhum produto ativo cadastrado.'}</p>
                    {props.products.length > 0
                      ? <button type="button" onClick={() => { props.onSearch(''); props.onCategory('ALL'); setPromoOnly(false); }} className="pdv-ghost-btn">Limpar busca e filtros</button>
                      : <Link href="/products" className="pdv-ghost-btn">Cadastrar produtos</Link>}
                  </div>}
                </div>}

            <div className="pdv-catalog-foot">
              <div className="pdv-mini-card">
                <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.12em] text-[var(--pdv-gold)]"><Icon name="card" className="h-3.5 w-3.5" />Formas de Pagamento</p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {methods.map(item => <button key={item.id} type="button" aria-pressed={selectedMethod?.id === item.id} onClick={() => props.onMethod(item.id)} className={`pdv-pay-chip ${selectedMethod?.id === item.id ? 'pdv-pay-chip-active' : ''}`}><Icon name={methodIcon(item.equivalent)} className="h-3.5 w-3.5" />{item.name}</button>)}
                  {methods.length === 0 && <span className="text-xs text-[var(--pdv-muted)]">Nenhuma forma de pagamento habilitada.</span>}
                </div>
              </div>
              <div className="pdv-mini-card">
                <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.12em] text-[var(--pdv-gold)]"><Icon name="check" className="h-3.5 w-3.5" />Status Geral do Módulo</p>
                <p className={`mt-2 flex items-center gap-2 text-sm font-black ${operationOk ? 'text-[var(--pdv-ok)]' : 'text-[var(--pdv-danger)]'}`}><span aria-hidden="true" className="pdv-dot" />{operationOk ? 'Tudo Funcionando!' : !online ? 'Sem conexão' : 'Caixa fechado'}</p>
                <p className="mt-0.5 text-[11px] text-[var(--pdv-muted)]">{operationOk ? `Operação do PDV · ${channelLabel}${props.isTable ? ' · Mesa/comanda' : ''}` : !online ? 'Os pedidos ficam salvos no aparelho e serão enviados quando a internet voltar.' : 'Abra o caixa para registrar vendas com pagamento.'}</p>
              </div>
            </div>
          </section>

          <aside className="pdv-cart pdv-panel" aria-label="Meu pedido">
            <div className="pdv-cart-head">
              <h2 className="flex items-center gap-2 text-base font-black text-white"><Icon name="cart" className="h-5 w-5 text-[var(--pdv-gold)]" />Meu Pedido <span className="pdv-count">{cart.length}</span></h2>
              {cart.length > 0 && <button type="button" className="pdv-clear-btn" onClick={() => { if (window.confirm('Limpar todos os itens do carrinho?')) setCart([]); }}>Limpar <Icon name="trash" className="h-3.5 w-3.5" /></button>}
            </div>
            <div className="pdv-cart-body pdv-scroll">
              <div className="space-y-2">{props.cartExtras}</div>
              <ul className="mt-3 space-y-2" aria-label="Itens do carrinho">
                {cart.map(line => <li key={line.key} className="pdv-cart-item">
                  <PdvPhoto product={line.product} className="pdv-cart-photo" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-sm font-bold leading-tight text-white">{line.product.name}{line.weightKg ? <span className="font-normal text-[var(--pdv-muted)]"> · {line.weightKg.toFixed(3).replace('.', ',')} kg</span> : null}</p>
                      <span className="whitespace-nowrap text-sm font-black tabular-nums text-[var(--pdv-gold-soft)]">{formatMoney(props.lineTotal(line))}</span>
                    </div>
                    {line.modifiers.length > 0 && <p className="text-[11px] leading-snug text-[var(--pdv-muted)]">{line.modifiers.map(modifier => `+ ${modifier.quantity}× ${modifier.name}`).join(', ')}</p>}
                    {line.withPackaging && <p className="text-[11px] text-[var(--pdv-muted)]">+ Embalagem</p>}
                    {line.notes && <p className="text-[11px] text-[var(--pdv-gold-soft)]">Obs.: {line.notes}</p>}
                    <div className="mt-1.5 flex items-center gap-1.5">
                      {line.weightKg === null && line.product.allowFractionalQuantity
                        ? <label className="flex items-center gap-1 text-[11px] text-[var(--pdv-muted)]">Qtd<input aria-label={`Quantidade de ${line.product.name}`} type="text" inputMode="decimal" value={line.quantity} onChange={event => setCart(current => current.map(item => item.key === line.key ? { ...item, quantity: event.target.value } : item))} className="pdv-qty-input w-16" /></label>
                        : line.weightKg === null
                        ? <span className="flex items-center gap-1"><button type="button" aria-label={`Diminuir ${line.product.name}`} onClick={() => setCart(current => current.flatMap(item => item.key === line.key ? (Number(item.quantity) > 1 ? [{ ...item, quantity: Number(item.quantity) - 1 }] : []) : [item]))} className="pdv-qty-btn"><Icon name="minus" className="h-3.5 w-3.5" /></button><span className="w-7 text-center text-sm font-bold tabular-nums">{line.quantity}</span><button type="button" aria-label={`Aumentar ${line.product.name}`} onClick={() => setCart(current => current.map(item => item.key === line.key ? { ...item, quantity: Math.min(999, Number(item.quantity) + 1) } : item))} className="pdv-qty-btn"><Icon name="plus" className="h-3.5 w-3.5" /></button></span>
                        : <label className="flex items-center gap-1 text-[11px] text-[var(--pdv-muted)]">Peso (kg)<input type="number" step="0.001" min="0.001" max="999.999" value={line.weightKg} onChange={event => { const weight = Number(event.target.value); if (weight > 0) setCart(current => current.map(item => item.key === line.key ? { ...item, weightKg: Math.min(999.999, Math.round(weight * 1000) / 1000) } : item)); }} className="pdv-qty-input w-20" /></label>}
                      <button type="button" aria-label={`Remover ${line.product.name}`} onClick={() => setCart(current => current.filter(item => item.key !== line.key))} className="pdv-qty-btn pdv-qty-danger ml-auto"><Icon name="trash" className="h-3.5 w-3.5" /></button>
                    </div>
                    <input aria-label={`Observação de ${line.product.name}`} placeholder="Observação do item" maxLength={200} value={line.notes} onChange={event => setCart(current => current.map(item => item.key === line.key ? { ...item, notes: event.target.value } : item))} className="pdv-input mt-1.5 !min-h-9 !py-1.5 text-xs" />
                  </div>
                </li>)}
                {cart.length === 0 && <li className="pdv-empty !py-6">
                  <p className="text-sm font-semibold text-white">Meu pedido está vazio.</p>
                  <p className="text-xs text-[var(--pdv-muted)]">Toque em um produto do catálogo para adicionar.</p>
                  <button type="button" onClick={focusProducts} className="pdv-ghost-btn"><Icon name="plus" className="h-4 w-4" />Adicionar produtos</button>
                </li>}
              </ul>

              <div className="mt-3 grid grid-cols-2 gap-2">
                <label className="pdv-field"><span>Cupom</span><input maxLength={40} value={props.couponCode} onChange={event => props.onCoupon(event.target.value.toUpperCase())} className="pdv-input !min-h-10 !py-1.5 text-xs" /></label>
                <label className="pdv-field"><span>{props.adjMode === 'DISCOUNT' ? 'Desconto' : 'Acréscimo'}</span>
                  <div className="flex gap-1">
                    <input ref={discountRef} aria-label="Valor do ajuste" inputMode="decimal" value={props.adjValue} onChange={event => props.onAdjValue(event.target.value)} className="pdv-input !min-h-10 !py-1.5 min-w-0 text-xs" placeholder="0,00" />
                    <button type="button" title="Alternar entre valor e porcentagem" aria-label={`Tipo: ${props.adjType === 'FIXED' ? 'valor em reais' : 'porcentagem'}`} onClick={() => props.onAdjType(props.adjType === 'FIXED' ? 'PERCENT' : 'FIXED')} className="pdv-qty-btn !h-10 px-2 text-xs font-black">{props.adjType === 'FIXED' ? 'R$' : '%'}</button>
                    <button type="button" title="Alternar entre desconto e acréscimo" aria-label="Alternar desconto/acréscimo" onClick={() => props.onAdjMode(props.adjMode === 'DISCOUNT' ? 'SURCHARGE' : 'DISCOUNT')} className="pdv-qty-btn !h-10 px-2 text-xs font-black">{props.adjMode === 'DISCOUNT' ? '−' : '+'}</button>
                  </div>
                </label>
              </div>

              <dl className="mt-3 space-y-1 border-t border-[var(--pdv-border)] pt-3 text-sm tabular-nums">
                <div className="flex justify-between"><dt className="text-[var(--pdv-muted)]">Subtotal</dt><dd className="font-semibold text-white">{formatMoney(totals.subtotal)}</dd></div>
                {totals.discount > 0 && <div className="flex justify-between text-[var(--pdv-ok)]"><dt>Desconto</dt><dd>− {formatMoney(totals.discount)}</dd></div>}
                {totals.surcharge > 0 && <div className="flex justify-between text-white"><dt className="text-[var(--pdv-muted)]">Acréscimo</dt><dd>{formatMoney(totals.surcharge)}</dd></div>}
                {totals.serviceFee > 0 && <div className="flex justify-between text-white"><dt className="text-[var(--pdv-muted)]">{pdv.serviceFeeName}{totals.feePercent ? ` (${totals.feePercent}%)` : ''}</dt><dd>{formatMoney(totals.serviceFee)}</dd></div>}
                {totals.couvert > 0 && <div className="flex justify-between text-white"><dt className="text-[var(--pdv-muted)]">Couvert</dt><dd>{formatMoney(totals.couvert)}</dd></div>}
                {totals.deliveryFee > 0 && <div className="flex justify-between text-white"><dt className="text-[var(--pdv-muted)]">Entrega</dt><dd>{formatMoney(totals.deliveryFee)}</dd></div>}
                <div className="!mt-2 flex items-baseline justify-between border-t border-[var(--pdv-border)] pt-2">
                  <dt className="text-xs font-black uppercase tracking-[0.16em] text-[var(--pdv-gold)]">Total</dt>
                  <dd className="text-2xl font-black tabular-nums text-[var(--pdv-gold-soft)]">{formatMoney(totals.total)}</dd>
                </div>
              </dl>
            </div>

            <div className="pdv-cart-foot">
              <label className="pdv-field">
                <span className="flex items-center gap-1.5"><Icon name="note" className="h-3.5 w-3.5" />Observações</span>
                <textarea ref={observationRef} rows={2} maxLength={300} placeholder="Observações do pedido..." value={props.observation} onChange={event => props.onObservation(event.target.value)} className="pdv-input !min-h-16 resize-none py-2 text-xs" />
              </label>
              <div className="grid grid-cols-2 gap-2" role="group" aria-label="Forma de pagamento">
                {methods.map(item => <button key={item.id} type="button" aria-pressed={selectedMethod?.id === item.id} onClick={() => props.onMethod(item.id)} className={`pdv-pay-btn ${selectedMethod?.id === item.id ? 'pdv-pay-btn-active' : ''}`}><Icon name={methodIcon(item.equivalent)} className="h-4 w-4 flex-none" /><span className="min-w-0 text-center leading-tight">{item.name}</span></button>)}
              </div>
              {pdv.saleMode && <button type="button" disabled={saleBlocked} onClick={() => props.onSubmit('sale')} title={props.sessions === null ? 'Seu perfil não registra pagamentos' : props.sessions !== null && !props.openSession ? 'Abra o caixa para gerar vendas ou use PIX online' : undefined} className="pdv-finalize-btn">
                <Icon name="check" className="h-5 w-5" /><span>{props.busy && !props.payOpen ? 'Processando…' : 'FINALIZAR VENDA (F12)'}</span><Icon name="back" className="h-5 w-5 rotate-180" />
              </button>}
              {props.sessions !== null && !props.openSession && props.sessions.length > 0 && <p className="text-[11px] text-amber-300">Nenhum caixa aberto para esta unidade. <Link href="/cash" className="font-semibold underline">Abrir caixa</Link></p>}
              <div className="pdv-order-actions">{props.orderActions}</div>
            </div>
          </aside>
        </div>

        <footer className="pdv-ops pdv-panel pdv-print-hide" aria-label="Operações da venda">
          <button type="button" className="pdv-op-btn" onClick={focusObservation}><Icon name="note" /><span>Observações</span></button>
          <button type="button" className="pdv-op-btn" onClick={focusDiscount}><Icon name="tag" /><span>Desconto</span></button>
          <button type="button" className="pdv-op-btn" onClick={focusProducts}><Icon name="search" /><span>Adicionar produtos</span></button>
          <button type="button" className="pdv-op-btn" disabled={cart.length === 0} onClick={cancelLast}><Icon name="trash" /><span>Cancelar item</span></button>
          <button type="button" className="pdv-op-btn" onClick={props.onPrintLast}><Icon name="print" /><span>Imprimir</span></button>
          <span className="pdv-ops-sep" aria-hidden="true" />
          {quickMethods.map(item => <button key={item.id} type="button" aria-pressed={selectedMethod?.id === item.id} onClick={() => quickPay(item)} className={`pdv-op-btn pdv-op-pay ${selectedMethod?.id === item.id ? 'pdv-op-pay-active' : ''}`}><Icon name={methodIcon(item.equivalent)} /><span>{item.name}</span></button>)}
          <button type="button" className="pdv-op-btn" onClick={props.onOpenInutil}><Icon name="ban" /><span>Inutilizar</span></button>
          {pdv.saleMode && <button type="button" disabled={saleBlocked} onClick={() => props.onSubmit('sale')} className="pdv-op-finalize"><Icon name="check" /><span>Finalizar venda</span></button>}
        </footer>
      </div>
    </div>
    {props.dialogs}
  </div>;
}
