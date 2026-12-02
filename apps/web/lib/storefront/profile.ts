import type { Fulfillment } from './delivery';
import { emptyAddress, type AddressParts } from './zones';

// What the storefront remembers on the customer's own device (never on the server): the data of the last order, to speed up the next one, and the orders to follow.
export type SavedProfile = { name: string; phone: string; document: string; address: AddressParts; fulfillment: Fulfillment | null };
export type SavedOrder = { code: string; token: string; number: number | null; total: number; at: string };

export const profileKey = (slug: string) => `rm-store-profile:${slug}`;
export const ordersKey = (slug: string) => `rm-store-orders:${slug}`;

const text = (value: unknown, max: number) => (typeof value === 'string' ? value.slice(0, max) : '');

export function readProfile(raw: string | null): SavedProfile | null {
  try {
    const parsed = JSON.parse(raw ?? 'null');
    if (!parsed || typeof parsed !== 'object') return null;
    const address = parsed.address && typeof parsed.address === 'object' ? parsed.address : {};
    return {
      name: text(parsed.name, 160), phone: text(parsed.phone, 30), document: text(parsed.document, 20),
      address: { ...emptyAddress, cep: text(address.cep, 9), street: text(address.street, 120), number: text(address.number, 12), complement: text(address.complement, 60), district: text(address.district, 80), city: text(address.city, 80) },
      fulfillment: parsed.fulfillment === 'DELIVERY' || parsed.fulfillment === 'TAKEAWAY' ? parsed.fulfillment : null,
    };
  } catch { return null; }
}

export function readOrders(raw: string | null): SavedOrder[] {
  try {
    const parsed = JSON.parse(raw ?? '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(item => item && typeof item.code === 'string' && typeof item.token === 'string').slice(0, 10)
      .map(item => ({ code: text(item.code, 40), token: text(item.token, 64), number: typeof item.number === 'number' ? item.number : null, total: Number(item.total) || 0, at: text(item.at, 40) }));
  } catch { return []; }
}

export const rememberOrder = (list: SavedOrder[], entry: SavedOrder, max = 10): SavedOrder[] => [entry, ...list.filter(item => item.code !== entry.code)].slice(0, max);
