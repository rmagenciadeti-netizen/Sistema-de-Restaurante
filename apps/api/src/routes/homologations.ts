import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { requireAuth, requireMaster } from '../middleware/auth';
import { isFeatureLinked, MODULE_DEFAULTS } from '../lib/module-catalog';
import { MODULE_CATALOG } from '../lib/licensing';
import { HOMOLOGATION_ACTION_LABEL, JUSTIFIED_ACTIONS, nextStatus, transitionProblem, type HomologationAction, type HomologationStatus } from '../lib/homologation';

// Homologação de módulos e produtos (RM Painel Admin, MASTER_ADMIN). Real workflow: the request is stored, the
// master analyzes, decides with a justification and only a PUBLISHED module becomes sellable in the commercial
// catalog (SaaSModule ACTIVE). Every action appends an audit event (actor, date, note, from→to status).

export const homologationRoutes = Router();
homologationRoutes.use(requireAuth, requireMaster);

const MODULE_NAMES = new Map<string, string>(MODULE_CATALOG.map(item => [item.key, item.name]));

const requestInput = z.object({
  moduleKey: z.string().trim().min(2).max(60).regex(/^[a-z0-9-]+$/, 'Use letras minúsculas, números e hífens'),
  application: z.string().trim().min(2).max(60).default('RM Restaurant'),
  version: z.string().trim().max(40).nullish(),
  description: z.string().trim().min(10).max(2000),
  features: z.array(z.string().trim().min(1).max(200)).max(40).optional(),
  apis: z.array(z.string().trim().min(1).max(200)).max(60).optional(),
  permissions: z.array(z.string().trim().min(1).max(80)).max(80).optional(),
  tests: z.array(z.string().trim().min(1).max(200)).max(60).optional(),
  technicalStatus: z.string().trim().max(500).nullish(),
  documentation: z.string().trim().max(400).nullish(),
});

const noteInput = z.object({ note: z.string().trim().max(1000).optional(), justification: z.string().trim().max(1000).optional() });

type Actor = { id: string; label: string | undefined };

const event = (homologationId: string, type: string, actor: Actor, note: string | null | undefined, from: HomologationStatus, to: HomologationStatus) =>
  ({ homologationId, type, actorUserId: actor.id, actorLabel: actor.label ?? null, note: note ?? null, fromStatus: from, toStatus: to });

// GET /homologations — every flow with the commercial catalog state beside it.
homologationRoutes.get('/', async (_req, res, next) => {
  try {
    const [flows, modules] = await Promise.all([
      prisma.moduleHomologation.findMany({ orderBy: { updatedAt: 'desc' } }),
      prisma.saaSModule.findMany({ select: { key: true, name: true, status: true, blocked: true, category: true } }),
    ]);
    const byKey = new Map(modules.map(item => [item.key, item]));
    const items = flows.map(flow => {
      const catalog = byKey.get(flow.moduleKey);
      return {
        ...flow,
        moduleName: catalog?.name ?? MODULE_NAMES.get(flow.moduleKey) ?? flow.moduleKey,
        catalogStatus: catalog?.status ?? null,
        catalogBlocked: catalog?.blocked ?? null,
        featureLinked: isFeatureLinked(flow.moduleKey),
        sellable: flow.status === 'PUBLISHED' && Boolean(catalog) && !catalog?.blocked,
      };
    });
    return res.json({ items, total: items.length });
  } catch (error) { return next(error); }
});

// GET /homologations/:id — the dossier the master analyzes plus the full history.
homologationRoutes.get('/:id', async (req, res, next) => {
  try {
    const flow = await prisma.moduleHomologation.findUnique({ where: { id: req.params.id }, include: { events: { orderBy: { createdAt: 'desc' } } } });
    if (!flow) return res.status(404).json({ message: 'Homologação não encontrada' });
    const catalog = await prisma.saaSModule.findUnique({ where: { key: flow.moduleKey }, select: { key: true, name: true, status: true, blocked: true, category: true, monthlyPrice: true, annualPrice: true } });
    return res.json({ item: { ...flow, moduleName: catalog?.name ?? MODULE_NAMES.get(flow.moduleKey) ?? flow.moduleKey, featureLinked: isFeatureLinked(flow.moduleKey) }, catalog, events: flow.events });
  } catch (error) { return next(error); }
});

// POST /homologations — the real "SOLICITAR HOMOLOGAÇÃO": registers the request in the database and routes it to
// the master-admin area. No automatic approval, no fictional flow. One flow per module key.
homologationRoutes.post('/', async (req, res, next) => {
  try {
    const input = requestInput.safeParse(req.body);
    if (!input.success) return res.status(400).json({ message: 'Validation failed', errors: input.error.flatten() });
    const data = input.data;
    const existing = await prisma.moduleHomologation.findUnique({ where: { moduleKey: data.moduleKey }, select: { id: true, status: true } });
    if (existing) return res.status(409).json({ message: `Este módulo já possui um fluxo de homologação (${existing.status.replace(/_/g, ' ').toLowerCase()}). Use as ações do fluxo existente.` });
    const actor: Actor = { id: req.auth!.userId, label: req.auth!.name };
    const created = await prisma.moduleHomologation.create({
      data: {
        moduleKey: data.moduleKey, application: data.application, version: data.version ?? null, description: data.description,
        features: data.features ?? [], apis: data.apis ?? [], permissions: data.permissions ?? [], tests: data.tests ?? [],
        technicalStatus: data.technicalStatus ?? null, documentation: data.documentation ?? null,
        status: 'AWAITING_HOMOLOGATION', requestedById: actor.id,
        events: { create: { type: 'REQUESTED', actorUserId: actor.id, actorLabel: actor.label ?? null, note: 'Solicitação de homologação registrada.', fromStatus: 'IN_DEVELOPMENT', toStatus: 'AWAITING_HOMOLOGATION' } },
      },
    });
    return res.status(201).json(created);
  } catch (error) { return next(error); }
});

type Flow = { id: string; moduleKey: string; status: HomologationStatus; justification: string | null };

// Shared decision handler: validates the transition, applies the side effects (catalog publish/block) and appends
// the audit event inside the same transaction. Justification is mandatory for reject/request-changes/suspend.
async function decide(req: { params: { id: string }; body?: unknown; auth?: { userId: string; name?: string } }, res: import('express').Response, action: HomologationAction, sideEffect?: (moduleKey: string) => Promise<unknown>) {
  const parsed = noteInput.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ message: 'Validation failed', errors: parsed.error.flatten() });
  const { note, justification } = parsed.data;
  const written = justification ?? note;
  if (JUSTIFIED_ACTIONS.includes(action) && !written) return res.status(400).json({ message: `Informe a justificativa para "${HOMOLOGATION_ACTION_LABEL[action]}".` });
  const flow = await prisma.moduleHomologation.findUnique({ where: { id: req.params.id } }) as Flow | null;
  if (!flow) return res.status(404).json({ message: 'Homologação não encontrada' });
  const problem = transitionProblem(flow.status, action);
  if (problem) return res.status(409).json({ message: problem });
  const to = nextStatus(flow.status, action)!;
  const actor: Actor = { id: req.auth!.userId, label: req.auth!.name };
  const reviewed = action === 'approve' || action === 'reject' || action === 'request-changes' || action === 'reanalyze';
  const keepsJustification = action === 'reject' || action === 'request-changes' || action === 'suspend';
  const updated = await prisma.$transaction(async tx => {
    if (sideEffect) await sideEffect(flow.moduleKey);
    return tx.moduleHomologation.update({
      where: { id: flow.id },
      data: {
        status: to,
        justification: written ?? (keepsJustification ? flow.justification : undefined),
        reviewedById: reviewed ? actor.id : undefined,
        reviewedAt: reviewed ? new Date() : undefined,
        publishedAt: action === 'publish' ? new Date() : undefined,
        suspendedAt: action === 'suspend' ? new Date() : undefined,
        events: { create: event(flow.id, action.toUpperCase(), actor, written ?? null, flow.status, to) },
      },
    });
  });
  return res.json(updated);
}

// POST /homologations/:id/review — administrative analysis started.
homologationRoutes.post('/:id/review', (req, res, next) => { void decide(req, res, 'start-review').catch(next); });
// POST /homologations/:id/approve — validation passed; publishing is a separate, deliberate step.
homologationRoutes.post('/:id/approve', (req, res, next) => { void decide(req, res, 'approve').catch(next); });
// POST /homologations/:id/reject — refused; the justification is mandatory and audited.
homologationRoutes.post('/:id/reject', (req, res, next) => { void decide(req, res, 'reject').catch(next); });
// POST /homologations/:id/request-changes — back to "Aguardando homologação" with the corrections asked.
homologationRoutes.post('/:id/request-changes', (req, res, next) => { void decide(req, res, 'request-changes').catch(next); });
// POST /homologations/:id/reanalyze — reopen a decided flow (approved, rejected, published or suspended).
homologationRoutes.post('/:id/reanalyze', (req, res, next) => { void decide(req, res, 'reanalyze').catch(next); });
// POST /homologations/:id/publish — the module becomes sellable: SaaSModule row ACTIVE (created from the catalog
// defaults when missing). A key without a linked feature is refused before anything is written.
homologationRoutes.post('/:id/publish', async (req, res, next) => {
  try {
    const flow = await prisma.moduleHomologation.findUnique({ where: { id: req.params.id }, select: { moduleKey: true, status: true } });
    if (flow && !isFeatureLinked(flow.moduleKey)) return res.status(409).json({ message: `Módulo "${flow.moduleKey}" não possui funcionalidade vinculada (licensing.ts) — implemente-o antes de publicar.` });
    return await decide(req, res, 'publish', async moduleKey => {
      const defaults = (MODULE_DEFAULTS as Record<string, { description: string; category: string; icon: string }>)[moduleKey];
      await prisma.saaSModule.upsert({
        where: { key: moduleKey },
        create: { key: moduleKey, name: MODULE_NAMES.get(moduleKey) ?? moduleKey, ...(defaults ?? { description: '', category: 'Geral', icon: '🧩' }), status: 'ACTIVE' },
        update: { status: 'ACTIVE', blocked: false, ...(defaults ? { description: defaults.description, category: defaults.category } : {}) },
      });
    });
  } catch (error) { return next(error); }
});
// POST /homologations/:id/suspend — pulls the module out of sale globally (SaaSModule.blocked) without touching tenants.
homologationRoutes.post('/:id/suspend', (req, res, next) => {
  void decide(req, res, 'suspend', async moduleKey => { await prisma.saaSModule.updateMany({ where: { key: moduleKey }, data: { blocked: true } }); }).catch(next);
});
// POST /homologations/:id/reactivate — back on sale.
homologationRoutes.post('/:id/reactivate', (req, res, next) => {
  void decide(req, res, 'reactivate', async moduleKey => { await prisma.saaSModule.updateMany({ where: { key: moduleKey }, data: { blocked: false } }); }).catch(next);
});