import type { ModifierGroupView } from './api';
import type { Slot } from './settings';
import type { BannerKind } from './storefront/models';

// What the customer-facing pages read: GET /public/store/:slug and GET /public/tables/:token/menu (apps/api/src/lib/store-catalog.ts).
export type StoreStock = { soldOut: boolean; max: number; left: number | null };
export type StoreProduct = {
  id: string; name: string; description?: string | null; price: string | number; promoPrice?: string | number | null; promoName?: string | null;
  isCombo?: boolean; soldByWeight?: boolean; allowFractionalQuantity?: boolean; packagingEnabled?: boolean; packagingPrice?: string | number; favorite?: boolean; allowNotes?: boolean; imageVersion?: number | null;
  bestSeller?: boolean; stock?: StoreStock;
  comboComponents?: { quantity: number; product: { name: string } }[]; modifierGroups?: ModifierGroupView[];
};
export type StoreCategory = { id: string | null; name: string; imageProductId?: string | null; imageVersion?: number | null; products: StoreProduct[] };
export type StoreZone = { id: string; name: string; fee: string | number; minOrder?: string | number | null; estimatedMinutes?: number | null; neighborhoods?: string[] };
// A payment method of the system as the digital menu offers it: the restaurant edits all of it in "Formas de pagamento".
export type StorePaymentMethod = { id: string; name: string; equivalent: string; allowChange: boolean; requireDocument?: boolean; note?: string; delivery?: boolean; pickup?: boolean; payOnline?: boolean };
export type StoreProfile = { name: string; slug: string; tagline?: string; about?: string; phone?: string; whatsapp?: string; address?: string; zip?: string; logoVersion?: number | null; showLogo?: boolean; identity?: 'CROWN' | 'CHEF' | 'ROBOT' | 'CUSTOM'; identityLogoKind?: 'CUSTOM_LOGO' | 'LOGO' | null; identityLogoVersion?: number | null; coverVersion?: number | null; banners?: { kind: BannerKind; version: number }[] };
export type StoreLoyalty = { enabled: boolean; pointsPerReal: number; valuePerPoint: number; minRedeemPoints: number; cashbackPercent: number };
export type StoreHours = { timezone: string; mode: 'OPEN' | 'CLOSED' | 'SCHEDULE'; weekly: Slot[] };
export type StoreFulfillment = { allowPickup: boolean; allowDelivery: boolean; allowDineIn?: boolean; estimatedTime: boolean; pickupMinutes: number; deliveryMinutes: number; deliveryFeeMode: 'SINGLE' | 'UNMAPPED' | 'ZONES' | 'DISTRICT'; singleFee: number; minDelivery: number; freeDeliveryMin: number };

// GET /public/store/:slug
export type StoreData = {
  restaurant: StoreProfile;
  open: boolean;
  hours: StoreHours;
  fulfillment: StoreFulfillment;
  scheduling: { enabled: boolean; maxDaysAhead: number; leadTime: string; blockedFrom: string | null; blockedTo: string | null; slots: Slot[] };
  allowBuyWhenClosed: boolean;
  autoAccept: boolean;
  storeMode: 'MENU' | 'ECOMMERCE';
  minorControl: boolean;
  brandColor: string;
  metaPixelId: string | null;
  subtitle?: string;
  loyalty?: StoreLoyalty;
  categories: StoreCategory[];
  deliveryZones: StoreZone[];
  paymentMethods: StorePaymentMethod[];
};

// GET /public/tables/:token/menu: the same menu seen from a table.
export type TableMenu = {
  restaurant: string; unit: string; table: string; serviceFeePercent: string | number;
  profile: StoreProfile; brandColor: string; storeMode: 'MENU' | 'ECOMMERCE'; subtitle?: string; loyalty?: StoreLoyalty; awaitingConfirmation: boolean; hours: StoreHours;
  categories: StoreCategory[];
};

export type QuoteProblem = { code: string; productId?: string; minOrder?: number };
// POST /public/store/:slug/quote
export type StoreQuote = {
  ok: boolean; problems: QuoteProblem[];
  lines: { index: number; productId: string; name: string; quantity: number; unitPrice: string; total: string }[];
  subtotal: string; discount: string; coupon: { code: string; type: string; value: string } | null;
  baseDeliveryFee: string; deliveryFee: string; freeDelivery: boolean; total: string;
  zone: { id: string; name: string; minOrder: string | null; estimatedMinutes: number | null } | null;
  documentRequired: boolean; minDelivery: number; freeDeliveryMin: number; freeDeliveryRemaining: number | null; estimatedMinutes: number | null;
};

// POST /public/store/:slug/orders
export type StoreOrderResult = {
  code: string; number: number | null; total: string | number; deliveryFee: string | number; scheduledFor: string | null; autoAccept: boolean; whatsappUpdates?: boolean;
  awaitingAcceptance?: boolean; trackingToken?: string; duplicate?: boolean;
};

export type TrackingStep = { key: string; label: string; state: 'done' | 'current' | 'todo' };
// The Pix code of an order paid by Pix: `ready: false` while the restaurant has not accepted the order yet.
export type OrderPix = { ready: false } | { ready: true; code: string; amount: number };
// The money of an online order, from the system's own payment records: how the customer chose to pay and what the restaurant has already received.
export type OrderPayment = { label: string | null; equivalent: string | null; changeFor: number | null; status: 'PENDING' | 'PARTIAL' | 'PAID'; paid: number; remaining: number };
// GET /public/store/:slug/orders/:code
export type OrderTracking = {
  code: string; number: number | null; channel: string; state: string; title: string; finished: boolean; cancelled: boolean; steps: TrackingStep[];
  createdAt: string; scheduledFor: string | null; estimatedAt: string | null; table: string | null; address: string | null; courierName: string | null;
  subtotal: string | number; discount: string | number; deliveryFee: string | number; serviceFee: string | number; total: string | number;
  items: { name: string; quantity: string | number; weightKg: string | number | null; total: string | number; notes: string | null; modifiers: { name: string; quantity: number }[] }[];
  pix?: OrderPix | null;
  payment?: OrderPayment | null;
  contact?: { phone: string; whatsapp: string };
};

// GET /public/store/:slug/account (Authorization: the customer's own session)
export type AccountOrderItem = { productId: string; name: string; quantity: string | number; choices: boolean };
export type AccountOrder = { id: string; code: string; number: number | null; channel: string; createdAt: string; total: string | number; state: string; title: string; finished: boolean; trackingToken: string; items: AccountOrderItem[] };
export type AccountSegmentKey = 'VIP' | 'RECURRING' | 'NEW' | 'AT_RISK' | 'INACTIVE';
export type AccountView = {
  customer: { name: string; phone: string; document: string | null; hasDocument: boolean; address: string };
  segment: { key: AccountSegmentKey; label: string; rule: string; orders: number; spent: number; lastOrderAt: string | null };
  loyalty: { enabled: boolean; points: number; cashback: number; minRedeemPoints: number; canRedeem: boolean; missingPoints: number; valuePerPoint: number; couponValidDays: number };
  coupons: { code: string; value: string | number; validUntil: string | null }[];
  orders: AccountOrder[];
};
