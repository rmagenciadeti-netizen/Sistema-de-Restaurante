// Deterministic analytics for the Evolution 2027 ideas. Every projection is an estimate computed from real rows;
// nothing here writes to the database or invents history. Empty history returns explicit insufficient-data flags.

export type BusinessBaseline = { revenue: number; variableCost: number; fixedCost: number };

export type ScenarioChange = {
  label: string;
  priceChangePercent?: number;
  costChangePercent?: number;
  volumeChangePercent?: number;
  discountPercent?: number;
  promotionLiftPercent?: number;
  hires?: { count: number; monthlyCostPerHire: number };
  fixedCostChangePercent?: number;
  additionalMonthlyCost?: number;
};

export type ScenarioResult = {
  label: string;
  revenue: number;
  variableCost: number;
  grossProfit: number;
  fixedCost: number;
  operatingResult: number;
  contributionMarginPercent: number | null;
  netMarginPercent: number | null;
  breakEvenRevenue: number | null;
  deltaOperatingResult: number;
  deltaOperatingResultPercent: number | null;
  warnings: string[];
};

const round = (value: number) => Math.round(value * 100) / 100;
const finite = (value: number, name: string) => {
  if (!Number.isFinite(value)) throw new RangeError(`${name} deve ser um número finito.`);
  return value;
};
const finiteNonNegative = (value: number, name: string) => {
  finite(value, name);
  if (value < 0) throw new RangeError(`${name} não pode ser negativo.`);
  return value;
};
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export function simulateScenario(baseline: BusinessBaseline, change: ScenarioChange): ScenarioResult {
  finiteNonNegative(baseline.revenue, 'Receita base');
  finiteNonNegative(baseline.variableCost, 'Custo variável base');
  finiteNonNegative(baseline.fixedCost, 'Custo fixo base');
  const price = finite(change.priceChangePercent ?? 0, 'Variação de preço');
  const cost = finite(change.costChangePercent ?? 0, 'Variação de custo');
  const volume = finite(change.volumeChangePercent ?? 0, 'Variação de vendas');
  const discount = finite(change.discountPercent ?? 0, 'Desconto da promoção');
  const lift = finite(change.promotionLiftPercent ?? 0, 'Aumento de vendas da promoção');
  const fixedChange = finite(change.fixedCostChangePercent ?? 0, 'Variação de custo fixo');
  const addedCost = finiteNonNegative(change.additionalMonthlyCost ?? 0, 'Custo adicional mensal');
  if (price < -100) throw new RangeError('A redução de preço não pode passar de 100%.');
  if (cost < -100) throw new RangeError('A redução de custo não pode passar de 100%.');
  if (volume < -100) throw new RangeError('A queda de vendas não pode passar de 100%.');
  if (discount < 0 || discount > 100) throw new RangeError('O desconto deve ficar entre 0% e 100%.');
  if (lift < -100) throw new RangeError('A variação de vendas da promoção não pode passar de -100%.');
  if (fixedChange < -100) throw new RangeError('A redução de custo fixo não pode passar de 100%.');
  const hireCount = change.hires?.count ?? 0;
  const hireCost = change.hires?.monthlyCostPerHire ?? 0;
  if (!Number.isFinite(hireCount) || hireCount < 0 || Math.floor(hireCount) !== hireCount) throw new RangeError('Contratações devem ser um número inteiro não negativo.');
  if (!Number.isFinite(hireCost) || hireCost < 0) throw new RangeError('Custo por contratação não pode ser negativo.');

  const warnings: string[] = [];
  if (baseline.revenue === 0) warnings.push('Sem histórico de vendas na base: os percentuais não representam um negócio real.');
  if (discount > 0) warnings.push('A promoção considera desconto sobre o preço e o aumento de vendas informado, sem mudar o custo variável por unidade.');

  const volumeFactor = (1 + volume / 100) * (1 + lift / 100);
  const priceFactor = (1 + price / 100) * (1 - discount / 100);
  const costFactor = 1 + cost / 100;

  const revenue = baseline.revenue * volumeFactor * priceFactor;
  const variableCost = baseline.variableCost * volumeFactor * costFactor;
  const grossProfit = revenue - variableCost;
  const fixedCost = baseline.fixedCost * (1 + fixedChange / 100) + addedCost + hireCount * hireCost;
  const operatingResult = grossProfit - fixedCost;
  const contributionMarginPercent = revenue > 0 ? (grossProfit / revenue) * 100 : null;
  const netMarginPercent = revenue > 0 ? (operatingResult / revenue) * 100 : null;
  const breakEvenRevenue = revenue > 0 && grossProfit / revenue > 0 ? fixedCost / (grossProfit / revenue) : null;
  if (revenue === 0) warnings.push('Com receita zero o ponto de equilíbrio não pode ser calculado.');

  const baseOperating = baseline.revenue - baseline.variableCost - baseline.fixedCost;
  const delta = operatingResult - baseOperating;
  return {
    label: change.label || 'Cenário',
    revenue: round(revenue),
    variableCost: round(variableCost),
    grossProfit: round(grossProfit),
    fixedCost: round(fixedCost),
    operatingResult: round(operatingResult),
    contributionMarginPercent: contributionMarginPercent === null ? null : round(contributionMarginPercent),
    netMarginPercent: netMarginPercent === null ? null : round(netMarginPercent),
    breakEvenRevenue: breakEvenRevenue === null ? null : round(breakEvenRevenue),
    deltaOperatingResult: round(delta),
    deltaOperatingResultPercent: baseOperating !== 0 ? round((delta / Math.abs(baseOperating)) * 100) : null,
    warnings,
  };
}

export function simulateScenarios(baseline: BusinessBaseline, changes: ScenarioChange[]): { baseline: ScenarioResult; scenarios: ScenarioResult[] } {
  const base = simulateScenario(baseline, { label: 'Cenário atual' });
  return { baseline: base, scenarios: changes.map(change => simulateScenario(baseline, change)) };
}

export type OrderPoint = { createdAt: Date; total: number; status?: string };

export type HourBucket = { weekday: number; hour: number; orders: number; revenue: number; averageOrders: number; averageRevenue: number };

export type MovementForecast = {
  hasEnoughData: boolean;
  historyDays: number;
  minimumDaysForForecast: number;
  hourly: HourBucket[];
  peakHours: { weekday: number; hour: number; averageOrders: number }[];
  nextDays: { date: string; weekday: number; expectedOrders: number; expectedRevenue: number }[];
  staffSuggestions: { weekday: number; hour: number; expectedOrders: number; suggestedStaff: number }[];
  accuracyPercent: number | null;
  assumptions: string[];
};

const WEEKDAYS = 7;
const HOURS = 24;
const round2 = (value: number) => Math.round(value * 100) / 100;

// Forecast built from historical orders by weekday/hour. Staff suggestion uses a configurable orders-per-staff-hour
// reference (default 8, an explicit assumption shown to the user) and is never written as a shift automatically.
export function buildMovementForecast(orders: OrderPoint[], options: { now?: Date; days?: number; ordersPerStaffHour?: number } = {}): MovementForecast {
  const now = options.now ?? new Date();
  const days = Math.max(1, Math.min(14, options.days ?? 7));
  const perStaff = options.ordersPerStaffHour && options.ordersPerStaffHour > 0 ? options.ordersPerStaffHour : 8;
  const paid = orders.filter(order => !order.status || !['CANCELLED', 'CANCELED'].includes(order.status));
  const dates = new Set<string>();
  for (const order of paid) dates.add(order.createdAt.toISOString().slice(0, 10));
  const historyDays = dates.size;
  const hasEnoughData = historyDays >= 7;

  const byWeekday = new Map<string, { orders: number; revenue: number }>();
  for (const order of paid) {
    const key = `${order.createdAt.getDay()}:${order.createdAt.getHours()}`;
    const bucket = byWeekday.get(key) ?? { orders: 0, revenue: 0 };
    bucket.orders += 1;
    bucket.revenue += order.total;
    byWeekday.set(key, bucket);
  }
  const weekdayDates = Array.from({ length: WEEKDAYS }, () => new Set<string>());
  for (const order of paid) weekdayDates[order.createdAt.getDay()].add(order.createdAt.toISOString().slice(0, 10));

  const hourly: HourBucket[] = [];
  for (let weekday = 0; weekday < WEEKDAYS; weekday += 1) {
    const samples = Math.max(1, weekdayDates[weekday].size);
    for (let hour = 0; hour < HOURS; hour += 1) {
      const bucket = byWeekday.get(`${weekday}:${hour}`);
      hourly.push({
        weekday,
        hour,
        orders: bucket?.orders ?? 0,
        revenue: round2(bucket?.revenue ?? 0),
        averageOrders: round2((bucket?.orders ?? 0) / samples),
        averageRevenue: round2((bucket?.revenue ?? 0) / samples),
      });
    }
  }

  const peakHours = [...hourly]
    .filter(bucket => bucket.averageOrders > 0)
    .sort((a, b) => b.averageOrders - a.averageOrders)
    .slice(0, 5)
    .map(bucket => ({ weekday: bucket.weekday, hour: bucket.hour, averageOrders: bucket.averageOrders }));

  const nextDays = Array.from({ length: days }, (_, offset) => {
    const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + offset));
    const weekday = date.getUTCDay();
    const samples = weekdayDates[weekday];
    const expectedOrders = samples.size === 0 ? 0 : hourly.filter(bucket => bucket.weekday === weekday).reduce((sum, bucket) => sum + bucket.orders, 0) / samples.size;
    const expectedRevenue = samples.size === 0 ? 0 : hourly.filter(bucket => bucket.weekday === weekday).reduce((sum, bucket) => sum + bucket.revenue, 0) / samples.size;
    return { date: date.toISOString().slice(0, 10), weekday, expectedOrders: round2(expectedOrders), expectedRevenue: round2(expectedRevenue) };
  });

  const staffSuggestions = hourly
    .filter(bucket => bucket.averageOrders > 0)
    .map(bucket => ({
      weekday: bucket.weekday,
      hour: bucket.hour,
      expectedOrders: bucket.averageOrders,
      suggestedStaff: Math.max(1, Math.ceil(bucket.averageOrders / perStaff)),
    }));

  let accuracyPercent: number | null = null;
  if (paid.length > 0 && historyDays >= 14) {
    const lastDay = now.toISOString().slice(0, 10);
    const todayOrders = paid.filter(order => order.createdAt.toISOString().slice(0, 10) === lastDay);
    if (todayOrders.length > 0) {
      const weekday = now.getDay();
      const previousDays = new Set(Array.from(weekdayDates[weekday]).filter(day => day !== lastDay));
      if (previousDays.size > 0) {
        const previousOrders = paid.filter(order => order.createdAt.getDay() === weekday && previousDays.has(order.createdAt.toISOString().slice(0, 10)));
        const predicted = previousOrders.length / previousDays.size;
        const actual = todayOrders.length;
        if (Math.max(predicted, actual) > 0) accuracyPercent = round2(Math.max(0, 100 - (Math.abs(predicted - actual) / Math.max(predicted, actual)) * 100));
      }
    }
  }

  return {
    hasEnoughData,
    historyDays,
    minimumDaysForForecast: 7,
    hourly,
    peakHours,
    nextDays,
    staffSuggestions,
    accuracyPercent,
    assumptions: [
      'A previsão usa a média histórica por dia da semana e horário; não considera feriados, clima ou eventos.',
      `Sugestão de equipe considera ${perStaff} pedidos por pessoa por hora; revise conforme a operação real.`,
    ],
  };
}

export type CustomerOrder = {
  id: string;
  createdAt: Date;
  total: number;
  items: { productId: string; name: string; quantity: number }[];
};

export type CustomerPrediction = {
  hasOrders: boolean;
  totalOrders: number;
  lifetimeValue: number;
  averageTicket: number;
  firstOrderAt: string | null;
  lastOrderAt: string | null;
  daysSinceLastOrder: number | null;
  averageIntervalDays: number | null;
  favoriteProduct: { productId: string; name: string; quantity: number } | null;
  nextOrderLikelyAt: string | null;
  returnProbability: number;
  segment: 'NOVO' | 'ATIVO' | 'EM_RISCO' | 'INATIVO' | 'SEM_HISTORICO';
  suggestedAction: string;
};

// Transparent heuristic, not a trained model: recency, frequency in the last 30 days and loyalty (order count).
// The customer id/name/phone are never part of the calculation output.
export function predictCustomer(orders: CustomerOrder[], now = new Date()): CustomerPrediction {
  const sorted = [...orders].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  if (sorted.length === 0) {
    return {
      hasOrders: false, totalOrders: 0, lifetimeValue: 0, averageTicket: 0, firstOrderAt: null, lastOrderAt: null,
      daysSinceLastOrder: null, averageIntervalDays: null, favoriteProduct: null, nextOrderLikelyAt: null,
      returnProbability: 0, segment: 'SEM_HISTORICO', suggestedAction: 'Sem histórico de compras: pedir consentimento e enviar convite de primeira compra.',
    };
  }
  const first = sorted[0].createdAt;
  const last = sorted[sorted.length - 1].createdAt;
  const lifetimeValue = round2(sorted.reduce((sum, order) => sum + order.total, 0));
  const averageTicket = round2(lifetimeValue / sorted.length);
  const daysSinceLastOrder = Math.max(0, Math.floor((now.getTime() - last.getTime()) / 86_400_000));
  const intervals: number[] = [];
  for (let index = 1; index < sorted.length; index += 1) intervals.push((sorted[index].createdAt.getTime() - sorted[index - 1].createdAt.getTime()) / 86_400_000);
  const averageIntervalDays = intervals.length ? round2(intervals.reduce((sum, value) => sum + value, 0) / intervals.length) : null;
  const orders30 = sorted.filter(order => now.getTime() - order.createdAt.getTime() <= 30 * 86_400_000).length;
  const recencyWindow = averageIntervalDays && averageIntervalDays > 0 ? Math.max(14, averageIntervalDays * 2) : 60;
  const recencyScore = clamp(1 - daysSinceLastOrder / recencyWindow, 0, 1);
  const frequencyScore = clamp(orders30 / 4, 0, 1);
  const loyaltyScore = clamp(sorted.length / 5, 0, 1);
  const returnProbability = Math.round(clamp(100 * (0.55 * recencyScore + 0.25 * frequencyScore + 0.2 * loyaltyScore), 0, 100));

  const productTotals = new Map<string, { productId: string; name: string; quantity: number }>();
  for (const order of sorted) {
    for (const item of order.items) {
      const current = productTotals.get(item.productId) ?? { productId: item.productId, name: item.name, quantity: 0 };
      current.quantity += item.quantity;
      productTotals.set(item.productId, current);
    }
  }
  const favoriteProduct = [...productTotals.values()].sort((a, b) => b.quantity - a.quantity)[0] ?? null;
  const nextOrderLikelyAt = averageIntervalDays !== null ? new Date(last.getTime() + averageIntervalDays * 86_400_000).toISOString() : null;
  const segment: CustomerPrediction['segment'] = daysSinceLastOrder > recencyWindow * 2 ? 'INATIVO' : daysSinceLastOrder > recencyWindow ? 'EM_RISCO' : sorted.length <= 1 ? 'NOVO' : 'ATIVO';
  const suggestedAction = segment === 'INATIVO'
    ? 'Campanha de reativação com oferta do produto favorito (somente com consentimento de marketing).'
    : segment === 'EM_RISCO'
      ? 'Lembrete personalizado antes de atingir o dobro do intervalo habitual de compra.'
      : segment === 'NOVO'
        ? 'Agradecimento e cupom para a segunda compra.'
        : 'Manter relacionamento e oferecer o produto favorito ou combo recorrente.';

  return {
    hasOrders: true,
    totalOrders: sorted.length,
    lifetimeValue,
    averageTicket,
    firstOrderAt: first.toISOString(),
    lastOrderAt: last.toISOString(),
    daysSinceLastOrder,
    averageIntervalDays,
    favoriteProduct,
    nextOrderLikelyAt,
    returnProbability,
    segment,
    suggestedAction,
  };
}

export type SupplierPurchase = {
  supplierId: string;
  supplierName: string;
  status: 'DRAFT' | 'RECEIVED' | 'CANCELLED';
  total: number;
  dueAt: Date | null;
  createdAt: Date;
  receivedAt: Date | null;
  items: { ingredientId: string; ingredientName: string; quantity: number; unitCost: number }[];
};

export type SupplierScore = {
  supplierId: string;
  supplierName: string;
  orders: number;
  receivedOrders: number;
  cancelledOrders: number;
  totalSpend: number;
  onTimeRatePercent: number | null;
  averageLeadTimeDays: number | null;
  lastPurchaseAt: string | null;
  priceVariationPercent: number | null;
  score: number | null;
  priceHistory: { ingredientId: string; ingredientName: string; lastUnitCost: number | null; averageUnitCost: number | null; purchases: number }[];
};

// Score uses only objective data available: receipt rate, lead time and price variation. Punctuality is null when
// no due date was informed (never assumed).
export function scoreSuppliers(purchases: SupplierPurchase[]): SupplierScore[] {
  const grouped = new Map<string, SupplierPurchase[]>();
  for (const purchase of purchases) {
    const list = grouped.get(purchase.supplierId) ?? [];
    list.push(purchase);
    grouped.set(purchase.supplierId, list);
  }
  const result: SupplierScore[] = [];
  for (const [supplierId, list] of grouped) {
    const received = list.filter(item => item.status === 'RECEIVED');
    const cancelled = list.filter(item => item.status === 'CANCELLED');
    const active = list.filter(item => item.status !== 'CANCELLED');
    const totalSpend = round2(received.reduce((sum, item) => sum + item.total, 0));
    const withDue = received.filter(item => item.dueAt && item.receivedAt);
    const onTimeRatePercent = withDue.length > 0
      ? round2((withDue.filter(item => item.receivedAt!.getTime() <= item.dueAt!.getTime()).length / withDue.length) * 100)
      : null;
    const leadTimes = received.filter(item => item.receivedAt).map(item => (item.receivedAt!.getTime() - item.createdAt.getTime()) / 86_400_000);
    const averageLeadTimeDays = leadTimes.length ? round2(leadTimes.reduce((sum, value) => sum + value, 0) / leadTimes.length) : null;

    const ingredientMap = new Map<string, { ingredientId: string; ingredientName: string; prices: { at: number; cost: number }[] }>();
    for (const purchase of received) {
      for (const item of purchase.items) {
        const entry = ingredientMap.get(item.ingredientId) ?? { ingredientId: item.ingredientId, ingredientName: item.ingredientName, prices: [] };
        entry.prices.push({ at: purchase.receivedAt?.getTime() ?? purchase.createdAt.getTime(), cost: item.unitCost });
        ingredientMap.set(item.ingredientId, entry);
      }
    }
    const variations: number[] = [];
    const priceHistory = Array.from(ingredientMap.values()).map(entry => {
      const ordered = entry.prices.sort((a, b) => a.at - b.at);
      const last = ordered[ordered.length - 1]?.cost ?? null;
      const average = ordered.length ? round2(ordered.reduce((sum, price) => sum + price.cost, 0) / ordered.length) : null;
      if (ordered.length >= 2 && ordered[0].cost > 0) {
        variations.push(Math.abs((ordered[ordered.length - 1].cost - ordered[0].cost) / ordered[0].cost) * 100);
      }
      return { ingredientId: entry.ingredientId, ingredientName: entry.ingredientName, lastUnitCost: last, averageUnitCost: average, purchases: ordered.length };
    });

    const priceVariationPercent = variations.length ? round2(variations.reduce((sum, value) => sum + value, 0) / variations.length) : null;
    const receiptRate = active.length ? (received.length / active.length) * 100 : 0;
    let score: number | null = null;
    if (active.length > 0) {
      const leadScore = averageLeadTimeDays === null ? 50 : clamp(100 - averageLeadTimeDays * 4, 0, 100);
      const priceScore = priceVariationPercent === null ? 50 : clamp(100 - priceVariationPercent * 2, 0, 100);
      const onTimeScore = onTimeRatePercent === null ? null : onTimeRatePercent;
      const base = onTimeScore === null ? receiptRate * 0.3 + leadScore * 0.4 + priceScore * 0.3 : onTimeScore * 0.4 + leadScore * 0.3 + priceScore * 0.3;
      score = Math.round(clamp(base, 0, 100));
    }
    const lastName = list[list.length - 1].supplierName;
    result.push({
      supplierId,
      supplierName: lastName,
      orders: list.length,
      receivedOrders: received.length,
      cancelledOrders: cancelled.length,
      totalSpend,
      onTimeRatePercent,
      averageLeadTimeDays,
      lastPurchaseAt: active.length ? new Date(Math.max(...active.map(item => item.createdAt.getTime()))).toISOString() : null,
      priceVariationPercent,
      score,
      priceHistory: priceHistory.sort((a, b) => a.ingredientName.localeCompare(b.ingredientName)),
    });
  }
  return result.sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || a.supplierName.localeCompare(b.supplierName));
}

export type RouteJob = {
  orderId: string;
  code: string;
  zoneId: string | null;
  zoneName: string | null;
  estimatedMinutes: number | null;
  createdAt: Date;
  dispatchedAt: Date | null;
  status: string;
  address: string | null;
};

export type RoutePlan = {
  groups: { zoneId: string | null; zoneName: string; estimatedMinutes: number | null; jobs: { orderId: string; code: string; waitingMinutes: number; suggestedSequence: number }[] }[];
  unassignedZone: number;
  oldestWaitingMinutes: number;
};

// Groups open deliveries by zone and orders each group by waiting time (oldest first). ETA is the zone's configured
// estimate; no ETA is invented when the zone has none.
export function planDeliveryRoutes(jobs: RouteJob[], now = new Date()): RoutePlan {
  const open = jobs.filter(job => !['DELIVERED', 'FAILED', 'CANCELLED', 'CANCELED'].includes(job.status));
  const groups = new Map<string | null, RouteJob[]>();
  for (const job of open) {
    const list = groups.get(job.zoneId) ?? [];
    list.push(job);
    groups.set(job.zoneId, list);
  }
  const waits = open.map(job => Math.max(0, Math.floor((now.getTime() - (job.dispatchedAt ?? job.createdAt).getTime()) / 60_000)));
  return {
    groups: Array.from(groups.entries())
      .map(([zoneId, list]) => {
        const ordered = [...list].sort((a, b) => (a.dispatchedAt ?? a.createdAt).getTime() - (b.dispatchedAt ?? b.createdAt).getTime());
        const first = ordered[0];
        return {
          zoneId,
          zoneName: first.zoneName ?? 'Sem zona',
          estimatedMinutes: first.estimatedMinutes,
          jobs: ordered.map((job, index) => ({
            orderId: job.orderId,
            code: job.code,
            waitingMinutes: Math.max(0, Math.floor((now.getTime() - (job.dispatchedAt ?? job.createdAt).getTime()) / 60_000)),
            suggestedSequence: index + 1,
          })),
        };
      })
      .sort((a, b) => b.jobs.length - a.jobs.length || a.zoneName.localeCompare(b.zoneName)),
    unassignedZone: open.filter(job => job.zoneId === null).length,
    oldestWaitingMinutes: waits.length ? Math.max(...waits) : 0,
  };
}

export type QualityInspectionPoint = { status: string; score: number | null; completedAt: Date | null; scheduledFor: Date };
export type QualityOccurrencePoint = { severity: string; status: string; recurrence: boolean; createdAt: Date };

export type QualityIndicators = {
  inspectionsTotal: number;
  inspectionsCompleted: number;
  completionRatePercent: number | null;
  averageScore: number | null;
  openOccurrences: number;
  criticalOccurrences: number;
  recurringOccurrences: number;
  occurrenceRatePerInspection: number | null;
};

// Quality indicators from real inspections and occurrences. Rates are null when there is no denominator.
export function qualityIndicators(inspections: QualityInspectionPoint[], occurrences: QualityOccurrencePoint[]): QualityIndicators {
  const completed = inspections.filter(item => item.status === 'COMPLETED');
  const scored = completed.filter(item => item.score !== null);
  const openOccurrences = occurrences.filter(item => !['RESOLVED', 'CANCELLED', 'CLOSED'].includes(item.status));
  const criticalOccurrences = occurrences.filter(item => item.severity === 'CRITICAL');
  const recurringOccurrences = occurrences.filter(item => item.recurrence);
  return {
    inspectionsTotal: inspections.length,
    inspectionsCompleted: completed.length,
    completionRatePercent: inspections.length ? round2((completed.length / inspections.length) * 100) : null,
    averageScore: scored.length ? round2(scored.reduce((sum, item) => sum + (item.score ?? 0), 0) / scored.length) : null,
    openOccurrences: openOccurrences.length,
    criticalOccurrences: criticalOccurrences.length,
    recurringOccurrences: recurringOccurrences.length,
    occurrenceRatePerInspection: completed.length ? round2(occurrences.length / completed.length) : null,
  };
}

export const EVOLUTION_WEEKDAYS = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
