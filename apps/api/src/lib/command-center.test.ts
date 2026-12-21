import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildAlerts, completeTrend, pendingGroups, percentChange, severityRank, sortAlerts, type AlertSource, type CCAlert } from './command-center';

const emptySource: AlertSource = {
  accountsOverdue: { count: 0, total: 0, nearestDueAt: null },
  accountsDueSoon: { count: 0, total: 0 },
  stockLow: { count: 0, items: [] },
  stockOut: { count: 0 },
  fiscalRejected: { count: 0, items: [] },
  fiscalPending: { count: 0 },
  fiscalContingency: { count: 0 },
  worker: { status: 'up', reason: null },
  whatsappLive: 1,
  ifoodFailing: null,
  bankUnreconciled: { count: 0 },
  bankAccounts: { count: 1 },
  ordersStalled: { count: 0, oldestMinutes: null },
  ddaOverdue: { count: 0, total: 0 },
  ddaUnidentified: { count: 0 },
  partners: { awaitingCredentials: [], testFailed: [], awaitingHomologation: [] },
};

test('percentChange computes the growth between periods and refuses to invent a comparison', () => {
  assert.equal(percentChange(110, 100), 10);
  assert.equal(percentChange(90, 100), -10);
  assert.equal(percentChange(50, 0), 100, 'nothing before, something now = full growth');
  assert.equal(percentChange(0, 0), null, 'both empty = no comparison, never a fake 0%');
  assert.equal(percentChange(123.456, 100), 23.5, 'one decimal, half-up rounding');
});

test('completeTrend fills the missing days with zeros in order', () => {
  const through = '2026-12-03T12:00:00.000Z';
  assert.deepEqual(
    completeTrend([{ day: '2026-12-01', total: 250 }, { day: '2026-12-03', total: 100 }], 3, through),
    [{ day: '2026-12-01', total: 250 }, { day: '2026-12-02', total: 0 }, { day: '2026-12-03', total: 100 }],
  );
  assert.deepEqual(completeTrend([], 2, through), [{ day: '2026-12-02', total: 0 }, { day: '2026-12-03', total: 0 }]);
});

test('buildAlerts returns nothing when every source is healthy', () => {
  assert.deepEqual(buildAlerts(emptySource), []);
});

test('buildAlerts derives the right severity and screen for each real source', () => {
  const source: AlertSource = {
    ...emptySource,
    stockOut: { count: 1 },
    stockLow: { count: 7, items: [{ name: 'Coca-Cola 350ml', stock: 8, minimum: 20 }] },
    accountsOverdue: { count: 2, total: 3900.5, nearestDueAt: '2026-12-01T00:00:00.000Z' },
    fiscalRejected: { count: 1, items: [{ number: '4587', kind: 'NFCE', error: 'Rejeição 204', createdAt: '2026-12-01T10:00:00.000Z' }] },
    worker: { status: 'down', reason: 'the worker heartbeat is stale' },
    whatsappLive: 0,
    ifoodFailing: { consecutiveFailures: 4, lastError: null },
    bankUnreconciled: { count: 3 },
    bankAccounts: { count: 0 },
    ordersStalled: { count: 2, oldestMinutes: 160 },
  };
  const alerts = buildAlerts(source);
  const byKey = new Map(alerts.map(alert => [alert.key, alert]));

  assert.equal(byKey.get('stock.out')?.severity, 'CRITICAL');
  assert.equal(byKey.get('stock.low')?.severity, 'HIGH', 'more than five products below the minimum raises the severity');
  assert.equal(byKey.get('stock.low')?.href, '/inventory');
  assert.equal(byKey.get('finance.overdue')?.severity, 'CRITICAL');
  assert.ok((byKey.get('finance.overdue')?.description ?? '').includes('3900.50'), 'the total appears formatted in the description');
  assert.equal(byKey.get('fiscal.rejected')?.href, '/fiscal');
  assert.ok((byKey.get('fiscal.rejected')?.description ?? '').includes('4587'), 'the rejected document number is in the description');
  assert.equal(byKey.get('monitor.worker-down')?.severity, 'CRITICAL');
  assert.equal(byKey.get('integration.whatsapp')?.href, '/whatsapp');
  assert.equal(byKey.get('integration.ifood')?.severity, 'HIGH', 'four failures in a row is a high alert');
  assert.equal(byKey.get('bank.unreconciled')?.href, '/bank-reconciliation');
  assert.equal(byKey.get('bank.no-accounts')?.severity, 'INFO');
  assert.equal(byKey.get('operation.stalled')?.href, '/monitor');
});

test('pendingGroups counts only categories that have alerts, with their critical count', () => {
  const alerts = buildAlerts({ ...emptySource, accountsOverdue: { count: 1, total: 100, nearestDueAt: null }, stockOut: { count: 2 }, stockLow: { count: 1, items: [{ name: 'Batata', stock: 2, minimum: 5 }] } });
  const groups = pendingGroups(alerts);
  assert.deepEqual(groups.map(group => group.category), ['FINANCE', 'STOCK']);
  const finance = groups.find(group => group.category === 'FINANCE')!;
  assert.equal(finance.total, 1);
  assert.equal(finance.critical, 1);
  const stock = groups.find(group => group.category === 'STOCK')!;
  assert.equal(stock.total, 2, 'stock.out and stock.low both belong to the stock group');
  assert.equal(stock.critical, 1, 'only the stock.out alert is critical');
});

test('dda problems surface as banking alerts with the right actions', () => {
  const alerts = buildAlerts({ ...emptySource, ddaOverdue: { count: 2, total: 450.9 }, ddaUnidentified: { count: 3 } });
  const byKey = new Map(alerts.map(alert => [alert.key, alert]));
  assert.equal(byKey.get('dda.overdue')?.severity, 'HIGH');
  assert.ok((byKey.get('dda.overdue')?.description ?? '').includes('450.90'));
  assert.equal(byKey.get('dda.overdue')?.href, '/banking');
  assert.equal(byKey.get('dda.unidentified')?.severity, 'MEDIUM');
});

test('RM Connect partner problems surface as integration alerts deep-linking the partner screen', () => {
  const alerts = buildAlerts({
    ...emptySource,
    partners: {
      awaitingCredentials: [{ slug: 'keeta', label: 'KEETA' }],
      testFailed: [{ slug: 'rappi', label: 'Rappi' }],
      awaitingHomologation: [{ slug: 'delivery-manager', label: 'Delivery Manager' }],
    },
  });
  const byKey = new Map(alerts.map(alert => [alert.key, alert]));
  assert.equal(byKey.get('rm-connect.test-failed')?.severity, 'HIGH');
  assert.ok((byKey.get('rm-connect.test-failed')?.title ?? '').includes('Rappi'), 'the partner label appears in the alert');
  assert.equal(byKey.get('rm-connect.test-failed')?.href, '/integrations?tab=marketplaces&partner=rappi');
  assert.equal(byKey.get('rm-connect.awaiting-credentials')?.severity, 'MEDIUM');
  assert.equal(byKey.get('rm-connect.awaiting-credentials')?.href, '/integrations?tab=marketplaces&partner=keeta');
  assert.equal(byKey.get('rm-connect.awaiting-homologation')?.severity, 'LOW');
  assert.equal(byKey.get('rm-connect.awaiting-homologation')?.href, '/integrations?tab=marketplaces&partner=delivery-manager');
});

test('sortAlerts orders by severity rank (critical first, informational last)', () => {
  const make = (severity: CCAlert['severity']): CCAlert => ({ key: severity, severity, category: 'OPERATION', origin: 'x', title: 't', description: 'd', impact: 'i', recommendation: 'r', href: '/h', actionLabel: 'a', createdAt: null });
  const sorted = sortAlerts([make('INFO'), make('CRITICAL'), make('MEDIUM')]);
  assert.deepEqual(sorted.map(alert => alert.severity), ['CRITICAL', 'MEDIUM', 'INFO']);
  assert.ok(severityRank.CRITICAL < severityRank.INFO);
});
