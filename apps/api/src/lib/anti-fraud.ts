// Operational fraud/risk signals computed from real records (password releases, cash closures, reversals, reprints, stock losses).
// Pure and deterministic: callers pass the normalized records already filtered by tenant and period.
export type FraudSeverity = 'LOW' | 'MEDIUM' | 'HIGH';
export type FraudSignalRule = 'RELEASE_ABUSE' | 'CASH_SHORTAGE' | 'REFUND_REVERSAL' | 'RECEIPT_REPRINT' | 'STOCK_SHRINKAGE';

export type FraudEvent = { id: string; actorUserId: string | null; actorName?: string | null; at: string; amount?: number; detail: string };
export type FraudDataset = {
  releases: (FraudEvent & { action: string })[];
  cashClosures: FraudEvent[];
  refundReversals: FraudEvent[];
  reprints: FraudEvent[];
  stockLosses: FraudEvent[];
};
export type FraudThresholds = {
  release: { medium: number; high: number };
  cashTolerance: number; cashShortageHigh: number; cashShortageHighCount: number;
  reversal: { medium: number; high: number; highAmount: number };
  reprint: { medium: number; high: number };
  stockLoss: { medium: number; high: number; highValue: number };
};
export type FraudSignal = {
  id: string; rule: FraudSignalRule; severity: FraudSeverity; score: number; actorUserId: string | null; actorName: string | null;
  title: string; explanation: string; recommendation: string; windowStart: string; windowEnd: string; count: number; totalAmount: number;
  evidence: FraudEvent[];
};
export type FraudReport = { signals: FraudSignal[]; riskScore: number; riskLevel: 'LOW' | 'MEDIUM' | 'HIGH'; bySeverity: Record<FraudSeverity, number>; evaluated: Record<keyof FraudDataset, number> };

export const FRAUD_THRESHOLDS: FraudThresholds = {
  release: { medium: 3, high: 6 },
  cashTolerance: 10, cashShortageHigh: 50, cashShortageHighCount: 2,
  reversal: { medium: 2, high: 4, highAmount: 500 },
  reprint: { medium: 3, high: 8 },
  stockLoss: { medium: 3, high: 5, highValue: 1000 },
};
const WINDOW_MS = 24 * 60 * 60 * 1000;
const severityScore: Record<FraudSeverity, number> = { LOW: 20, MEDIUM: 45, HIGH: 75 };

const round2 = (value: number) => Math.round(value * 100) / 100;

// Largest group of events inside a rolling 24h window, per actor.
export function busiestWindow<T extends { actorUserId: string | null; at: string }>(events: T[]): { actorUserId: string | null; items: T[] } | null {
  const byActor = new Map<string, T[]>();
  for (const event of events) {
    const key = event.actorUserId ?? 'unknown';
    byActor.set(key, [...(byActor.get(key) ?? []), event]);
  }
  let best: { actorUserId: string | null; items: T[] } | null = null;
  for (const [key, list] of byActor) {
    const sorted = [...list].sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());
    let start = 0;
    for (let end = 0; end < sorted.length; end += 1) {
      while (new Date(sorted[end].at).getTime() - new Date(sorted[start].at).getTime() > WINDOW_MS) start += 1;
      const windowItems = sorted.slice(start, end + 1);
      if (!best || windowItems.length > best.items.length) best = { actorUserId: key === 'unknown' ? null : key, items: windowItems };
    }
  }
  return best;
}

function buildSignal(rule: FraudSignalRule, severity: FraudSeverity, title: string, explanation: string, recommendation: string, items: FraudEvent[], totalAmount = 0): FraudSignal {
  const actorUserId = items[0]?.actorUserId ?? null;
  const actorName = items[0]?.actorName ?? null;
  const times = items.map(item => new Date(item.at).getTime()).sort((a, b) => a - b);
  return {
    id: `${rule}:${actorUserId ?? 'unknown'}`, rule, severity, score: severityScore[severity], actorUserId, actorName, title, explanation, recommendation,
    windowStart: new Date(times[0] ?? Date.now()).toISOString(), windowEnd: new Date(times[times.length - 1] ?? Date.now()).toISOString(),
    count: items.length, totalAmount: round2(totalAmount), evidence: items.slice(-20),
  };
}

export function detectFraudSignals(data: FraudDataset, thresholds: FraudThresholds = FRAUD_THRESHOLDS): FraudReport {
  const signals: FraudSignal[] = [];

  for (const action of ['CANCEL_ORDER', 'DISCOUNT', 'CASH_WITHDRAWAL', 'CLOSE_CASH']) {
    const window = busiestWindow(data.releases.filter(item => item.action === action));
    if (!window || window.items.length < thresholds.release.medium) continue;
    const count = window.items.length;
    const severity: FraudSeverity = count >= thresholds.release.high ? 'HIGH' : 'MEDIUM';
    const labels: Record<string, string> = { CANCEL_ORDER: 'cancelamentos', DISCOUNT: 'descontos', CASH_WITHDRAWAL: 'sangrias', CLOSE_CASH: 'fechamentos de caixa' };
    signals.push(buildSignal('RELEASE_ABUSE', severity, `Liberação repetida de ${labels[action]}`,
      `${count} liberações de ${labels[action]} pelo mesmo usuário em até 24 horas.`,
      'Revisar as autorizações com o gerente e confirmar se cada liberação tem justificativa e comprovante.', window.items));
  }

  const shortages = data.cashClosures.filter(item => (item.amount ?? 0) < -thresholds.cashTolerance);
  if (shortages.length) {
    const byActor = new Map<string, FraudEvent[]>();
    for (const item of shortages) byActor.set(item.actorUserId ?? 'unknown', [...(byActor.get(item.actorUserId ?? 'unknown') ?? []), item]);
    for (const items of byActor.values()) {
      const total = items.reduce((sum, item) => sum + Math.abs(item.amount ?? 0), 0);
      const severity: FraudSeverity = items.length >= thresholds.cashShortageHighCount || total >= thresholds.cashShortageHigh ? 'HIGH' : 'MEDIUM';
      signals.push(buildSignal('CASH_SHORTAGE', severity, 'Falta de caixa no fechamento',
        `${items.length} fechamento(s) com falta de caixa, totalizando ${round2(total).toFixed(2)}.`,
        'Conferir contagem, sangrias e comprovantes dos turnos afetados antes de responsabilizar o operador.', items, total));
    }
  }

  const reversalWindow = busiestWindow(data.refundReversals);
  if (reversalWindow && reversalWindow.items.length >= thresholds.reversal.medium) {
    const total = reversalWindow.items.reduce((sum, item) => sum + Math.abs(item.amount ?? 0), 0);
    const severity: FraudSeverity = reversalWindow.items.length >= thresholds.reversal.high || total >= thresholds.reversal.highAmount ? 'HIGH' : 'MEDIUM';
    signals.push(buildSignal('REFUND_REVERSAL', severity, 'Estornos e reversões repetidos',
      `${reversalWindow.items.length} estorno(s)/reversão(ões) pelo mesmo usuário em até 24 horas, somando ${round2(total).toFixed(2)}.`,
      'Conferir se os estornos têm solicitação do cliente, comprovante da adquirente e mercadoria devolvida.', reversalWindow.items, total));
  }

  const reprintWindow = busiestWindow(data.reprints);
  if (reprintWindow && reprintWindow.items.length >= thresholds.reprint.medium) {
    const severity: FraudSeverity = reprintWindow.items.length >= thresholds.reprint.high ? 'HIGH' : 'MEDIUM';
    signals.push(buildSignal('RECEIPT_REPRINT', severity, 'Reimpressões de comprovante acima do normal',
      `${reprintWindow.items.length} reimpressões pelo mesmo usuário em até 24 horas.`,
      'Comparar as reimpressões com as vendas originais para descartar duplicidade no caixa.', reprintWindow.items));
  }

  const lossWindow = busiestWindow(data.stockLosses);
  if (lossWindow && (lossWindow.items.length >= thresholds.stockLoss.medium || lossWindow.items.some(item => Math.abs(item.amount ?? 0) >= thresholds.stockLoss.highValue))) {
    const total = lossWindow.items.reduce((sum, item) => sum + Math.abs(item.amount ?? 0), 0);
    const severity: FraudSeverity = lossWindow.items.length >= thresholds.stockLoss.high || total >= thresholds.stockLoss.highValue ? 'HIGH' : 'MEDIUM';
    signals.push(buildSignal('STOCK_SHRINKAGE', severity, 'Perdas e ajustes de estoque concentrados',
      `${lossWindow.items.length} perda(s)/ajuste(s) de estoque pelo mesmo usuário em até 24 horas, somando ${round2(total).toFixed(2)} em custo.`,
      'Auditar contagens, notas de descarte e fichas técnicas dos itens ajustados.', lossWindow.items, total));
  }

  signals.sort((a, b) => b.score - a.score || b.count - a.count);
  const riskScore = Math.min(100, signals.reduce((sum, signal) => sum + signal.score, 0));
  const bySeverity: Record<FraudSeverity, number> = { LOW: 0, MEDIUM: 0, HIGH: 0 };
  for (const signal of signals) bySeverity[signal.severity] += 1;
  const riskLevel: FraudReport['riskLevel'] = bySeverity.HIGH > 0 || riskScore >= 75 ? 'HIGH' : riskScore >= 40 ? 'MEDIUM' : 'LOW';
  return {
    signals,
    riskScore,
    riskLevel,
    bySeverity,
    evaluated: { releases: data.releases.length, cashClosures: data.cashClosures.length, refundReversals: data.refundReversals.length, reprints: data.reprints.length, stockLosses: data.stockLosses.length },
  };
}
