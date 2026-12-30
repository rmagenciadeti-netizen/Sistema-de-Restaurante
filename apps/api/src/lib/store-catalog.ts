import { OrderStatus, Prisma, PrismaClient } from '@prisma/client';
import { channelWhere } from './product-stock';
import { hiddenCategoryIds } from './menu-visibility';
import { bestPromotion, type ActivePromotion } from './promotions';
import { loadSettings, type TenantSettingsData } from './settings';
import { bannersOf, type BANNER_KINDS } from './store-images';

type Db = PrismaClient | Prisma.TransactionClient;

// One menu for every customer-facing channel: the public virtual store and the QR code of each table read the same products, prices (unit price and promotions),
// stock, photos and categories from here, so the customer never sees a different menu depending on how they arrived.
export type CatalogChannel = 'STORE' | 'TABLE';

export const MAX_LINE_QUANTITY = 20;
const BEST_SELLER_DAYS = 30;
const BEST_SELLER_TOP = 3;
const BEST_SELLER_MIN_SOLD = 3;
const BEST_SELLER_TTL_MS = 5 * 60_000;
const LOW_STOCK_FALLBACK = 3;

type StockSource = { stockControlled: boolean; stockQuantity: Prisma.Decimal; stockMin: Prisma.Decimal | null; allowFractionalQuantity: boolean };
export type StockView = { soldOut: boolean; max: number; left: number | null };

// What the customer can still order of a stock-controlled product. The exact stock is only disclosed when it is running low ("restam 2").
export function stockView(product: StockSource): StockView {
  if (!product.stockControlled) return { soldOut: false, max: MAX_LINE_QUANTITY, left: null };
  const quantity = product.stockQuantity;
  const available = product.allowFractionalQuantity ? Math.floor(quantity.toNumber() * 1000) / 1000 : Math.floor(quantity.toNumber());
  if (available <= 0) return { soldOut: true, max: 0, left: null };
  const threshold = Math.max(product.stockMin?.toNumber() ?? 0, LOW_STOCK_FALLBACK);
  return { soldOut: false, max: Math.min(MAX_LINE_QUANTITY, available), left: available <= threshold ? available : null };
}

type CategoryProduct = { id: string; favorite: boolean; bestSeller: boolean; imageVersion: number | null; name: string };

// The category thumbnail is the photo of one of its own products: favorites first, then best sellers, then alphabetical.
export function categoryImageProduct(products: CategoryProduct[]): { id: string; version: number } | null {
  const candidate = products
    .filter(product => product.imageVersion !== null)
    .sort((a, b) => Number(b.favorite) - Number(a.favorite) || Number(b.bestSeller) - Number(a.bestSeller) || a.name.localeCompare(b.name))[0];
  return candidate ? { id: candidate.id, version: candidate.imageVersion! } : null;
}

const bestSellerCache = new Map<string, { at: number; ids: string[] }>();
export const clearBestSellerCache = () => bestSellerCache.clear();

// Top sellers of the last 30 days (real, non-cancelled orders). Cached briefly: it is the heaviest query of the public menu.
export async function bestSellerIds(db: Db, tenantId: string, unitId: string | null, now = new Date(), ttlMs = BEST_SELLER_TTL_MS): Promise<string[]> {
  const key = `${tenantId}:${unitId ?? ''}`;
  const cached = bestSellerCache.get(key);
  if (ttlMs > 0 && cached && now.getTime() - cached.at < ttlMs) return cached.ids;
  const rows = await db.orderItem.groupBy({
    by: ['productId'],
    where: { parentItemId: null, order: { tenantId, ...(unitId ? { unitId } : {}), status: { not: OrderStatus.CANCELLED }, createdAt: { gte: new Date(now.getTime() - BEST_SELLER_DAYS * 86_400_000) } } },
    _sum: { quantity: true },
    orderBy: { _sum: { quantity: 'desc' } },
    take: BEST_SELLER_TOP,
  });
  const ids = rows.filter(row => (row._sum.quantity?.toNumber() ?? 0) >= BEST_SELLER_MIN_SOLD).map(row => row.productId);
  if (bestSellerCache.size >= 500) bestSellerCache.delete(bestSellerCache.keys().next().value as string);
  bestSellerCache.set(key, { at: now.getTime(), ids });
  return ids;
}

const productSelect = {
  id: true, name: true, description: true, price: true, isCombo: true, soldByWeight: true, allowFractionalQuantity: true, packagingEnabled: true, packagingPrice: true, favorite: true, allowNotes: true,
  stockControlled: true, stockQuantity: true, stockMin: true, unitId: true,
  image: { select: { updatedAt: true } }, category: { select: { id: true, name: true } },
  comboComponents: { select: { quantity: true, product: { select: { name: true } } } },
  modifierGroups: { select: { group: { select: { id: true, name: true, minSelect: true, maxSelect: true, pricingMode: true, active: true, options: { where: { active: true }, select: { id: true, name: true, price: true }, orderBy: { name: 'asc' as const } } } } } },
} satisfies Prisma.ProductSelect;

export type CatalogProduct = {
  id: string; name: string; description: string | null; price: Prisma.Decimal; promoPrice: string | null; promoName: string | null;
  isCombo: boolean; soldByWeight: boolean; allowFractionalQuantity: boolean; packagingEnabled: boolean; packagingPrice: Prisma.Decimal; favorite: boolean; allowNotes: boolean;
  bestSeller: boolean; stock: StockView; imageVersion: number | null;
  comboComponents: { quantity: number; product: { name: string } }[];
  modifierGroups: { id: string; name: string; minSelect: number; maxSelect: number; pricingMode: 'SUM' | 'HIGHEST' | 'AVERAGE'; options: { id: string; name: string; price: Prisma.Decimal }[] }[];
};
export type CatalogCategory = { id: string | null; name: string; imageProductId: string | null; imageVersion: number | null; products: CatalogProduct[] };

export async function loadCatalog(db: Db, scope: { tenantId: string; unitId: string; channel: CatalogChannel }, now = new Date()): Promise<CatalogCategory[]> {
  const { tenantId, unitId, channel } = scope;
  const unitScope = { OR: [{ unitId }, { unitId: null }] };
  const [hidden, rows, promotionRows, unitPrices, sellers, settings] = await Promise.all([
    hiddenCategoryIds(db, tenantId, now),
    db.product.findMany({
      // Four independent channel flags: STORE = Loja Virtual (availableVirtualStore), TABLE = Cardápio Digital (availableDigitalMenu, no weighed items).
      where: {
        tenantId, active: true,
        ...(channel === 'STORE' ? channelWhere('VIRTUAL_STORE') : { ...channelWhere('DIGITAL_MENU'), soldByWeight: false }),
        ...unitScope,
      },
      select: productSelect, orderBy: { name: 'asc' }, take: channel === 'STORE' ? 1000 : 500,
    }),
    db.promotion.findMany({ where: { tenantId, active: true, startsAt: { lte: now }, OR: [{ endsAt: null }, { endsAt: { gte: now } }] }, include: { products: { select: { productId: true } } } }),
    db.productUnitPrice.findMany({ where: { tenantId, unitId }, select: { productId: true, price: true } }),
    bestSellerIds(db, tenantId, unitId, now),
    loadSettings(db, tenantId),
  ]);
  const promotions: ActivePromotion[] = promotionRows.map(row => ({ name: row.name, type: row.type, value: row.value, startsAt: row.startsAt, endsAt: row.endsAt, active: row.active, productIds: row.products.map(link => link.productId) }));
  // A unit may sell a product at its own price; the order engine charges that price, so the menu must show it too.
  const ownPrice = new Map(unitPrices.map(row => [row.productId, row.price]));
  const best = new Set(sellers);
  const groups = new Map<string, CatalogCategory>();
  for (const row of rows) {
    if (row.category && hidden.has(row.category.id)) continue;
    const price = ownPrice.get(row.id) ?? row.price;
    const offer = bestPromotion(row.id, price, promotions, now);
    const onSale = offer.price.lt(price);
    const product: CatalogProduct = {
      id: row.id, name: row.name, description: row.description, price, promoPrice: onSale ? offer.price.toFixed(2) : null, promoName: onSale ? offer.promotion?.name ?? null : null,
      isCombo: row.isCombo, soldByWeight: row.soldByWeight, allowFractionalQuantity: row.allowFractionalQuantity, packagingEnabled: row.packagingEnabled, packagingPrice: row.packagingPrice, favorite: row.favorite, allowNotes: row.allowNotes,
      bestSeller: best.has(row.id), stock: stockView(row), imageVersion: row.image ? row.image.updatedAt.getTime() : null,
      comboComponents: row.comboComponents.map(component => ({ quantity: component.quantity, product: { name: component.product.name } })),
      modifierGroups: row.modifierGroups.map(link => link.group).filter(group => group.active && group.options.length > 0).map(({ active: _active, ...group }) => group),
    };
    const key = row.category?.id ?? 'none';
    const group = groups.get(key) ?? { id: row.category?.id ?? null, name: row.category?.name ?? 'Outros', imageProductId: null, imageVersion: null, products: [] };
    group.products.push(product);
    groups.set(key, group);
  }
  const categories = [...groups.values()];
  for (const category of categories) {
    const image = categoryImageProduct(category.products);
    category.imageProductId = image?.id ?? null; category.imageVersion = image?.version ?? null;
  }
  // The restaurant's own order first (Configurações › Loja), then alphabetical; "Outros" (products without a category) always closes the menu.
  const rank = (id: string | null) => { const position = id === null ? -1 : settings.store.categoryOrder.indexOf(id); return position < 0 ? Number.MAX_SAFE_INTEGER : position; };
  return categories.sort((a, b) => Number(a.id === null) - Number(b.id === null) || (rank(a.id) === rank(b.id) ? 0 : rank(a.id) < rank(b.id) ? -1 : 1) || a.name.localeCompare(b.name));
}

type Company = TenantSettingsData['company'];
export type RestaurantProfile = { name: string; slug: string; tagline: string; about: string; phone: string; whatsapp: string; address: string; zip: string; logoVersion: number | null; showLogo: boolean; identity: 'CROWN' | 'CHEF' | 'ROBOT' | 'CUSTOM'; identityLogoKind: 'CUSTOM_LOGO' | 'LOGO' | null; identityLogoVersion: number | null; coverVersion: number | null; banners: { kind: (typeof BANNER_KINDS)[number]; version: number }[] };

// "Av. Principal, 1234 - Centro - Cidade/UF": only what the restaurant filled in at Configurações › Painel.
export function formatCompanyAddress(company: Pick<Company, 'address' | 'number' | 'district' | 'city' | 'state'>): string {
  const street = [company.address.trim(), company.number.trim()].filter(Boolean).join(', ');
  const city = [company.city.trim(), company.state.trim().toUpperCase()].filter(Boolean).join('/');
  return [street, company.district.trim(), city].filter(Boolean).join(' - ');
}

// Public business card of the restaurant (name, contact, address, pictures). The legal data (CNPJ, legal name, responsible person, DPO) never leaves the company settings.
export function restaurantProfile(tenant: { name: string; slug: string }, settings: TenantSettingsData, images: { kind: string; updatedAt: Date }[], placement: 'store' | 'menu' = 'store'): RestaurantProfile {
  const { company, store, branding } = settings;
  const placementOn = placement === 'menu' ? branding.logoOnMenu : branding.logoOnStore;
  // Global identity chosen in Configurações: CROWN (default), CHEF (original chef hat), ROBOT or CUSTOM (own upload).
  // CUSTOM without any uploaded logo falls back to the crown mark so the storefront header is never empty.
  const ownLogo = images.find(image => image.kind === 'CUSTOM_LOGO') ?? images.find(image => image.kind === 'LOGO');
  const identity = branding.identity === 'CUSTOM' ? (ownLogo ? 'CUSTOM' : 'CROWN') : branding.identity;
  return {
    name: company.tradeName.trim() || tenant.name, slug: tenant.slug,
    tagline: store.headline.trim() || company.slogan.trim(), about: store.about.trim(),
    phone: company.phone.trim(), whatsapp: company.whatsapp.trim(), address: formatCompanyAddress(company), zip: company.zip.trim(),
    logoVersion: images.find(image => image.kind === 'LOGO')?.updatedAt.getTime() ?? null, showLogo: placementOn && branding.logoOnLink,
    identity, identityLogoKind: ownLogo ? ownLogo.kind as 'CUSTOM_LOGO' | 'LOGO' : null, identityLogoVersion: ownLogo?.updatedAt.getTime() ?? null,
    coverVersion: images.find(image => image.kind === 'COVER')?.updatedAt.getTime() ?? null, banners: bannersOf(images),
  };
}

// Percentage of each purchase that comes back as points redeemable in cash: points per real × what one point is worth.
export function loyaltyView(config: TenantSettingsData['loyalty']) {
  return {
    enabled: config.enabled && config.pointsPerReal > 0 && config.redeemValuePerPoint > 0,
    pointsPerReal: config.pointsPerReal, valuePerPoint: config.redeemValuePerPoint, minRedeemPoints: config.minRedeemPoints,
    cashbackPercent: Math.round(config.pointsPerReal * config.redeemValuePerPoint * 1000) / 10,
  };
}
