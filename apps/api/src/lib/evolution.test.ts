import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMovementForecast, planDeliveryRoutes, predictCustomer, qualityIndicators, scoreSuppliers, simulateScenario, simulateScenarios, type CustomerOrder, type SupplierPurchase } from './evolution';

test('business simulator: baseline, price/cost/promotion/hire effects and zero-revenue boundary', () => {
  const baseline = { revenue: 100_000, variableCost: 40_000, fixedCost: 30_000 };
  const current = simulateScenario(baseline, { label: 'Atual' });
  assert.equal(current.revenue, 100_000);
  assert.equal(current.grossProfit, 60_000);
  assert.equal(current.operatingResult, 30_000);
  assert.equal(current.contributionMarginPercent, 60);
  assert.equal(current.breakEvenRevenue, 50_000);

  const price = simulateScenario(baseline, { label: 'Preço +10%', priceChangePercent: 10 });
  assert.equal(price.revenue, 110_000);
  assert.equal(price.variableCost, 40_000);
  assert.equal(price.operatingResult, 40_000);

  const cost = simulateScenario(baseline, { label: 'Custo +10%', costChangePercent: 10 });
  assert.equal(cost.variableCost, 44_000);
  assert.equal(cost.operatingResult, 26_000);

  const promo = simulateScenario(baseline, { label: 'Promoção', discountPercent: 10, promotionLiftPercent: 20 });
  // revenue 100000 * 1.2 * 0.9 = 108000; variable 40000 * 1.2 = 48000
  assert.equal(promo.revenue, 108_000);
  assert.equal(promo.variableCost, 48_000);

  const hire = simulateScenario(baseline, { label: 'Contratação', hires: { count: 2, monthlyCostPerHire: 2_500 } });
  assert.equal(hire.fixedCost, 35_000);
  assert.equal(hire.operatingResult, 25_000);

  const fullDiscount = simulateScenario(baseline, { label: 'Desconto total', discountPercent: 100 });
  assert.equal(fullDiscount.revenue, 0);
  assert.equal(fullDiscount.netMarginPercent, null);
  assert.equal(fullDiscount.breakEvenRevenue, null);

  const zeroBase = simulateScenario({ revenue: 0, variableCost: 0, fixedCost: 1_000 }, { label: 'Sem vendas' });
  assert.equal(zeroBase.breakEvenRevenue, null);
  assert.equal(zeroBase.deltaOperatingResultPercent, 0);
  assert.ok(zeroBase.warnings.length > 0);

  const compared = simulateScenarios(baseline, [{ label: 'A', priceChangePercent: 5 }, { label: 'B', volumeChangePercent: -10 }]);
  assert.equal(compared.baseline.label, 'Cenário atual');
  assert.equal(compared.scenarios.length, 2);
  assert.equal(compared.scenarios[0].deltaOperatingResult, 5_000);
  assert.equal(compared.scenarios[1].deltaOperatingResult, -6_000);

  assert.throws(() => simulateScenario(baseline, { label: 'Bad', discountPercent: 101 }), RangeError);
  assert.throws(() => simulateScenario(baseline, { label: 'Bad', hires: { count: 1.5, monthlyCostPerHire: 100 } }), RangeError);
  assert.throws(() => simulateScenario({ revenue: -1, variableCost: 0, fixedCost: 0 }, { label: 'Bad' }), RangeError);
});

test('movement forecast: insufficient history is explicit and staff suggestion obeys the reference', () => {
  const now = new Date('2027-01-10T12:00:00Z');
  const orders = Array.from({ length: 6 }, (_, index) => ({
    createdAt: new Date(now.getTime() - index * 86_400_000),
    total: 50,
    status: 'COMPLETED',
  }));
  const forecast = buildMovementForecast(orders, { now, ordersPerStaffHour: 4 });
  assert.equal(forecast.hasEnoughData, false);
  const empty = buildMovementForecast([], { now });
  assert.equal(empty.hasEnoughData, false);
  assert.equal(empty.peakHours.length, 0);
  assert.equal(empty.accuracyPercent, null);
  assert.equal(empty.nextDays.every(day => day.expectedOrders === 0), true);

  // 14 days, 8 orders per day at 12:00 -> weekdays near today have 12:00 averages
  const history = Array.from({ length: 14 }, (_, day) => Array.from({ length: 8 }, () => ({
    createdAt: new Date(now.getTime() - day * 86_400_000),
    total: 25,
    status: 'COMPLETED',
  }))).flat();
  const enough = buildMovementForecast(history, { now, ordersPerStaffHour: 4 });
  assert.equal(enough.hasEnoughData, true);
  const suggestion = enough.staffSuggestions.find(item => item.weekday === now.getUTCDay() && item.hour === 12);
  assert.ok(suggestion);
  assert.equal(suggestion!.suggestedStaff, 2);
});

test('customer 360: return probability, segments and favorite product with no orders boundary', () => {
  const now = new Date('2027-01-10T12:00:00Z');
  const empty = predictCustomer([], now);
  assert.equal(empty.hasOrders, false);
  assert.equal(empty.returnProbability, 0);
  assert.equal(empty.segment, 'SEM_HISTORICO');

  const orders: CustomerOrder[] = [
    { id: '1', createdAt: new Date('2026-11-01T12:00:00Z'), total: 100, items: [{ productId: 'p1', name: 'Pizza', quantity: 1 }] },
    { id: '2', createdAt: new Date('2026-11-15T12:00:00Z'), total: 120, items: [{ productId: 'p1', name: 'Pizza', quantity: 2 }] },
    { id: '3', createdAt: new Date('2027-01-05T12:00:00Z'), total: 80, items: [{ productId: 'p2', name: 'Suco', quantity: 1 }] },
  ];
  const profile = predictCustomer(orders, now);
  assert.equal(profile.totalOrders, 3);
  assert.equal(profile.lifetimeValue, 300);
  assert.equal(profile.averageTicket, 100);
  assert.equal(profile.daysSinceLastOrder, 5);
  assert.equal(profile.favoriteProduct?.productId, 'p1');
  assert.equal(profile.favoriteProduct?.quantity, 3);
  assert.ok(profile.returnProbability > 50 && profile.returnProbability <= 100);
  assert.equal(profile.segment, 'ATIVO');
  assert.ok(profile.nextOrderLikelyAt);

  const old = predictCustomer([orders[0]], new Date('2027-06-01T12:00:00Z'));
  assert.equal(old.segment, 'INATIVO');
  assert.ok(old.returnProbability <= 25);
});

test('supplier scorecard: spend, lead time, on-time null without due date and price variation', () => {
  const purchases: SupplierPurchase[] = [
    { supplierId: 's1', supplierName: 'Fornecedor A', status: 'RECEIVED', total: 200, dueAt: new Date('2027-01-05T00:00:00Z'), createdAt: new Date('2027-01-01T00:00:00Z'), receivedAt: new Date('2027-01-04T00:00:00Z'), items: [{ ingredientId: 'i1', ingredientName: 'Queijo', quantity: 10, unitCost: 10 }] },
    { supplierId: 's1', supplierName: 'Fornecedor A', status: 'RECEIVED', total: 240, dueAt: null, createdAt: new Date('2027-01-06T00:00:00Z'), receivedAt: new Date('2027-01-09T00:00:00Z'), items: [{ ingredientId: 'i1', ingredientName: 'Queijo', quantity: 10, unitCost: 12 }] },
    { supplierId: 's2', supplierName: 'Fornecedor B', status: 'CANCELLED', total: 100, dueAt: null, createdAt: new Date('2027-01-02T00:00:00Z'), receivedAt: null, items: [] },
  ];
  const scores = scoreSuppliers(purchases);
  const a = scores.find(item => item.supplierId === 's1')!;
  const b = scores.find(item => item.supplierId === 's2')!;
  assert.equal(a.totalSpend, 440);
  assert.equal(a.receivedOrders, 2);
  assert.equal(a.onTimeRatePercent, 100);
  assert.equal(a.averageLeadTimeDays, 3);
  assert.equal(a.priceVariationPercent, 20);
  assert.equal(a.priceHistory[0].lastUnitCost, 12);
  assert.equal(a.priceHistory[0].averageUnitCost, 11);
  assert.ok(a.score !== null);
  assert.equal(b.cancelledOrders, 1);
  assert.equal(b.onTimeRatePercent, null);
  assert.equal(b.score, null);
  assert.equal(scoreSuppliers([]).length, 0);
});

test('delivery route plan: groups by zone, orders oldest first and never invents ETA', () => {
  const now = new Date('2027-01-10T12:00:00Z');
  const plan = planDeliveryRoutes([
    { orderId: 'o1', code: '1', zoneId: 'z1', zoneName: 'Centro', estimatedMinutes: 25, createdAt: new Date('2027-01-10T11:00:00Z'), dispatchedAt: new Date('2027-01-10T11:30:00Z'), status: 'DISPATCHED', address: 'Rua A' },
    { orderId: 'o2', code: '2', zoneId: 'z1', zoneName: 'Centro', estimatedMinutes: 25, createdAt: new Date('2027-01-10T11:10:00Z'), dispatchedAt: null, status: 'PENDING', address: 'Rua B' },
    { orderId: 'o3', code: '3', zoneId: 'z2', zoneName: 'Bairro', estimatedMinutes: null, createdAt: new Date('2027-01-10T11:20:00Z'), dispatchedAt: new Date('2027-01-10T11:25:00Z'), status: 'ACCEPTED', address: 'Rua C' },
    { orderId: 'o4', code: '4', zoneId: null, zoneName: null, estimatedMinutes: null, createdAt: new Date('2027-01-10T11:55:00Z'), dispatchedAt: null, status: 'PENDING', address: null },
    { orderId: 'o5', code: '5', zoneId: 'z1', zoneName: 'Centro', estimatedMinutes: 25, createdAt: new Date('2027-01-10T10:00:00Z'), dispatchedAt: null, status: 'DELIVERED', address: 'Rua D' },
  ], now);
  assert.equal(plan.groups.length, 3);
  assert.equal(plan.groups[0].zoneName, 'Centro');
  assert.equal(plan.groups[0].jobs.length, 2);
  assert.equal(plan.groups[0].jobs[0].orderId, 'o2');
  assert.equal(plan.groups[0].jobs[0].waitingMinutes, 50);
  assert.equal(plan.groups[0].jobs[1].suggestedSequence, 2);
  assert.equal(plan.unassignedZone, 1);
  assert.equal(plan.groups.find(group => group.zoneId === 'z2')?.estimatedMinutes, null);
  assert.equal(plan.oldestWaitingMinutes, 50);
});

test('quality indicators: rates are null without denominator and counts reflect open/recurring occurrences', () => {
  const inspections = [
    { status: 'COMPLETED', score: 80, completedAt: new Date(), scheduledFor: new Date() },
    { status: 'COMPLETED', score: 90, completedAt: new Date(), scheduledFor: new Date() },
    { status: 'PENDING', score: null, completedAt: null, scheduledFor: new Date() },
  ];
  const occurrences = [
    { severity: 'CRITICAL', status: 'OPEN', recurrence: true, createdAt: new Date() },
    { severity: 'LOW', status: 'RESOLVED', recurrence: false, createdAt: new Date() },
  ];
  const result = qualityIndicators(inspections, occurrences);
  assert.equal(result.inspectionsCompleted, 2);
  assert.equal(result.completionRatePercent, 66.67);
  assert.equal(result.averageScore, 85);
  assert.equal(result.openOccurrences, 1);
  assert.equal(result.criticalOccurrences, 1);
  assert.equal(result.recurringOccurrences, 1);
  assert.equal(result.occurrenceRatePerInspection, 1);
  const empty = qualityIndicators([], []);
  assert.equal(empty.completionRatePercent, null);
  assert.equal(empty.averageScore, null);
  assert.equal(empty.occurrenceRatePerInspection, null);
});
