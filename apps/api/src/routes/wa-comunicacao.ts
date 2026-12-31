import { Router } from 'express';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { requireAuth, requireTenant } from '../middleware/auth';
import { moduleDenied, moduleDeniedAny } from '../lib/licensing';
import { MANAGEMENT_ROLES, requireRoles } from '../lib/permissions';
import { addDaysToDay, BIRTHDAY_DEFAULT_MESSAGE, BIRTHDAY_VARIABLES, buildReportText, CAMPAIGN_VARIABLES, campaignAudience, defaultBirthdayConfig, deliverReport, digitsOf, dispatchCampaign, nextCampaignRun, renderBirthdayBody, renderCampaignBody, REPORT_KINDS, runBirthdaySends, type BirthdayConfig, type ReportKind } from '../lib/wa-comunicacao';
import { loadSettings, saveSettingsSection, SETTINGS_SECTIONS } from '../lib/settings';
import { localParts } from '../lib/scheduling';
import { normalizeSendTimes, PROMO_DEFAULT_TEMPLATE, promotionLinks, promotionMessageVars, promotionOffers, promotionStatus } from '../lib/marketing-promotions';
import { dispatchOutboxNow } from '../lib/whatsapp-worker';
import { getActiveWhatsappManager } from '../lib/whatsapp-sessions';
import { whatsappProviderFromEnv } from '../lib/whatsapp-cloud';
import { describeDeliveryError, isRecoverableMessage } from '../lib/delivery-errors';
import { requeueCampaignEvents, requeueOutboxMessages } from '../lib/outbox-control';
// Manual actions ("Enviar", "Testar") wake the outbox right away and report what really left; the periodic worker stays as the safety net.
const deliverNow = async (tenantId: string) => dispatchOutboxNow(prisma, tenantId).catch(error => {
  console.error('immediate outbox dispatch failed', error instanceof Error ? error.message : error);
  return { sent: 0, failed: 0, pending: -1, channel: 'none' as const };
});

// RM Comunicação 360° routes: campaigns, birthdays, WhatsApp reports (recipients + schedules + preview).
// Every endpoint re-checks its submodule against the request's effective modules (license denial already ran).
const waRoutes = Router();
const deny = (res: import('express').Response, auth: Parameters<typeof moduleDenied>[1], moduleKey: Parameters<typeof moduleDenied>[0]) => {
  const message = moduleDenied(moduleKey, auth);
  return message ? (res.status(403).json({ message }), true) : false;
};
// Campaign endpoints serve both the marketing area (wa-marketing) and the campaigns module (wa-campaigns).
const denyCampaigns = (res: import('express').Response, auth: Parameters<typeof moduleDenied>[1]) => {
  const message = moduleDeniedAny(['wa-marketing', 'wa-campaigns'], auth);
  return message ? (res.status(403).json({ message }), true) : false;
};
// A reference id sent by the client is never trusted on its own: the unit/recipients must belong to the same tenant.
const unitInTenant = async (tenantId: string, unitId: string | null | undefined) =>
  !unitId || Boolean(await prisma.unit.findFirst({ where: { id: unitId, tenantId }, select: { id: true } }));
const recipientsInTenant = async (tenantId: string, ids: string[]) => {
  const count = await prisma.reportRecipient.count({ where: { tenantId, id: { in: ids } } });
  return count === new Set(ids).size;
};

const sendTimeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM');
const campaignInput = z.object({
  name: z.string().trim().min(1).max(160),
  body: z.string().trim().min(1).max(2000),
  unitId: z.string().uuid().nullish(),
  onlyOptedIn: z.boolean().default(true),
  audienceMinOrders: z.number().int().min(0).max(1000).nullish(),
  audienceMaxOrders: z.number().int().min(0).max(1000).nullish(),
  audienceDaysSince: z.number().int().min(0).max(365).nullish(),
  audienceMinSpent: z.number().min(0).max(1_000_000).nullish(),
  audienceMaxSpent: z.number().min(0).max(1_000_000).nullish(),
  audienceProductIds: z.array(z.string().uuid()).max(50).optional(),
  audienceCustomerIds: z.array(z.string().uuid()).max(2000).optional(),
  frequency: z.enum(['ONCE', 'DAILY', 'WEEKLY', 'MONTHLY', 'CUSTOM']).default('ONCE'),
  messagesPerDay: z.number().int().min(1).max(20).nullish(),
  sendTimes: z.array(sendTimeSchema).max(20).optional(),
  weekdays: z.array(z.number().int().min(0).max(6)).max(7).optional(),
  intervalMinutes: z.number().int().min(5).max(10_080).nullish(),
  endsAt: z.string().datetime({ offset: true }).nullish(),
  scheduledFor: z.string().datetime({ offset: true }).nullish(),
});
const invalidSpendRange = (min?: number | null, max?: number | null) => min !== null && min !== undefined && max !== null && max !== undefined && min > max;
const invalidSendWindow = (messagesPerDay?: number | null, sendTimes?: string[]) => Boolean(messagesPerDay && (sendTimes ?? []).length > messagesPerDay);
const customersInTenant = async (tenantId: string, ids: string[]) => !ids.length || (await prisma.customer.count({ where: { tenantId, id: { in: ids } } })) === new Set(ids).size;
const productsInTenant = async (tenantId: string, ids: string[]) => !ids.length || (await prisma.product.count({ where: { tenantId, id: { in: ids } } })) === new Set(ids).size;

waRoutes.use(requireAuth, requireTenant, requireRoles(...MANAGEMENT_ROLES));

// ---- Campaigns ----
waRoutes.get('/campaigns', async (req, res, next) => {
  try { if (denyCampaigns(res, req.auth)) return;
    const campaigns = await prisma.marketingCampaign.findMany({ where: { tenantId: req.auth!.tenantId! }, orderBy: { createdAt: 'desc' }, take: 100, include: { _count: { select: { events: true } } } });
    return res.json({ items: campaigns, total: campaigns.length });
  } catch (error) { return next(error); }
});

waRoutes.post('/campaigns', async (req, res, next) => {
  try { if (denyCampaigns(res, req.auth)) return;
    const input = campaignInput.safeParse(req.body);
    if (!input.success) return res.status(400).json({ message: 'Validation failed', errors: input.error.flatten() });
    if (!(await unitInTenant(req.auth!.tenantId!, input.data.unitId))) return res.status(400).json({ message: 'Unknown unit for this establishment' });
    if (invalidSpendRange(input.data.audienceMinSpent, input.data.audienceMaxSpent)) return res.status(400).json({ message: 'Minimum spent cannot exceed maximum spent' });
    if (invalidSendWindow(input.data.messagesPerDay, input.data.sendTimes)) return res.status(400).json({ message: 'Send times exceed messages per day' });
    if (!(await customersInTenant(req.auth!.tenantId!, input.data.audienceCustomerIds ?? []))) return res.status(400).json({ message: 'Unknown customer for this establishment' });
    if (!(await productsInTenant(req.auth!.tenantId!, input.data.audienceProductIds ?? []))) return res.status(400).json({ message: 'Unknown product for this establishment' });
    const sendTimes = normalizeSendTimes(input.data.sendTimes);
    const endsAt = input.data.endsAt ? new Date(input.data.endsAt) : null;
    const baseSchedule = { frequency: input.data.frequency, sendTimes, messagesPerDay: input.data.messagesPerDay ?? null, weekdays: input.data.weekdays ?? [], intervalMinutes: input.data.intervalMinutes ?? null, endsAt };
    const autoScheduledFor = !input.data.scheduledFor && (sendTimes.length > 0 || input.data.intervalMinutes) ? nextCampaignRun(baseSchedule, new Date()) : null;
    const scheduledFor = input.data.scheduledFor ? new Date(input.data.scheduledFor) : autoScheduledFor;
    const created = await prisma.marketingCampaign.create({ data: {
      tenantId: req.auth!.tenantId!, unitId: input.data.unitId ?? null, name: input.data.name, body: input.data.body,
      status: scheduledFor ? 'SCHEDULED' : 'DRAFT', scheduledFor,
      onlyOptedIn: input.data.onlyOptedIn, audienceMinOrders: input.data.audienceMinOrders ?? null, audienceMaxOrders: input.data.audienceMaxOrders ?? null,
      audienceDaysSince: input.data.audienceDaysSince ?? null, audienceMinSpent: input.data.audienceMinSpent ?? null, audienceMaxSpent: input.data.audienceMaxSpent ?? null,
      audienceProductIds: input.data.audienceProductIds ?? [], audienceCustomerIds: input.data.audienceCustomerIds ?? [], frequency: input.data.frequency,
      messagesPerDay: input.data.messagesPerDay ?? null, sendTimes, weekdays: input.data.weekdays ?? [], intervalMinutes: input.data.intervalMinutes ?? null,
      endsAt,
      createdByUserId: req.auth!.userId,
    } });
    return res.status(201).json(created);
  } catch (error) { return next(error); }
});

waRoutes.patch('/campaigns/:id', async (req, res, next) => {
  try { if (denyCampaigns(res, req.auth)) return;
    const input = campaignInput.partial().safeParse(req.body);
    if (!input.success) return res.status(400).json({ message: 'Validation failed', errors: input.error.flatten() });
    const existing = await prisma.marketingCampaign.findFirst({ where: { id: req.params.id, tenantId: req.auth!.tenantId! } });
    if (!existing) return res.status(404).json({ message: 'Campaign not found' });
    if (existing.status === 'CANCELLED') return res.status(409).json({ message: 'Campaign is cancelled' });
    if (!(await unitInTenant(req.auth!.tenantId!, input.data.unitId))) return res.status(400).json({ message: 'Unknown unit for this establishment' });
    const minSpent = input.data.audienceMinSpent !== undefined ? input.data.audienceMinSpent : existing.audienceMinSpent ? Number(existing.audienceMinSpent) : null;
    const maxSpent = input.data.audienceMaxSpent !== undefined ? input.data.audienceMaxSpent : existing.audienceMaxSpent ? Number(existing.audienceMaxSpent) : null;
    if (invalidSpendRange(minSpent, maxSpent)) return res.status(400).json({ message: 'Minimum spent cannot exceed maximum spent' });
    const nextMessagesPerDay = input.data.messagesPerDay !== undefined ? input.data.messagesPerDay : existing.messagesPerDay;
    const nextSendTimes = input.data.sendTimes !== undefined ? normalizeSendTimes(input.data.sendTimes) : existing.sendTimes;
    if (invalidSendWindow(nextMessagesPerDay, nextSendTimes)) return res.status(400).json({ message: 'Send times exceed messages per day' });
    if (input.data.audienceCustomerIds !== undefined && !(await customersInTenant(req.auth!.tenantId!, input.data.audienceCustomerIds))) return res.status(400).json({ message: 'Unknown customer for this establishment' });
    if (input.data.audienceProductIds !== undefined && !(await productsInTenant(req.auth!.tenantId!, input.data.audienceProductIds))) return res.status(400).json({ message: 'Unknown product for this establishment' });
    const status = typeof req.body?.status === 'string' && ['DRAFT', 'SCHEDULED', 'PAUSED', 'ENDED', 'CANCELLED'].includes(req.body.status) ? (req.body.status as 'DRAFT' | 'SCHEDULED' | 'PAUSED' | 'ENDED' | 'CANCELLED') : undefined;
    const nextScheduledFor = input.data.scheduledFor !== undefined ? input.data.scheduledFor : existing.scheduledFor?.toISOString() ?? null;
    if (status === 'SCHEDULED' && !nextScheduledFor && nextSendTimes.length === 0 && !input.data.intervalMinutes && !existing.intervalMinutes) return res.status(400).json({ message: 'Campaign needs a scheduled date' });
    const updated = await prisma.marketingCampaign.update({ where: { id: existing.id }, data: {
      ...(input.data.name !== undefined ? { name: input.data.name } : {}),
      ...(input.data.body !== undefined ? { body: input.data.body } : {}),
      ...(input.data.unitId !== undefined ? { unitId: input.data.unitId } : {}),
      ...(input.data.onlyOptedIn !== undefined ? { onlyOptedIn: input.data.onlyOptedIn } : {}),
      ...(input.data.audienceMinOrders !== undefined ? { audienceMinOrders: input.data.audienceMinOrders } : {}),
      ...(input.data.audienceMaxOrders !== undefined ? { audienceMaxOrders: input.data.audienceMaxOrders } : {}),
      ...(input.data.audienceDaysSince !== undefined ? { audienceDaysSince: input.data.audienceDaysSince } : {}),
      ...(input.data.audienceMinSpent !== undefined ? { audienceMinSpent: input.data.audienceMinSpent } : {}),
      ...(input.data.audienceMaxSpent !== undefined ? { audienceMaxSpent: input.data.audienceMaxSpent } : {}),
      ...(input.data.audienceProductIds !== undefined ? { audienceProductIds: input.data.audienceProductIds } : {}),
      ...(input.data.audienceCustomerIds !== undefined ? { audienceCustomerIds: input.data.audienceCustomerIds } : {}),
      ...(input.data.frequency !== undefined ? { frequency: input.data.frequency } : {}),
      ...(input.data.messagesPerDay !== undefined ? { messagesPerDay: input.data.messagesPerDay } : {}),
      ...(input.data.sendTimes !== undefined ? { sendTimes: nextSendTimes } : {}),
      ...(input.data.weekdays !== undefined ? { weekdays: input.data.weekdays } : {}),
      ...(input.data.intervalMinutes !== undefined ? { intervalMinutes: input.data.intervalMinutes } : {}),
      ...(input.data.endsAt !== undefined ? { endsAt: input.data.endsAt ? new Date(input.data.endsAt) : null } : {}),
      ...(input.data.scheduledFor !== undefined ? { scheduledFor: input.data.scheduledFor ? new Date(input.data.scheduledFor) : null } : {}),
      ...(status ? { status } : {}),
    } });
    return res.json(updated);
  } catch (error) { return next(error); }
});

waRoutes.post('/campaigns/:id/send', async (req, res, next) => {
  try { if (denyCampaigns(res, req.auth)) return;
    const existing = await prisma.marketingCampaign.findFirst({ where: { id: req.params.id, tenantId: req.auth!.tenantId! } });
    if (!existing) return res.status(404).json({ message: 'Campaign not found' });
    if (existing.status === 'CANCELLED') return res.status(409).json({ message: 'Campaign is cancelled' });
    if (existing.status === 'PAUSED') return res.status(409).json({ message: 'Campaign is paused; resume it before sending' });
    const result = await dispatchCampaign(prisma, req.auth!.tenantId!, existing.id);
    const delivery = await deliverNow(req.auth!.tenantId!);
    return res.json({ ok: true, ...result, delivery });
  } catch (error) { return next(error); }
});

waRoutes.get('/campaigns/:id/events', async (req, res, next) => {
  try { if (denyCampaigns(res, req.auth)) return;
    const events = await prisma.marketingCampaignEvent.findMany({ where: { campaignId: req.params.id, tenantId: req.auth!.tenantId! }, orderBy: { createdAt: 'desc' }, take: 500 });
    return res.json({ items: events, total: events.length });
  } catch (error) { return next(error); }
});

// ---- Birthdays (today, with an optional reference date so ops/tests can check a specific day) ----
waRoutes.get('/birthdays', async (req, res, next) => {
  try { if (deny(res, req.auth, 'wa-birthdays')) return;
    const settings = await loadSettings(prisma, req.auth!.tenantId!);
    const day = typeof req.query.when === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.when) ? req.query.when : undefined;
    const queued = await runBirthdaySends(prisma, req.auth!.tenantId!, settings.hours.timezone, new Date(), day, { enabled: true, timeOfDay: '00:00' });
    return res.json({ queued });
  } catch (error) { return next(error); }
});

// ---- Reports: recipients, schedules, preview, manual delivery ----
const REPORT_KEYS = REPORT_KINDS.map(item => item.kind as string);
const recipientInput = z.object({
  name: z.string().trim().min(1).max(160),
  phone: z.string().trim().min(10).max(30),
  unitId: z.string().uuid().nullish(),
  reports: z.array(z.string().refine(value => REPORT_KEYS.includes(value))).min(1),
  active: z.boolean().default(true),
});

waRoutes.get('/reports/recipients', async (req, res, next) => {
  try { if (deny(res, req.auth, 'wa-reports')) return;
    const recipients = await prisma.reportRecipient.findMany({ where: { tenantId: req.auth!.tenantId! }, orderBy: { createdAt: 'desc' }, take: 200 });
    return res.json({ items: recipients, total: recipients.length });
  } catch (error) { return next(error); }
});

waRoutes.post('/reports/recipients', async (req, res, next) => {
  try { if (deny(res, req.auth, 'wa-reports')) return;
    const input = recipientInput.safeParse(req.body);
    if (!input.success) return res.status(400).json({ message: 'Validation failed', errors: input.error.flatten() });
    if (!(await unitInTenant(req.auth!.tenantId!, input.data.unitId))) return res.status(400).json({ message: 'Unknown unit for this establishment' });
    const created = await prisma.reportRecipient.create({ data: { tenantId: req.auth!.tenantId!, unitId: input.data.unitId ?? null, name: input.data.name, phone: input.data.phone, reports: input.data.reports, active: input.data.active } });
    return res.status(201).json(created);
  } catch (error) { return next(error); }
});

waRoutes.patch('/reports/recipients/:id', async (req, res, next) => {
  try { if (deny(res, req.auth, 'wa-reports')) return;
    const input = recipientInput.partial().safeParse(req.body);
    if (!input.success) return res.status(400).json({ message: 'Validation failed', errors: input.error.flatten() });
    const existing = await prisma.reportRecipient.findFirst({ where: { id: req.params.id, tenantId: req.auth!.tenantId! } });
    if (!existing) return res.status(404).json({ message: 'Recipient not found' });
    if (!(await unitInTenant(req.auth!.tenantId!, input.data.unitId))) return res.status(400).json({ message: 'Unknown unit for this establishment' });
    const updated = await prisma.reportRecipient.update({ where: { id: existing.id }, data: {
      ...(input.data.name !== undefined ? { name: input.data.name } : {}),
      ...(input.data.phone !== undefined ? { phone: input.data.phone } : {}),
      ...(input.data.unitId !== undefined ? { unitId: input.data.unitId } : {}),
      ...(input.data.reports !== undefined ? { reports: input.data.reports } : {}),
      ...(input.data.active !== undefined ? { active: input.data.active } : {}),
    } });
    return res.json(updated);
  } catch (error) { return next(error); }
});

waRoutes.delete('/reports/recipients/:id', async (req, res, next) => {
  try { if (deny(res, req.auth, 'wa-reports')) return;
    const existing = await prisma.reportRecipient.findFirst({ where: { id: req.params.id, tenantId: req.auth!.tenantId! } });
    if (!existing) return res.status(404).json({ message: 'Recipient not found' });
    await prisma.reportRecipient.delete({ where: { id: existing.id } });
    return res.json({ ok: true });
  } catch (error) { return next(error); }
});

const scheduleInput = z.object({
  name: z.string().trim().min(1).max(160),
  kind: z.enum(['HOURLY', 'CASH_CLOSE', 'DAILY', 'FINANCIAL']),
  unitId: z.string().uuid().nullish(),
  weekdays: z.array(z.number().int().min(0).max(6)).default([]),
  timeOfDay: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  recipientIds: z.array(z.string().uuid()).min(1),
  active: z.boolean().default(true),
});

waRoutes.get('/reports/schedules', async (req, res, next) => {
  try { if (deny(res, req.auth, 'wa-reports')) return;
    const schedules = await prisma.reportSchedule.findMany({ where: { tenantId: req.auth!.tenantId! }, orderBy: { createdAt: 'desc' }, take: 200 });
    return res.json({ items: schedules, total: schedules.length });
  } catch (error) { return next(error); }
});

waRoutes.post('/reports/schedules', async (req, res, next) => {
  try { if (deny(res, req.auth, 'wa-reports')) return;
    const input = scheduleInput.safeParse(req.body);
    if (!input.success) return res.status(400).json({ message: 'Validation failed', errors: input.error.flatten() });
    if (!(await unitInTenant(req.auth!.tenantId!, input.data.unitId))) return res.status(400).json({ message: 'Unknown unit for this establishment' });
    if (!(await recipientsInTenant(req.auth!.tenantId!, input.data.recipientIds))) return res.status(400).json({ message: 'Unknown recipient for this establishment' });
    const created = await prisma.reportSchedule.create({ data: { tenantId: req.auth!.tenantId!, unitId: input.data.unitId ?? null, name: input.data.name, kind: input.data.kind, frequency: input.data.kind === 'HOURLY' ? 'HOURLY' : 'DAILY', weekdays: input.data.weekdays, timeOfDay: input.data.timeOfDay, recipientIds: input.data.recipientIds, active: input.data.active } });
    return res.status(201).json(created);
  } catch (error) { return next(error); }
});

waRoutes.patch('/reports/schedules/:id', async (req, res, next) => {
  try { if (deny(res, req.auth, 'wa-reports')) return;
    const input = scheduleInput.partial().safeParse(req.body);
    if (!input.success) return res.status(400).json({ message: 'Validation failed', errors: input.error.flatten() });
    const existing = await prisma.reportSchedule.findFirst({ where: { id: req.params.id, tenantId: req.auth!.tenantId! } });
    if (!existing) return res.status(404).json({ message: 'Schedule not found' });
    if (!(await unitInTenant(req.auth!.tenantId!, input.data.unitId))) return res.status(400).json({ message: 'Unknown unit for this establishment' });
    if (input.data.recipientIds && !(await recipientsInTenant(req.auth!.tenantId!, input.data.recipientIds))) return res.status(400).json({ message: 'Unknown recipient for this establishment' });
    const updated = await prisma.reportSchedule.update({ where: { id: existing.id }, data: {
      ...(input.data.name !== undefined ? { name: input.data.name } : {}),
      ...(input.data.kind !== undefined ? { kind: input.data.kind, frequency: input.data.kind === 'HOURLY' ? 'HOURLY' : 'DAILY' } : {}),
      ...(input.data.unitId !== undefined ? { unitId: input.data.unitId } : {}),
      ...(input.data.weekdays !== undefined ? { weekdays: input.data.weekdays } : {}),
      ...(input.data.timeOfDay !== undefined ? { timeOfDay: input.data.timeOfDay } : {}),
      ...(input.data.recipientIds !== undefined ? { recipientIds: input.data.recipientIds } : {}),
      ...(input.data.active !== undefined ? { active: input.data.active } : {}),
    } });
    return res.json(updated);
  } catch (error) { return next(error); }
});

waRoutes.delete('/reports/schedules/:id', async (req, res, next) => {
  try { if (deny(res, req.auth, 'wa-reports')) return;
    const existing = await prisma.reportSchedule.findFirst({ where: { id: req.params.id, tenantId: req.auth!.tenantId! } });
    if (!existing) return res.status(404).json({ message: 'Schedule not found' });
    await prisma.reportSchedule.delete({ where: { id: existing.id } });
    return res.json({ ok: true });
  } catch (error) { return next(error); }
});

// Preview of a report without sending (the eye button of the reports screen).
waRoutes.get('/reports/preview/:kind', async (req, res, next) => {
  try { if (deny(res, req.auth, 'wa-reports')) return;
    const kind = req.params.kind as ReportKind;
    if (!REPORT_KEYS.includes(kind)) return res.status(400).json({ message: 'Unknown report kind' });
    const settings = await loadSettings(prisma, req.auth!.tenantId!);
    const text = await buildReportText(prisma, req.auth!.tenantId!, (req.auth!.unitId as string | null) ?? null, kind, settings.hours.timezone);
    return res.json({ text });
  } catch (error) { return next(error); }
});

waRoutes.post('/reports/send/:kind', async (req, res, next) => {
  try { if (deny(res, req.auth, 'wa-reports')) return;
    const kind = req.params.kind as ReportKind;
    if (!REPORT_KEYS.includes(kind)) return res.status(400).json({ message: 'Unknown report kind' });
    const slot = `manual:${Date.now()}`;
    const queued = await deliverReport(prisma, req.auth!.tenantId!, (req.auth!.unitId as string | null) ?? null, kind, slot);
    const delivery = await deliverNow(req.auth!.tenantId!);
    // O resultado informado é o das mensagens deste relatório, não o da fila inteira.
    const rows = await prisma.whatsappMessage.findMany({ where: { tenantId: req.auth!.tenantId!, dedupKey: { startsWith: `rsched:${slot}:` } }, select: { status: true, errorCode: true, error: true } });
    const failure = rows.find(row => row.status === 'FAILED' || row.error);
    const report = { sent: rows.filter(row => row.status === 'SENT').length, failed: rows.filter(row => row.status === 'FAILED').length, reason: failure ? describeDeliveryError(failure.errorCode ?? failure.error).message : null };
    return res.json({ queued, delivery, report });
  } catch (error) { return next(error); }
});

// ---- RM Marketing Inteligente: audience preview, results, overview, calendar, templates ----
const audienceInput = campaignInput.pick({ unitId: true, onlyOptedIn: true, audienceMinOrders: true, audienceMaxOrders: true, audienceDaysSince: true, audienceMinSpent: true, audienceMaxSpent: true, audienceProductIds: true, audienceCustomerIds: true });
const maskPhone = (phone: string) => { const digits = digitsOf(phone); return digits.length >= 4 ? `***${digits.slice(-4)}` : '***'; };
const BUILTIN_TEMPLATES = [
  { name: 'Boas-vindas', category: 'BOAS_VINDAS', body: 'Oi {{nome}}! Aqui é do {{estabelecimento}}. Que bom ter você por perto! Quer receber nossas novidades e promoções pelo WhatsApp?' },
  { name: 'Promoção do dia', category: 'PROMOCAO', body: '{{nome}}, hoje no {{estabelecimento}} tem promoção especial! Venha aproveitar.' },
  { name: 'Cupom de desconto', category: 'PROMOCAO', body: '{{nome}}, seu cupom {{cupom}} está liberado! Use no {{estabelecimento}} e garanta {{beneficio}}.' },
  { name: 'Pedido de avaliação', category: 'AVALIACAO', body: 'Olá, {{nome}}! Você foi atendido pelo {{estabelecimento}} e sua opinião importa muito pra gente. Pode contar como foi?' },
  { name: 'Volte em breve', category: 'RETORNO', body: '{{nome}}, sentimos sua falta no {{estabelecimento}}! Passa por hoje e aproveita {{beneficio}}.' },
] as const;

waRoutes.post('/campaigns/audience/preview', async (req, res, next) => {
  try { if (denyCampaigns(res, req.auth)) return;
    const input = audienceInput.safeParse(req.body ?? {});
    if (!input.success) return res.status(400).json({ message: 'Validation failed', errors: input.error.flatten() });
    if (!(await unitInTenant(req.auth!.tenantId!, input.data.unitId))) return res.status(400).json({ message: 'Unknown unit for this establishment' });
    const customers = await campaignAudience(prisma, { ...input.data, tenantId: req.auth!.tenantId!, unitId: input.data.unitId ?? null, audienceMinOrders: input.data.audienceMinOrders ?? null, audienceDaysSince: input.data.audienceDaysSince ?? null });
    return res.json({
      total: customers.length,
      sample: customers.slice(0, 10).map(customer => ({ name: customer.name, phone: maskPhone(customer.phone), city: customer.city, orders: customer._count.orders })),
    });
  } catch (error) { return next(error); }
});

waRoutes.get('/campaigns/:id/results', async (req, res, next) => {
  try { if (denyCampaigns(res, req.auth)) return;
    const campaignId = req.params.id;
    const campaign = await prisma.marketingCampaign.findFirst({ where: { id: campaignId, tenantId: req.auth!.tenantId! }, select: { id: true } });
    if (!campaign) return res.status(404).json({ message: 'Campaign not found' });
    const byStatus = await prisma.marketingCampaignEvent.groupBy({ by: ['status'], where: { tenantId: req.auth!.tenantId!, campaignId }, _count: { _all: true } });
    const events: Record<string, number> = { QUEUED: 0, SENT: 0, FAILED: 0, SKIPPED: 0 };
    for (const row of byStatus) events[row.status] = row._count._all;
    const messageByStatus = await prisma.whatsappMessage.groupBy({ by: ['status'], where: { tenantId: req.auth!.tenantId!, dedupKey: { startsWith: `campaign:${campaignId}:` } }, _count: { _all: true } });
    const messages: Record<string, number> = {};
    for (const row of messageByStatus) messages[row.status] = row._count._all;
    const recent = await prisma.marketingCampaignEvent.findMany({ where: { tenantId: req.auth!.tenantId!, campaignId }, orderBy: { updatedAt: 'desc' }, take: 100, select: { id: true, phone: true, status: true, detail: true, updatedAt: true } });
    return res.json({ events, messages, recent: recent.map(item => ({ ...item, phone: maskPhone(item.phone) })) });
  } catch (error) { return next(error); }
});

waRoutes.get('/marketing/overview', async (req, res, next) => {
  try { if (denyCampaigns(res, req.auth)) return;
    const tenantId = req.auth!.tenantId!;
    const month = typeof req.query.month === 'string' && /^\d{4}-\d{2}$/.test(req.query.month) ? req.query.month : undefined;
    const [monthStart, nextMonth] = month ? [new Date(`${month}-01T00:00:00.000Z`), new Date(new Date(`${month}-01T00:00:00.000Z`).setUTCMonth(new Date(`${month}-01T00:00:00.000Z`).getUTCMonth() + 1))] : [null, null];
    const campaignMessageScope = { tenantId, dedupKey: { startsWith: 'campaign:' } } as const;
    const [customers, campaigns, queued, sentMonth, failed, promotions, promoSelected, promoPublished, clicksAgg, reachedRows, sentEvents] = await Promise.all([
      prisma.customer.count({ where: { tenantId, marketingConsent: true, phone: { not: '' } } }),
      prisma.marketingCampaign.groupBy({ by: ['status'], where: { tenantId }, _count: { _all: true } }),
      prisma.whatsappMessage.count({ where: { ...campaignMessageScope, status: 'QUEUED' } }),
      prisma.whatsappMessage.count({ where: { ...campaignMessageScope, status: 'SENT', ...(monthStart && nextMonth ? { sentAt: { gte: monthStart, lt: nextMonth } } : {}) } }),
      prisma.whatsappMessage.count({ where: { ...campaignMessageScope, status: 'FAILED' } }),
      prisma.promotion.count({ where: { tenantId } }),
      prisma.marketingPromotion.count({ where: { tenantId, selected: true } }),
      prisma.marketingPromotion.count({ where: { tenantId, published: true } }),
      prisma.marketingCampaign.aggregate({ where: { tenantId }, _sum: { clicks: true } }),
      prisma.marketingCampaignEvent.groupBy({ by: ['phone'], where: { tenantId, status: 'SENT' }, _count: { _all: true } }),
      prisma.marketingCampaignEvent.groupBy({ by: ['phone'], where: { tenantId, status: 'SENT' }, _min: { updatedAt: true } }),
    ]);
    const byStatus: Record<string, number> = {};
    for (const row of campaigns) byStatus[row.status] = row._count._all;
    // Orders attributed to campaigns: completed orders of customers reached by a campaign, created after the first send.
    let ordersAttributed = 0;
    const firstSentAt = sentEvents.reduce<Date | null>((earliest, row) => (!earliest || (row._min.updatedAt && row._min.updatedAt < earliest) ? row._min.updatedAt ?? earliest : earliest), null);
    const phones = reachedRows.slice(0, 5000).map(row => row.phone);
    if (phones.length > 0 && firstSentAt) {
      ordersAttributed = await prisma.order.count({ where: { tenantId, status: 'COMPLETED', createdAt: { gte: firstSentAt }, customer: { phone: { in: phones } } } });
    }
    return res.json({
      customers, campaigns: byStatus, queuedMessages: queued, sentThisMonth: sentMonth, failedMessages: failed,
      promotionsAvailable: promotions, promotionsSelected: promoSelected, promotionsPublished: promoPublished,
      activeCampaigns: byStatus.ACTIVE ?? 0, scheduledCampaigns: byStatus.SCHEDULED ?? 0,
      linkClicks: clicksAgg._sum.clicks ?? 0, customersReached: reachedRows.length, ordersAttributed,
    });
  } catch (error) { return next(error); }
});

// ---- Official promotions from Produtos linked to marketing (single source of truth for prices and validity) ----
const promotionConfigInput = z.object({
  selected: z.boolean().optional(),
  published: z.boolean().optional(),
  paused: z.boolean().optional(),
  frequency: z.enum(['ONCE', 'DAILY', 'WEEKLY', 'MONTHLY', 'CUSTOM']).optional(),
  messagesPerDay: z.number().int().min(1).max(20).optional(),
  sendTimes: z.array(sendTimeSchema).max(20).optional(),
  weekdays: z.array(z.number().int().min(0).max(6)).max(7).optional(),
  intervalMinutes: z.number().int().min(5).max(10_080).nullish(),
  startsAt: z.string().datetime({ offset: true }).nullish(),
  endsAt: z.string().datetime({ offset: true }).nullish(),
  templateName: z.string().trim().max(80).nullish(),
  body: z.string().trim().min(1).max(2000).nullish(),
  audienceOnlyOptedIn: z.boolean().optional(),
  audienceMinOrders: z.number().int().min(0).max(1000).nullish(),
  audienceMaxOrders: z.number().int().min(0).max(1000).nullish(),
  audienceDaysSince: z.number().int().min(0).max(365).nullish(),
  audienceMinSpent: z.number().min(0).max(1_000_000).nullish(),
  audienceMaxSpent: z.number().min(0).max(1_000_000).nullish(),
  audienceProductIds: z.array(z.string().uuid()).max(50).optional(),
  audienceCustomerIds: z.array(z.string().uuid()).max(2000).optional(),
});


async function loadTenantPromotion(tenantId: string, promotionId: string) {
  return prisma.promotion.findFirst({ where: { id: promotionId, tenantId }, include: { products: { select: { product: { select: { id: true, name: true, price: true, image: { select: { updatedAt: true } } } } } } } });
}
function presentPromotion(promotion: { id: string; name: string; type: 'PERCENT' | 'FIXED'; value: Prisma.Decimal; active: boolean; startsAt: Date; endsAt: Date | null; products: { product: { id: string; name: string; price: Prisma.Decimal; image?: { updatedAt: Date } | null } }[] }, config: { selected: boolean; published: boolean; paused: boolean; frequency: string; messagesPerDay: number; sendTimes: string[]; weekdays: number[]; intervalMinutes: number | null; startsAt: Date | null; endsAt: Date | null; templateName: string | null; body: string | null; audienceOnlyOptedIn: boolean; audienceMinOrders: number | null; audienceMaxOrders: number | null; audienceDaysSince: number | null; audienceMinSpent: Prisma.Decimal | null; audienceMaxSpent: Prisma.Decimal | null; audienceProductIds: string[]; audienceCustomerIds: string[]; lastPublishedAt: Date | null } | null, campaign: { id: string; name: string; status: string; scheduledFor: Date | null; startedAt: Date | null; finishedAt: Date | null; clicks: number } | null, now = new Date()) {
  const offers = promotionOffers(promotion.products.map(link => link.product), promotion);
  const imageIds = new Set(promotion.products.filter(link => link.product.image).map(link => link.product.id));
  return {
    id: promotion.id, name: promotion.name, type: promotion.type, value: Number(promotion.value), active: promotion.active,
    startsAt: promotion.startsAt, endsAt: promotion.endsAt, status: promotionStatus(promotion, now),
    products: offers.map(offer => ({ id: offer.id, name: offer.name, originalPrice: Number(offer.originalPrice), promotionalPrice: Number(offer.promotionalPrice), discountPercent: offer.discountPercent, hasImage: imageIds.has(offer.id) })),
    selected: config?.selected ?? false, published: config?.published ?? false, paused: config?.paused ?? false, config: config ?? null, campaign: campaign ?? null,
  };
}

waRoutes.get('/marketing/promotions', async (req, res, next) => {
  try { if (denyCampaigns(res, req.auth)) return;
    const tenantId = req.auth!.tenantId!;
    const now = new Date();
    const [promotions, configs, campaigns] = await Promise.all([
      prisma.promotion.findMany({ where: { tenantId }, orderBy: [{ active: 'desc' }, { startsAt: 'desc' }], take: 200, include: { products: { select: { product: { select: { id: true, name: true, price: true, image: { select: { updatedAt: true } } } } } } } }),
      prisma.marketingPromotion.findMany({ where: { tenantId } }),
      prisma.marketingCampaign.findMany({ where: { tenantId, promotionId: { not: null } }, orderBy: { createdAt: 'desc' }, select: { id: true, promotionId: true, name: true, status: true, scheduledFor: true, startedAt: true, finishedAt: true, clicks: true } }),
    ]);
    const configByPromotion = new Map(configs.map(config => [config.promotionId, config]));
    const campaignByPromotion = new Map<string, (typeof campaigns)[number]>();
    for (const campaign of campaigns) if (campaign.promotionId && !campaignByPromotion.has(campaign.promotionId)) campaignByPromotion.set(campaign.promotionId, campaign);
    const items = promotions.map(promotion => presentPromotion(promotion, configByPromotion.get(promotion.id) ?? null, campaignByPromotion.get(promotion.id) ?? null, now));
    return res.json({ items, total: items.length, variables: CAMPAIGN_VARIABLES });
  } catch (error) { return next(error); }
});

waRoutes.patch('/marketing/promotions/:promotionId', async (req, res, next) => {
  try { if (denyCampaigns(res, req.auth)) return;
    const tenantId = req.auth!.tenantId!;
    const input = promotionConfigInput.safeParse(req.body ?? {});
    if (!input.success) return res.status(400).json({ message: 'Validation failed', errors: input.error.flatten() });
    const promotion = await loadTenantPromotion(tenantId, req.params.promotionId);
    if (!promotion) return res.status(404).json({ message: 'Promotion not found' });
    if (invalidSpendRange(input.data.audienceMinSpent, input.data.audienceMaxSpent)) return res.status(400).json({ message: 'Minimum spent cannot exceed maximum spent' });
    if (input.data.audienceCustomerIds && !(await customersInTenant(tenantId, input.data.audienceCustomerIds))) return res.status(400).json({ message: 'Unknown customer for this establishment' });
    if (input.data.audienceProductIds && !(await productsInTenant(tenantId, input.data.audienceProductIds))) return res.status(400).json({ message: 'Unknown product for this establishment' });
    const existing = await prisma.marketingPromotion.findUnique({ where: { tenantId_promotionId: { tenantId, promotionId: promotion.id } } });
    const sendTimes = input.data.sendTimes !== undefined ? normalizeSendTimes(input.data.sendTimes) : existing?.sendTimes ?? [];
    const messagesPerDay = input.data.messagesPerDay ?? existing?.messagesPerDay ?? 1;
    if (sendTimes.length > messagesPerDay) return res.status(400).json({ message: 'Send times exceed messages per day' });
    const data = {
      ...(input.data.selected !== undefined ? { selected: input.data.selected } : {}),
      ...(input.data.published !== undefined ? { published: input.data.published, ...(input.data.published ? { lastPublishedAt: new Date() } : {}) } : {}),
      ...(input.data.paused !== undefined ? { paused: input.data.paused } : {}),
      ...(input.data.frequency !== undefined ? { frequency: input.data.frequency } : {}),
      ...(input.data.messagesPerDay !== undefined ? { messagesPerDay: input.data.messagesPerDay } : {}),
      ...(input.data.sendTimes !== undefined ? { sendTimes } : {}),
      ...(input.data.weekdays !== undefined ? { weekdays: input.data.weekdays } : {}),
      ...(input.data.intervalMinutes !== undefined ? { intervalMinutes: input.data.intervalMinutes } : {}),
      ...(input.data.startsAt !== undefined ? { startsAt: input.data.startsAt ? new Date(input.data.startsAt) : null } : {}),
      ...(input.data.endsAt !== undefined ? { endsAt: input.data.endsAt ? new Date(input.data.endsAt) : null } : {}),
      ...(input.data.templateName !== undefined ? { templateName: input.data.templateName } : {}),
      ...(input.data.body !== undefined ? { body: input.data.body } : {}),
      ...(input.data.audienceOnlyOptedIn !== undefined ? { audienceOnlyOptedIn: input.data.audienceOnlyOptedIn } : {}),
      ...(input.data.audienceMinOrders !== undefined ? { audienceMinOrders: input.data.audienceMinOrders } : {}),
      ...(input.data.audienceMaxOrders !== undefined ? { audienceMaxOrders: input.data.audienceMaxOrders } : {}),
      ...(input.data.audienceDaysSince !== undefined ? { audienceDaysSince: input.data.audienceDaysSince } : {}),
      ...(input.data.audienceMinSpent !== undefined ? { audienceMinSpent: input.data.audienceMinSpent } : {}),
      ...(input.data.audienceMaxSpent !== undefined ? { audienceMaxSpent: input.data.audienceMaxSpent } : {}),
      ...(input.data.audienceProductIds !== undefined ? { audienceProductIds: input.data.audienceProductIds } : {}),
      ...(input.data.audienceCustomerIds !== undefined ? { audienceCustomerIds: input.data.audienceCustomerIds } : {}),
    };
    const config = await prisma.marketingPromotion.upsert({ where: { tenantId_promotionId: { tenantId, promotionId: promotion.id } }, create: { tenantId, promotionId: promotion.id, ...data }, update: data });
    const campaign = await prisma.marketingCampaign.findFirst({ where: { tenantId, promotionId: promotion.id }, orderBy: { createdAt: 'desc' }, select: { id: true, name: true, status: true, scheduledFor: true, startedAt: true, finishedAt: true, clicks: true } });
    return res.json(presentPromotion(promotion, config, campaign));
  } catch (error) { return next(error); }
});

waRoutes.post('/marketing/promotions/:promotionId/publish', async (req, res, next) => {
  try { if (denyCampaigns(res, req.auth)) return;
    const tenantId = req.auth!.tenantId!;
    const input = z.object({ published: z.boolean() }).safeParse(req.body ?? {});
    if (!input.success) return res.status(400).json({ message: 'Validation failed', errors: input.error.flatten() });
    const promotion = await loadTenantPromotion(tenantId, req.params.promotionId);
    if (!promotion) return res.status(404).json({ message: 'Promotion not found' });
    const status = promotionStatus(promotion);
    if (input.data.published && (status === 'EXPIRED' || status === 'INACTIVE')) return res.status(400).json({ message: status === 'EXPIRED' ? 'Promoção vencida não pode ser divulgada' : 'Promoção pausada em Produtos não pode ser divulgada' });
    const data = input.data.published ? { selected: true, published: true, lastPublishedAt: new Date() } : { published: false };
    const config = await prisma.marketingPromotion.upsert({ where: { tenantId_promotionId: { tenantId, promotionId: promotion.id } }, create: { tenantId, promotionId: promotion.id, ...data }, update: data });
    const campaign = await prisma.marketingCampaign.findFirst({ where: { tenantId, promotionId: promotion.id }, orderBy: { createdAt: 'desc' }, select: { id: true, name: true, status: true, scheduledFor: true, startedAt: true, finishedAt: true, clicks: true } });
    return res.json(presentPromotion(promotion, config, campaign));
  } catch (error) { return next(error); }
});

waRoutes.post('/marketing/promotions/:promotionId/schedule', async (req, res, next) => {
  try { if (denyCampaigns(res, req.auth)) return;
    const tenantId = req.auth!.tenantId!;
    const input = promotionConfigInput.extend({ scheduledFor: z.string().datetime({ offset: true }).nullish(), sendNow: z.boolean().default(false), name: z.string().trim().min(1).max(160).optional() }).safeParse(req.body ?? {});
    if (!input.success) return res.status(400).json({ message: 'Validation failed', errors: input.error.flatten() });
    const promotion = await loadTenantPromotion(tenantId, req.params.promotionId);
    if (!promotion) return res.status(404).json({ message: 'Promotion not found' });
    const now = new Date();
    const status = promotionStatus(promotion, now);
    if (status === 'EXPIRED') return res.status(400).json({ message: 'Promoção vencida não pode ser divulgada' });
    if (status === 'INACTIVE') return res.status(400).json({ message: 'Promoção pausada em Produtos não pode ser divulgada' });
    if (invalidSpendRange(input.data.audienceMinSpent, input.data.audienceMaxSpent)) return res.status(400).json({ message: 'Minimum spent cannot exceed maximum spent' });
    if (input.data.audienceCustomerIds && !(await customersInTenant(tenantId, input.data.audienceCustomerIds))) return res.status(400).json({ message: 'Unknown customer for this establishment' });
    if (input.data.audienceProductIds && !(await productsInTenant(tenantId, input.data.audienceProductIds))) return res.status(400).json({ message: 'Unknown product for this establishment' });
    const existingConfig = await prisma.marketingPromotion.findUnique({ where: { tenantId_promotionId: { tenantId, promotionId: promotion.id } } });
    const configData = {
      selected: true,
      ...(input.data.frequency !== undefined ? { frequency: input.data.frequency } : {}),
      ...(input.data.messagesPerDay !== undefined ? { messagesPerDay: input.data.messagesPerDay } : {}),
      ...(input.data.sendTimes !== undefined ? { sendTimes: normalizeSendTimes(input.data.sendTimes) } : {}),
      ...(input.data.weekdays !== undefined ? { weekdays: input.data.weekdays } : {}),
      ...(input.data.intervalMinutes !== undefined ? { intervalMinutes: input.data.intervalMinutes } : {}),
      ...(input.data.startsAt !== undefined ? { startsAt: input.data.startsAt ? new Date(input.data.startsAt) : null } : {}),
      ...(input.data.endsAt !== undefined ? { endsAt: input.data.endsAt ? new Date(input.data.endsAt) : null } : {}),
      ...(input.data.templateName !== undefined ? { templateName: input.data.templateName } : {}),
      ...(input.data.body !== undefined ? { body: input.data.body } : {}),
      ...(input.data.audienceOnlyOptedIn !== undefined ? { audienceOnlyOptedIn: input.data.audienceOnlyOptedIn } : {}),
      ...(input.data.audienceMinOrders !== undefined ? { audienceMinOrders: input.data.audienceMinOrders } : {}),
      ...(input.data.audienceMaxOrders !== undefined ? { audienceMaxOrders: input.data.audienceMaxOrders } : {}),
      ...(input.data.audienceDaysSince !== undefined ? { audienceDaysSince: input.data.audienceDaysSince } : {}),
      ...(input.data.audienceMinSpent !== undefined ? { audienceMinSpent: input.data.audienceMinSpent } : {}),
      ...(input.data.audienceMaxSpent !== undefined ? { audienceMaxSpent: input.data.audienceMaxSpent } : {}),
      ...(input.data.audienceProductIds !== undefined ? { audienceProductIds: input.data.audienceProductIds } : {}),
      ...(input.data.audienceCustomerIds !== undefined ? { audienceCustomerIds: input.data.audienceCustomerIds } : {}),
    };
    const config = await prisma.marketingPromotion.upsert({ where: { tenantId_promotionId: { tenantId, promotionId: promotion.id } }, create: { tenantId, promotionId: promotion.id, ...configData }, update: configData });
    const sendTimes = config.sendTimes;
    if (sendTimes.length > config.messagesPerDay) return res.status(400).json({ message: 'Send times exceed messages per day' });
    const promotionEnd = promotion.endsAt;
    const endsAt = promotionEnd && config.endsAt ? new Date(Math.min(promotionEnd.getTime(), config.endsAt.getTime())) : promotionEnd ?? config.endsAt;
    const schedule = { frequency: config.frequency, scheduledFor: null as Date | null, endsAt, messagesPerDay: config.messagesPerDay, sendTimes, weekdays: config.weekdays, intervalMinutes: config.intervalMinutes };
    const settings = await loadSettings(prisma, tenantId);
    const timeZone = settings.hours.timezone || 'UTC';
    let scheduledFor: Date;
    if (input.data.sendNow) scheduledFor = now;
    else if (input.data.scheduledFor) scheduledFor = new Date(input.data.scheduledFor);
    else scheduledFor = nextCampaignRun(schedule, now, timeZone) ?? now;
    if (status === 'SCHEDULED' && scheduledFor < promotion.startsAt) scheduledFor = promotion.startsAt;
    const campaignData = {
      name: input.data.name ?? config.templateName ?? `Promoção: ${promotion.name}`,
      body: config.body ?? PROMO_DEFAULT_TEMPLATE,
      frequency: config.frequency, messagesPerDay: config.messagesPerDay, sendTimes, weekdays: config.weekdays, intervalMinutes: config.intervalMinutes,
      onlyOptedIn: config.audienceOnlyOptedIn, audienceMinOrders: config.audienceMinOrders, audienceMaxOrders: config.audienceMaxOrders,
      audienceDaysSince: config.audienceDaysSince, audienceMinSpent: config.audienceMinSpent, audienceMaxSpent: config.audienceMaxSpent,
      audienceProductIds: config.audienceProductIds, audienceCustomerIds: config.audienceCustomerIds,
      endsAt, scheduledFor, status: 'SCHEDULED' as const, pausedByPromotion: false,
    };
    const existingCampaign = await prisma.marketingCampaign.findFirst({ where: { tenantId, promotionId: promotion.id, status: { notIn: ['CANCELLED', 'ENDED'] } }, orderBy: { createdAt: 'desc' } });
    const campaign = existingCampaign
      ? await prisma.marketingCampaign.update({ where: { id: existingCampaign.id }, data: campaignData })
      : await prisma.marketingCampaign.create({ data: { tenantId, promotionId: promotion.id, createdByUserId: req.auth!.userId, ...campaignData } });
    if (input.data.sendNow) {
      const result = await dispatchCampaign(prisma, tenantId, campaign.id);
      const delivery = await deliverNow(tenantId);
      const after = await prisma.marketingCampaign.findUnique({ where: { id: campaign.id }, select: { id: true, name: true, status: true, scheduledFor: true, startedAt: true, finishedAt: true, clicks: true } });
      return res.json({ campaign: after, result, delivery });
    }
    return res.json({ campaign: { id: campaign.id, name: campaign.name, status: campaign.status, scheduledFor: campaign.scheduledFor, startedAt: campaign.startedAt, finishedAt: campaign.finishedAt, clicks: campaign.clicks } });
  } catch (error) { return next(error); }
});

waRoutes.post('/marketing/promotions/:promotionId/pause', async (req, res, next) => {
  try { if (denyCampaigns(res, req.auth)) return;
    const tenantId = req.auth!.tenantId!;
    const input = z.object({ paused: z.boolean() }).safeParse(req.body ?? {});
    if (!input.success) return res.status(400).json({ message: 'Validation failed', errors: input.error.flatten() });
    const promotion = await loadTenantPromotion(tenantId, req.params.promotionId);
    if (!promotion) return res.status(404).json({ message: 'Promotion not found' });
    const config = await prisma.marketingPromotion.upsert({ where: { tenantId_promotionId: { tenantId, promotionId: promotion.id } }, create: { tenantId, promotionId: promotion.id, paused: input.data.paused }, update: { paused: input.data.paused } });
    const now = new Date();
    if (input.data.paused) {
      await prisma.marketingCampaign.updateMany({ where: { tenantId, promotionId: promotion.id, status: 'SCHEDULED' }, data: { status: 'PAUSED', pausedByPromotion: false, scheduledFor: null } });
    } else if (promotionStatus(promotion, now) === 'ACTIVE') {
      const pausedCampaigns = await prisma.marketingCampaign.findMany({ where: { tenantId, promotionId: promotion.id, status: 'PAUSED' } });
      const settings = await loadSettings(prisma, tenantId);
      for (const campaign of pausedCampaigns) {
        const next = nextCampaignRun(campaign, now, settings.hours.timezone || 'UTC') ?? now;
        await prisma.marketingCampaign.update({ where: { id: campaign.id }, data: { status: 'SCHEDULED', pausedByPromotion: false, scheduledFor: next } });
      }
    }
    return res.json({ paused: config.paused });
  } catch (error) { return next(error); }
});

waRoutes.post('/marketing/promotions/:promotionId/cancel', async (req, res, next) => {
  try { if (denyCampaigns(res, req.auth)) return;
    const tenantId = req.auth!.tenantId!;
    const promotion = await loadTenantPromotion(tenantId, req.params.promotionId);
    if (!promotion) return res.status(404).json({ message: 'Promotion not found' });
    const result = await prisma.marketingCampaign.updateMany({ where: { tenantId, promotionId: promotion.id, status: { in: ['SCHEDULED', 'PAUSED', 'DRAFT'] } }, data: { status: 'CANCELLED', finishedAt: new Date(), pausedByPromotion: false, scheduledFor: null } });
    return res.json({ cancelled: result.count });
  } catch (error) { return next(error); }
});

waRoutes.get('/marketing/promotions/:promotionId/history', async (req, res, next) => {
  try { if (denyCampaigns(res, req.auth)) return;
    const tenantId = req.auth!.tenantId!;
    const promotion = await loadTenantPromotion(tenantId, req.params.promotionId);
    if (!promotion) return res.status(404).json({ message: 'Promotion not found' });
    const campaigns = await prisma.marketingCampaign.findMany({ where: { tenantId, promotionId: promotion.id }, orderBy: { createdAt: 'desc' }, take: 50, select: { id: true, name: true, status: true, scheduledFor: true, startedAt: true, finishedAt: true, clicks: true, createdAt: true } });
    const counts = campaigns.length > 0 ? await prisma.marketingCampaignEvent.groupBy({ by: ['campaignId', 'status'], where: { tenantId, campaignId: { in: campaigns.map(campaign => campaign.id) } }, _count: { _all: true } }) : [];
    const countByCampaign = new Map<string, Record<string, number>>();
    for (const row of counts) {
      const entry = countByCampaign.get(row.campaignId) ?? {};
      entry[row.status] = row._count._all;
      countByCampaign.set(row.campaignId, entry);
    }
    return res.json({ promotionId: promotion.id, promotionName: promotion.name, campaigns: campaigns.map(campaign => ({ ...campaign, events: countByCampaign.get(campaign.id) ?? {} })) });
  } catch (error) { return next(error); }
});

waRoutes.get('/marketing/calendar', async (req, res, next) => {
  try { if (denyCampaigns(res, req.auth)) return;
    const tenantId = req.auth!.tenantId!;
    const month = typeof req.query.month === 'string' && /^\d{4}-\d{2}$/.test(req.query.month) ? req.query.month : new Date().toISOString().slice(0, 7);
    const monthStart = new Date(`${month}-01T00:00:00.000Z`);
    const monthEnd = new Date(monthStart); monthEnd.setUTCMonth(monthEnd.getUTCMonth() + 1);
    const campaigns = await prisma.marketingCampaign.findMany({ where: { tenantId, OR: [{ scheduledFor: { gte: monthStart, lt: monthEnd } }, { endsAt: { gte: monthStart, lt: monthEnd } }, { startedAt: { gte: monthStart, lt: monthEnd } }] }, orderBy: { scheduledFor: 'asc' }, select: { id: true, name: true, status: true, scheduledFor: true, endsAt: true, startedAt: true } });
    return res.json({ month, items: campaigns });
  } catch (error) { return next(error); }
});

waRoutes.get('/marketing/templates', async (req, res, next) => {
  try { if (denyCampaigns(res, req.auth)) return;
    const custom = await prisma.marketingTemplate.findMany({ where: { tenantId: req.auth!.tenantId! }, orderBy: { updatedAt: 'desc' } });
    return res.json({ builtins: BUILTIN_TEMPLATES, custom });
  } catch (error) { return next(error); }
});

waRoutes.post('/marketing/templates', async (req, res, next) => {
  try { if (denyCampaigns(res, req.auth)) return;
    const input = z.object({ name: z.string().trim().min(1).max(120), category: z.string().trim().min(1).max(40).default('GERAL'), body: z.string().trim().min(5).max(2000) }).safeParse(req.body ?? {});
    if (!input.success) return res.status(400).json({ message: 'Validation failed', errors: input.error.flatten() });
    const created = await prisma.marketingTemplate.create({ data: { tenantId: req.auth!.tenantId!, ...input.data } });
    return res.status(201).json(created);
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return res.status(409).json({ message: 'A template with this name already exists' });
    return next(error);
  }
});

waRoutes.delete('/marketing/templates/:id', async (req, res, next) => {
  try { if (denyCampaigns(res, req.auth)) return;
    const existing = await prisma.marketingTemplate.findFirst({ where: { id: req.params.id, tenantId: req.auth!.tenantId! }, select: { id: true } });
    if (!existing) return res.status(404).json({ message: 'Template not found' });
    await prisma.marketingTemplate.delete({ where: { id: existing.id } });
    return res.json({ ok: true });
  } catch (error) { return next(error); }
});

waRoutes.post('/marketing/preview', async (req, res, next) => {
  try { if (denyCampaigns(res, req.auth)) return;
    const input = z.object({ body: z.string().max(2000).default(''), kind: z.enum(['campaign', 'birthday']).default('campaign'), coupon: z.string().max(60).default(''), benefit: z.string().max(200).default(''), promotionId: z.string().uuid().optional() }).safeParse(req.body ?? {});
    if (!input.success) return res.status(400).json({ message: 'Validation failed', errors: input.error.flatten() });
    const tenantId = req.auth!.tenantId!;
    const settings = await loadSettings(prisma, tenantId);
    const vars: Record<string, string> = {
      nome: 'Maria Silva', estabelecimento: settings.company.tradeName || settings.company.legalName || 'RM Restaurant', telefone: '11999990000', cidade: 'São Paulo',
      cupom: input.data.coupon, beneficio: input.data.benefit, data: new Date().toLocaleDateString('pt-BR'),
    };
    if (input.data.kind === 'campaign' && input.data.promotionId) {
      // Preview with the real promotion data: current promotional price, products and store link.
      const promotion = await loadTenantPromotion(tenantId, input.data.promotionId);
      if (!promotion) return res.status(404).json({ message: 'Promotion not found' });
      const tenant = await prisma.tenant.findUnique({ where: { id: tenantId }, select: { slug: true } });
      Object.assign(vars, promotionMessageVars({ promotion, products: promotion.products.map(link => link.product), ...promotionLinks(process.env.RM_RESTAURANT_URL, tenant?.slug, 'preview') }));
    }
    const text = input.data.kind === 'birthday'
      ? renderBirthdayBody(input.data.body, vars)
      : renderCampaignBody(input.data.body, vars.nome, vars);
    return res.json({ text });
  } catch (error) { return next(error); }
});

// ---- Birthdays: config, overview, preview, manual send, test message and history ----
const birthdayConfigResponse = (config: ReturnType<typeof SETTINGS_SECTIONS.birthdays.parse>) => ({
  ...config,
  message: config.message.trim() || BIRTHDAY_DEFAULT_MESSAGE,
  variables: BIRTHDAY_VARIABLES,
});

waRoutes.get('/birthdays/config', async (req, res, next) => {
  try { if (deny(res, req.auth, 'wa-birthdays')) return;
    const settings = await loadSettings(prisma, req.auth!.tenantId!);
    return res.json(birthdayConfigResponse(settings.birthdays));
  } catch (error) { return next(error); }
});

waRoutes.put('/birthdays/config', async (req, res, next) => {
  try { if (deny(res, req.auth, 'wa-birthdays')) return;
    const parsed = SETTINGS_SECTIONS.birthdays.safeParse(req.body ?? {});
    if (!parsed.success) return res.status(400).json({ message: 'Validation failed', errors: parsed.error.flatten() });
    const saved = await saveSettingsSection(prisma, req.auth!.tenantId!, 'birthdays', parsed.data);
    return res.json(birthdayConfigResponse(saved));
  } catch (error) { return next(error); }
});

waRoutes.get('/birthdays/overview', async (req, res, next) => {
  try { if (deny(res, req.auth, 'wa-birthdays')) return;
    const tenantId = req.auth!.tenantId!;
    const settings = await loadSettings(prisma, tenantId);
    const now = new Date();
    const { day: today } = localParts(now, settings.hours.timezone);
    const when = typeof req.query.month === 'string' && /^\d{4}-\d{2}$/.test(req.query.month) ? req.query.month : today.slice(0, 7);
    const [year, month] = when.split('-').map(Number);
    const monthStart = new Date(Date.UTC(year, month - 1, 1));
    const monthEnd = new Date(Date.UTC(year, month, 1));
    const customers = await prisma.customer.findMany({
      where: { tenantId, birthDate: { not: null }, phone: { not: '' } },
      select: { id: true, name: true, phone: true, city: true, marketingConsent: true, birthDate: true },
      take: 5000,
    });
    const inMonth = customers.filter(customer => customer.birthDate!.getUTCMonth() === month - 1);
    const conversationOptOuts = await prisma.whatsappConversation.findMany({ where: { tenantId, optOut: true }, select: { phone: true } });
    const optOutDigits = new Set(conversationOptOuts.map(row => digitsOf(row.phone ?? '').slice(-8)));
    const noConsent = inMonth.filter(customer => !customer.marketingConsent).length;
    const invalidPhone = inMonth.filter(customer => digitsOf(customer.phone).length < 10).length;
    const optOut = inMonth.filter(customer => optOutDigits.has(digitsOf(customer.phone).slice(-8))).length;
    const [sent, failed] = await Promise.all([
      prisma.whatsappMessage.count({ where: { tenantId, dedupKey: { startsWith: 'birthday:' }, status: 'SENT', createdAt: { gte: monthStart, lt: monthEnd } } }),
      prisma.whatsappMessage.count({ where: { tenantId, dedupKey: { startsWith: 'birthday:' }, status: 'FAILED', createdAt: { gte: monthStart, lt: monthEnd } } }),
    ]);
    const upcoming: { day: string; count: number }[] = [];
    for (let offset = 0; offset <= 7; offset++) {
      const day = addDaysToDay(today, offset);
      upcoming.push({ day, count: inMonth.filter(customer => customer.birthDate!.getUTCDate() === new Date(`${day}T00:00:00.000Z`).getUTCDate() && new Date(`${day}T00:00:00.000Z`).getUTCMonth() === month - 1).length });
    }
    return res.json({ month: when, config: birthdayConfigResponse(settings.birthdays), today, counts: { monthBirthdays: inMonth.length, noConsent, invalidPhone, optOut, sent, failed }, upcoming, customers: inMonth.slice(0, 100).map(customer => ({ id: customer.id, name: customer.name, phone: maskPhone(customer.phone), city: customer.city, consent: customer.marketingConsent, day: customer.birthDate!.getUTCDate() })) });
  } catch (error) { return next(error); }
});

const birthdayPreviewHandler = async (req: import('express').Request, res: import('express').Response, next: import('express').NextFunction) => {
  try { if (deny(res, req.auth, 'wa-birthdays')) return;
    const settings = await loadSettings(prisma, req.auth!.tenantId!);
    const config = { ...defaultBirthdayConfig, ...settings.birthdays };
    const incoming = req.body && typeof req.body === 'object' ? req.body as { message?: unknown; couponCode?: unknown; benefit?: unknown } : {};
    const message = (typeof incoming.message === 'string' ? incoming.message : config.message).trim() || BIRTHDAY_DEFAULT_MESSAGE;
    const couponCode = typeof incoming.couponCode === 'string' ? incoming.couponCode : config.couponCode;
    const benefit = typeof incoming.benefit === 'string' ? incoming.benefit : config.benefit;
    const text = renderBirthdayBody(message, { nome: 'Maria', estabelecimento: settings.company.tradeName || settings.company.legalName || 'RM Restaurant', data: new Date().toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }), telefone: '11999990000', cidade: 'São Paulo', cupom: couponCode, beneficio: benefit });
    return res.json({ text });
  } catch (error) { return next(error); }
};
waRoutes.get('/birthdays/preview', birthdayPreviewHandler);
waRoutes.post('/birthdays/preview', birthdayPreviewHandler);

waRoutes.post('/birthdays/send', async (req, res, next) => {
  try { if (deny(res, req.auth, 'wa-birthdays')) return;
    const settings = await loadSettings(prisma, req.auth!.tenantId!);
    const day = typeof req.query.when === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.when) ? req.query.when : undefined;
    const result = await runBirthdaySends(prisma, req.auth!.tenantId!, settings.hours.timezone, new Date(), day, { enabled: true, timeOfDay: '00:00' });
    const delivery = await deliverNow(req.auth!.tenantId!);
    return res.json({ queued: result, delivery });
  } catch (error) { return next(error); }
});

waRoutes.post('/birthdays/test', async (req, res, next) => {
  try { if (deny(res, req.auth, 'wa-birthdays')) return;
    const phone = typeof req.body?.phone === 'string' ? req.body.phone.trim() : '';
    if (digitsOf(phone).length < 10) return res.status(400).json({ message: 'Invalid phone number' });
    const settings = await loadSettings(prisma, req.auth!.tenantId!);
    const config = { ...defaultBirthdayConfig, ...settings.birthdays };
    const digits = digitsOf(phone);
    const session = await prisma.whatsappSession.findUnique({ where: { tenantId: req.auth!.tenantId! }, select: { status: true } });
    if (session?.status !== 'CONNECTED' && !whatsappProviderFromEnv()) return res.status(409).json({ message: 'WhatsApp session is not connected' });
    const text = renderBirthdayBody(config.message.trim() || BIRTHDAY_DEFAULT_MESSAGE, { nome: 'Cliente', estabelecimento: 'RM Restaurant', data: new Date().toLocaleDateString('pt-BR'), telefone: digits, cidade: '', cupom: config.couponCode, beneficio: config.benefit });
    // free_text is the template the outbox actually sends; anything else the delivery marks UNKNOWN_TEMPLATE and the test never leaves.
    await prisma.whatsappMessage.create({ data: { tenantId: req.auth!.tenantId!, toPhone: digits, template: 'free_text', dedupKey: `birthday:test:${digits}:${Date.now()}`, payload: { text, test: true } } });
    const delivery = await deliverNow(req.auth!.tenantId!);
    return res.json({ ok: true, text, delivery });
  } catch (error) { return next(error); }
});

waRoutes.get('/birthdays/history', async (req, res, next) => {
  try { if (deny(res, req.auth, 'wa-birthdays')) return;
    const limit = Math.min(Number(req.query.limit) || 50, 200);
    const messages = await prisma.whatsappMessage.findMany({ where: { tenantId: req.auth!.tenantId!, dedupKey: { startsWith: 'birthday:' } }, orderBy: { createdAt: 'desc' }, take: limit, select: { id: true, toPhone: true, status: true, error: true, createdAt: true, sentAt: true } });
    return res.json({ items: messages.map(item => ({ ...item, toPhone: maskPhone(item.toPhone) })), total: messages.length });
  } catch (error) { return next(error); }
});

// ---- Outbox control: NÃO ENVIADAS, ENVIAR FILA, per-recipient status and overview ----
const payloadObject = (payload: unknown): Record<string, unknown> => payload && typeof payload === 'object' ? payload as Record<string, unknown> : {};
const outboxSessionState = async (tenantId: string) => {
  const [session, manager, provider] = await Promise.all([
    prisma.whatsappSession.findUnique({ where: { tenantId }, select: { status: true, lastError: true, phone: true, heartbeatAt: true } }),
    Promise.resolve(getActiveWhatsappManager()),
    Promise.resolve(whatsappProviderFromEnv()),
  ]);
  const liveInProcess = Boolean(manager?.canSend(tenantId));
  const dbConnected = session?.status === 'CONNECTED';
  const cloud = Boolean(provider);
  const connected = liveInProcess || dbConnected || cloud;
  const channel: 'qr' | 'cloud' | 'none' = liveInProcess || (dbConnected && !cloud) ? 'qr' : cloud ? 'cloud' : 'none';
  return {
    connected,
    channel,
    status: session?.status ?? 'DISCONNECTED',
    phone: session?.phone ?? null,
    lastError: session?.lastError ?? null,
    heartbeatAt: session?.heartbeatAt?.toISOString() ?? null,
    message: connected ? 'WhatsApp conectado.' : describeDeliveryError('DISCONNECTED').message,
  };
};
const outboxDisplayStatus = (message: { status: string; deliveredAt?: Date | null; attempts?: number; nextAttemptAt?: Date | null; error?: string | null; errorCode?: string | null }) => {
  if (message.status === 'SENT') return message.deliveredAt ? { status: 'ENTREGUE', statusLabel: 'Entregue' } : { status: 'ENVIADO', statusLabel: 'Enviado' };
  if (message.status === 'FAILED') {
    const info = describeDeliveryError(message.errorCode ?? message.error);
    if (info.code === 'EXPIRED') return { status: 'EXPIRADO', statusLabel: 'Expirado' };
    return info.recoverable ? { status: 'NAO_ENVIADA', statusLabel: 'Não enviada' } : { status: 'FALHA_DEFINITIVA', statusLabel: 'Falha definitiva' };
  }
  if ((message.attempts ?? 0) > 0 || message.nextAttemptAt || message.error) return { status: 'ENVIANDO', statusLabel: 'Enviando' };
  return { status: 'PENDENTE', statusLabel: 'Pendente de envio' };
};
const campaignIdOf = (dedupKey: string | null | undefined, payload: unknown): string | null => {
  const match = dedupKey?.match(/^campaign:([^:]+):/);
  if (match) return match[1];
  const p = payloadObject(payload);
  return typeof p.campaignId === 'string' ? p.campaignId : null;
};
const campaignNamesFor = async (tenantId: string, rows: { dedupKey: string | null; payload: unknown }[]) => {
  const ids = new Set<string>();
  for (const row of rows) { const id = campaignIdOf(row.dedupKey, row.payload); if (id) ids.add(id); }
  if (ids.size === 0) return new Map<string, string>();
  const campaigns = await prisma.marketingCampaign.findMany({ where: { tenantId, id: { in: [...ids] } }, select: { id: true, name: true } });
  return new Map(campaigns.map(item => [item.id, item.name]));
};
const originOf = (dedupKey: string | null | undefined, payload: unknown, names: Map<string, string>) => {
  const p = payloadObject(payload);
  const campaignId = campaignIdOf(dedupKey, payload);
  if (campaignId && (dedupKey?.startsWith('campaign:') || p.campaignId)) return { type: 'campaign', id: campaignId, name: names.get(campaignId) ?? 'Campanha' };
  if (dedupKey?.startsWith('birthday:')) return { type: 'birthday', id: null, name: 'Aniversariantes' };
  if (dedupKey?.startsWith('rsched:')) return { type: 'report', id: null, name: 'Relatórios automáticos' };
  if (dedupKey?.startsWith('courier:')) return { type: 'courier', id: null, name: 'Entrega (entregador)' };
  if (typeof p.chatMessageId === 'string') return { type: 'individual', id: null, name: 'Mensagem individual' };
  return { type: 'other', id: null, name: 'Comunicação 360°' };
};
const recipientNamesFor = async (tenantId: string, rows: { toPhone: string; payload: unknown }[]) => {
  const names = new Map<string, string>();
  const missing: string[] = [];
  for (const row of rows) {
    const p = payloadObject(row.payload);
    if (typeof p.recipientName === 'string' && p.recipientName.trim()) names.set(row.toPhone, p.recipientName.trim());
    else missing.push(row.toPhone);
  }
  const digits = [...new Set(missing.map(phone => digitsOf(phone).slice(-8)).filter(item => item.length === 8))];
  if (digits.length > 0) {
    const customers = await prisma.customer.findMany({ where: { tenantId, OR: digits.map(item => ({ phone: { endsWith: item } })) }, select: { phone: true, name: true } });
    const byDigits = new Map<string, string>();
    for (const customer of customers) { const key = digitsOf(customer.phone).slice(-8); if (key && customer.name && !byDigits.has(key)) byDigits.set(key, customer.name); }
    for (const phone of missing) { const found = byDigits.get(digitsOf(phone).slice(-8)); if (found) names.set(phone, found); }
  }
  return names;
};

waRoutes.get('/outbox/overview', async (req, res, next) => {
  try { if (denyCampaigns(res, req.auth)) return;
    const tenantId = req.auth!.tenantId!;
    const [byStatus, failedRows, delivered, recovered, pendingQueued, failedCampaignRows, session] = await Promise.all([
      prisma.whatsappMessage.groupBy({ by: ['status'], where: { tenantId }, _count: { _all: true } }),
      prisma.whatsappMessage.groupBy({ by: ['errorCode', 'error'], where: { tenantId, status: 'FAILED' }, _count: { _all: true } }),
      prisma.whatsappMessage.count({ where: { tenantId, status: 'SENT', deliveredAt: { not: null } } }),
      prisma.whatsappMessage.count({ where: { tenantId, status: 'SENT', recoveredAt: { not: null } } }),
      prisma.whatsappMessage.count({ where: { tenantId, status: 'QUEUED', attempts: 0, nextAttemptAt: null, error: null } }),
      prisma.whatsappMessage.findMany({ where: { tenantId, status: 'FAILED', dedupKey: { startsWith: 'campaign:' } }, select: { dedupKey: true }, take: 2000 }),
      outboxSessionState(tenantId),
    ]);
    const countOf = (status: string) => byStatus.find(row => row.status === status)?._count._all ?? 0;
    let unsent = 0; let permanentFailed = 0; let expired = 0;
    for (const row of failedRows) {
      const info = describeDeliveryError(row.errorCode ?? row.error);
      const count = row._count._all;
      if (info.code === 'EXPIRED') expired += count;
      if (info.recoverable) unsent += count; else permanentFailed += count;
    }
    const queued = countOf('QUEUED');
    const campaignIds = new Set<string>();
    for (const row of failedCampaignRows) { const match = row.dedupKey?.match(/^campaign:([^:]+):/); if (match) campaignIds.add(match[1]); }
    return res.json({
      totals: {
        total: byStatus.reduce((sum, row) => sum + row._count._all, 0),
        sent: countOf('SENT'),
        delivered,
        pending: pendingQueued,
        processing: Math.max(0, queued - pendingQueued),
        queued,
        unsent,
        failed: countOf('FAILED'),
        permanentFailed,
        expired,
        recovered,
      },
      campaignsWithUnsent: campaignIds.size,
      session,
    });
  } catch (error) { return next(error); }
});

waRoutes.get('/outbox/messages', async (req, res, next) => {
  try { if (denyCampaigns(res, req.auth)) return;
    const tenantId = req.auth!.tenantId!;
    const parsed = z.object({
      status: z.enum(['unsent', 'failed', 'processing', 'sent', 'expired', 'delivered', 'all']).default('unsent'),
      campaignId: z.string().uuid().optional(),
      search: z.string().trim().max(120).optional(),
      limit: z.coerce.number().int().min(1).max(200).default(50),
      offset: z.coerce.number().int().min(0).default(0),
    }).safeParse(req.query);
    if (!parsed.success) return res.status(400).json({ message: 'Validation failed', errors: parsed.error.flatten() });
    const { status, campaignId, search, limit, offset } = parsed.data;
    const where: Prisma.WhatsappMessageWhereInput = { tenantId };
    if (status === 'unsent' || status === 'failed') where.status = 'FAILED';
    else if (status === 'processing') where.status = 'QUEUED';
    else if (status === 'sent') where.status = 'SENT';
    else if (status === 'delivered') { where.status = 'SENT'; where.deliveredAt = { not: null }; }
    else if (status === 'expired') { where.status = 'FAILED'; where.AND = [{ OR: [{ error: 'EXPIRED' }, { errorCode: 'EXPIRED' }] }]; }
    if (campaignId) where.dedupKey = { startsWith: `campaign:${campaignId}:` };
    const digits = search ? digitsOf(search) : '';
    if (search) {
      const searchFilter: Prisma.WhatsappMessageWhereInput = { OR: [{ toPhone: { contains: digits || search } }, { error: { contains: search, mode: 'insensitive' } }] };
      const existing = Array.isArray(where.AND) ? where.AND : where.AND ? [where.AND] : [];
      where.AND = [...existing, searchFilter];
    }
    const [rows, total] = await Promise.all([
      prisma.whatsappMessage.findMany({ where, orderBy: [{ lastAttemptAt: 'desc' }, { createdAt: 'desc' }], skip: offset, take: limit }),
      prisma.whatsappMessage.count({ where }),
    ]);
    const [campaignNames, recipientNames] = await Promise.all([campaignNamesFor(tenantId, rows), recipientNamesFor(tenantId, rows)]);
    const items = rows.map(message => {
      const p = payloadObject(message.payload);
      const info = describeDeliveryError(message.errorCode ?? message.error);
      const display = outboxDisplayStatus(message);
      return {
        id: message.id,
        recipientName: recipientNames.get(message.toPhone) ?? (typeof p.recipientName === 'string' ? p.recipientName : null),
        toPhone: message.toPhone,
        origin: originOf(message.dedupKey, message.payload, campaignNames),
        campaignName: originOf(message.dedupKey, message.payload, campaignNames).name,
        content: typeof p.text === 'string' ? p.text : message.template,
        attemptedAt: (message.lastAttemptAt ?? message.createdAt).toISOString(),
        createdAt: message.createdAt.toISOString(),
        sentAt: message.sentAt?.toISOString() ?? null,
        deliveredAt: message.deliveredAt?.toISOString() ?? null,
        recoveredAt: message.recoveredAt?.toISOString() ?? null,
        attempts: message.attempts,
        lastError: message.error ?? null,
        status: display.status,
        statusLabel: display.statusLabel,
        error: message.status === 'FAILED' || message.error ? { code: info.code, message: info.message, guidance: info.guidance, recoverable: info.recoverable, technical: message.error ?? null } : null,
        canRetry: isRecoverableMessage(message),
      };
    });
    return res.json({ items, total, limit, offset });
  } catch (error) { return next(error); }
});

const requeueFailed = async (tenantId: string, ids: string[]) => {
  const queued = await requeueOutboxMessages(prisma, tenantId, ids);
  if (queued > 0) await requeueCampaignEvents(prisma, tenantId, ids).catch(() => undefined);
  return queued;
};

waRoutes.post('/outbox/retry', async (req, res, next) => {
  try { if (denyCampaigns(res, req.auth)) return;
    const tenantId = req.auth!.tenantId!;
    const input = z.object({ ids: z.array(z.string().uuid()).max(2000).optional(), campaignId: z.string().uuid().optional() }).safeParse(req.body ?? {});
    if (!input.success) return res.status(400).json({ message: 'Validation failed', errors: input.error.flatten() });
    const where: Prisma.WhatsappMessageWhereInput = { tenantId, status: 'FAILED' };
    if (input.data.ids?.length) where.id = { in: input.data.ids };
    if (input.data.campaignId) where.dedupKey = { startsWith: `campaign:${input.data.campaignId}:` };
    const failed = await prisma.whatsappMessage.findMany({ where, select: { id: true, errorCode: true, error: true, status: true } });
    const recoverable = failed.filter(message => isRecoverableMessage(message));
    const skipped = failed.length - recoverable.length;
    const session = await outboxSessionState(tenantId);
    if (recoverable.length === 0) {
      return res.json({ ok: true, recovered: 0, skipped, delivery: { sent: 0, failed: 0, pending: 0, channel: session.channel }, remaining: 0, session, message: 'Nenhuma mensagem recuperável para reenviar.' });
    }
    if (!session.connected) {
      return res.json({ ok: false, disconnected: true, recovered: 0, recoverable: recoverable.length, skipped, delivery: { sent: 0, failed: 0, pending: recoverable.length, channel: session.channel }, remaining: recoverable.length, session, message: session.message });
    }
    const queued = await requeueFailed(tenantId, recoverable.map(message => message.id));
    const delivery = await deliverNow(tenantId);
    const remaining = await prisma.whatsappMessage.count({ where: { tenantId, status: 'FAILED' } });
    return res.json({
      ok: true, recovered: queued, queued, skipped, delivery, remaining, session,
      message: delivery.sent > 0
        ? `${queued} mensagem(ns) recuperada(s); ${delivery.sent} enviada(s) agora. O restante continua sendo enviado automaticamente.`
        : `${queued} mensagem(ns) colocada(s) na fila de envio. O andamento aparece em tempo real.`,
    });
  } catch (error) { return next(error); }
});

waRoutes.post('/outbox/messages/:id/retry', async (req, res, next) => {
  try { if (denyCampaigns(res, req.auth)) return;
    const tenantId = req.auth!.tenantId!;
    const message = await prisma.whatsappMessage.findFirst({ where: { id: req.params.id, tenantId } });
    if (!message) return res.status(404).json({ message: 'Message not found' });
    if (message.status === 'SENT') return res.status(409).json({ message: 'Esta mensagem já foi enviada.', ok: false });
    if (message.status === 'QUEUED') return res.json({ ok: true, queued: true, message: 'A mensagem já está na fila de envio.' });
    const info = describeDeliveryError(message.errorCode ?? message.error);
    if (!info.recoverable) return res.status(409).json({ message: info.message, ok: false, code: info.code });
    const session = await outboxSessionState(tenantId);
    if (!session.connected) return res.json({ ok: false, disconnected: true, session, message: session.message });
    const queued = await requeueFailed(tenantId, [message.id]);
    const delivery = await deliverNow(tenantId);
    return res.json({ ok: true, queued, delivery, message: delivery.sent > 0 ? 'Mensagem reenviada.' : 'Mensagem colocada na fila de envio.' });
  } catch (error) { return next(error); }
});

export { waRoutes };
