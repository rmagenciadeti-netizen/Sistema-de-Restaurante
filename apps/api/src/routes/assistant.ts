import { Router, type Request } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { requireAuth, requireTenant } from '../middleware/auth';
import { can } from '../lib/access/can';
import { loadSettings } from '../lib/settings';
import { loadInsights, localMidnight } from '../lib/insights';
import { tenantScope } from '../lib/report-helpers';
import { addDays, detectPeriods } from '../lib/intelligence';
import { localParts } from '../lib/scheduling';
import { enabledModulesOf } from '../lib/guide/access';
import { ask, licensed } from '../lib/ai/orchestrator';
import type { AiContext } from '../lib/ai/types';
import { converse, type ChatInput, type Deps, type SpecialistAnswer } from '../lib/assistant/engine';
import { pageSchema } from './guide';

// RM Assistente — one conversation endpoint for everything the assistant does: it chats, teaches the system, consults the restaurant's numbers and guides actions.
// The message is classified first (lib/assistant/classify.ts); only a question about the numbers reaches the database, and only after the permission (financial
// profile) and the license (RM Inteligência) were checked here, from the signed session. Nothing is ever written: the assistant guides, the user acts.
export const assistantRoutes = Router();
assistantRoutes.use(requireAuth, requireTenant);

const body = z.object({
  message: z.string().trim().min(1).max(500),
  page: pageSchema,
  topicId: z.string().max(60).optional(),
  // Memory of the conversation, kept by the browser and validated again by the engine (lib/assistant/context.ts).
  context: z.unknown().optional(),
});

// "hoje" / "esta semana" / "este mês" narrow the period of a specialist analysis; anything else uses the last 30 days.
function periodFor(question: string, now: Date, timeZone: string) {
  const today = localParts(now, timeZone).day;
  const asked = detectPeriods(question)[0];
  const since = asked === 'today' || asked === 'yesterday' ? addDays(today, asked === 'today' ? 0 : -1) : asked === 'week' ? addDays(today, -6) : asked === 'month' ? `${today.slice(0, 7)}-01` : addDays(today, -30);
  return { from: localMidnight(since, timeZone), to: now };
}

// The engine's view of the signed session: who asks, what that profile and license allow, and how to read the data. Only the restaurant's settings (its time zone) are read up
// front; everything else is lazy — a greeting reads no business data at all.
export async function assistantDeps(req: Request): Promise<Deps> {
  const { tenantId, userId, role, unitId } = req.auth!;
  const scope = tenantScope(req);
  const settings = await loadSettings(prisma, tenantId!);
  const now = new Date();
  const timezone = settings.hours.timezone;
  return {
    now, timezone, role, access: req.auth!.access,
    userName: async () => (await prisma.user.findFirst({ where: { id: userId, tenantId: tenantId! }, select: { name: true } }))?.name ?? null,
    modules: () => enabledModulesOf(tenantId!),
    dataAccess: async () => {
      if (!can(req, 'dashboard.financial:query')) return { ok: false, reason: 'ROLE' };
      return (await licensed(tenantId!, 'intelligence')) ? { ok: true } : { ok: false, reason: 'LICENSE' };
    },
    insights: () => loadInsights(scope, settings, now),
    specialist: async (question, domain): Promise<SpecialistAnswer> => {
      const ctx: AiContext = { tenantId: tenantId!, userId, role, boundUnitId: unitId, unitId, access: req.auth!.access! };
      const result = await ask(ctx, question, { useAi: false, period: periodFor(question, now, timezone), domain });
      const marks = { critical: '🔴', warning: '🟠', info: '🔵' } as const;
      const blocks = result.results.map(item => `${item.title}\n${item.highlights.map(line => `• ${line}`).join('\n')}`);
      const alerts = result.alerts.slice(0, 3).map(alert => `${marks[alert.severity as keyof typeof marks] ?? '🔵'} ${alert.message}`);
      return {
        text: ['Dei uma olhada nos seus dados — veja o que encontrei:', ...blocks, ...alerts].join('\n\n'),
        notes: result.results.flatMap(item => item.limitations).slice(0, 2),
        denied: result.results.length === 0 && result.denied.length > 0 ? result.denied.map(item => item.reason).join(' ') : null,
      };
    },
    // Only the route and the role are stored, never the question text (same rule as RM Inteligência).
    onRoleDenied: async () => {
      try { await prisma.auditLog.create({ data: { tenantId: tenantId ?? null, actorUserId: userId, action: 'INTELLIGENCE_ACCESS_DENIED', entityType: 'Intelligence', metadata: { method: req.method, path: req.path, role } } }); } catch { /* the refusal holds even if the audit write fails */ }
    },
  };
}

assistantRoutes.post('/chat', async (req, res, next) => {
  try {
    const input = body.safeParse(req.body);
    if (!input.success) return res.status(400).json({ message: 'Escreva uma mensagem de até 500 caracteres.' });
    return res.json(await converse(input.data as ChatInput, await assistantDeps(req)));
  } catch (error) { return next(error); }
});
