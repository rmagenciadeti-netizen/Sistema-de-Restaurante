import { Router, type NextFunction, type Request, type Response } from 'express';
import { OrderStatus } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { FINANCE_ROLES } from '../lib/permissions';
import { loadSettings, type TenantSettingsData } from '../lib/settings';
import { requireAuth, requireTenant } from '../middleware/auth';
import { tenantScope } from '../lib/report-helpers';
import { localParts } from '../lib/scheduling';
import { currentAiProvider } from '../lib/ai-provider';
import { callModel, effectiveLimits } from '../lib/ai/gateway';
import { limitStatus } from '../lib/ai/usage';
import { addDays, goalProgress } from '../lib/intelligence';
import { loadInsights, localMidnight, n, round2, buildDiagnosis, type Insights } from '../lib/insights';
import { converse } from '../lib/assistant/engine';
import { assistantDeps } from './assistant';
import { pageSchema } from './guide';

export const intelligenceRoutes = Router();

// RM Inteligência answers about revenue, profit, expenses and cash, so it inherits exactly the Financial module's permission. The check runs
// in the API before any data is loaded or sent to a model; the user's role is re-read from the database on every request (middleware/auth).
const FINANCE_DENIED = 'Você não possui permissão para consultar informações do módulo Financeiro. Solicite autorização ao administrador responsável.';
async function requireIntelligenceAccess(req: Request, res: Response, next: NextFunction) {
  if (req.auth && FINANCE_ROLES.includes(req.auth.role)) return next();
  try {
    // Only the attempted route and role are stored, never the question text.
    await prisma.auditLog.create({ data: { tenantId: req.auth?.tenantId ?? null, actorUserId: req.auth?.userId ?? null, action: 'INTELLIGENCE_ACCESS_DENIED', entityType: 'Intelligence', metadata: { method: req.method, path: req.path, role: req.auth?.role ?? null } } });
  } catch { /* the denial must hold even if the audit write fails */ }
  return res.status(403).json({ message: FINANCE_DENIED, code: 'MODULE_FORBIDDEN', module: 'financial' });
}
intelligenceRoutes.use(requireAuth, requireTenant, requireIntelligenceAccess);


const publicAnalysis = (insights: Insights) => {
  const { dayTotals: _days, dayOrders: _orders, ...rest } = insights.analysis;
  return rest;
};

intelligenceRoutes.get('/summary', async (req, res, next) => {
  try {
    const scope = tenantScope(req);
    const settings = await loadSettings(prisma, scope.tenantId);
    const insights = await loadInsights(scope, settings);
    const goal = insights.config.monthlyGoal > 0 ? goalProgress(insights.analysis.monthToDate, insights.config.monthlyGoal, insights.now, insights.tz) : null;
    return res.json({
      generatedAt: insights.now, historyDays: 90, truncated: insights.truncated,
      sales: publicAnalysis(insights), trend: insights.trend, goal,
      forecast: insights.forecast, forecastNote: insights.forecast ? 'Valores previstos são estimativas baseadas no histórico; não são resultado efetivo.' : 'Histórico insuficiente: são necessários ao menos 14 dias com vendas para estimar.',
      month: insights.month, topProducts: insights.ranked.slice(0, 5), lessSold: insights.lessSold,
      topMargins: [...insights.margins].sort((a, b) => b.marginPercent - a.marginPercent).slice(0, 5),
      expenses: insights.expenses, wasteCost: insights.wasteCost, topEmployees: insights.topEmployees, alerts: insights.alerts, alertConfig: insights.config,
    });
  } catch (error) { return next(error); }
});

// RM Assistente (legacy entry point, kept for compatibility): the same conversation engine as POST /assistant/chat, answered in the original shape.
// Everything is classified first, so a greeting or a how-to question is never answered with a sales message.
intelligenceRoutes.post('/ask', async (req, res, next) => {
  try {
    const input = z.object({ question: z.string().trim().min(2).max(300), context: z.unknown().optional(), page: pageSchema }).safeParse(req.body);
    if (!input.success) return res.status(400).json({ message: 'Escreva uma pergunta de 2 a 300 caracteres' });
    const reply = await converse({ message: input.data.question, context: input.data.context, page: input.data.page }, await assistantDeps(req));
    const fineGrained = (reply.intent === 'ANALYTICS' || reply.intent === 'OPERATIONAL') && !reply.denied;
    return res.json({
      intent: reply.intent === 'UNKNOWN' ? 'UNKNOWN' : fineGrained ? reply.topic : reply.intent, answer: reply.reply, limitations: reply.notes, suggestions: reply.suggestions, context: reply.context,
      source: 'Dados registrados do próprio estabelecimento; nenhuma IA externa é usada.', generatedAt: reply.generatedAt,
    });
  } catch (error) { return next(error); }
});

// Stock intelligence: coverage, suggested purchases, waste and ABC curve, all derived from registered movements and sales.
intelligenceRoutes.get('/stock', async (req, res, next) => {
  try {
    const scope = tenantScope(req);
    const settings = await loadSettings(prisma, scope.tenantId);
    const tz = settings.hours.timezone;
    const now = new Date();
    const since30 = localMidnight(addDays(localParts(now, tz).day, -30), tz);
    const [ingredients, moves, sold, products, stockProducts, recipes] = await Promise.all([
      prisma.ingredient.findMany({ where: { ...scope, active: true }, select: { id: true, name: true, unitOfMeasure: true, currentStock: true, minimumStock: true, averageCost: true } }),
      prisma.stockMovement.findMany({ where: { ...scope, createdAt: { gte: since30 }, type: { in: ['ORDER_CONSUMPTION', 'ORDER_REVERSAL', 'WASTE'] } }, select: { ingredientId: true, type: true, quantity: true, unitCost: true } }),
      prisma.orderItem.groupBy({ by: ['productId'], where: { order: { ...scope, status: OrderStatus.COMPLETED, createdAt: { gte: since30 } } }, _sum: { quantity: true, total: true } }),
      prisma.product.findMany({ where: { ...scope, active: true, isCombo: false }, select: { id: true, name: true } }),
      prisma.product.findMany({ where: { ...scope, active: true, stockControlled: true, stockMin: { not: null } }, select: { name: true, stockQuantity: true, stockMin: true } }),
      prisma.recipe.findMany({ where: { tenantId: scope.tenantId }, select: { productId: true } }),
    ]);
    const consumed = new Map<string, number>(); const wasted = new Map<string, { quantity: number; cost: number }>();
    for (const move of moves) {
      const quantity = n(move.quantity);
      if (move.type === 'WASTE') {
        const ingredient = ingredients.find(item => item.id === move.ingredientId);
        const row = wasted.get(move.ingredientId) ?? { quantity: 0, cost: 0 };
        row.quantity += Math.abs(quantity); row.cost += Math.abs(quantity) * (n(move.unitCost) || n(ingredient?.averageCost)); wasted.set(move.ingredientId, row);
      } else consumed.set(move.ingredientId, (consumed.get(move.ingredientId) ?? 0) - quantity);
    }
    const items = ingredients.map(item => {
      const used = Math.max(0, consumed.get(item.id) ?? 0); const daily = used / 30; const current = n(item.currentStock); const minimum = item.minimumStock === null ? null : n(item.minimumStock);
      const coverageDays = daily > 0 ? round2(current / daily) : null;
      const critical = minimum !== null && current <= minimum;
      const target = Math.max(minimum !== null ? minimum * 2 : 0, daily * 14);
      const suggested = (critical || (coverageDays !== null && coverageDays <= 7)) && target > current ? round2(target - current) : 0;
      return { id: item.id, name: item.name, unit: item.unitOfMeasure, current, minimum, consumed30: round2(used), coverageDays, critical, suggestedPurchase: suggested, estimatedCost: round2(suggested * n(item.averageCost)) };
    }).sort((a, b) => Number(b.critical) - Number(a.critical) || (a.coverageDays ?? 1e9) - (b.coverageDays ?? 1e9));
    const waste = [...wasted.entries()].map(([id, value]) => ({ name: ingredients.find(item => item.id === id)?.name ?? 'Insumo removido', unit: ingredients.find(item => item.id === id)?.unitOfMeasure ?? '', quantity: round2(value.quantity), cost: round2(value.cost) })).sort((a, b) => b.cost - a.cost);
    const ranked = sold.map(row => ({ name: products.find(product => product.id === row.productId)?.name ?? 'Produto removido', quantity: n(row._sum.quantity), revenue: round2(n(row._sum.total)) })).sort((a, b) => b.revenue - a.revenue);
    const total = ranked.reduce((sum, row) => sum + row.revenue, 0); let before = 0;
    const abc = ranked.map(row => {
      const share = total > 0 ? (row.revenue / total) * 100 : 0;
      const curve: 'A' | 'B' | 'C' = before < 80 ? 'A' : before < 95 ? 'B' : 'C';
      before += share;
      return { ...row, share: round2(share), curve };
    });
    const withRecipe = new Set(recipes.map(recipe => recipe.productId));
    return res.json({
      generatedAt: now, windowDays: 30, items, waste, wasteCost: round2(waste.reduce((sum, row) => sum + row.cost, 0)), abc,
      products: { lowStock: stockProducts.filter(product => n(product.stockQuantity) <= n(product.stockMin)).map(product => ({ name: product.name, current: n(product.stockQuantity), minimum: n(product.stockMin) })), withoutRecipe: products.filter(product => !withRecipe.has(product.id)).length, total: products.length },
      purchaseTotal: round2(items.reduce((sum, row) => sum + row.estimatedCost, 0)),
      note: 'Cobertura e sugestões usam o consumo real dos últimos 30 dias; insumos sem consumo registrado não têm cobertura estimada.',
    });
  } catch (error) { return next(error); }
});

// Business intelligence: rule-based executive diagnosis from real data; optional generative narrative through the shared AI gateway (consent, limits, metering).
const BUSINESS_SYSTEM = 'Você é o RM Inteligência, analista de negócios de restaurantes. Responda em português do Brasil, em até 8 linhas, usando SOMENTE os números fornecidos. Não invente valores. Diferencie resultado efetivo de estimativa e termine com 3 ações práticas.';
const aiRemaining = async (scope: ReturnType<typeof tenantScope>, userId: string, settings: TenantSettingsData) => { const status = await limitStatus(scope.tenantId, userId, 'assistant', effectiveLimits(settings), scope.unitId ?? null); return Math.max(0, Math.min(status.tenant.limit - status.tenant.used, status.user.limit - status.user.used, status.module.limit - status.module.used)); };

intelligenceRoutes.post('/business', async (req, res, next) => {
  try {
    const input = z.object({ useAi: z.boolean().default(false) }).safeParse(req.body ?? {});
    if (!input.success) return res.status(400).json({ message: 'Invalid request' });
    const scope = tenantScope(req);
    const settings = await loadSettings(prisma, scope.tenantId);
    const insights = await loadInsights(scope, settings);
    const { analysis, month, trend, forecast, expenses, wasteCost, lowStock, ranked, lessSold } = insights;
    const diagnosis = buildDiagnosis(insights);

    const provider = currentAiProvider();
    let ai: { text: string; provider: string; usage: { model: string | null; inputTokens: number | null; outputTokens: number | null; estimated: boolean } | null } | null = null; let aiNote: string | null = null;
    if (input.data.useAi) {
        const facts = { hoje: analysis.today, mesAteHoje: analysis.monthToDate, mesAnteriorMesmoPeriodo: analysis.previousMonthSamePeriod, ticketMedioMes: analysis.avgTicketMonth, resultadoMes: month, ultimos7Dias: trend, previsaoMes: forecast?.monthProjection ?? null, despesas: expenses, desperdicio30d: wasteCost, estoqueCritico: lowStock.slice(0, 8), maisVendidos: ranked.slice(0, 5), menosVendidos: lessSold, canais: analysis.byChannel, diagnostico: diagnosis.map(item => `${item.title}: ${item.detail}`) };
      const result = await callModel({ ctx: { tenantId: scope.tenantId, unitId: scope.unitId ?? null, userId: req.auth!.userId }, settings, module: 'assistant', operation: 'business', system: BUSINESS_SYSTEM, question: JSON.stringify(facts), maxChars: 12_000, maxTokens: 500 });
      if (!result.ok) aiNote = result.reason;
      else if (result.text) ai = { text: result.text, provider: provider?.name ?? 'ia', usage: result.usage };
      else aiNote = 'A IA não retornou resposta; use o diagnóstico acima.';
    }
    return res.json({ generatedAt: insights.now, diagnosis, ai, aiNote, aiAvailable: Boolean(provider) && settings.ai.externalConsent && settings.ai.externalEnabled, aiRemainingToday: await aiRemaining(scope, req.auth!.userId, settings), source: 'Dados reais do estabelecimento. A narrativa de IA, quando ativa, recebe apenas números agregados.' });
  } catch (error) { return next(error); }
});
