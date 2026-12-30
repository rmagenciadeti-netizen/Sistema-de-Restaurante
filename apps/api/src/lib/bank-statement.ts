export type StatementLine = { date: string; amount: number; description: string };
export type ReconEntry = { id: string; type: 'INCOME' | 'EXPENSE'; amount: number; date: string; description: string };
export type ReconMatch = { line: StatementLine; entryId: string | null };

const round2 = (value: number) => Math.round(value * 100) / 100;
const DAY = 86_400_000;

// OFX amounts use a dot decimal; the sign already tells credit (+) from debit (-).
export function parseOfx(content: string): StatementLine[] {
  const lines: StatementLine[] = [];
  for (const block of content.split(/<STMTTRN>/i).slice(1)) {
    const field = (tag: string) => block.match(new RegExp(`<${tag}>([^<\\r\\n]*)`, 'i'))?.[1]?.trim() ?? '';
    const posted = field('DTPOSTED').match(/^(\d{4})(\d{2})(\d{2})/);
    const amount = Number(field('TRNAMT').replace(',', '.'));
    if (!posted || !Number.isFinite(amount)) continue;
    lines.push({ date: `${posted[1]}-${posted[2]}-${posted[3]}`, amount: round2(amount), description: field('MEMO') || field('NAME') || 'Lançamento' });
  }
  return lines;
}

// CSV with header "data;descricao;valor" (comma or semicolon; dd/mm/yyyy or yyyy-mm-dd; Brazilian or plain decimals).
export function parseStatementCsv(content: string): StatementLine[] {
  const rows = content.split(/\r?\n/).map(row => row.trim()).filter(Boolean);
  if (rows.length < 2) return [];
  const delimiter = rows[0].includes(';') ? ';' : ',';
  const head = rows[0].toLowerCase().split(delimiter).map(cell => cell.trim().replace(/^"|"$/g, ''));
  const col = (names: string[]) => head.findIndex(cell => names.some(name => cell.includes(name)));
  const dateCol = col(['data', 'date']); const valueCol = col(['valor', 'amount', 'value']); const descCol = col(['descri', 'hist', 'memo']);
  if (dateCol < 0 || valueCol < 0) return [];
  const out: StatementLine[] = [];
  for (const row of rows.slice(1)) {
    const cells = row.split(delimiter).map(cell => cell.trim().replace(/^"|"$/g, ''));
    const rawDate = cells[dateCol] ?? '';
    const date = /^\d{2}\/\d{2}\/\d{4}$/.test(rawDate) ? `${rawDate.slice(6)}-${rawDate.slice(3, 5)}-${rawDate.slice(0, 2)}` : /^\d{4}-\d{2}-\d{2}/.test(rawDate) ? rawDate.slice(0, 10) : '';
    const raw = (cells[valueCol] ?? '').replace(/[R$\s]/g, '');
    const amount = Number(raw.includes(',') ? raw.replace(/\./g, '').replace(',', '.') : raw);
    if (!date || !Number.isFinite(amount)) continue;
    out.push({ date, amount: round2(amount), description: descCol >= 0 ? cells[descCol] ?? '' : '' });
  }
  return out;
}

// One-to-one greedy match: same signed amount (income positive, expense negative), closest date within the tolerance. Each entry is used at most once.
export function matchStatement(lines: StatementLine[], entries: ReconEntry[], toleranceDays = 3): { matches: ReconMatch[]; unmatchedEntries: ReconEntry[] } {
  const used = new Set<string>();
  const matches = lines.map(line => {
    const at = new Date(`${line.date}T12:00:00Z`).getTime();
    let best: ReconEntry | null = null; let bestGap = Infinity;
    for (const entry of entries) {
      if (used.has(entry.id)) continue;
      const signed = entry.type === 'INCOME' ? entry.amount : -entry.amount;
      if (round2(signed) !== line.amount) continue;
      const gap = Math.abs(new Date(`${entry.date}T12:00:00Z`).getTime() - at) / DAY;
      if (gap <= toleranceDays && gap < bestGap) { best = entry; bestGap = gap; }
    }
    if (best) used.add(best.id);
    return { line, entryId: best?.id ?? null };
  });
  return { matches, unmatchedEntries: entries.filter(entry => !used.has(entry.id)) };
}

export type DivergenceType = 'FEE_DIVERGENCE' | 'PARTIAL_RECEIPT' | 'DUPLICATE_PAYMENT' | 'UNMATCHED_LINE' | 'UNMATCHED_ENTRY';
export type Divergence = {
  type: DivergenceType;
  line?: StatementLine;
  entryId?: string | null;
  expected?: number;
  received?: number;
  difference?: number;
  suggestionEntryId?: string | null;
  explanation: string;
};
export type Reconciled = { matches: ReconMatch[]; unmatchedEntries: ReconEntry[]; divergences: Divergence[]; suggestedEntryIds: string[] };

const dayGap = (a: string, b: string) => Math.abs(new Date(`${a}T12:00:00Z`).getTime() - new Date(`${b}T12:00:00Z`).getTime()) / DAY;
const distance = (a: StatementLine, b: StatementLine) => Math.abs(new Date(`${a.date}T12:00:00Z`).getTime() - new Date(`${b.date}T12:00:00Z`).getTime());

// Full reconciliation: exact matches first (safe to confirm), then a classified diagnosis of every remaining line/entry.
// Suggestions never consume an entry for confirmation; they only point the operator to the probable cause.
export function reconcileStatement(
  lines: StatementLine[],
  entries: ReconEntry[],
  options: { toleranceDays?: number; maxFeeRate?: number } = {},
): Reconciled {
  const toleranceDays = options.toleranceDays ?? 3;
  const maxFeeRate = options.maxFeeRate ?? 0.15;
  const base = matchStatement(lines, entries, toleranceDays);
  const exactByLine = new Map<StatementLine, string>();
  base.matches.forEach((match, index) => { if (match.entryId) exactByLine.set(lines[index], match.entryId); });
  const usedExact = new Set(base.matches.flatMap(match => (match.entryId ? [match.entryId] : [])));
  const taken = new Set<string>(usedExact);
  const divergences: Divergence[] = [];
  const suggestedEntryIds: string[] = [];

  lines.forEach((line, index) => {
    if (base.matches[index].entryId) return;
    const twin = lines.findIndex((other, otherIndex) => otherIndex !== index && exactByLine.has(other) && other.amount === line.amount && distance(other, line) <= toleranceDays * DAY);
    if (twin >= 0) {
      divergences.push({
        type: 'DUPLICATE_PAYMENT', line, suggestionEntryId: exactByLine.get(lines[twin]) ?? null, received: line.amount,
        explanation: `Pagamento repetido: mesmo valor (${line.amount.toFixed(2)}) de outra linha já conciliada em ${lines[twin].date}.`,
      });
      return;
    }
    const signedEntries = entries.filter(entry => !taken.has(entry.id) && Math.sign(entry.type === 'INCOME' ? entry.amount : -entry.amount) === Math.sign(line.amount) && dayGap(entry.date, line.date) <= toleranceDays);
    let best: ReconEntry | null = null;
    for (const entry of signedEntries) {
      const signed = entry.type === 'INCOME' ? entry.amount : -entry.amount;
      const diff = round2(Math.abs(signed) - Math.abs(line.amount));
      if (diff <= 0) continue;
      const rate = diff / Math.abs(signed);
      if (rate > maxFeeRate && Math.abs(line.amount) < Math.abs(signed) * 0.2) continue;
      if (!best || dayGap(entry.date, line.date) < dayGap(best.date, line.date)) best = entry;
    }
    if (best) {
      const signed = best.type === 'INCOME' ? best.amount : -best.amount;
      const diff = round2(Math.abs(signed) - Math.abs(line.amount));
      const rate = diff / Math.abs(signed);
      const fee = rate <= maxFeeRate;
      taken.add(best.id); suggestedEntryIds.push(best.id);
      divergences.push({
        type: fee ? 'FEE_DIVERGENCE' : 'PARTIAL_RECEIPT', line, entryId: best.id, suggestionEntryId: best.id,
        expected: signed, received: line.amount, difference: diff,
        explanation: fee
          ? `Divergência de taxa: esperado ${signed.toFixed(2)}, recebido ${line.amount.toFixed(2)} (${(rate * 100).toFixed(2)}% de diferença) — confira a taxa do meio de pagamento.`
          : `Recebimento parcial: esperado ${signed.toFixed(2)}, recebido ${line.amount.toFixed(2)} — ${diff.toFixed(2)} em aberto.`,
      });
      return;
    }
    divergences.push({
      type: 'UNMATCHED_LINE', line, received: line.amount,
      explanation: line.amount > 0 ? `Recebimento sem venda/lançamento identificado: ${line.amount.toFixed(2)} em ${line.date} (${line.description}).` : `Débito sem lançamento identificado: ${line.amount.toFixed(2)} em ${line.date} (${line.description}).`,
    });
  });

  // Suggested entries are never consumed: they stay listed as entries without an exact statement line, and their divergence is already reported above.
  const unmatchedEntries = base.unmatchedEntries;
  const suggested = new Set(suggestedEntryIds);
  for (const entry of unmatchedEntries) {
    if (suggested.has(entry.id)) continue;
    const signed = entry.type === 'INCOME' ? entry.amount : -entry.amount;
    divergences.push({
      type: 'UNMATCHED_ENTRY', entryId: entry.id, expected: signed,
      explanation: entry.type === 'INCOME' ? `Venda/receita sem recebimento correspondente: ${signed.toFixed(2)} em ${entry.date}.` : `Despesa paga sem débito correspondente no extrato: ${signed.toFixed(2)} em ${entry.date}.`,
    });
  }
  return { matches: base.matches, unmatchedEntries, divergences, suggestedEntryIds };
}
