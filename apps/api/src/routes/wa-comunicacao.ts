import { Router } from 'express';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { requireAuth, requireTenant } from '../middleware/auth';
import { moduleDenied, moduleDeniedAny } from '../lib/licensing';
import { MANAGEMENT_ROLES, requireRoles } from '../lib/permissions';
import { addDaysToDay, BIRTHDAY_DEFAULT_MESSAGE, BIRTHDAY_VARIABLES, buildReportText, CAMPAIGN_VARIABLES, campaignAudience, defaultBirthdayConfig, deliverReport, digitsOf, dispatchCampaign, renderBirthdayBody, renderCampaignBody, REPORT_KINDS, runBirthdaySends, type BirthdayConfig, type ReportKind } from '../lib/wa-comunicacao';
import { loadSettings, saveSettingsSection, SETTINGS_SECTIONS } from '../lib/settings';
import { localParts } from '../lib/scheduling';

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
  frequency: z.enum(['ONCE', 'DAILY', 'WEEKLY', 'MONTHLY']).default('ONCE'),
  endsAt: z.string().datetime({ offset: true }).nullish(),
  scheduledFor: z.string().datetime({ offset: true }).nullish(),
});
const invalidSpendRange = (min?: number | null, max?: number | null) => min !== null && min !== undefined && max !== null && max !== undefined && min > max;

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
    const created = await prisma.marketingCampaign.create({ data: {
      tenantId: req.auth!.tenantId!, unitId: input.data.unitId ?? null, name: input.data.name, body: input.data.body,
      status: input.data.scheduledFor ? 'SCHEDULED' : 'DRAFT', scheduledFor: input.data.scheduledFor ? new Date(input.data.scheduledFor) : null,
      onlyOptedIn: input.data.onlyOptedIn, audienceMinOrders: input.data.audienceMinOrders ?? null, audienceMaxOrders: input.data.audienceMaxOrders ?? null,
      audienceDaysSince: input.data.audienceDaysSince ?? null, audienceMinSpent: input.data.audienceMinSpent ?? null, audienceMaxSpent: input.data.audienceMaxSpent ?? null,
      audienceProductIds: input.data.audienceProductIds ?? [], frequency: input.data.frequency,
      endsAt: input.data.endsAt ? new Date(input.data.endsAt) : null,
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
    const status = typeof req.body?.status === 'string' && ['DRAFT', 'SCHEDULED', 'PAUSED', 'ENDED', 'CANCELLED'].includes(req.body.status) ? (req.body.status as 'DRAFT' | 'SCHEDULED' | 'PAUSED' | 'ENDED' | 'CANCELLED') : undefined;
    const nextScheduledFor = input.data.scheduledFor !== undefined ? input.data.scheduledFor : existing.scheduledFor?.toISOString() ?? null;
    if (status === 'SCHEDULED' && !nextScheduledFor) return res.status(400).json({ message: 'Campaign needs a scheduled date' });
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
      ...(input.data.frequency !== undefined ? { frequency: input.data.frequency } : {}),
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
    return res.json({ ok: true, ...result });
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
    const queued = await deliverReport(prisma, req.auth!.tenantId!, (req.auth!.unitId as string | null) ?? null, kind, `manual:${Date.now()}`);
    return res.json({ queued });
  } catch (error) { return next(error); }
});

// ---- RM Marketing Inteligente: audience preview, results, overview, calendar, templates ----
const audienceInput = campaignInput.pick({ unitId: true, onlyOptedIn: true, audienceMinOrders: true, audienceMaxOrders: true, audienceDaysSince: true, audienceMinSpent: true, audienceMaxSpent: true, audienceProductIds: true });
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
    const [customers, campaigns, queued, sentMonth] = await Promise.all([
      prisma.customer.count({ where: { tenantId, marketingConsent: true, phone: { not: '' } } }),
      prisma.marketingCampaign.groupBy({ by: ['status'], where: { tenantId }, _count: { _all: true } }),
      prisma.whatsappMessage.count({ where: { tenantId, dedupKey: { startsWith: 'campaign:' }, status: 'QUEUED' } }),
      prisma.whatsappMessage.count({ where: { tenantId, dedupKey: { startsWith: 'campaign:' }, status: 'SENT', ...(monthStart && nextMonth ? { sentAt: { gte: monthStart, lt: nextMonth } } : {}) } }),
    ]);
    const byStatus: Record<string, number> = {};
    for (const row of campaigns) byStatus[row.status] = row._count._all;
    return res.json({ customers, campaigns: byStatus, queuedMessages: queued, sentThisMonth: sentMonth });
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
    const input = z.object({ body: z.string().max(2000).default(''), kind: z.enum(['campaign', 'birthday']).default('campaign'), coupon: z.string().max(60).default(''), benefit: z.string().max(200).default('') }).safeParse(req.body ?? {});
    if (!input.success) return res.status(400).json({ message: 'Validation failed', errors: input.error.flatten() });
    const settings = await loadSettings(prisma, req.auth!.tenantId!);
    const vars = {
      nome: 'Maria Silva', estabelecimento: settings.company.tradeName || settings.company.legalName || 'RM Restaurant', telefone: '11999990000', cidade: 'São Paulo',
      cupom: input.data.coupon, beneficio: input.data.benefit, data: new Date().toLocaleDateString('pt-BR'),
    };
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
    return res.json(result);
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
    if (session?.status !== 'CONNECTED') return res.status(409).json({ message: 'WhatsApp session is not connected' });
    const text = renderBirthdayBody(config.message.trim() || BIRTHDAY_DEFAULT_MESSAGE, { nome: 'Cliente', estabelecimento: 'RM Restaurant', data: new Date().toLocaleDateString('pt-BR'), telefone: digits, cidade: '', cupom: config.couponCode, beneficio: config.benefit });
    await prisma.whatsappMessage.create({ data: { tenantId: req.auth!.tenantId!, toPhone: digits, template: 'birthday_test', dedupKey: `birthday:test:${req.auth!.tenantId!}:${Date.now()}`, payload: { body: text, test: true } } });
    return res.json({ ok: true, text });
  } catch (error) { return next(error); }
});

waRoutes.get('/birthdays/history', async (req, res, next) => {
  try { if (deny(res, req.auth, 'wa-birthdays')) return;
    const limit = Math.min(Number(req.query.limit) || 50, 200);
    const messages = await prisma.whatsappMessage.findMany({ where: { tenantId: req.auth!.tenantId!, dedupKey: { startsWith: 'birthday:' } }, orderBy: { createdAt: 'desc' }, take: limit, select: { id: true, toPhone: true, status: true, error: true, createdAt: true, sentAt: true } });
    return res.json({ items: messages.map(item => ({ ...item, toPhone: maskPhone(item.toPhone) })), total: messages.length });
  } catch (error) { return next(error); }
});

export { waRoutes };
