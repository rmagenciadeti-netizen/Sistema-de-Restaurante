import { randomBytes } from 'node:crypto';
import { OrderChannel, Prisma } from '@prisma/client';
import { z } from 'zod';
import { channelWhere } from '../../product-stock';
import { hiddenCategoryIds } from '../../menu-visibility';
import { computeDiscount, couponProblem, OrderEngineError, priceOrderLines } from '../../order-engine';
import { mergeNotes, planIngredientChanges } from '../../personalization';
import { offeredInStore, paymentOptions } from '../../payment-methods';
import { effectiveUnitPrice, type ActivePromotion } from '../../promotions';
import { distinctiveWords, matchScore, normalizeText } from '../../whatsapp-text';
import { allows } from '../capabilities';
import { matchZones } from '../zones';
import { addAddress, touch, type DraftItem } from '../memory';
import { defineTool, type ToolContext, type ToolDef, type ToolOutput } from '../types';
import { clip, dateField, fail, money, num, ok, timeField, toInstant, tzOf, describeInstant } from './common';
import { catalogAliasesFor, rankCatalog } from '../catalog-search';
import { track } from '../telemetry';

export type MenuGroup = { id: string; name: string; min: number; max: number; pricingMode?: 'SUM' | 'HIGHEST' | 'AVERAGE'; options: { id: string; name: string; price: number }[] };
export type MenuProduct = {
  id: string; name: string; description: string | null; category: string; price: number; promo: number | null; byWeight: boolean; fractional: boolean; available: boolean; packaging: boolean; isCombo: boolean; groups: MenuGroup[]; allowIngredientRemoval: boolean; allowIngredientSubstitution: boolean; recipeIngredients: string[];
  modelKey?: string | null; stockControlled?: boolean; stockQuantity?: number | null; comboComponents?: { name: string; quantity: number }[];
};

// The menu the customer may order from: same visibility rules as the virtual store (active, not venue-only, not a component, category schedule, unit prices, live promotions)
// plus the product's own personalization switches and its recipe ingredients (so the agent can only offer removals/substitutions that really exist).
// Cached per turn (`ctx.cache`): several tool calls in the same customer message reuse the same real read instead of querying again.
export async function loadAgentMenu(ctx: ToolContext): Promise<MenuProduct[]> {
  // The permission is checked at the source: no tool, engine or fallback can read the catalog by another path when the owner switched it off.
  if (!allows(ctx.agent, 'searchProducts')) return [];
  const cached = ctx.cache?.get('agent-menu');
  if (Array.isArray(cached)) return cached as MenuProduct[];
  const describe = allows(ctx.agent, 'showDescriptions'); const composition = allows(ctx.agent, 'showIngredients'); const personalize = allows(ctx.agent, 'personalize');
  const unitScope = ctx.unitId ? { OR: [{ unitId: ctx.unitId }, { unitId: null }] } : {};
  const [products, hidden, promoRows, unitPrices] = await Promise.all([
    ctx.db.product.findMany({
      where: { tenantId: ctx.tenantId, active: true, ...channelWhere('WHATSAPP_AI'), ...unitScope },
      select: { id: true, name: true, description: true, price: true, soldByWeight: true, allowFractionalQuantity: true, stockControlled: true, stockQuantity: true, packagingEnabled: true, isCombo: true, allowIngredientRemoval: true, allowIngredientSubstitution: true, modelKey: true, category: { select: { id: true, name: true } }, modifierGroups: { select: { group: { select: { id: true, name: true, minSelect: true, maxSelect: true, pricingMode: true, active: true, options: { where: { active: true }, select: { id: true, name: true, price: true }, orderBy: { name: 'asc' } } } } } }, recipe: { select: { ingredients: { select: { ingredient: { select: { id: true, name: true } } } } } }, comboComponents: { select: { quantity: true, product: { select: { name: true } } } } },
      orderBy: { name: 'asc' },
    }),
    hiddenCategoryIds(ctx.db, ctx.tenantId, ctx.now),
    ctx.db.promotion.findMany({ where: { tenantId: ctx.tenantId, active: true, startsAt: { lte: ctx.now }, OR: [{ endsAt: null }, { endsAt: { gte: ctx.now } }] }, include: { products: { select: { productId: true } } } }),
    ctx.unitId ? ctx.db.productUnitPrice.findMany({ where: { tenantId: ctx.tenantId, unitId: ctx.unitId }, select: { productId: true, price: true } }) : Promise.resolve([]),
  ]);
  const promotions: ActivePromotion[] = promoRows.map(row => ({ type: row.type, value: row.value, startsAt: row.startsAt, endsAt: row.endsAt, active: row.active, productIds: row.products.map(link => link.productId) }));
  const override = new Map(unitPrices.map(row => [row.productId, row.price]));
  const out: MenuProduct[] = [];
  for (const product of products) {
    if (product.category && hidden.has(product.category.id)) continue;
    const base = override.get(product.id) ?? product.price;
    const price = effectiveUnitPrice(product.id, base, promotions, ctx.now);
    if (Number(base) <= 0 && !allows(ctx.agent, 'showUnpriced') && !product.modifierGroups.some(link => link.group.options.some(option => Number(option.price) > 0))) continue;
    out.push({
      id: product.id, name: product.name, description: describe ? product.description : null, category: product.category?.name ?? 'Outros', price: Number(base), promo: price.lt(base) ? Number(price) : null,
      byWeight: product.soldByWeight, fractional: product.allowFractionalQuantity, available: !(product.stockControlled && Number(product.stockQuantity) <= 0), packaging: product.packagingEnabled, isCombo: product.isCombo,
      groups: product.modifierGroups.map(link => link.group).filter(group => group.active && group.options.length > 0).map(group => ({ id: group.id, name: group.name, min: group.minSelect, max: group.maxSelect, pricingMode: group.pricingMode, options: group.options.map(option => ({ id: option.id, name: option.name, price: Number(option.price) })) })),
      allowIngredientRemoval: personalize && product.allowIngredientRemoval, allowIngredientSubstitution: personalize && product.allowIngredientSubstitution, recipeIngredients: composition || personalize ? (product.recipe?.ingredients ?? []).map(link => link.ingredient.name).filter(Boolean) : [],
      modelKey: product.modelKey ?? null, stockControlled: product.stockControlled, stockQuantity: product.stockControlled ? Number(product.stockQuantity) : null, comboComponents: (product.comboComponents ?? []).map(link => ({ name: link.product?.name ?? '', quantity: link.quantity })).filter(item => item.name),
    });
  }
  ctx.cache?.set('agent-menu', out);
  return out;
}

// The same MenuProduct turned into a searchable catalog entry (name, category, description, option groups/choices, recipe ingredients).
// No price registered anywhere (neither the product nor any of its options): it can be shown, never sold.
export const isUnpriced = (product: MenuProduct) => product.price <= 0 && !product.groups.some(group => group.options.some(option => option.price > 0));
export function catalogItemOf(product: MenuProduct) {
  return {
    id: product.id, name: product.name, category: product.category, description: product.description,
    optionNames: product.groups.flatMap(group => group.options.map(option => option.name)), groupNames: product.groups.map(group => group.name),
    ingredientNames: product.recipeIngredients, available: product.available,
  };
}

const view = (product: MenuProduct) => ({
  id: product.id, name: product.name, category: product.category, description: clip(product.description, 140), price: product.price, promoPrice: product.promo, unit: product.byWeight ? 'kg (preço por quilo; informe o peso)' : 'un', available: product.available, ...(product.stockControlled ? { stockQuantity: product.stockQuantity ?? 0 } : {}), ...(isUnpriced(product) ? { priceMissing: 'sem preço cadastrado: pode ser mostrado, mas não vendido' } : {}),
  ...(product.groups.length ? { options: product.groups.map(group => ({ group: group.name, required: group.min > 0, min: group.min, max: group.max, ...(group.pricingMode && group.pricingMode !== 'SUM' ? { pricingRule: group.pricingMode === 'HIGHEST' ? 'maior valor' : 'média dos escolhidos' } : {}), choices: group.options.slice(0, 20).map(option => ({ id: option.id, name: option.name, extraPrice: option.price })) })) } : {}),
  ...(product.allowIngredientRemoval && product.recipeIngredients.length ? { removableIngredients: product.recipeIngredients } : {}),
  ...(product.allowIngredientSubstitution && product.recipeIngredients.length ? { substitutableIngredients: product.recipeIngredients } : {}),
  ...(product.isCombo && product.comboComponents?.length ? { combo: product.comboComponents.map(item => `${item.quantity}x ${item.name}`) } : {}),
});

const allCategories = (menu: MenuProduct[]) => [...menu.reduce((map, product) => map.set(product.category, (map.get(product.category) ?? 0) + 1), new Map<string, number>())].map(([name, items]) => ({ name, items }));

export const searchMenu = defineTool({
  name: 'search_menu', kind: 'READ',
  schema: z.object({
    query: z.string().trim().max(160).optional().describe('o que o cliente quer, em linguagem natural: produto, sabor, tamanho, ingrediente, categoria ou tipo de comida (ex.: "pastel de carne", "algo com frango", "sobremesa", "refrigerante", "marmita", "combo")'),
    category: z.string().trim().max(80).optional().describe('nome da categoria, para listar o que há nela'),
    onlyPromotions: z.boolean().optional().describe('true para listar só itens em promoção'),
    limit: z.number().int().min(1).max(40).optional().describe('máximo de itens (padrão 12)'),
    offset: z.number().int().min(0).max(100_000).optional().describe('quantos itens pular, para continuar uma lista grande (ex.: 12 para ver a partir do 13º)'),
  }),
  description: 'Consulta o catálogo REAL do estabelecimento com busca inteligente: aceita linguagem natural, sinônimos, erros de digitação, singular/plural, sabor/tamanho cadastrado como opção, ingrediente e descrição — em qualquer segmento (pastelaria, hamburgueria, açaiteria, pizzaria, marmitaria, restaurante, conveniência...). Devolve os produtos reais (id, preço, promoção, disponibilidade, opções/adicionais) em ordem de relevância, as categorias e, quando o item encontrado está indisponível, alternativas disponíveis. Use ANTES de dizer que não tem algo. Todo preço e adicional que você disser ao cliente deve vir daqui.',
  async run(ctx, args) {
    const started = Date.now();
    const menu = await loadAgentMenu(ctx);
    const limit = args.limit ?? 12;
    let items = menu;
    if (args.category) { const wanted = normalizeText(args.category); items = items.filter(product => { const c = normalizeText(product.category); return c === wanted || c.includes(wanted) || wanted.includes(c); }); }
    if (args.onlyPromotions) items = items.filter(product => product.promo !== null);
    const aliases = ctx.agent.catalogAliases ?? [];
    const allNames = menu.flatMap(product => [product.name, product.category]);
    let ranked: ReturnType<typeof rankCatalog> | null = null;
    if (args.query && args.query.trim().length >= 2) {
      ranked = rankCatalog(items.map(product => ({ ...catalogItemOf(product), aliases: catalogAliasesFor(aliases, product, allNames) })), args.query);
      const byId = new Map(items.map(product => [product.id, product]));
      items = ranked.hits.map(hit => byId.get(hit.id)).filter((product): product is MenuProduct => Boolean(product));
    }
    const hitsById = new Map((ranked?.hits ?? []).map(hit => [hit.id, hit]));
    const unavailableMatches = items.filter(product => !product.available).slice(0, 5).map(product => ({ id: product.id, name: product.name, category: product.category }));
    let alternatives: { id: string; name: string; price: number; promoPrice: number | null }[] = [];
    const best = items[0];
    if (best && !best.available) {
      const sameCategory = menu.filter(product => product.available && product.category === best.category);
      const rankedAvailable = (ranked?.hits ?? []).map(hit => menu.find(product => product.id === hit.id)).filter((product): product is MenuProduct => Boolean(product && product.available));
      const seen = new Set<string>();
      alternatives = [...rankedAvailable, ...sameCategory].filter(product => !seen.has(product.id) && (seen.add(product.id), true)).slice(0, 5).map(product => ({ id: product.id, name: product.name, price: product.price, promoPrice: product.promo }));
    }
    const offset = args.offset ?? 0;
    const shown = items.slice(offset, offset + limit);
    const categories = allCategories(menu);
    const miss = Boolean(ranked && ranked.hits.length === 0 && menu.length > 0);
    track('catalog.search', { via: 'search_menu', tokens: ranked?.tokens.length ?? 0, hits: ranked ? ranked.hits.length : items.length, miss, ambiguous: ranked?.ambiguous.length ?? 0, topScore: ranked?.hits[0]?.score ?? null, unavailable: unavailableMatches.length, alternatives: alternatives.length, ms: Date.now() - started });
    if (miss) track('catalog.miss', { via: 'search_menu', tokens: ranked?.tokens.length ?? 0 });
    return ok({
      totalProducts: menu.length, matching: items.length, categories,
      ...(ranked?.categories.length ? { matchingCategories: ranked.categories.map(entry => entry.name) } : {}),
      items: shown.map(product => ({ ...view(product), ...(hitsById.get(product.id) ? { matchedBy: Object.keys(hitsById.get(product.id)!.fields) } : {}) })),
      ...(alternatives.length ? { alternatives } : {}),
      ...(unavailableMatches.length ? { unavailableMatches } : {}),
      ...(items.length > shown.length ? { note: `Mostrando ${shown.length} de ${items.length}; refine por categoria, sabor ou nome${offset + shown.length < items.length ? `, ou continue com offset ${offset + shown.length}` : ''}.` } : {}),
      ...(menu.length === 0 ? { note: 'Nenhum produto cadastrado no cardápio.' } : {}),
      ...(ranked && ranked.hits.length === 0 && menu.length > 0 ? { note: `Nenhum produto com esse termo. Categorias: ${categories.map(entry => entry.name).join(', ')}. Tente pelo sabor, ingrediente ou tipo de comida.` } : {}),
    }, ranked ? `${items.length} item(ns) encontrado(s)` : `${items.length} item(ns)`);
  },
});

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------
// Order draft: the cart being built in the conversation. Every change is validated and PRICED by the order engine, so the model never computes or guesses a price.
// ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------

const ENGINE_MESSAGES: Record<string, string> = {
  PRODUCTS_UNAVAILABLE: 'Um dos produtos não está disponível para pedido por aqui.', MODIFIER_UNAVAILABLE: 'Um dos adicionais/opções escolhidos não existe ou não está disponível para esse produto.',
  MODIFIER_SELECTION_INVALID: 'A escolha de adicionais/opções não atende ao mínimo ou máximo exigido pelo produto.', WEIGHT_REQUIRED: 'Produto vendido por peso: informe o peso em kg.', WEIGHT_NOT_ALLOWED: 'Este produto não é vendido por peso.',
  FRACTIONAL_QUANTITY_NOT_ALLOWED: 'Este produto não permite quantidade fracionada.', COMBO_UNAVAILABLE: 'Um item do combo não está disponível.', PACKAGING_NOT_ALLOWED: 'Este produto não permite embalagem.',
  STORE_CLOSED: 'O restaurante está fechado agora e não recebe pedidos neste momento.', FULFILLMENT_NOT_ALLOWED: 'Este tipo de atendimento (entrega/retirada) não está disponível.', ADDRESS_REQUIRED: 'Para entrega é preciso o endereço completo.',
  DELIVERY_ZONE_REQUIRED: 'É preciso informar o bairro/região para calcular a entrega.', PAYMENT_METHOD_UNAVAILABLE: 'Essa forma de pagamento não está disponível para pedidos.', BELOW_DELIVERY_MINIMUM: 'O pedido está abaixo do valor mínimo para entrega.',
  COUPON_UNAVAILABLE: 'Cupom inválido, vencido ou esgotado.', SCHEDULING_DISABLED: 'O restaurante não aceita pedidos agendados.', SCHEDULE_TOO_SOON: 'O horário agendado está muito próximo.', SCHEDULE_TOO_FAR: 'O horário agendado está além do limite de dias.',
  SCHEDULE_BLOCKED: 'O restaurante não aceita agendamentos nessa data.', SCHEDULE_OUTSIDE_SLOTS: 'Esse horário está fora das faixas de agendamento.', INVALID_PHONE: 'Telefone inválido.', AGE_CONFIRMATION_REQUIRED: 'Este restaurante exige confirmação de maioridade; um atendente precisa concluir o pedido.',
  CHANGE_BELOW_TOTAL: 'O valor informado para o troco é menor que o total do pedido.', DOCUMENT_REQUIRED: 'Essa forma de pagamento exige CPF ou CNPJ; escolha outra ou peça um atendente.',
  INSUFFICIENT_STOCK: 'Um dos itens acabou no estoque.', DELIVERY_ZONE_UNAVAILABLE: 'A região de entrega escolhida não está disponível.',
};
export const explainOrderError = (code: string) => ENGINE_MESSAGES[code] ?? `Não foi possível concluir (${code}).`;

const lineId = () => randomBytes(3).toString('hex');
const toEngineItems = (items: DraftItem[]) => items.map(item => ({ productId: item.productId, quantity: item.quantity, ...(item.weightKg ? { weightKg: item.weightKg } : {}), ...(item.notes ? { notes: item.notes } : {}), ...(item.optionIds.length ? { modifiers: item.optionIds.map(optionId => ({ optionId })) } : {}) }));

export type DraftQuote = {
  lines: { lineId: string; name: string; quantity: number; weightKg: number | null; options: string[]; unitPrice: number; total: number; notes?: string }[];
  subtotal: number; discount: number; coupon: { code: string; discount: number } | null; couponProblem: string | null; deliveryFee: number | null; total: number | null; goods: number;
  warnings: string[]; missing: string[]; zoneId: string | null; deliveryFeeOverride: boolean; unmappedDelivery: boolean; paymentMethodId: string | null; paymentMethodName: string | null;
};

export async function resolvePaymentMethod(ctx: ToolContext, wanted: string) {
  // The same methods the virtual store offers for this way of receiving: the system's payment methods (or the usual ones while the restaurant has not registered its own).
  const rows = offeredInStore(await paymentOptions(ctx.db, ctx.tenantId), ctx.memory.order.fulfillment ?? undefined);
  const n = normalizeText(wanted);
  const hint = /pix/.test(n) ? 'PIX' : /dinheiro|especie|cash/.test(n) ? 'CASH' : /credito|credit/.test(n) ? 'CREDIT_CARD' : /debito|debit/.test(n) ? 'DEBIT_CARD' : /vale|voucher|ticket|alimentacao|refeicao/.test(n) ? 'VOUCHER' : null;
  const found = !n ? undefined : rows.find(row => row.id === wanted) ?? rows.find(row => normalizeText(row.name) === n) ?? rows.find(row => normalizeText(row.name).includes(n) || n.includes(normalizeText(row.name))) ?? (hint ? rows.filter(row => row.equivalent === hint)[0] : undefined);
  return { rows, found };
}

// The same coupon rules the order engine enforces at checkout, asked before the customer confirms: the summary must carry the REAL discount (and an
// invalid coupon must be explained, never silently dropped or guessed). `code`/`problem` cover the invalid cases; `discount` is the real money off.
export type CouponProblem = 'NOT_FOUND' | 'NOT_STARTED' | 'EXPIRED' | 'EXHAUSTED' | 'MIN_ORDER';

export type CouponEvaluation =
  | { ok: true; code: string; discount: number }
  | { ok: false; code: string; problem: CouponProblem; message: string };

export const couponProblemMessage = (problem: CouponProblem, couponCode: string, minOrder: number | null): string =>
  ({
    NOT_FOUND: `O cupom "${couponCode}" não existe ou está inativo neste restaurante.`,
    NOT_STARTED: `O cupom ${couponCode} ainda não começou a valer.`,
    EXPIRED: `O cupom ${couponCode} já venceu.`,
    EXHAUSTED: `O cupom ${couponCode} já esgotou os usos disponíveis.`,
    MIN_ORDER: `O cupom ${couponCode} exige um pedido de pelo menos ${money(minOrder ?? 0)}.`,
  })[problem];

export async function evaluateCoupon(ctx: ToolContext, code: string, subtotal: Prisma.Decimal): Promise<CouponEvaluation> {
  const coupon = await ctx.db.coupon.findFirst({ where: { tenantId: ctx.tenantId, code: code.trim().toUpperCase(), active: true }, select: { code: true, type: true, value: true, minOrder: true, maxUses: true, usedCount: true, validFrom: true, validUntil: true } });
  if (!coupon) return { ok: false, code, problem: 'NOT_FOUND', message: couponProblemMessage('NOT_FOUND', code, null) };
  const why = couponProblem(coupon, subtotal, ctx.now);
  if (why) return { ok: false, code: coupon.code, problem: why, message: couponProblemMessage(why, coupon.code, coupon.minOrder ? Number(coupon.minOrder) : null) };
  return { ok: true, code: coupon.code, discount: Number(computeDiscount(coupon, subtotal)) };
}

// Prices the current draft with the real order engine and computes what is still missing for the order to be placed.
export async function quoteDraft(ctx: ToolContext): Promise<{ ok: true; quote: DraftQuote } | { ok: false; code: string; message: string }> {
  const d = ctx.memory.order; const f = ctx.env.settings.fulfillment;
  const channel = d.fulfillment === 'DELIVERY' ? OrderChannel.DELIVERY : OrderChannel.TAKEAWAY;
  let priced;
  try { priced = d.items.length ? await priceOrderLines(ctx.db, { tenantId: ctx.tenantId, unitId: ctx.unitId, channel, distributionChannel: 'WHATSAPP_AI' }, toEngineItems(d.items), ctx.now) : { lines: [], subtotal: new Prisma.Decimal(0) }; }
  catch (error) { if (error instanceof OrderEngineError) return { ok: false, code: error.reason, message: explainOrderError(error.reason) }; throw error; }
  const lines = priced.lines.map((line, index) => ({ lineId: d.items[index].id, name: line.product.name, quantity: Number(line.quantity), weightKg: line.weightKg ? Number(line.weightKg) : null, options: line.selected.map(entry => `${entry.option.name}${entry.quantity > 1 ? ` x${entry.quantity}` : ''}`), unitPrice: Number(line.unitPrice), total: Number(line.total), ...(line.notes ? { notes: line.notes } : {}) }));
  const subtotal = Number(priced.subtotal);
  // The coupon follows the EXACT rules the order will be charged with (same helpers as the engine): the discount is real, and minimums/free delivery
  // compare against subtotal − discount, matching store-order. A rejected coupon is explained honestly and the cart simply continues without it.
  const warnings: string[] = []; const missing: string[] = [];
  let discount = 0; let coupon: DraftQuote['coupon'] = null; let couponProblemText: string | null = null;
  if (d.couponCode) {
    const evaluated = await evaluateCoupon(ctx, d.couponCode, priced.subtotal);
    if (evaluated.ok) { discount = evaluated.discount; coupon = { code: evaluated.code, discount: evaluated.discount }; }
    else { couponProblemText = evaluated.message; warnings.push(evaluated.message); }
  }
  const goods = Number((subtotal - discount).toFixed(2));
  if (d.items.length === 0) missing.push('itens do pedido');
  if (!d.fulfillment) missing.push('entrega ou retirada');
  let deliveryFee: number | null = d.fulfillment === 'TAKEAWAY' ? 0 : null; let zoneId: string | null = null; let override = false; let unmapped = false;
  if (d.fulfillment === 'DELIVERY') {
    if (!f.allowDelivery) warnings.push('O restaurante não faz entregas.');
    if (!ctx.memory.delivery.address) missing.push('endereço de entrega');
    if (f.deliveryFeeMode === 'SINGLE' || f.deliveryFeeMode === 'UNMAPPED') { deliveryFee = Number(f.singleFee); override = true; }
    else {
      const zones = await ctx.db.deliveryZone.count({ where: { tenantId: ctx.tenantId, active: true, ...(ctx.unitId ? { OR: [{ unitId: ctx.unitId }, { unitId: null }] } : {}) } });
      if (zones === 0) deliveryFee = 0;
      else if (ctx.memory.delivery.zoneId) {
        const zone = await ctx.db.deliveryZone.findFirst({ where: { id: ctx.memory.delivery.zoneId, tenantId: ctx.tenantId, active: true } });
        if (zone) { deliveryFee = Number(zone.fee); zoneId = zone.id; if (zone.minOrder && goods < Number(zone.minOrder)) warnings.push(`Pedido mínimo para ${zone.name}: ${money(zone.minOrder)} em produtos (sem a taxa de entrega). Faltam ${money(Number(zone.minOrder) - goods)}.`); } else missing.push('bairro/região de entrega');
      } else {
        // Free delivery for an unregistered neighborhood: only when the owner turned it on and the name does not resemble any registered one (that is confirmed first).
        const said = ctx.memory.delivery.neighborhood;
        const near = said && allows(ctx.agent, 'freeUnmappedDelivery') ? matchZones(await ctx.db.deliveryZone.findMany({ where: { tenantId: ctx.tenantId, active: true, ...(ctx.unitId ? { OR: [{ unitId: ctx.unitId }, { unitId: null }] } : {}) }, select: { id: true, name: true, neighborhoods: true } }), said) : null;
        if (near && !near.exact && near.candidates.length === 0) { deliveryFee = 0; unmapped = true; } else missing.push('bairro/região de entrega');
      }
    }
    if (f.minDelivery > 0 && goods < f.minDelivery) warnings.push(`Pedido mínimo para entrega: ${money(f.minDelivery)} (faltam ${money(f.minDelivery - goods)}).`);
    if (f.freeDeliveryMin > 0 && deliveryFee && deliveryFee > 0 && goods >= f.freeDeliveryMin) deliveryFee = 0;
  }
  let paymentMethodId: string | null = null; let paymentMethodName: string | null = null;
  const methods = await resolvePaymentMethod(ctx, ctx.memory.payment.methodId ?? ctx.memory.payment.methodName ?? '');
  if (ctx.memory.payment.methodId || ctx.memory.payment.methodName) { if (methods.found) { paymentMethodId = methods.found.id; paymentMethodName = methods.found.name; } else missing.push('forma de pagamento válida'); }
  else if (methods.rows.length > 0) missing.push('forma de pagamento');
  if (!ctx.memory.profile.name && !ctx.customer.name) missing.push('nome do cliente');
  if (!(ctx.customer.phone && ctx.customer.phone.replace(/\D/g, '').length >= 8) && !ctx.memory.profile.phone) missing.push('telefone de contato');
  return { ok: true, quote: { lines, subtotal, discount, coupon, couponProblem: couponProblemText, deliveryFee, total: deliveryFee === null ? null : Number((goods + deliveryFee).toFixed(2)), goods, warnings, missing, zoneId, deliveryFeeOverride: override, unmappedDelivery: unmapped, paymentMethodId, paymentMethodName } };
}

// Apresentação única do carrinho (atendente local e IA): itens iguais aparecem uma vez, com a quantidade somada.
export function cartLines(lines: DraftQuote['lines']): string[] {
  const grouped = new Map<string, DraftQuote['lines'][number]>();
  for (const line of lines) {
    const key = JSON.stringify([line.name, line.options, line.notes, line.weightKg]);
    const same = grouped.get(key);
    grouped.set(key, same ? { ...same, quantity: same.quantity + line.quantity, total: same.total + line.total } : line);
  }
  return [...grouped.values()].map(line => `${line.quantity}${line.weightKg ? ` (${line.weightKg} kg)` : 'x'} ${line.name}${line.options.length ? ` [${line.options.join(', ')}]` : ''}${line.notes ? ` (${line.notes})` : ''} — ${money(line.total)}`);
}

const draftView = (ctx: ToolContext, quote: DraftQuote) => ({
  cartText: cartLines(quote.lines).join('\n'),
  lines: quote.lines, subtotal: quote.subtotal, discount: quote.discount, coupon: quote.coupon, couponProblem: quote.couponProblem, deliveryFee: quote.deliveryFee, estimatedTotal: quote.total,
  fulfillment: ctx.memory.order.fulfillment ?? null, address: ctx.memory.delivery.address ?? null, region: ctx.memory.delivery.zoneName ?? ctx.memory.delivery.neighborhood ?? null,
  payment: quote.paymentMethodName ?? ctx.memory.payment.methodName ?? null, changeFor: ctx.memory.payment.changeFor ?? null, notes: ctx.memory.order.notes ?? null, scheduledFor: ctx.memory.order.scheduledFor ? describeInstant(new Date(ctx.memory.order.scheduledFor), tzOf(ctx)).human : null,
  missing: quote.missing, warnings: quote.warnings,
});

const itemSchema = z.object({
  productId: z.string().trim().min(1).max(60).describe('id do produto (de search_menu)'), quantity: z.number().positive().max(99).default(1), weightKg: z.number().positive().max(50).optional().describe('peso em kg, só para produtos vendidos por quilo'),
  optionIds: z.array(z.string().trim().max(60)).max(20).optional().describe('ids dos adicionais/opções escolhidos (de search_menu)'), notes: z.string().trim().max(200).optional().describe('observação do cliente para este item (ex.: sem cebola)'),
  removeIngredients: z.array(z.string().trim().max(60)).max(10).optional().describe('ingredientes da receita que o cliente pediu para RETIRAR (use os nomes de removableIngredients do produto)'),
  substituteIngredients: z.array(z.object({ from: z.string().trim().max(60).describe('ingrediente da receita (substitutableIngredients)'), to: z.string().trim().max(60).describe('ingrediente real do restaurante que entra no lugar') })).max(10).optional(),
});

type ItemAdd = z.infer<typeof itemSchema>;
// Checks one requested item against the real menu (exists, in stock, options belong to it and satisfy each group's minimum/maximum) and
// validates personalization changes against the product's recipe (§7), turning them into canonical notes the kitchen reads on the ticket.
export function buildItem(menu: MenuProduct[], add: ItemAdd, ingredientNames?: string[]): { ok: true; product: MenuProduct; chosen: string[]; names: string[]; notes?: string } | { ok: false; out: ToolOutput } {
  const product = menu.find(item => item.id === add.productId);
  if (!product) return { ok: false, out: fail('PRODUCT_NOT_FOUND', `O produto "${add.productId}" não está no cardápio. Use o id retornado por search_menu.`) };
  if (!product.available) return { ok: false, out: fail('OUT_OF_STOCK', `${product.name} está indisponível no momento.`) };
  if (product.stockControlled && product.stockQuantity !== null && product.stockQuantity !== undefined && add.quantity > product.stockQuantity) {
    return { ok: false, out: fail('INSUFFICIENT_STOCK', `${product.name} tem apenas ${product.stockQuantity} unidade(s) disponível(is) no estoque central.`) };
  }
  if (isUnpriced(product)) return { ok: false, out: fail('PRICE_MISSING', `${product.name} está sem preço cadastrado, então não consigo vender por aqui. Um atendente pode informar o valor.`) };
  const chosen = [...new Set(add.optionIds ?? [])];
  for (const group of product.groups) {
    const count = chosen.filter(id => group.options.some(option => option.id === id)).length;
    if (count < group.min || count > group.max) return { ok: false, out: fail('OPTIONS_REQUIRED', `${product.name}: o grupo "${group.name}" exige escolher de ${group.min} a ${group.max} opção(ões). Opções: ${group.options.map(option => `${option.name} [${option.id}]${option.price ? ` +${money(option.price)}` : ''}`).join('; ')}. Pergunte ao cliente.`) };
  }
  const known = new Set(product.groups.flatMap(group => group.options.map(option => option.id)));
  const stray = chosen.find(id => !known.has(id));
  if (stray) return { ok: false, out: fail('OPTION_NOT_FOUND', `A opção "${stray}" não existe para ${product.name}.`) };
  let personalizationNotes: string[] = [];
  if (add.removeIngredients?.length || add.substituteIngredients?.length) {
    const plan = planIngredientChanges({
      rules: { allowIngredientRemoval: product.allowIngredientRemoval, allowIngredientSubstitution: product.allowIngredientSubstitution },
      recipeIngredients: product.recipeIngredients,
      catalogIngredientNames: ingredientNames,
      changes: [
        ...(add.removeIngredients ?? []).map(ingredient => ({ kind: 'REMOVE' as const, ingredient })),
        ...(add.substituteIngredients ?? []).map(entry => ({ kind: 'SUBSTITUTE' as const, ingredient: entry.from, substitute: entry.to })),
      ],
    });
    if (!plan.ok) return { ok: false, out: fail(plan.code, plan.message) };
    personalizationNotes = plan.notes;
  }
  return { ok: true, product, chosen, names: chosen.map(id => product.groups.flatMap(group => group.options).find(option => option.id === id)!.name), notes: mergeNotes(add.notes, personalizationNotes) };
}

export const orderDraftSchema = z.object({
  addItems: z.array(itemSchema).max(15).optional(),
  removeItems: z.array(z.object({ lineId: z.string().trim().max(40).optional(), productId: z.string().trim().max(60).optional() })).max(15).optional().describe('linhas a remover, pelo lineId do rascunho (ou todas as linhas de um productId)'),
  setQuantity: z.array(z.object({ lineId: z.string().trim().max(40), quantity: z.number().positive().max(99) })).max(15).optional(),
  fulfillment: z.enum(['DELIVERY', 'TAKEAWAY']).optional().describe('DELIVERY = entrega; TAKEAWAY = retirada no local'),
  address: z.string().trim().max(300).optional().describe('endereço completo de entrega'), neighborhood: z.string().trim().max(80).optional().describe('bairro/região de entrega'),
  paymentMethod: z.string().trim().max(60).optional().describe('forma de pagamento escolhida pelo cliente (id ou nome de list_payment_methods)'), changeFor: z.number().positive().max(99999).optional().describe('valor da nota para o troco, se pagar em dinheiro'),
  notes: z.string().trim().max(300).optional().describe('observação geral do pedido'), couponCode: z.string().trim().max(40).optional().describe('cupom informado pelo cliente (string vazia remove o cupom do pedido)'),
  scheduledDate: dateField.optional().describe('para pedido agendado: dia'), scheduledTime: timeField.optional().describe('para pedido agendado: hora'), unschedule: z.boolean().optional().describe('true para cancelar o agendamento e pedir para agora'),
  contactPhone: z.string().trim().max(20).optional().describe('telefone do cliente, SOMENTE se o WhatsApp não revela o número'), customerName: z.string().trim().max(60).optional(),
  clear: z.boolean().optional().describe('true para esvaziar o rascunho do pedido'),
});

export const updateOrderDraft = defineTool({
  name: 'update_order_draft', kind: 'MEMORY', capability: 'orders', schema: orderDraftSchema,
  description: 'Monta e ajusta o pedido em andamento (rascunho). Valida cada item com o cardápio real (incluindo retirar/trocar ingredientes quando o produto permite), calcula preços, taxa de entrega e total, e informa o que ainda falta ("missing") para finalizar. Pode ser chamada várias vezes, a qualquer momento da conversa; nada é enviado à cozinha até o cliente confirmar. Para pedir algo "da mesma forma que antes", consulte get_my_orders.',
  async run(ctx, args) {
    const before = structuredClone({ order: ctx.memory.order, delivery: ctx.memory.delivery, payment: ctx.memory.payment, profile: ctx.memory.profile });
    const restore = () => { ctx.memory.order = before.order; ctx.memory.delivery = before.delivery; ctx.memory.payment = before.payment; ctx.memory.profile = before.profile; };
    const d = ctx.memory.order;
    if (args.clear) { ctx.memory.order = { items: [], lastOrderId: d.lastOrderId, lastOrderNumber: d.lastOrderNumber, lastOrderAt: d.lastOrderAt }; ctx.memory.delivery = {}; ctx.memory.payment = {}; ctx.memory.pending = ctx.memory.pending.filter(item => item.action !== 'place_order'); }
    const draft = ctx.memory.order;
    if (args.addItems?.length) {
      const menu = await loadAgentMenu(ctx);
      const ingredientNames = args.addItems.some(item => item.substituteIngredients?.length)
        ? (await ctx.db.ingredient.findMany({ where: { tenantId: ctx.tenantId, active: true }, select: { name: true }, take: 1000 })).map(row => row.name)
        : undefined;
      for (const add of args.addItems) {
        const built = buildItem(menu, add, ingredientNames);
        if (!built.ok) { restore(); return built.out; }
        const { product, chosen, names, notes } = built;
        const mergeable = !notes && !add.weightKg ? draft.items.find(item => item.productId === product.id && !item.notes && !item.weightKg && [...item.optionIds].sort().join() === [...chosen].sort().join()) : undefined;
        if (mergeable) mergeable.quantity = Math.min(999, mergeable.quantity + add.quantity);
        else draft.items.push({ id: lineId(), productId: product.id, name: product.name, quantity: add.quantity, ...(add.weightKg ? { weightKg: add.weightKg } : {}), optionIds: chosen, optionNames: names, ...(notes ? { notes } : {}) });
      }
    }
    for (const removal of args.removeItems ?? []) draft.items = draft.items.filter(item => !(removal.lineId ? item.id === removal.lineId : removal.productId ? item.productId === removal.productId : false));
    for (const change of args.setQuantity ?? []) { const line = draft.items.find(item => item.id === change.lineId); if (line) line.quantity = change.quantity; }
    if (args.fulfillment && !allows(ctx.agent, args.fulfillment === 'DELIVERY' ? 'takeDelivery' : 'takePickup')) { restore(); return fail('FULFILLMENT_NOT_PERMITTED', `Não consigo registrar ${args.fulfillment === 'DELIVERY' ? 'entrega' : 'retirada'} por aqui.`); }
    if (args.paymentMethod && !(allows(ctx.agent, 'listPayments') && allows(ctx.agent, 'choosePayment'))) { restore(); return fail('PAYMENT_NOT_PERMITTED', 'Não consigo registrar a forma de pagamento por aqui.'); }
    if (args.fulfillment) { draft.fulfillment = args.fulfillment; if (args.fulfillment === 'TAKEAWAY') ctx.memory.delivery = {}; }
    if (args.address) { ctx.memory.delivery.address = args.address; addAddress(ctx.memory, args.address); }
    if (args.neighborhood) {
      ctx.memory.delivery.neighborhood = args.neighborhood;
      const zones = await ctx.db.deliveryZone.findMany({ where: { tenantId: ctx.tenantId, active: true, ...(ctx.unitId ? { OR: [{ unitId: ctx.unitId }, { unitId: null }] } : {}) } });
      const n = normalizeText(args.neighborhood);
      const hits = zones.filter(zone => [zone.name, ...zone.neighborhoods].some(label => { const l = normalizeText(label); return l.length >= 3 && (n.includes(l) || l.includes(n)); }));
      if (hits.length === 1) { ctx.memory.delivery.zoneId = hits[0].id; ctx.memory.delivery.zoneName = hits[0].name; ctx.memory.delivery.fee = Number(hits[0].fee); }
      else { ctx.memory.delivery.zoneId = undefined; ctx.memory.delivery.zoneName = undefined; ctx.memory.delivery.fee = undefined; }
    }
    if (args.paymentMethod) {
      const { rows, found } = await resolvePaymentMethod(ctx, args.paymentMethod);
      if (rows.length > 0 && !found) { restore(); return fail('PAYMENT_METHOD_NOT_ACCEPTED', `"${args.paymentMethod}" não é aceita para pedidos. Aceitas: ${rows.map(row => row.name).join(', ')}.`); }
      ctx.memory.payment = { ...ctx.memory.payment, methodId: found?.id, methodName: found?.name ?? args.paymentMethod, updatedAt: touch(ctx.now) };
    }
    if (args.changeFor) ctx.memory.payment = { ...ctx.memory.payment, changeFor: args.changeFor };
    if (args.notes) draft.notes = args.notes;
    if (args.couponCode !== undefined) {
      if (!ctx.agent.acceptCoupons) { restore(); return fail('COUPONS_NOT_ACCEPTED', 'Este restaurante não aceita cupom pelo atendimento automático. Explique com educação; se o cliente insistir, ofereça chamar um atendente.'); }
      // Empty string = the customer is removing the coupon; otherwise it is stored tentatively and only survives if the system validates it (below).
      draft.couponCode = args.couponCode.trim().toUpperCase() || undefined;
    }
    if (args.unschedule) draft.scheduledFor = undefined;
    if (args.scheduledDate && args.scheduledTime) draft.scheduledFor = toInstant(args.scheduledDate, args.scheduledTime, tzOf(ctx)).toISOString();
    else if (args.scheduledDate || args.scheduledTime) { restore(); return fail('SCHEDULE_INCOMPLETE', 'Para agendar informe dia (scheduledDate) e hora (scheduledTime) juntos.'); }
    if (args.contactPhone && args.contactPhone.replace(/\D/g, '').length >= 8) ctx.memory.profile.phone = args.contactPhone.replace(/\D/g, '').slice(0, 15);
    if (args.customerName) ctx.memory.profile.name = args.customerName;
    draft.updatedAt = touch(ctx.now); ctx.memory.pending = ctx.memory.pending.filter(item => item.action !== 'place_order');
    const quoted = await quoteDraft(ctx);
    if (!quoted.ok) { restore(); return fail(quoted.code, quoted.message); }
    let q = quoted.quote;
    // A coupon the system rejects never stays in the draft (the order engine would refuse to create the order with it): it is dropped, the cart is
    // requoted without it, and the model receives the reason so the customer hears WHY the discount did not apply.
    let couponRejected: string | null = null;
    if (args.couponCode !== undefined && !q.coupon) {
      couponRejected = q.couponProblem;
      draft.couponCode = undefined;
      const again = await quoteDraft(ctx);
      if (!again.ok) { restore(); return fail(again.code, again.message); }
      q = again.quote;
    }
    const couponNote = q.coupon ? `; cupom ${q.coupon.code} aplicado (−${money(q.coupon.discount)})` : couponRejected ? `; cupom recusado: ${couponRejected}` : q.couponProblem ? `; cupom: ${q.couponProblem}` : '';
    return ok({ ...draftView(ctx, q), ...(couponRejected ? { couponRejected } : {}) }, draft.items.length ? `Pedido em andamento: ${draft.items.length} linha(s), faltam: ${q.missing.join(', ') || 'nada'}${couponNote}` : `Pedido vazio${couponNote}`);
  },
});

const detailView = (product: MenuProduct, alternatives: MenuProduct[]) => ({
  id: product.id, name: product.name, category: product.category, description: clip(product.description, 400), price: product.price, promoPrice: product.promo, priceNow: product.promo ?? product.price,
  unit: product.byWeight ? 'kg (preço por quilo; informe o peso)' : 'un', available: product.available, inStock: product.available, stockControlled: Boolean(product.stockControlled), ...(product.stockControlled ? { stockQuantity: product.stockQuantity ?? 0 } : {}),
  byWeight: product.byWeight, fractionalQuantity: product.fractional, packaging: product.packaging, isCombo: product.isCombo,
  ...(product.modelKey ? { model: product.modelKey } : {}),
  ...(product.comboComponents?.length ? { comboComponents: product.comboComponents } : {}),
  ...(product.groups.length ? { optionGroups: product.groups.map(group => ({ group: group.name, required: group.min > 0, min: group.min, max: group.max, ...(group.pricingMode && group.pricingMode !== 'SUM' ? { pricingRule: group.pricingMode === 'HIGHEST' ? 'maior valor' : 'média dos escolhidos' } : {}), choices: group.options.slice(0, 40).map(option => ({ id: option.id, name: option.name, extraPrice: option.price })) })) } : {}),
  ...(product.recipeIngredients.length ? { recipeIngredients: product.recipeIngredients } : {}),
  ...(product.allowIngredientRemoval && product.recipeIngredients.length ? { removableIngredients: product.recipeIngredients } : {}),
  ...(product.allowIngredientSubstitution && product.recipeIngredients.length ? { substitutableIngredients: product.recipeIngredients } : {}),
  ...(!product.available && alternatives.length ? { alternatives: alternatives.map(item => ({ id: item.id, name: item.name, price: item.promo ?? item.price, available: item.available })) } : {}),
});

export const getProductDetails = defineTool({
  name: 'get_product_details', kind: 'READ',
  schema: z.object({
    productId: z.string().trim().max(60).optional().describe('id do produto (vindo de search_menu)'),
    query: z.string().trim().max(160).optional().describe('nome, sabor, ingrediente ou descrição do produto que o cliente citou (ex.: "pastel de carne", "açaí grande", "prato com frango")'),
  }),
  description: 'Detalhes completos de UM produto real do catálogo: preço atual, promoção, disponibilidade/estoque, TODOS os grupos de opções (sabor, tamanho, adicionais, bordas...) com preços, ingredientes da receita (e o que pode ser retirado/trocado), composição do combo e alternativas disponíveis quando o item está indisponível. Use para responder dúvidas detalhadas (ingredientes, sabores, tamanhos) ou quando o cliente citar algo de forma indireta.',
  async run(ctx, args) {
    const started = Date.now();
    if (!args.productId && !args.query) return fail('QUERY_REQUIRED', 'Informe o productId (de search_menu) ou um texto em query.');
    const menu = await loadAgentMenu(ctx);
    let product: MenuProduct | null = null;
    if (args.productId) product = menu.find(item => item.id === args.productId) ?? null;
    else {
      const aliases = ctx.agent.catalogAliases ?? [];
      const allNames = menu.flatMap(item => [item.name, item.category]);
      const ranked = rankCatalog(menu.map(item => ({ ...catalogItemOf(item), aliases: catalogAliasesFor(aliases, item, allNames) })), args.query ?? '');
      if (ranked.ambiguous.length > 1) {
        const candidates = ranked.ambiguous.map(hit => menu.find(item => item.id === hit.id)).filter((item): item is MenuProduct => Boolean(item)).map(item => ({ id: item.id, name: item.name, price: item.promo ?? item.price, available: item.available }));
        track('catalog.details', { found: false, ambiguous: candidates.length, ms: Date.now() - started });
        return ok({ status: 'AMBIGUOUS', candidates }, `${candidates.length} produtos possíveis`);
      }
      const topId = ranked.top?.id ?? ranked.hits[0]?.id;
      product = topId ? menu.find(item => item.id === topId) ?? null : null;
    }
    if (!product) {
      track('catalog.details', { found: false, ambiguous: 0, ms: Date.now() - started });
      return ok({ status: 'NOT_FOUND', categories: [...new Set(menu.map(item => item.category))], note: 'Nenhum produto com esse termo no cardápio. Veja as categorias e procure pelo sabor, ingrediente ou tipo de comida.' }, 'Produto não encontrado');
    }
    const unavailable = !product.available;
    const alternatives = unavailable
      ? menu.filter(item => item.available && item.id !== product!.id && (item.category === product!.category || rankCatalog([catalogItemOf(item)], product!.name).hits.length > 0)).slice(0, 5)
      : [];
    track('catalog.details', { found: true, available: product.available, options: product.groups.length, alternatives: alternatives.length, ms: Date.now() - started });
    return ok({ status: 'FOUND', product: detailView(product, alternatives) }, `Detalhes de ${product.name}`);
  },
});

export const menuTools: ToolDef[] = [searchMenu, getProductDetails, updateOrderDraft];
export { draftView };
