import type { Courier, Prisma } from '@prisma/client';
import { prisma } from './prisma';
import { GPS_MAX_ACCURACY_METERS, GPS_MAX_AGE_MS, isTrackingToken, locationAgeMs, locationIsFresh, trackingLink } from './courier-portal';
import { publishLive } from './live-events';

export const courierChannel = (courierId: string) => `courier:${courierId}`;
export const trackChannel = (trackingToken: string) => `track:${trackingToken}`;
export const tenantCouriersChannel = (tenantId: string) => `tenant:${tenantId}:couriers`;
export const tenantDeliveryChannel = (tenantId: string) => `tenant:${tenantId}:delivery`;

type JobWithOrder = Prisma.DeliveryJobGetPayload<{ include: { order: { select: { code: true; customerName: true; total: true } } } }>;

export function jobView(job: JobWithOrder) {
  return {
    id: job.id, status: job.status, address: job.address, orderCode: job.order.code, customerName: job.order.customerName ?? null, total: Number(job.order.total),
    dispatchedAt: job.dispatchedAt, acceptedAt: job.acceptedAt, pickedUpAt: job.pickedUpAt, arrivedAt: job.arrivedAt, deliveredAt: job.deliveredAt, failedAt: job.failedAt, failureReason: job.failureReason,
    courierLatitude: job.courierLatitude, courierLongitude: job.courierLongitude, courierLocationAt: job.courierLocationAt, trackingToken: job.trackingToken,
  };
}

export async function buildPublicTrack(trackingToken: string) {
  if (!isTrackingToken(trackingToken)) return null;
  const job = await prisma.deliveryJob.findUnique({
    where: { trackingToken },
    select: {
      order: { select: { code: true, customerName: true } }, address: true, status: true, courierName: true, dispatchedAt: true, acceptedAt: true,
      pickedUpAt: true, arrivedAt: true, deliveredAt: true, failedAt: true, courierLatitude: true, courierLongitude: true, courierLocationAt: true,
    },
  });
  if (!job) return null;
  const fresh = locationIsFresh(job.courierLocationAt);
  return {
    orderCode: job.order.code, customerName: job.order.customerName, address: job.address, status: job.status, courierName: job.courierName,
    dispatchedAt: job.dispatchedAt, acceptedAt: job.acceptedAt, pickedUpAt: job.pickedUpAt, arrivedAt: job.arrivedAt, deliveredAt: job.deliveredAt, failedAt: job.failedAt,
    location: fresh && job.courierLatitude !== null && job.courierLongitude !== null ? { latitude: job.courierLatitude, longitude: job.courierLongitude, at: job.courierLocationAt } : null,
    serverTime: new Date().toISOString(),
  };
}

export async function buildCourierPanel(courier: Courier) {
  const [tenant, jobs] = await Promise.all([
    prisma.tenant.findUnique({ where: { id: courier.tenantId }, select: { name: true } }),
    prisma.deliveryJob.findMany({
      where: { tenantId: courier.tenantId, ...(courier.unitId ? { unitId: courier.unitId } : {}), OR: [{ status: { in: ['PENDING', 'ASSIGNED', 'PICKED_UP'] } }, { courierId: courier.id, status: { in: ['DELIVERED', 'CANCELLED'] }, updatedAt: { gte: new Date(Date.now() - 12 * 60 * 60 * 1000) } }] },
      include: { order: { select: { code: true, customerName: true, total: true } } },
      orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
      take: 50,
    }),
  ]);
  return {
    courier: { name: courier.name, phone: courier.phone, available: courier.available, lastLocationAt: courier.lastLocationAt, locationFresh: locationIsFresh(courier.lastLocationAt) },
    restaurant: tenant?.name ?? 'Restaurante',
    jobs: jobs.map(jobView),
    gps: { maxAccuracyMeters: GPS_MAX_ACCURACY_METERS, maxAgeMs: GPS_MAX_AGE_MS },
    serverTime: new Date().toISOString(),
  };
}

export async function buildCourierLive(courierId: string) {
  const current = await prisma.courier.findUnique({ where: { id: courierId } });
  if (!current) return null;
  const jobs = await prisma.deliveryJob.findMany({
    where: { tenantId: current.tenantId, courierId: current.id, status: { in: ['ASSIGNED', 'PICKED_UP'] } },
    orderBy: { createdAt: 'desc' },
    select: {
      id: true, status: true, address: true, acceptedAt: true, pickedUpAt: true, arrivedAt: true, courierLatitude: true, courierLongitude: true,
      courierLocationAt: true, trackingToken: true, order: { select: { code: true, customerName: true } },
    },
  });
  return {
    courier: { id: current.id, name: current.name, available: current.available, accessActive: current.accessActive, linkExpiresAt: current.accessTokenExpiresAt },
    location: current.lastLatitude !== null && current.lastLongitude !== null
      ? { latitude: current.lastLatitude, longitude: current.lastLongitude, accuracy: current.lastLocationAccuracy, at: current.lastLocationAt, ageMs: locationAgeMs(current.lastLocationAt), fresh: locationIsFresh(current.lastLocationAt) }
      : null,
    jobs: jobs.map(job => ({ ...job, trackingLink: job.trackingToken ? trackingLink(job.trackingToken) : null })),
    serverTime: new Date().toISOString(),
  };
}

export type DeliveryChangeInput = {
  tenantId: string;
  unitId?: string | null;
  type: string;
  jobId: string;
  status?: string | null;
  courierId?: string | null;
  courierName?: string | null;
  orderId?: string | null;
  trackingToken?: string | null;
};

export function publishDeliveryChange(input: DeliveryChangeInput) {
  const data = {
    jobId: input.jobId, status: input.status ?? null, courierId: input.courierId ?? null, courierName: input.courierName ?? null,
    orderId: input.orderId ?? null, trackingToken: input.trackingToken ?? null, reason: input.type,
  };
  const channels = [tenantDeliveryChannel(input.tenantId), tenantCouriersChannel(input.tenantId)];
  if (input.courierId) channels.push(courierChannel(input.courierId));
  if (input.trackingToken) channels.push(trackChannel(input.trackingToken));
  return publishLive(channels, { type: input.type, data, tenantId: input.tenantId, unitId: input.unitId ?? null });
}

export function publishCourierChange(courier: Pick<Courier, 'id' | 'tenantId' | 'unitId'>, type: string, data: Record<string, unknown> = {}) {
  return publishLive([courierChannel(courier.id), tenantCouriersChannel(courier.tenantId)], {
    type,
    data: { courierId: courier.id, ...data },
    tenantId: courier.tenantId,
    unitId: courier.unitId,
  });
}

export type OrderChangeInput = {
  tenantId: string;
  unitId?: string | null;
  type: 'order-created' | 'order-status' | 'order-cancelled';
  orderId: string;
  orderCode?: string | null;
  status: string;
  jobId?: string | null;
  trackingToken?: string | null;
  total?: number | null;
};

// Tells the delivery board, the couriers and the customer tracking page that an order appeared, changed status or was cancelled.
export function publishOrderChange(input: OrderChangeInput) {
  const data = {
    orderId: input.orderId, orderCode: input.orderCode ?? null, status: input.status, jobId: input.jobId ?? null,
    trackingToken: input.trackingToken ?? null, total: input.total ?? null, reason: input.type,
  };
  const channels = [tenantDeliveryChannel(input.tenantId), tenantCouriersChannel(input.tenantId)];
  if (input.trackingToken) channels.push(trackChannel(input.trackingToken));
  return publishLive(channels, { type: input.type, data, tenantId: input.tenantId, unitId: input.unitId ?? null });
}
