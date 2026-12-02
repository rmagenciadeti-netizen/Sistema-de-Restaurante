import { createHmac, timingSafeEqual } from 'node:crypto';
import { OrderChannel, OrderStatus, Prisma } from '@prisma/client';
import { CONFIRMATION_HOLDS } from './order-engine';
import type { TenantSettingsData } from './settings';

// What the customer of the virtual store (or the table) sees about an order: a few understandable states, never the internal workflow.
export type TrackingState = 'AWAITING_ACCEPTANCE' | 'SCHEDULED' | 'RECEIVED' | 'PREPARING' | 'READY' | 'OUT_FOR_DELIVERY' | 'DELIVERED' | 'COMPLETED' | 'CANCELLED' | 'REFUSED';
export type TrackingStep = { key: string; label: string; state: 'done' | 'current' | 'todo' };

export type TrackedOrderState = {
  status: OrderStatus; channel: OrderChannel; scheduledFor: Date | null; releasedAt: Date | null; holdReason: string | null;
  deliveryJob?: { status: string } | null;
};

const secret = () => { const value = process.env.JWT_SECRET; if (!value || value.length < 32) throw new Error('JWT_SECRET must be set to at least 32 characters'); return value; };

// The link the customer keeps (browser storage) to follow their own order without logging in. It proves possession of the confirmation and nothing else.
export const trackingToken = (orderId: string) => createHmac('sha256', secret()).update(`order-tracking:${orderId}`).digest('base64url').slice(0, 32);
export function validTrackingToken(orderId: string, token: string): boolean {
  const expected = Buffer.from(trackingToken(orderId)); const given = Buffer.from(token);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export function trackingState(order: TrackedOrderState): TrackingState {
  const awaiting = order.holdReason !== null && CONFIRMATION_HOLDS.includes(order.holdReason as never) && order.releasedAt === null;
  if (order.status === OrderStatus.CANCELLED) return awaiting ? 'REFUSED' : 'CANCELLED';
  if (order.status === OrderStatus.OPEN) {
    if (awaiting) return 'AWAITING_ACCEPTANCE';
    return order.scheduledFor && !order.releasedAt ? 'SCHEDULED' : 'RECEIVED';
  }
  // The courier closes the delivery before the restaurant closes the order (payment, cash register): for the customer it is delivered as soon as the courier says so.
  if (order.deliveryJob?.status === 'DELIVERED') return 'DELIVERED';
  if (order.status === OrderStatus.PREPARING) return 'PREPARING';
  if (order.status === OrderStatus.READY) return order.deliveryJob?.status === 'PICKED_UP' ? 'OUT_FOR_DELIVERY' : 'READY';
  return order.channel === OrderChannel.DELIVERY ? 'DELIVERED' : 'COMPLETED';
}

type Titles = TenantSettingsData['orderStatuses']['items'];
const titleOf = (titles: Titles, key: string, fallback: string) => titles.find(item => item.key === key)?.title.trim() || fallback;

// The timeline of one order: the restaurant's own names for the stages (Configurações › Status dos pedidos), the customer's way of receiving it for the last two.
export function trackingSteps(channel: OrderChannel, state: TrackingState, titles: Titles): TrackingStep[] {
  const delivery = channel === OrderChannel.DELIVERY; const takeaway = channel === OrderChannel.TAKEAWAY;
  const stages: { key: string; label: string; at: TrackingState[] }[] = [
    { key: 'RECEIVED', label: 'Pedido recebido', at: ['AWAITING_ACCEPTANCE', 'SCHEDULED', 'RECEIVED'] },
    { key: 'PREPARING', label: titleOf(titles, 'PREPARING', 'Em preparo'), at: ['PREPARING'] },
    { key: 'READY', label: delivery ? titleOf(titles, 'READY', 'Pronto') : takeaway ? titleOf(titles, 'READY_PICKUP', 'Pronto para retirada') : titleOf(titles, 'READY', 'Pronto'), at: ['READY'] },
    ...(delivery ? [{ key: 'OUT_FOR_DELIVERY', label: titleOf(titles, 'OUT_FOR_DELIVERY', 'Saiu para entrega'), at: ['OUT_FOR_DELIVERY'] as TrackingState[] }] : []),
    { key: 'DONE', label: delivery ? 'Entregue' : takeaway ? 'Retirado' : 'Entregue na mesa', at: ['DELIVERED', 'COMPLETED'] },
  ];
  const current = stages.findIndex(stage => stage.at.includes(state));
  // A cancelled or refused order has no progress to show.
  if (current === -1) return stages.map(stage => ({ key: stage.key, label: stage.label, state: 'todo' as const }));
  return stages.map((stage, index) => ({ key: stage.key, label: stage.label, state: index < current ? 'done' : index === current ? (state === 'DELIVERED' || state === 'COMPLETED' ? 'done' : 'current') : 'todo' }));
}

// Stage names the restaurant may rename (key of Configurações › Status dos pedidos) with the text used when it did not; null = always the neutral text.
export const TRACKING_TITLES: Record<TrackingState, [key: string | null, text: string]> = {
  AWAITING_ACCEPTANCE: [null, 'Aguardando a confirmação do restaurante'], SCHEDULED: [null, 'Pedido agendado'], RECEIVED: [null, 'Pedido recebido'], PREPARING: ['PREPARING', 'Em preparo'], READY: ['READY', 'Pronto'],
  OUT_FOR_DELIVERY: ['OUT_FOR_DELIVERY', 'Saiu para entrega'], DELIVERED: [null, 'Entregue'], COMPLETED: ['COMPLETED', 'Finalizado'], CANCELLED: ['CANCELLED', 'Cancelado'], REFUSED: ['REFUSED', 'Recusado pelo restaurante'],
};

export type TrackingOrder = TrackedOrderState & {
  id: string; code: string; number: number | null; createdAt: Date;
  subtotal: Prisma.Decimal; discount: Prisma.Decimal; deliveryFee: Prisma.Decimal; serviceFee: Prisma.Decimal; total: Prisma.Decimal; tableLabel: string | null;
  deliveryZone?: { estimatedMinutes: number | null } | null;
  deliveryJob?: { status: string; address: string | null; courierName: string | null } | null;
  items: { quantity: Prisma.Decimal; weightKg: Prisma.Decimal | null; total: Prisma.Decimal; notes: string | null; product: { name: string }; modifiers: { name: string; quantity: number }[] }[];
};

const minutesFor = (order: TrackingOrder, fulfillment: TenantSettingsData['fulfillment']) => {
  if (!fulfillment.estimatedTime) return null;
  if (order.channel === OrderChannel.DELIVERY) return order.deliveryZone?.estimatedMinutes ?? fulfillment.deliveryMinutes;
  return order.channel === OrderChannel.TAKEAWAY ? fulfillment.pickupMinutes : null;
};

export function trackingView(order: TrackingOrder, settings: Pick<TenantSettingsData, 'orderStatuses' | 'fulfillment'>) {
  const state = trackingState(order);
  const [key, text] = TRACKING_TITLES[state];
  const steps = trackingSteps(order.channel, state, settings.orderStatuses.items);
  // While the order moves through the kitchen the headline is the name of the current stage (the same words as the timeline).
  const stage = steps.find(step => step.state === 'current');
  const finished = state === 'DELIVERED' || state === 'COMPLETED' || state === 'CANCELLED' || state === 'REFUSED';
  const minutes = minutesFor(order, settings.fulfillment);
  const waiting = state === 'AWAITING_ACCEPTANCE' || state === 'RECEIVED' || state === 'PREPARING';
  return {
    code: order.code, number: order.number, channel: order.channel, state, title: (state === 'PREPARING' || state === 'READY' || state === 'OUT_FOR_DELIVERY') && stage ? stage.label : key ? titleOf(settings.orderStatuses.items, key, text) : text, finished, cancelled: state === 'CANCELLED' || state === 'REFUSED',
    steps,
    createdAt: order.createdAt, scheduledFor: state === 'SCHEDULED' ? order.scheduledFor : null,
    estimatedAt: waiting && minutes ? new Date(order.createdAt.getTime() + minutes * 60_000) : null,
    table: order.tableLabel, address: order.channel === OrderChannel.DELIVERY ? order.deliveryJob?.address ?? null : null,
    courierName: state === 'OUT_FOR_DELIVERY' ? order.deliveryJob?.courierName ?? null : null,
    subtotal: order.subtotal, discount: order.discount, deliveryFee: order.deliveryFee, serviceFee: order.serviceFee, total: order.total,
    items: order.items.map(item => ({ name: item.product.name, quantity: item.quantity, weightKg: item.weightKg, total: item.total, notes: item.notes, modifiers: item.modifiers.map(modifier => ({ name: modifier.name, quantity: modifier.quantity })) })),
  };
}
