// DDA (Débito Direto Autorizado) — pure matching helpers. The routes keep the database work; everything here runs
// on plain data so the identification, dedupe and payable-draft rules are unit-tested without a database.

export type DdaBoletoStatus = 'PENDING' | 'IDENTIFIED' | 'LINKED' | 'PAID' | 'OVERDUE' | 'CANCELLED' | 'DUPLICATE';

export const DDA_STATUS_LABEL: Record<DdaBoletoStatus, string> = {
  PENDING: 'Não identificado',
  IDENTIFIED: 'Fornecedor identificado',
  LINKED: 'Conta a pagar gerada',
  PAID: 'Pago (conciliado)',
  OVERDUE: 'Vencido',
  CANCELLED: 'Cancelado',
  DUPLICATE: 'Duplicado',
};

export type DdaBoletoInput = {
  typeableLine?: string | null;
  barcode?: string | null;
  ourNumber?: string | null;
  titleId?: string | null;
  originalAmount: number;
  currentAmount?: number | null;
  interestAmount?: number | null;
  penaltyAmount?: number | null;
  discountAmount?: number | null;
  dueAt?: string | null;
  beneficiaryDocument?: string | null;
  beneficiaryName?: string | null;
  issuerBank?: string | null;
  status?: string;
};

// Fields the ingestion/webhook routes carry beyond the numeric core (they belong to the same row shape).
export type DdaBoletoExtras = {
  payerName?: string | null;
  payerDocument?: string | null;
  issuedAt?: string | null;
  instructions?: string | null;
  issuerBank?: string | null;
  provider?: string | null;
  unitId?: string | null;
};

// Prisma returns Decimal objects; the pure helpers only do arithmetic on numbers. `num()` accepts both.
type NumericLike = number | { toNumber(): number } | null | undefined;
const num = (value: NumericLike): number => (value == null ? 0 : typeof value === 'number' ? value : value.toNumber());

// Adapts a Prisma DdaBoleto row (Decimal fields) to the pure input shape.
export function boletoToInput(row: {
  typeableLine: string; barcode: string | null; ourNumber: string | null; titleId: string | null;
  originalAmount: NumericLike; currentAmount: NumericLike; interestAmount: NumericLike; penaltyAmount: NumericLike; discountAmount: NumericLike;
  dueAt: Date | null; beneficiaryName: string | null; beneficiaryDocument: string | null; issuerBank: string | null; status: string;
}): DdaBoletoInput {
  return {
    typeableLine: row.typeableLine, barcode: row.barcode, ourNumber: row.ourNumber, titleId: row.titleId,
    originalAmount: num(row.originalAmount), currentAmount: row.currentAmount == null ? null : num(row.currentAmount),
    interestAmount: num(row.interestAmount), penaltyAmount: num(row.penaltyAmount), discountAmount: num(row.discountAmount),
    dueAt: row.dueAt ? row.dueAt.toISOString() : null,
    beneficiaryName: row.beneficiaryName, beneficiaryDocument: row.beneficiaryDocument, issuerBank: row.issuerBank, status: row.status,
  };
}

// Digits-only view of a fiscal document (CNPJ/CPF), so matching ignores punctuation.
export const onlyDigits = (value: string | null | undefined): string => (value ?? '').replace(/\D/g, '');

// Dedupe key of a boleto: the typeable line is the universal identifier. The barcode derives from the same number,
// so it normalizes to the same key; ourNumber/titleId alone never identify a boleto across institutions.
export function dedupeKeyOf(input: Pick<DdaBoletoInput, 'typeableLine' | 'barcode'>): string | null {
  const digits = onlyDigits(input.typeableLine ?? input.barcode ?? '');
  return digits.length >= 36 ? digits : null;
}

// Does the incoming boleto duplicate one already stored? Compares normalized keys.
export function duplicateProblem(existingKeys: Iterable<string>, incoming: Pick<DdaBoletoInput, 'typeableLine' | 'barcode'>): boolean {
  const key = dedupeKeyOf(incoming);
  if (!key) return false;
  for (const existing of existingKeys) if (existing === key) return true;
  return false;
}

// Does this supplier match the boleto's beneficiary? The document is the only reliable key; when both sides have
// one, they must be equal (digits-only). Names alone never match — the UI asks for confirmation instead.
export function supplierMatches(supplierDocument: string | null | undefined, beneficiaryDocument: string | null | undefined): boolean {
  const supplier = onlyDigits(supplierDocument);
  const beneficiary = onlyDigits(beneficiaryDocument);
  if (supplier.length < 11 || beneficiary.length < 11) return false;
  return supplier === beneficiary;
}

// Best supplier candidate for a boleto: exact document match wins; otherwise candidates sharing the same CNPJ root
// (first 8 digits — same company, different branch) come back flagged for human confirmation.
export function rankSuppliers<T extends { id: string; name: string; document: string | null }>(suppliers: T[], beneficiaryDocument: string | null | undefined): { exact: T | null; sameRoot: T[] } {
  const beneficiary = onlyDigits(beneficiaryDocument);
  if (beneficiary.length < 11) return { exact: null, sameRoot: [] };
  let exact: T | null = null;
  const sameRoot: T[] = [];
  for (const supplier of suppliers) {
    const document = onlyDigits(supplier.document);
    if (document === beneficiary) { exact = supplier; break; }
    if (document.length >= 12 && beneficiary.length >= 12 && document.slice(0, 8) === beneficiary.slice(0, 8)) sameRoot.push(supplier);
  }
  return { exact, sameRoot: sameRoot.slice(0, 5) };
}

// Settled value of the boleto: current amount when the institution informs it, otherwise original + interest +
// penalty − discount. Never invents fees the source did not send.
export function settledValue(input: Pick<DdaBoletoInput, 'currentAmount' | 'originalAmount' | 'interestAmount' | 'penaltyAmount' | 'discountAmount'>): number {
  if (input.currentAmount != null) return Math.round(input.currentAmount * 100) / 100;
  const value = (input.originalAmount ?? 0) + (input.interestAmount ?? 0) + (input.penaltyAmount ?? 0) - (input.discountAmount ?? 0);
  return Math.round(value * 100) / 100;
}

// Draft of the accounts-payable entry the DDA boleto generates (the route turns this into a FinancialEntry).
export type PayableDraft = {
  description: string;
  amount: number;
  dueAt: string | null;
  documentNumber: string | null;
  notes: string;
  supplierId: string | null;
};

export function payableDraft(input: DdaBoletoInput, supplierId: string | null): PayableDraft {
  const settled = settledValue(input);
  const reference = dedupeKeyOf(input);
  return {
    description: input.beneficiaryName ? `DDA · ${input.beneficiaryName}` : 'DDA · boleto registrado',
    amount: settled,
    dueAt: input.dueAt ?? null,
    documentNumber: input.titleId ?? input.ourNumber ?? null,
    notes: `Gerado pelo DDA${input.issuerBank ? ` (${input.issuerBank})` : ''}. Linha digitável ${reference ?? 'não informada'}.`,
    supplierId,
  };
}

// Does a payable entry already exist for this boleto? Matches on the document number (our number/title id) and,
// when present, the supplier + DDA prefix — the same boleto never generates two entries.
export function payableAlreadyExists(entry: { documentNumber: string | null; supplierId: string | null; description: string } | null, input: DdaBoletoInput, supplierId: string | null): boolean {
  if (!entry) return false;
  const ownReference = input.titleId ?? input.ourNumber ?? null;
  if (ownReference && entry.documentNumber && entry.documentNumber === ownReference) return true;
  if (supplierId && entry.supplierId === supplierId && entry.description.startsWith('DDA · ')) return true;
  return false;
}

// Reconciliation: does a bank statement line pay this boleto? The statement text usually carries the typeable line
// or the barcode; the amount must equal the settled value within cents (partial payments are NOT auto-matched).
export function statementPaysBoleto(statementText: string | null | undefined, amount: number, input: DdaBoletoInput): boolean {
  const text = (statementText ?? '').replace(/\D/g, '');
  const key = dedupeKeyOf(input);
  if (!key || !text.includes(key)) return false;
  return Math.abs(amount - settledValue(input)) < 0.01;
}