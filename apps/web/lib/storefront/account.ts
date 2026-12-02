import type { AccountOrderItem, AccountView, StoreProduct } from '../types-store';
import { maxFor, needsChoices, soldOut } from './cart';

// The customer's session lives only on this device and only until the API says it ends; a corrupted or expired value is simply "not signed in".
export const accountKey = (scope: string) => `rm-loja:${scope}:account`;
export type StoredSession = { token: string; expiresAt: number };

export function readSession(raw: string | null, now = Date.now()): StoredSession | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<StoredSession>;
    return typeof value.token === 'string' && value.token.length > 20 && typeof value.expiresAt === 'number' && value.expiresAt > now ? { token: value.token, expiresAt: value.expiresAt } : null;
  } catch { return null; }
}
export const newSession = (token: string, hours: number, now = Date.now()): StoredSession => ({ token, expiresAt: now + hours * 3_600_000 });

// "Pedir de novo": what goes straight to the cart (still sold, nothing to choose), what the customer must pick again and what is gone.
export type ReorderPlan = { add: { product: StoreProduct; quantity: number }[]; choose: string[]; missing: string[] };
export function reorderPlan(items: AccountOrderItem[], byId: Record<string, StoreProduct>): ReorderPlan {
  const plan: ReorderPlan = { add: [], choose: [], missing: [] };
  for (const item of items) {
    const product = byId[item.productId];
    if (!product || soldOut(product)) { plan.missing.push(item.name); continue; }
    if (item.choices || needsChoices(product)) { plan.choose.push(product.name); continue; }
    const quantity = Math.min(Math.max(1, Math.round(Number(item.quantity)) || 1), maxFor(product));
    const same = plan.add.find(entry => entry.product.id === product.id);
    if (same) same.quantity = Math.min(same.quantity + quantity, maxFor(product)); else plan.add.push({ product, quantity });
  }
  return plan;
}

// How close the balance is to the first redemption (0–100).
export const redeemProgress = (loyalty: Pick<AccountView['loyalty'], 'points' | 'minRedeemPoints'>) => (loyalty.minRedeemPoints <= 0 ? 100 : Math.max(0, Math.min(100, Math.round((loyalty.points / loyalty.minRedeemPoints) * 100))));

export const orderStateTone = (state: string): 'ok' | 'bad' | 'wait' => (state === 'CANCELLED' || state === 'REFUSED' ? 'bad' : state === 'DELIVERED' || state === 'COMPLETED' ? 'ok' : 'wait');
