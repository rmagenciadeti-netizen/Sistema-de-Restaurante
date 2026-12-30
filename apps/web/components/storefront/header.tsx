'use client';

import type { ReactNode } from 'react';
import { formatMoney } from '../../lib/api';
import type { StoreData } from '../../lib/types-store';
import { weeklyLines } from '../../lib/storefront/hours';
import { tableName } from '../../lib/storefront/table';
import { storeImageUrl } from '../../lib/storefront/urls';
import { Icon, paymentIcon, type IconName } from './icons';
import { Photo } from './parts';
import { BrandMark } from '../brand-mark';

export type NavTarget = 'inicio' | 'cardapio' | 'sobre' | 'contato';
export const NAV: { id: NavTarget; label: string; icon: IconName }[] = [
  { id: 'inicio', label: 'Início', icon: 'home' }, { id: 'cardapio', label: 'Cardápio', icon: 'book' }, { id: 'sobre', label: 'Sobre Nós', icon: 'info' }, { id: 'contato', label: 'Contato', icon: 'phone' },
];

export function Brand({ data, small = false }: { data: StoreData; small?: boolean }) {
  // The storefront follows the establishment's chosen identity (Configurações › Identidade visual): crown, chef hat, RM robot
  // or its own uploaded logo. CUSTOM without an upload falls back to the crown mark.
  const show = data.restaurant.showLogo !== false;
  const identity = data.restaurant.identity ?? 'CROWN';
  const customUrl = show && identity === 'CUSTOM' ? storeImageUrl(data.restaurant.slug, data.restaurant.identityLogoKind ?? 'LOGO', data.restaurant.identityLogoVersion) : null;
  const kind = data.storeMode === 'ECOMMERCE' ? 'Loja virtual' : 'Cardápio digital';
  return <div className="sf-brand">
    {show
      ? <span className="sf-logo" style={{ display: 'grid', placeItems: 'center', overflow: 'hidden', width: small ? 44 : undefined, height: small ? 44 : undefined }}>
          <BrandMark identity={identity} customUrl={customUrl} variant="full" className={small ? 'h-full w-auto p-1' : 'h-[80%] w-auto p-1'} alt={`Logo de ${data.restaurant.name}`} />
        </span>
      : <span className="sf-logo-fallback" style={small ? { width: 44, height: 44 } : undefined}><Icon name="chef" size={30} /></span>}
    <div style={{ minWidth: 0 }}><div className="sf-brand-name">{data.restaurant.name}</div><div className="sf-brand-sub">{kind}</div></div>
  </div>;
}

export function Header({ data, cartCount, active, table, onNav, onCart, onAccount, onMenu }: { data: StoreData; cartCount: number; active: NavTarget; table: string | null; onNav: (target: NavTarget) => void; onCart: () => void; onAccount: () => void; onMenu: () => void }) {
  return <header className="sf-header">
    <div className="sf-wrap sf-header-in">
      <a href="#inicio" onClick={event => { event.preventDefault(); onNav('inicio'); }} aria-label={`${data.restaurant.name}: ir para o início`}><Brand data={data} /></a>
      <nav className="sf-nav" aria-label="Principal">
        {NAV.map(item => <a key={item.id} href={`#${item.id}`} aria-current={active === item.id} onClick={event => { event.preventDefault(); onNav(item.id); }}><Icon name={item.icon} size={18} />{item.label}</a>)}
      </nav>
      <div className="sf-actions">
        {table && <span className="sf-table-chip"><Icon name="table" size={16} />{tableName(table)}</span>}
        <button type="button" className="sf-cart-btn" onClick={onCart} aria-label={`Abrir carrinho, ${cartCount} ${cartCount === 1 ? 'item' : 'itens'}`}><Icon name="cart" size={22} />{cartCount > 0 && <span className="sf-badge-count" aria-hidden="true">{cartCount}</span>}</button>
        <button type="button" className="sf-btn sf-btn-gold sf-account-btn" onClick={onAccount}>Minha Conta</button>
        <button type="button" className="sf-cart-btn sf-burger" onClick={onMenu} aria-label="Abrir menu"><Icon name="menu" size={22} /></button>
      </div>
    </div>
  </header>;
}

const mapUrl = (address: string) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`;
const digits = (value: string) => value.replace(/\D/g, '');

export function InfoSections({ data, table }: { data: StoreData; table: boolean }) {
  const { restaurant, hours, fulfillment, paymentMethods, loyalty } = data;
  const lines = hours.mode === 'SCHEDULE' ? weeklyLines(hours.weekly) : [];
  const about = restaurant.about?.trim();
  const phone = restaurant.phone?.trim(); const whatsapp = restaurant.whatsapp?.trim();
  const wa = whatsapp ? digits(whatsapp) : '';
  const items: ReactNode[] = [];
  if (restaurant.address) items.push(<li key="a"><Icon name="pin" size={18} /><span><a href={mapUrl(restaurant.address)} target="_blank" rel="noreferrer" className="sf-gold" style={{ fontWeight: 700 }}>{restaurant.address}</a></span></li>);
  if (phone) items.push(<li key="p"><Icon name="phone" size={18} /><span><a href={`tel:${digits(phone)}`}>{phone}</a></span></li>);
  if (whatsapp) items.push(<li key="w"><Icon name="chat" size={18} /><span><a href={`https://wa.me/${wa.length <= 11 ? `55${wa}` : wa}`} target="_blank" rel="noreferrer">WhatsApp {whatsapp}</a></span></li>);
  return <div className="sf-info">
    <section id="sobre" className="sf-info-card" aria-labelledby="sobre-title">
      <h3 id="sobre-title"><Icon name="info" size={22} />Sobre Nós</h3>
      <p>{about || `${restaurant.name}${restaurant.address ? ` — ${restaurant.address}` : ''}. Peça pelo cardápio e acompanhe tudo em tempo real.`}</p>
      {loyalty?.enabled && <p style={{ marginTop: 10 }}><b className="sf-gold">Programa de fidelidade:</b> ganhe {String(loyalty.cashbackPercent).replace('.', ',')}% de volta em pontos a cada pedido.</p>}
    </section>
    <section id="contato" className="sf-info-card" aria-labelledby="contato-title">
      <h3 id="contato-title"><Icon name="phone" size={22} />Contato</h3>
      {items.length > 0 ? <ul className="sf-info-list">{items}</ul> : <p className="sf-muted">O restaurante ainda não informou telefone ou endereço.</p>}
    </section>
    <section className="sf-info-card" aria-labelledby="horario-title">
      <h3 id="horario-title"><Icon name="clock" size={22} />Horários e pagamento</h3>
      {lines.length > 0 ? <ul className="sf-info-list">{lines.map(line => <li key={line}><Icon name="clock" size={16} /><span>{line}</span></li>)}</ul> : <p>{hours.mode === 'CLOSED' ? 'Fechado no momento.' : 'Aberto todos os dias, em horário livre.'}</p>}
      {!table && (fulfillment.allowDelivery || fulfillment.allowPickup) && <p className="sf-muted" style={{ marginTop: 10, fontSize: '.88rem' }}>{[fulfillment.allowDelivery && (fulfillment.estimatedTime ? `Entrega em ~${fulfillment.deliveryMinutes} min` : 'Entrega'), fulfillment.allowPickup && (fulfillment.estimatedTime ? `Retirada em ~${fulfillment.pickupMinutes} min` : 'Retirada no local')].filter(Boolean).join(' · ')}{fulfillment.freeDeliveryMin > 0 && ` · Entrega grátis a partir de ${formatMoney(fulfillment.freeDeliveryMin)}`}</p>}
      {paymentMethods.length > 0 && <div className="sf-methods">{paymentMethods.map(method => <span key={method.id}><Icon name={paymentIcon(method.equivalent)} size={13} style={{ marginRight: 6 }} />{method.name}</span>)}</div>}
    </section>
  </div>;
}
