import type { StoreData, StoreProduct } from '../types-store';
import { currentPrice, onSale, soldOut } from './cart';

export type TrustBadge = { icon: 'bike' | 'bag' | 'shield' | 'table' | 'clock'; label: string };
export type Slide =
  | { kind: 'main'; headline: string; subline: string; trust: TrustBadge[] }
  | { kind: 'offers'; title: string; subline: string; items: StoreProduct[] }
  | { kind: 'loyalty'; title: string; subline: string }
  | { kind: 'delivery'; title: string; subline: string };

export const money = (value: number) => `R$ ${value.toFixed(2).replace('.', ',')}`;

// Products for the "Produtos em Destaque" shelf: what the restaurant starred, then what sells most, then what is on offer; sold-out items never lead.
export function featuredProducts(products: StoreProduct[], limit = 8): StoreProduct[] {
  const available = products.filter(product => !soldOut(product));
  const picked: StoreProduct[] = [];
  [(product: StoreProduct) => Boolean(product.favorite), (product: StoreProduct) => Boolean(product.bestSeller), onSale].forEach(rule => {
    available.filter(rule).forEach(product => { if (picked.length < limit && !picked.some(item => item.id === product.id)) picked.push(product); });
  });
  return picked;
}

// The banner carousel is made of the restaurant's real data: its own words, the live promotions, the points program and the delivery conditions.
export function buildSlides(data: StoreData, opts: { table: boolean }): Slide[] {
  const { fulfillment, loyalty } = data;
  const products = data.categories.flatMap(category => category.products);
  const subline = opts.table ? 'Faça seu pedido direto da mesa' : data.subtitle?.trim() || (fulfillment.allowDelivery ? 'Peça agora e receba no conforto da sua casa!' : fulfillment.allowPickup ? 'Peça agora e retire no local!' : 'Confira o nosso cardápio');
  const trust: TrustBadge[] = opts.table
    ? [{ icon: 'table', label: 'Pedido direto da mesa' }, { icon: 'clock', label: 'Sem fila' }, { icon: 'shield', label: 'Compra segura' }]
    : [...(fulfillment.allowDelivery ? [{ icon: 'bike' as const, label: 'Entrega Rápida' }] : []), ...(fulfillment.allowPickup ? [{ icon: 'bag' as const, label: 'Retirada no Local' }] : []), { icon: 'shield' as const, label: 'Compra Segura' }];
  const slides: Slide[] = [{ kind: 'main', headline: data.restaurant.tagline?.trim() || data.restaurant.name, subline, trust }];
  const offers = products.filter(product => onSale(product) && !soldOut(product)).sort((a, b) => (Number(b.price) - currentPrice(b)) - (Number(a.price) - currentPrice(a))).slice(0, 3);
  if (offers.length > 0) slides.push({ kind: 'offers', title: 'Ofertas imperdíveis', subline: 'Preços especiais por tempo limitado', items: offers });
  if (loyalty?.enabled) slides.push({ kind: 'loyalty', title: `Ganhe ${String(loyalty.cashbackPercent).replace('.', ',')}% de volta`, subline: 'Cada pedido vira pontos que valem desconto no próximo. Veja o seu saldo em Minha Conta.' });
  if (!opts.table && fulfillment.allowDelivery && fulfillment.freeDeliveryMin > 0) slides.push({ kind: 'delivery', title: 'Entrega grátis', subline: `Em pedidos a partir de ${money(fulfillment.freeDeliveryMin)}${fulfillment.estimatedTime ? ` · entrega em cerca de ${fulfillment.deliveryMinutes} min` : ''}` });
  return slides;
}

// One slide for each banner at least: when the restaurant chose more pictures than there are messages, the main message repeats over the extra pictures.
export function withBannerSlides(slides: Slide[], banners: number): Slide[] {
  const main = slides[0];
  if (!main || banners <= slides.length) return slides;
  return slides.concat(Array.from({ length: banners - slides.length }, () => main));
}
