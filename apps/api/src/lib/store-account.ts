import { createHmac, timingSafeEqual } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { LoyaltyEntryType, OrderStatus, Prisma, PrismaClient } from '@prisma/client';
import { ACCOUNT_CODE_TEMPLATE } from './account-code';
import { averageSpent, classifyCustomer, SEGMENT_RULES, type CustomerStats, type Segment } from './crm';
import { redeemValue } from './loyalty';
import { normalizePhone } from './order-engine';
import { trackingToken, trackingView } from './order-tracking';
import { normalizeCustomerDocument } from './store-order';
import type { TenantSettingsData } from './settings';
import { samePhone } from './whatsapp-text';

type Db = PrismaClient | Prisma.TransactionClient;

const secret = () => { const value = process.env.JWT_SECRET; if (!value || value.length < 32) throw new Error('JWT_SECRET must be set to at least 32 characters'); return value; };

// ---- access --------------------------------------------------------------------------------------------------------------------------------------------------------------
// The session is a token of its own (another issuer than the restaurant staff's), so a customer token never opens a staff route and a staff token never opens a customer account.
export const SESSION_HOURS = 12;
const TOKEN_ISSUER = 'rm-storefront';

export const signCustomerToken = (tenantId: string, customerId: string) => jwt.sign({ typ: 'store-customer', tid: tenantId, cid: customerId }, secret(), { issuer: TOKEN_ISSUER, expiresIn: `${SESSION_HOURS}h`, algorithm: 'HS256' });
export function readCustomerToken(token: string): { tenantId: string; customerId: string } | null {
  try {
    const claims = jwt.verify(token, secret(), { issuer: TOKEN_ISSUER, algorithms: ['HS256'] }) as Record<string, unknown>;
    return claims.typ === 'store-customer' && typeof claims.tid === 'string' && typeof claims.cid === 'string' ? { tenantId: claims.tid, customerId: claims.cid } : null;
  } catch { return null; }
}

// The customer registered under a phone. Numbers appear with and without the country code or the ninth digit: the loose match only counts when it points to a single customer.
export async function findCustomerByPhone(db: Db, tenantId: string, rawPhone: string) {
  const phone = normalizePhone(rawPhone);
  if (!phone) return null;
  const exact = await db.customer.findFirst({ where: { tenantId, phone, active: true } });
  if (exact) return exact;
  const candidates = await db.customer.findMany({ where: { tenantId, active: true, phone: { endsWith: phone.slice(-8) } }, take: 10 });
  const same = candidates.filter(customer => samePhone(customer.phone, phone));
  return same.length === 1 ? same[0] : null;
}

export async function queueAccessCode(db: Db, args: { tenantId: string; toPhone: string; restaurant: string; code: string }) {
  await db.whatsappMessage.create({ data: { tenantId: args.tenantId, toPhone: args.toPhone, template: ACCOUNT_CODE_TEMPLATE, payload: { restaurante: args.restaurant, codigo: args.code } } });
}

// ---- what the account shows ----------------------------------------------------------------------------------------------------------------------------------------------
const SEGMENT_LABEL: Record<Segment, string> = { VIP: 'Cliente VIP', RECURRING: 'Cliente frequente', NEW: 'Novo cliente', AT_RISK: 'Sentimos sua falta', INACTIVE: 'Cliente' };

// Every customer is compared with the average of those who bought; that average is the same for everybody for a while, so it is kept for a few minutes.
const averageCache = new Map<string, { at: number; value: number }>();
export const clearAccountCaches = () => averageCache.clear();
async function tenantAverage(db: Db, tenantId: string, now: number): Promise<number> {
  const hit = averageCache.get(tenantId);
  if (hit && now - hit.at < 10 * 60_000) return hit.value;
  const rows = await db.order.groupBy({ by: ['customerId'], where: { tenantId, status: OrderStatus.COMPLETED, customerId: { not: null } }, _count: true, _sum: { total: true }, _min: { createdAt: true }, _max: { createdAt: true } });
  const value = averageSpent(rows.map(row => ({ id: row.customerId!, orders: row._count, spent: Number(row._sum.total ?? 0), firstOrderAt: row._min.createdAt, lastOrderAt: row._max.createdAt })));
  averageCache.set(tenantId, { at: now, value });
  return value;
}

export async function customerSegment(db: Db, tenantId: string, customerId: string, now = new Date()) {
  const [mine, average] = await Promise.all([
    db.order.aggregate({ where: { tenantId, customerId, status: OrderStatus.COMPLETED }, _count: true, _sum: { total: true }, _min: { createdAt: true }, _max: { createdAt: true } }),
    tenantAverage(db, tenantId, now.getTime()),
  ]);
  const stats: CustomerStats = { id: customerId, orders: mine._count, spent: Number(mine._sum.total ?? 0), firstOrderAt: mine._min.createdAt, lastOrderAt: mine._max.createdAt };
  const key = classifyCustomer(stats, average, now);
  return { key, label: SEGMENT_LABEL[key], rule: SEGMENT_RULES[key], orders: stats.orders, spent: Math.round(stats.spent * 100) / 100, lastOrderAt: stats.lastOrderAt };
}

const maskDocument = (digits: string | null) => (digits && digits.length === 11 ? `***.***.***-${digits.slice(-2)}` : digits && digits.length === 14 ? `**.***.***/****-${digits.slice(-2)}` : null);

type AccountSettings = Pick<TenantSettingsData, 'loyalty' | 'orderStatuses' | 'fulfillment'>;

export async function accountView(db: Db, args: { tenantId: string; customer: { id: string; name: string; phone: string; document: string | null; address: string | null; loyaltyPoints: number }; settings: AccountSettings; now?: Date }) {
  const { tenantId, customer, settings } = args; const now = args.now ?? new Date();
  const [segment, orders, redeemed] = await Promise.all([
    customerSegment(db, tenantId, customer.id, now),
    db.order.findMany({
      where: { tenantId, customerId: customer.id }, orderBy: { createdAt: 'desc' }, take: 12,
      include: {
        deliveryZone: { select: { estimatedMinutes: true } }, deliveryJob: { select: { status: true, address: true, courierName: true } },
        items: { where: { parentItemId: null }, orderBy: { createdAt: 'asc' }, include: { product: { select: { id: true, name: true } }, modifiers: { select: { name: true, quantity: true } } } },
      },
    }),
    db.loyaltyEntry.findMany({ where: { tenantId, customerId: customer.id, type: LoyaltyEntryType.REDEEM, couponCode: { not: null } }, orderBy: { createdAt: 'desc' }, take: 10, select: { couponCode: true } }),
  ]);
  const coupons = redeemed.length === 0 ? [] : await db.coupon.findMany({ where: { tenantId, code: { in: redeemed.map(entry => entry.couponCode!) }, active: true } });
  const { loyalty } = settings;
  const points = loyalty.enabled ? customer.loyaltyPoints : 0;
  return {
    customer: { name: customer.name, phone: customer.phone, document: maskDocument(customer.document), hasDocument: Boolean(customer.document), address: customer.address ?? '' },
    segment,
    loyalty: {
      enabled: loyalty.enabled, points, cashback: redeemValue(points, loyalty), minRedeemPoints: loyalty.minRedeemPoints, canRedeem: loyalty.enabled && points >= loyalty.minRedeemPoints,
      missingPoints: loyalty.enabled ? Math.max(0, loyalty.minRedeemPoints - points) : 0, valuePerPoint: loyalty.redeemValuePerPoint, couponValidDays: loyalty.couponValidDays,
    },
    // Coupons the customer already made from their points and has not spent or lost.
    coupons: coupons.filter(coupon => (coupon.maxUses === null || coupon.usedCount < coupon.maxUses) && (!coupon.validUntil || coupon.validUntil > now)).map(coupon => ({ code: coupon.code, value: coupon.value, validUntil: coupon.validUntil })),
    orders: orders.map(order => {
      const view = trackingView(order, settings);
      return {
        id: order.id, code: order.code, number: order.number, channel: order.channel, createdAt: order.createdAt, total: order.total, state: view.state, title: view.title, finished: view.finished, trackingToken: trackingToken(order.id),
        items: order.items.map(item => ({ productId: item.product.id, name: item.product.name, quantity: item.quantity, choices: item.modifiers.length > 0 || item.weightKg !== null })),
      };
    }),
  };
}

export type ProfileChange = { name?: string; document?: string | null; address?: string };
export class AccountError extends Error { constructor(readonly code: 'INVALID_DOCUMENT', message?: string) { super(message ?? code); } }

// The customer corrects their own data: name, CPF/CNPJ (validated) and address. The phone is the identity and is never changed from here.
export async function updateProfile(db: Db, tenantId: string, customerId: string, change: ProfileChange) {
  const data: Prisma.CustomerUpdateManyMutationInput = {};
  if (change.name !== undefined) data.name = change.name;
  if (change.address !== undefined) data.address = change.address || null;
  if (change.document !== undefined) {
    if (change.document === null || change.document.trim() === '') data.document = null;
    else { const document = normalizeCustomerDocument(change.document); if (!document) throw new AccountError('INVALID_DOCUMENT'); data.document = document; }
  }
  const updated = await db.customer.updateMany({ where: { id: customerId, tenantId, active: true }, data });
  return updated.count === 1;
}
