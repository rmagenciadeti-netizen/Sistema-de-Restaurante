import { Router } from 'express';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { requireAuth, requireTenant } from '../middleware/auth';
import { moduleDenied, moduleDeniedAny } from '../lib/licensing';
import { MANAGEMENT_ROLES, requireRoles } from '../lib/permissions';
import { buildReportText, deliverReport, dispatchCampaign, REPORT_KINDS, runBirthdaySends, type ReportKind } from '../lib/wa-comunicacao';
import { loadSettings } from '../lib/settings';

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
  audienceDaysSince: z.number().int().min(0).max(365).nullish(),
  scheduledFor: z.string().datetime({ offset: true }).nullish(),
});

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
    const created = await prisma.marketingCampaign.create({ data: {
      tenantId: req.auth!.tenantId!, unitId: input.data.unitId ?? null, name: input.data.name, body: input.data.body,
      status: input.data.scheduledFor ? 'SCHEDULED' : 'DRAFT', scheduledFor: input.data.scheduledFor ? new Date(input.data.scheduledFor) : null,
      onlyOptedIn: input.data.onlyOptedIn, audienceMinOrders: input.data.audienceMinOrders ?? null, audienceDaysSince: input.data.audienceDaysSince ?? null,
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
    if (!(await unitInTenant(req.auth!.tenantId!, input.data.unitId))) return res.status(400).json({ message: 'Unknown unit for this establishment' });
    const status = typeof req.body?.status === 'string' && ['DRAFT', 'SCHEDULED', 'PAUSED', 'ENDED', 'CANCELLED'].includes(req.body.status) ? (req.body.status as 'DRAFT' | 'SCHEDULED' | 'PAUSED' | 'ENDED' | 'CANCELLED') : undefined;
    const updated = await prisma.marketingCampaign.update({ where: { id: existing.id }, data: {
      ...(input.data.name !== undefined ? { name: input.data.name } : {}),
      ...(input.data.body !== undefined ? { body: input.data.body } : {}),
      ...(input.data.unitId !== undefined ? { unitId: input.data.unitId } : {}),
      ...(input.data.onlyOptedIn !== undefined ? { onlyOptedIn: input.data.onlyOptedIn } : {}),
      ...(input.data.audienceMinOrders !== undefined ? { audienceMinOrders: input.data.audienceMinOrders } : {}),
      ...(input.data.audienceDaysSince !== undefined ? { audienceDaysSince: input.data.audienceDaysSince } : {}),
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
    const queued = await runBirthdaySends(prisma, req.auth!.tenantId!, settings.hours.timezone, new Date(), day);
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

export { waRoutes };
