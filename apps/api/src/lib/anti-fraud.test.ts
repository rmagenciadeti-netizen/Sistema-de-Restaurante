import test from 'node:test';
import assert from 'node:assert/strict';
import { busiestWindow, detectFraudSignals, type FraudDataset } from './anti-fraud';

const empty: FraudDataset = { releases: [], cashClosures: [], refundReversals: [], reprints: [], stockLosses: [] };
const at = (hour: number) => `2026-12-1${Math.floor(hour / 24)}T${String(hour % 24).padStart(2, '0')}:00:00.000Z`;

test('a quiet dataset produces no signals and low risk', () => {
  const report = detectFraudSignals({ ...empty, cashClosures: [{ id: 'c1', actorUserId: 'u1', at: at(1), amount: -5, detail: 'quebra de 5 reais' }] });
  assert.equal(report.signals.length, 0);
  assert.equal(report.riskLevel, 'LOW');
  assert.equal(report.riskScore, 0);
});

test('flags repeated password releases for the same user inside 24 hours', () => {
  const releases = Array.from({ length: 6 }, (_, index) => ({ id: `r${index}`, actorUserId: 'u1', actorName: 'Maria', action: 'CANCEL_ORDER', at: at(10 + index), detail: 'cancelamento' }));
  const report = detectFraudSignals({ ...empty, releases });
  const signal = report.signals.find(item => item.rule === 'RELEASE_ABUSE');
  assert.ok(signal);
  assert.equal(signal?.severity, 'HIGH');
  assert.equal(signal?.count, 6);
  assert.equal(signal?.actorName, 'Maria');
  assert.equal(report.riskLevel, 'HIGH');
});

test('events spread beyond 24 hours are not grouped into one window', () => {
  const releases = [0, 30, 60].map((hour, index) => ({ id: `r${index}`, actorUserId: 'u1', action: 'DISCOUNT', at: at(hour), detail: 'desconto' }));
  const best = busiestWindow(releases);
  assert.equal(best?.items.length, 1);
  assert.equal(detectFraudSignals({ ...empty, releases }).signals.length, 0);
});

test('groups multiple cash shortages per actor and keeps small differences below tolerance out', () => {
  const cashClosures = [
    { id: 'c1', actorUserId: 'u1', at: at(23), amount: -30, detail: 'esperado 500, fechado 470' },
    { id: 'c2', actorUserId: 'u1', at: at(24), amount: -25, detail: 'esperado 400, fechado 375' },
    { id: 'c3', actorUserId: 'u2', at: at(25), amount: -4, detail: 'esperado 300, fechado 296' },
  ];
  const signals = detectFraudSignals({ ...empty, cashClosures }).signals.filter(item => item.rule === 'CASH_SHORTAGE');
  assert.equal(signals.length, 1);
  assert.equal(signals[0].actorUserId, 'u1');
  assert.equal(signals[0].severity, 'HIGH');
  assert.equal(signals[0].count, 2);
  assert.equal(signals[0].totalAmount, 55);
});

test('totals reversal amounts and escalates to high above the amount threshold', () => {
  const refundReversals = [
    { id: 't1', actorUserId: 'u3', at: at(12), amount: 300, detail: 'TEF desfeito' },
    { id: 't2', actorUserId: 'u3', at: at(13), amount: 250, detail: 'TEF desfeito' },
  ];
  const signal = detectFraudSignals({ ...empty, refundReversals }).signals.find(item => item.rule === 'REFUND_REVERSAL');
  assert.equal(signal?.severity, 'HIGH');
  assert.equal(signal?.totalAmount, 550);
  const report = detectFraudSignals({ ...empty, reprints: Array.from({ length: 3 }, (_, index) => ({ id: `p${index}`, actorUserId: 'u4', at: at(9 + index), detail: 'reimpressão' })) });
  assert.equal(report.signals.find(item => item.rule === 'RECEIPT_REPRINT')?.severity, 'MEDIUM');
});

test('flags concentrated stock losses by value even with a single movement', () => {
  const report = detectFraudSignals({ ...empty, stockLosses: [{ id: 's1', actorUserId: 'u5', at: at(8), amount: 1500, detail: 'ajuste de estoque' }] });
  const signal = report.signals.find(item => item.rule === 'STOCK_SHRINKAGE');
  assert.equal(signal?.severity, 'HIGH');
  assert.equal(report.evaluated.stockLosses, 1);
});
