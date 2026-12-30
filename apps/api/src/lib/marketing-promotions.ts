import { DiscountType, Prisma } from '@prisma/client';
import { brl } from './whatsapp-auto';

// RM Marketing Inteligente — the official promotions from Produtos stay the single source of truth for prices and
// validity. Everything here is pure so the API, the WhatsApp engine and the tests share the same numbers.
export type PromotionStatus = 'ACTIVE' | 'SCHEDULED' | 'INACTIVE' | 'EXPIRED';

export function promotionStatus(promotion: { active: boolean; startsAt: Date; endsAt: Date | null }, now = new Date()): PromotionStatus {
  if (promotion.endsAt && promotion.endsAt < now) return 'EXPIRED';
  if (!promotion.active) return 'INACTIVE';
  if (promotion.startsAt > now) return 'SCHEDULED';
  return 'ACTIVE';
}

export function promotionIsLive(promotion: { active: boolean; startsAt: Date; endsAt: Date | null }, now = new Date()) {
  return promotionStatus(promotion, now) === 'ACTIVE';
}

const round2 = (value: Prisma.Decimal) => value.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);

export function promotionPrice(price: Prisma.Decimal, promotion: { type: DiscountType; value: Prisma.Decimal }) {
  const reduction = promotion.type === DiscountType.PERCENT ? price.mul(promotion.value).div(100) : promotion.value;
  const candidate = round2(price.sub(reduction));
  return candidate.lt(0) ? new Prisma.Decimal(0) : candidate;
}

export type PromotionOfferProduct = { id: string; name: string; price: Prisma.Decimal | number | string };

export type PromotionOffer = { id: string; name: string; originalPrice: Prisma.Decimal; promotionalPrice: Prisma.Decimal; discountPercent: number };

export function promotionOffers(products: PromotionOfferProduct[], promotion: { type: DiscountType; value: Prisma.Decimal }): PromotionOffer[] {
  return products.map(product => {
    const originalPrice = new Prisma.Decimal(product.price);
    const promotionalPrice = promotionPrice(originalPrice, promotion);
    const discountPercent = originalPrice.gt(0) ? originalPrice.sub(promotionalPrice).mul(100).div(originalPrice).toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP).toNumber() : 0;
    return { id: product.id, name: product.name, originalPrice, promotionalPrice, discountPercent };
  });
}

export const PROMO_DEFAULT_TEMPLATE = 'Olá, {{nome}}! 🎉\n\nHoje temos uma oferta especial no {{estabelecimento}}!\n\n{{produtos}}\n\nAproveite enquanto estiver disponível!\nFaça seu pedido: {{link_pedido}}';

// Real variables of a promotion, computed at send time so the message always carries the current promotional price.
export function promotionMessageVars(args: {
  promotion: { id: string; name: string; type: DiscountType; value: Prisma.Decimal };
  products: PromotionOfferProduct[];
  storeUrl?: string | null;
  trackingUrl?: string | null;
}): Record<string, string> {
  const offers = promotionOffers(args.products, args.promotion);
  const first = offers[0];
  return {
    promocao: args.promotion.name,
    produtos: offers.map(offer => `🥟 ${offer.name}\nDe ${brl(offer.originalPrice)} por ${brl(offer.promotionalPrice)} (-${offer.discountPercent}%)`).join('\n\n'),
    preco_original: first ? brl(first.originalPrice) : '',
    preco_promocional: first ? brl(first.promotionalPrice) : '',
    desconto: first ? `${first.discountPercent}%` : '',
    link_pedido: args.trackingUrl ?? args.storeUrl ?? '',
    link_cardapio: args.storeUrl ?? '',
  };
}

// Public link of the storefront and the click-tracking redirect for one campaign, when the public web URL is configured.
export function promotionLinks(webBase: string | undefined | null, slug: string | undefined | null, campaignId: string) {
  const base = (webBase ?? '').replace(/\/$/, '');
  if (!base) return { storeUrl: '', trackingUrl: '' };
  return {
    storeUrl: slug ? `${base}/loja/${slug}` : '',
    trackingUrl: `${base}/api-proxy/public/track/campaign/${campaignId}`,
  };
}

export function normalizeSendTimes(times: string[] | null | undefined): string[] {
  return [...new Set((times ?? []).filter(time => /^([01]\d|2[0-3]):[0-5]\d$/.test(time)))].sort();
}

export function sendTimesToMinutes(times: string[] | null | undefined): number[] {
  return normalizeSendTimes(times).map(time => { const [hour, minute] = time.split(':').map(Number); return hour * 60 + minute; });
}
