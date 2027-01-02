import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { requireAuth, requireTenant } from '../middleware/auth';
import { requireRoles, MANAGEMENT_ROLES, PRODUCTION_ROLES } from '../lib/permissions';
import { qualityIndicators, type QualityInspectionPoint, type QualityOccurrencePoint } from '../lib/evolution';

// EVOLUTION 2027 — Qualidade Inteligente: checklists recorrentes, execuções com nota e ocorrências.
// Tudo por tenant, com auditoria de quem criou e concluiu; indicadores calculados sem inventar dados.

export const qualityRoutes = Router();
qualityRoutes.use(requireAuth, requireTenant);

const checklistSchema = z.object({
  title: z.string().trim().min(3).max(120),
  description: z.string().trim().max(2000).optional().nullable(),
  frequency: z.enum(['DAILY', 'WEEKLY', 'MONTHLY']).default('DAILY'),
  unitId: z.string().uuid().optional().nullable(),
  items: z.array(z.object({ label: z.string().trim().min(1).max(200), weight: z.number().min(0).max(100).default(1) })).min(1).max(50),
});

const listQuery = z.object({ unitId: z.string().uuid().optional(), active: z.enum(['true', 'false']).optional() });

qualityRoutes.get('/checklists', requireRoles(...PRODUCTION_ROLES), async (req, res, next) => {
  try {
    const query = listQuery.safeParse(req.query);
    if (!query.success) return res.status(400).json({ message: 'Invalid query' });
    const tenantId = req.auth!.tenantId!;
    const checklists = await prisma.qualityChecklist.findMany({
      where: { tenantId, ...(query.data.unitId ? { unitId: query.data.unitId } : {}), ...(query.data.active ? { active: query.data.active === 'true' } : {}) },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    return res.json({ items: checklists, total: checklists.length });
  } catch (error) { return next(error); }
});

qualityRoutes.post('/checklists', requireRoles(...MANAGEMENT_ROLES), async (req, res, next) => {
  try {
    const parsed = checklistSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: 'Validation failed', errors: parsed.error.flatten() });
    const tenantId = req.auth!.tenantId!;
    if (parsed.data.unitId) {
      const unit = await prisma.unit.findFirst({ where: { id: parsed.data.unitId, tenantId } });
      if (!unit) return res.status(404).json({ message: 'Unit not found' });
    }
    const checklist = await prisma.qualityChecklist.create({ data: {
      tenantId, unitId: parsed.data.unitId ?? null, title: parsed.data.title, description: parsed.data.description ?? null,
      frequency: parsed.data.frequency, itemsJson: parsed.data.items, createdById: req.auth!.userId,
    } });
    return res.status(201).json(checklist);
  } catch (error) { return next(error); }
});

qualityRoutes.put('/checklists/:id', requireRoles(...MANAGEMENT_ROLES), async (req, res, next) => {
  try {
    const parsed = checklistSchema.partial({ unitId: true }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: 'Validation failed', errors: parsed.error.flatten() });
    const tenantId = req.auth!.tenantId!;
    const existing = await prisma.qualityChecklist.findFirst({ where: { id: req.params.id, tenantId } });
    if (!existing) return res.status(404).json({ message: 'Checklist not found' });
    const checklist = await prisma.qualityChecklist.update({ where: { id: existing.id }, data: {
      title: parsed.data.title ?? existing.title,
      description: parsed.data.description === undefined ? existing.description : parsed.data.description,
      frequency: parsed.data.frequency ?? existing.frequency,
      itemsJson: parsed.data.items ?? existing.itemsJson,
      active: typeof req.body.active === 'boolean' ? req.body.active : existing.active,
    } });
    return res.json(checklist);
  } catch (error) { return next(error); }
});

qualityRoutes.post('/checklists/:id/runs', requireRoles(...MANAGEMENT_ROLES), async (req, res, next) => {
  try {
    const tenantId = req.auth!.tenantId!;
    const checklist = await prisma.qualityChecklist.findFirst({ where: { id: req.params.id, tenantId, active: true } });
    if (!checklist) return res.status(404).json({ message: 'Checklist not found' });
    const parsed = z.object({ scheduledFor: z.string().datetime().optional() }).safeParse(req.body ?? {});
    if (!parsed.success) return res.status(400).json({ message: 'Validation failed', errors: parsed.error.flatten() });
    const scheduledFor = parsed.data.scheduledFor ? new Date(parsed.data.scheduledFor) : nextDue(checklist.frequency, new Date());
    const run = await prisma.qualityRun.create({ data: { tenantId, checklistId: checklist.id, unitId: checklist.unitId, scheduledFor } });
    return res.status(201).json(run);
  } catch (error) { return next(error); }
});

const completeSchema = z.object({
  answers: z.array(z.object({ label: z.string(), ok: z.boolean(), note: z.string().max(500).optional() })).min(1).max(50),
  note: z.string().max(2000).optional(),
});

qualityRoutes.post('/runs/:id/complete', requireRoles(...PRODUCTION_ROLES), async (req, res, next) => {
  try {
    const parsed = completeSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: 'Validation failed', errors: parsed.error.flatten() });
    const tenantId = req.auth!.tenantId!;
    const run = await prisma.qualityRun.findFirst({ where: { id: req.params.id, tenantId } });
    if (!run) return res.status(404).json({ message: 'Run not found' });
    if (run.status === 'COMPLETED') return res.status(409).json({ message: 'Run already completed' });
    const checklist = await prisma.qualityChecklist.findFirstOrThrow({ where: { id: run.checklistId } });
    const items = checklist.itemsJson as { label: string; weight: number }[];
    const totalWeight = items.reduce((sum, item) => sum + (Number(item.weight) || 0), 0);
    const score = totalWeight > 0
      ? Math.round((parsed.data.answers.filter(answer => answer.ok).reduce((sum, answer) => {
        const item = items.find(candidate => candidate.label === answer.label);
        return sum + (item ? Number(item.weight) || 0 : 0);
      }, 0) / totalWeight) * 100)
      : null;
    const [updated] = await prisma.$transaction([
      prisma.qualityRun.update({ where: { id: run.id }, data: { status: 'COMPLETED', completedAt: new Date(), completedById: req.auth!.userId, score, answersJson: parsed.data.answers } }),
      ...parsed.data.answers.filter(answer => !answer.ok).map(answer => prisma.qualityOccurrence.create({ data: {
        tenantId, runId: run.id, unitId: run.unitId, title: `${checklist.title}: ${answer.label}`,
        severity: 'MEDIUM', status: 'OPEN', description: answer.note ?? null, createdById: req.auth!.userId,
      } })),
    ]);
    return res.json(updated);
  } catch (error) { return next(error); }
});

qualityRoutes.get('/runs', requireRoles(...PRODUCTION_ROLES), async (req, res, next) => {
  try {
    const query = z.object({ days: z.coerce.number().int().min(1).max(365).default(30) }).safeParse(req.query);
    if (!query.success) return res.status(400).json({ message: 'Invalid query' });
    const tenantId = req.auth!.tenantId!;
    const from = new Date(Date.now() - query.data.days * 86_400_000);
    const runs = await prisma.qualityRun.findMany({ where: { tenantId, scheduledFor: { gte: from } }, orderBy: { scheduledFor: 'desc' }, take: 500 });
    const occurrences = await prisma.qualityOccurrence.findMany({ where: { tenantId, createdAt: { gte: from } }, orderBy: { createdAt: 'desc' }, take: 500 });
    const indicators = qualityIndicators(
      runs.map(run => ({ status: run.status, score: run.score, completedAt: run.completedAt, scheduledFor: run.scheduledFor })),
      occurrences.map(occurrence => ({ severity: occurrence.severity, status: occurrence.status, recurrence: occurrence.recurrence, createdAt: occurrence.createdAt })),
    );
    return res.json({ days: query.data.days, indicators, runs, occurrences });
  } catch (error) { return next(error); }
});

const occurrenceSchema = z.object({
  title: z.string().trim().min(3).max(160),
  description: z.string().trim().max(2000).optional().nullable(),
  severity: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']).default('LOW'),
  unitId: z.string().uuid().optional().nullable(),
  recurrence: z.boolean().default(false),
});

qualityRoutes.post('/occurrences', requireRoles(...PRODUCTION_ROLES), async (req, res, next) => {
  try {
    const parsed = occurrenceSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: 'Validation failed', errors: parsed.error.flatten() });
    const occurrence = await prisma.qualityOccurrence.create({ data: {
      tenantId: req.auth!.tenantId!, unitId: parsed.data.unitId ?? null, title: parsed.data.title,
      description: parsed.data.description ?? null, severity: parsed.data.severity, recurrence: parsed.data.recurrence,
      createdById: req.auth!.userId,
    } });
    return res.status(201).json(occurrence);
  } catch (error) { return next(error); }
});

qualityRoutes.post('/occurrences/:id/resolve', requireRoles(...MANAGEMENT_ROLES), async (req, res, next) => {
  try {
    const tenantId = req.auth!.tenantId!;
    const occurrence = await prisma.qualityOccurrence.findFirst({ where: { id: req.params.id, tenantId } });
    if (!occurrence) return res.status(404).json({ message: 'Occurrence not found' });
    if (occurrence.status === 'RESOLVED' || occurrence.status === 'CLOSED') return res.status(409).json({ message: 'Occurrence already resolved' });
    const updated = await prisma.qualityOccurrence.update({ where: { id: occurrence.id }, data: { status: 'RESOLVED' } });
    return res.json(updated);
  } catch (error) { return next(error); }
});

const nextDue = (frequency: string, from: Date): Date => {
  const date = new Date(from);
  if (frequency === 'WEEKLY') date.setDate(date.getDate() + 7);
  else if (frequency === 'MONTHLY') date.setMonth(date.getMonth() + 1);
  else date.setDate(date.getDate() + 1);
  return date;
};
