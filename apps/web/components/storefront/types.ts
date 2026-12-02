import type { StoreData } from '../../lib/types-store';
import type { AddressParts } from '../../lib/storefront/zones';
import type { Fulfillment } from '../../lib/storefront/delivery';

// What the customer is filling in for this order. Lives in the storefront so the cart, the checkout and the quote always agree.
export type OrderDraft = {
  fulfillment: Fulfillment | null;
  address: AddressParts; zoneId: string;
  name: string; phone: string; document: string;
  paymentId: string; changeFor: string; coupon: string; notes: string;
  schedule: boolean; scheduledAt: string; adult: boolean; save: boolean;
};

export type TableInfo = { token: string; label: string; unit: string; serviceFeePercent: number; awaitingConfirmation: boolean };

// The storefront renders one of these: the virtual store of a restaurant (by its slug) or the menu of one table (by the QR token).
export type StoreSource = { kind: 'STORE'; slug: string } | { kind: 'TABLE'; token: string };

export type LoadedStore = { data: StoreData; table: TableInfo | null };
