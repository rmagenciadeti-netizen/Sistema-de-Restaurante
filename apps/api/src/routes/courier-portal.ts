import { Router } from 'express';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { enqueueOrderNotice } from '../lib/whatsapp-order-notice';
import { canCourierSetStatus, isCourierAction, isCourierToken, isTrackingToken, locationAgeMs, newTrackingToken, validateGpsFix } from '../lib/courier-portal';
import { buildCourierPanel, buildPublicTrack, courierChannel, publishCourierChange, publishDeliveryChange, tenantCouriersChannel, trackChannel } from '../lib/courier-live';
import { openLiveStream } from '../lib/live-events';

// RM Entregador — portal público exclusivo do entregador, autenticado apenas pelo link seguro individual (token).
// Nenhuma rota aqui usa a sessão do painel do restaurante; o token só dá acesso às entregas do próprio entregador.
export const courierPortalRoutes = Router();

courierPortalRoutes.use((_req, res, next) => { res.set({ 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' }); next(); });

const invalidLink = (res: import('express').Response) => res.status(404).json({ message: 'Link do entregador inválido ou expirado. Peça um novo link ao restaurante.' });
const invalidTrackingLink = (res: import('express').Response) => res.status(404).json({ message: 'Link de acompanhamento inválido.' });

async function loadCourier(token: string) {
  if (!isCourierToken(token)) return null;
  const courier = await prisma.courier.findUnique({ where: { accessToken: token } });
  if (!courier || !courier.accessActive || !courier.active) return null;
  if (courier.accessTokenExpiresAt && courier.accessTokenExpiresAt.getTime() < Date.now()) return null;
  return courier;
}

async function courierPayout(job: { courierId: string | null; orderId: string }): Promise<Prisma.Decimal | null> {
  if (!job.courierId) return null;
  const [courier, order] = await Promise.all([prisma.courier.findUnique({ where: { id: job.courierId }, select: { paymentPerDelivery: true, commissionPercent: true } }), prisma.order.findUnique({ where: { id: job.orderId }, select: { deliveryFee: true } })]);
  if (!courier || (courier.paymentPerDelivery === null && courier.commissionPercent === null)) return null;
  return (courier.paymentPerDelivery ?? new Prisma.Decimal(0)).add((order?.deliveryFee ?? new Prisma.Decimal(0)).mul(courier.commissionPercent ?? 0).div(100)).toDecimalPlaces(2);
}

// Acompanhamento pelo cliente: link próprio por entrega, somente dados necessários.
courierPortalRoutes.get('/track/:trackingToken', async (req, res, next) => {
  try {
    const track = await buildPublicTrack(req.params.trackingToken);
    if (!track) return invalidTrackingLink(res);
    return res.json(track);
  } catch (error) { return next(error); }
});

courierPortalRoutes.get('/track/:trackingToken/stream', async (req, res, next) => {
  try {
    const token = req.params.trackingToken;
    if (!isTrackingToken(token)) return invalidTrackingLink(res);
    const track = await buildPublicTrack(token);
    if (!track) return invalidTrackingLink(res);
    openLiveStream(req, res, {
      channels: [trackChannel(token)],
      initial: [{ type: 'track', data: track }],
      onEvent: async (_event, send) => {
        const current = await buildPublicTrack(token);
        if (current) send('track', current);
      },
    });
    return undefined;
  } catch (error) { return next(error); }
});

courierPortalRoutes.get('/:token', async (req, res, next) => {
  try {
    const courier = await loadCourier(req.params.token); if (!courier) return invalidLink(res);
    return res.json(await buildCourierPanel(courier));
  } catch (error) { return next(error); }
});

courierPortalRoutes.get('/:token/stream', async (req, res, next) => {
  try {
    const courier = await loadCourier(req.params.token); if (!courier) return invalidLink(res);
    const panel = await buildCourierPanel(courier);
    openLiveStream(req, res, {
      channels: [courierChannel(courier.id), tenantCouriersChannel(courier.tenantId)],
      initial: [{ type: 'panel', data: panel }],
      filter: event => event.tenantId === courier.tenantId && (!courier.unitId || !event.unitId || event.unitId === courier.unitId || event.data.courierId === courier.id),
      onEvent: async (_event, send, close) => {
        const fresh = await loadCourier(req.params.token);
        if (!fresh) { send('revoked', { message: 'Link do entregador revogado ou expirado.' }); close(); return; }
        send('panel', await buildCourierPanel(fresh));
      },
    });
    return undefined;
  } catch (error) { return next(error); }
});

courierPortalRoutes.post('/:token/availability', async (req, res, next) => {
  try {
    const courier = await loadCourier(req.params.token); if (!courier) return invalidLink(res);
    const input = z.object({ available: z.boolean() }).safeParse(req.body);
    if (!input.success) return res.status(400).json({ message: 'Informe a disponibilidade (disponível ou indisponível).' });
    const updated = await prisma.courier.update({ where: { id: courier.id }, data: { available: input.data.available }, select: { available: true } });
    publishCourierChange(courier, 'courier-availability', { available: updated.available });
    return res.json(updated);
  } catch (error) { return next(error); }
});

courierPortalRoutes.post('/:token/jobs/:jobId/accept', async (req, res, next) => {
  try {
    const courier = await loadCourier(req.params.token); if (!courier) return invalidLink(res);
    const gps = validateGpsFix(req.body);
    if (!gps.ok) return res.status(422).json({ message: gps.message, code: 'GPS_REQUIRED' });
    const job = await prisma.deliveryJob.findFirst({ where: { id: req.params.jobId, tenantId: courier.tenantId, ...(courier.unitId ? { unitId: courier.unitId } : {}) } });
    if (!job) return res.status(404).json({ message: 'Entrega não encontrada.' });
    if (job.status === 'DELIVERED' || job.status === 'CANCELLED') return res.status(409).json({ message: 'Esta entrega já foi encerrada.' });
    if (job.courierId && job.courierId !== courier.id) return res.status(409).json({ message: 'Esta entrega já foi aceita por outro entregador.' });
    const now = new Date();
    const trackingToken = job.trackingToken ?? newTrackingToken();
    const [updated] = await prisma.$transaction([
      prisma.deliveryJob.update({ where: { id: job.id }, data: { status: job.status === 'PENDING' ? 'ASSIGNED' : job.status, courierId: courier.id, courierName: courier.name, courierPhone: courier.phone, acceptedAt: job.acceptedAt ?? now, trackingToken, courierLatitude: gps.fix.latitude, courierLongitude: gps.fix.longitude, courierLocationAt: gps.fix.capturedAt } }),
      prisma.courier.update({ where: { id: courier.id }, data: { available: true, lastLatitude: gps.fix.latitude, lastLongitude: gps.fix.longitude, lastLocationAccuracy: gps.fix.accuracy, lastLocationAt: gps.fix.capturedAt } }),
      prisma.courierLocation.create({ data: { tenantId: courier.tenantId, courierId: courier.id, jobId: job.id, latitude: gps.fix.latitude, longitude: gps.fix.longitude, accuracy: gps.fix.accuracy, capturedAt: gps.fix.capturedAt } }),
    ]);
    publishDeliveryChange({ tenantId: courier.tenantId, unitId: job.unitId, type: 'courier-accepted', jobId: updated.id, status: updated.status, courierId: courier.id, courierName: courier.name, orderId: job.orderId, trackingToken });
    return res.json({ job: updated });
  } catch (error) { return next(error); }
});

courierPortalRoutes.post('/:token/jobs/:jobId/location', async (req, res, next) => {
  try {
    const courier = await loadCourier(req.params.token); if (!courier) return invalidLink(res);
    const gps = validateGpsFix(req.body);
    if (!gps.ok) return res.status(422).json({ message: gps.message, code: 'GPS_REQUIRED' });
    const job = await prisma.deliveryJob.findFirst({ where: { id: req.params.jobId, tenantId: courier.tenantId, courierId: courier.id } });
    if (!job) return res.status(404).json({ message: 'Entrega não encontrada para este entregador.' });
    if (job.status !== 'ASSIGNED' && job.status !== 'PICKED_UP') return res.status(409).json({ message: 'Entrega encerrada não recebe mais localização.' });
    await prisma.$transaction([
      prisma.deliveryJob.update({ where: { id: job.id }, data: { courierLatitude: gps.fix.latitude, courierLongitude: gps.fix.longitude, courierLocationAt: gps.fix.capturedAt } }),
      prisma.courier.update({ where: { id: courier.id }, data: { lastLatitude: gps.fix.latitude, lastLongitude: gps.fix.longitude, lastLocationAccuracy: gps.fix.accuracy, lastLocationAt: gps.fix.capturedAt } }),
      prisma.courierLocation.create({ data: { tenantId: courier.tenantId, courierId: courier.id, jobId: job.id, latitude: gps.fix.latitude, longitude: gps.fix.longitude, accuracy: gps.fix.accuracy, capturedAt: gps.fix.capturedAt } }),
    ]);
    publishDeliveryChange({ tenantId: courier.tenantId, unitId: job.unitId, type: 'courier-location', jobId: job.id, status: job.status, courierId: courier.id, courierName: courier.name, orderId: job.orderId, trackingToken: job.trackingToken });
    return res.json({ ok: true, ageMs: locationAgeMs(gps.fix.capturedAt, new Date()) });
  } catch (error) { return next(error); }
});

courierPortalRoutes.post('/:token/jobs/:jobId/status', async (req, res, next) => {
  try {
    const courier = await loadCourier(req.params.token); if (!courier) return invalidLink(res);
    const input = z.object({ status: z.string(), reason: z.string().trim().min(3).max(500).optional() }).safeParse(req.body);
    if (!input.success || !isCourierAction(input.data.status)) return res.status(400).json({ message: 'Situação inválida.' });
    const action = input.data.status;
    const job = await prisma.deliveryJob.findFirst({ where: { id: req.params.jobId, tenantId: courier.tenantId, courierId: courier.id } });
    if (!job) return res.status(404).json({ message: 'Entrega não encontrada para este entregador.' });
    if (!canCourierSetStatus(job.status, action, job.arrivedAt)) return res.status(409).json({ message: 'Esta entrega não pode avançar para essa situação agora.' });
    if (action === 'FAILED' && !input.data.reason) return res.status(400).json({ message: 'Informe o motivo da não entrega.' });
    const gps = validateGpsFix(req.body);
    if (!gps.ok) return res.status(422).json({ message: gps.message, code: 'GPS_REQUIRED' });
    const now = new Date();
    const data: Prisma.DeliveryJobUpdateInput = { courierLatitude: gps.fix.latitude, courierLongitude: gps.fix.longitude, courierLocationAt: gps.fix.capturedAt };
    if (action === 'PICKED_UP') { data.status = 'PICKED_UP'; data.pickedUpAt = now; data.dispatchedAt = job.dispatchedAt ?? now; }
    if (action === 'ARRIVED') { data.arrivedAt = now; }
    if (action === 'DELIVERED') { data.status = 'DELIVERED'; data.deliveredAt = now; data.payout = await courierPayout(job); }
    if (action === 'FAILED') { data.status = 'CANCELLED'; data.failedAt = now; data.failureReason = input.data.reason ?? null; }
    const [updated] = await prisma.$transaction([
      prisma.deliveryJob.update({ where: { id: job.id }, data }),
      prisma.courier.update({ where: { id: courier.id }, data: { lastLatitude: gps.fix.latitude, lastLongitude: gps.fix.longitude, lastLocationAccuracy: gps.fix.accuracy, lastLocationAt: gps.fix.capturedAt } }),
      prisma.courierLocation.create({ data: { tenantId: courier.tenantId, courierId: courier.id, jobId: job.id, latitude: gps.fix.latitude, longitude: gps.fix.longitude, accuracy: gps.fix.accuracy, capturedAt: gps.fix.capturedAt } }),
    ]);
    publishDeliveryChange({ tenantId: courier.tenantId, unitId: job.unitId, type: `courier-${action.toLowerCase()}`, jobId: updated.id, status: updated.status, courierId: courier.id, courierName: courier.name, orderId: job.orderId, trackingToken: job.trackingToken });
    if (action === 'DELIVERED') await enqueueOrderNotice(prisma, 'order_delivered', { id: job.orderId, tenantId: job.tenantId }).catch(() => undefined);
    return res.json({ job: updated });
  } catch (error) { return next(error); }
});
