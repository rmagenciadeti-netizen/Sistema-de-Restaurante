import { z } from 'zod';
import { expireIfIdle, isBirthdayMonth, LoyaltyError, redeemPoints, redeemValue } from '../../loyalty';
import { classifyCustomer, type Segment } from '../../crm';
import { serializable } from '../../serializable';
import { last8 } from '../../whatsapp-auto';
import { samePhone } from '../../whatsapp-text';
import { touch } from '../memory';
import { defineTool, type ToolContext, type ToolDef } from '../types';
import { consumePending, requireConfirmation } from './confirm';
import { fail, money, needPhone, ok, verifiedPhone } from './common';

// Same segments the CRM page shows (lib/crm); the customer-facing label is neutral, never a promise of benefit.
export const SEGMENT_LABELS: Record<Segment, string> = {
  VIP: 'Cliente VIP', RECURRING: 'Cliente recorrente', NEW: 'Cliente novo', AT_RISK: 'Não compra há um tempo', INACTIVE: 'Sem compras concluídas ainda',
};

// The customer of this very conversation. The WhatsApp number is the identity: like loadMyOrders, the match is the phone of this conversation (a number
// shared between two contacts never sees another customer's balance).
async function myCustomer(ctx: ToolContext) {
  const phone = verifiedPhone(ctx);
  if (!phone) return null;
  const rows = await ctx.db.customer.findMany({ where: { tenantId: ctx.tenantId, phone: { endsWith: last8(phone) } }, select: { id: true, name: true, phone: true, loyaltyPoints: true, birthDate: true } });
  return rows.find(row => samePhone(row.phone, phone)) ?? null;
}

// Fresh balance with the same idle-expiry maintenance the store applies before showing it (a stale balance is never quoted).
async function freshBalance(ctx: ToolContext, customerId: string) {
  return serializable(ctx.db, async tx => {
    await expireIfIdle(tx, ctx.tenantId, customerId, ctx.env.settings.loyalty, ctx.now);
    const row = await tx.customer.findUnique({ where: { id: customerId }, select: { loyaltyPoints: true } });
    return row?.loyaltyPoints ?? 0;
  });
}

export const getLoyaltySummary = defineTool({
  name: 'get_loyalty_summary', kind: 'READ', capability: 'loyalty',
  schema: z.object({}),
  description: 'Saldo real de pontos/cashback do cliente desta conversa, quanto vale em reais, mínimo de resgate, validade e se o aniversário dele é neste mês. É a única fonte do saldo; nunca invente ou estime pontos.',
  async run(ctx) {
    const config = ctx.env.settings.loyalty;
    if (!config.enabled) return fail('LOYALTY_DISABLED', 'O programa de fidelidade (cashback) está desativado neste restaurante; não prometa pontos nem cashback.');
    if (!verifiedPhone(ctx)) return needPhone();
    const customer = await myCustomer(ctx);
    if (!customer) return fail('CUSTOMER_NOT_FOUND', 'Este número ainda não tem cadastro de cliente. O cliente começa a acumular pontos com o primeiro pedido concluído.');
    const balance = await freshBalance(ctx, customer.id);
    const value = redeemValue(balance, config);
    // Real VIP recognition: the SAME deterministic rule the CRM page shows (completed orders vs the tenant's average spend), computed from data —
    // never from the customer claiming to be VIP. One grouped query yields both this customer's stats and the tenant average over active customers.
    const sums = await ctx.db.order.groupBy({ by: ['customerId'], where: { tenantId: ctx.tenantId, status: 'COMPLETED', customer: { active: true } }, _count: true, _sum: { total: true }, _min: { createdAt: true }, _max: { createdAt: true } });
    const mine = sums.find(row => row.customerId === customer.id);
    const stats = mine
      ? { id: customer.id, orders: mine._count, spent: Number(mine._sum.total ?? 0), firstOrderAt: mine._min.createdAt, lastOrderAt: mine._max.createdAt }
      : { id: customer.id, orders: 0, spent: 0, firstOrderAt: null, lastOrderAt: null };
    const average = sums.length ? sums.reduce((acc, row) => acc + Number(row._sum.total ?? 0), 0) / sums.length : 0;
    const segment = classifyCustomer(stats, average, ctx.now);
    return ok({
      balance, valueInMoney: Number(value.toFixed(2)), pointsPerReal: config.pointsPerReal,
      minRedeemPoints: config.minRedeemPoints, couponValidDays: config.couponValidDays, pointsExpireAfterDays: config.validityDays || null,
      birthdayThisMonth: isBirthdayMonth(customer.birthDate, ctx.now),
      segment, segmentLabel: SEGMENT_LABELS[segment], vip: segment === 'VIP',
    }, `Saldo: ${balance} ponto(s)${balance > 0 ? ` (~${money(value)})` : ''}; classificação real: ${SEGMENT_LABELS[segment]}`);
  },
});

const redeemSchema = z.object({
  points: z.number().int().positive().max(1_000_000).describe('quantidade de pontos que o cliente pediu para resgatar'),
  confirmation: z.string().trim().max(200).optional().describe('palavras exatas do cliente confirmando o resgate (só na segunda chamada, depois que ele viu o resumo)'),
});

export const redeemLoyaltyPoints = defineTool({
  name: 'redeem_loyalty_points', kind: 'WRITE', capability: 'loyalty', schema: redeemSchema,
  description: 'Converte pontos do cliente em um cupom real de valor fixo, uso único, válido pelo prazo do restaurante; com pedido em andamento, o cupom entra nele. Consulte get_loyalty_summary antes, resgate só o que o cliente pediu e exija confirmação (mesma regra do pedido): a primeira chamada só propõe.',
  async run(ctx, args) {
    const config = ctx.env.settings.loyalty;
    if (!config.enabled) return fail('LOYALTY_DISABLED', 'O programa de fidelidade (cashback) está desativado; não resgate.');
    if (!verifiedPhone(ctx)) return needPhone();
    const customer = await myCustomer(ctx);
    if (!customer) return fail('CUSTOMER_NOT_FOUND', 'Este número ainda não tem cadastro de cliente com saldo de pontos.');
    if (args.points < config.minRedeemPoints) return fail('BELOW_MINIMUM', `O resgate mínimo é de ${config.minRedeemPoints} pontos. Informe isso ao cliente.`);
    const value = redeemValue(args.points, config);
    if (value <= 0) return fail('NO_VALUE', 'Os pontos não têm valor de resgate configurado neste restaurante.');
    const balance = await freshBalance(ctx, customer.id);
    if (balance < args.points) return fail('INSUFFICIENT', `O saldo é de ${balance} ponto(s), menor que os ${args.points} pedidos. Informe o saldo real.`);
    const validUntil = new Date(ctx.now.getTime() + config.couponValidDays * 86_400_000);
    const summary = [
      `Resgatar ${args.points} pontos → cupom de ${money(value)}, uso único, válido até ${validUntil.toLocaleDateString('pt-BR')}.`,
      `Saldo atual: ${balance} ponto(s); após o resgate ficariam ${balance - args.points}.`,
      ctx.memory.order.items.length ? 'O cupom será aplicado no pedido em andamento.' : 'Não há pedido em andamento: o cupom fica guardado para o cliente usar na próxima compra (diga o código).',
    ].join('\n');
    const gate = requireConfirmation(ctx, { action: 'redeem_points', targetId: customer.id, snapshot: { customerId: customer.id, points: args.points, balance }, summary, confirmation: args.confirmation });
    if (!gate.proceed) return gate.output;
    if (ctx.dryRun) return ok({ status: 'REDEEMED', simulated: true, couponValue: Number(value.toFixed(2)) }, 'Resgate simulado (nada foi gravado)', { wrote: 'coupon' });
    try {
      const coupon = await serializable(ctx.db, tx => redeemPoints(tx, { tenantId: ctx.tenantId, customerId: customer.id, points: args.points, actorUserId: null }, config, ctx.now));
      const applied = ctx.memory.order.items.length > 0;
      if (applied) ctx.memory.order.couponCode = coupon.code;
      ctx.memory.order.updatedAt = touch(ctx.now);
      await ctx.saveMemory();
      consumePending(ctx, 'redeem_points', customer.id);
      return ok({ status: 'REDEEMED', coupon: { code: coupon.code, value: Number(coupon.value), validUntil: coupon.validUntil.toISOString() }, balance: coupon.balance, appliedToDraft: applied }, `Cupom ${coupon.code} de ${money(Number(coupon.value))} gerado${applied ? ' e aplicado ao pedido em andamento' : ''}`, { wrote: 'coupon' });
    } catch (error) {
      if (error instanceof LoyaltyError) return fail(error.code, error.message);
      throw error;
    }
  },
});

export const loyaltyTools: ToolDef[] = [getLoyaltySummary, redeemLoyaltyPoints];