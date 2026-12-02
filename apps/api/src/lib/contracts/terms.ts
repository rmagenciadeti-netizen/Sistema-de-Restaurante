import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { addMonths, addonRecurringCents, PERIOD_MONTHS, toCents } from '../commercial';
import { ensureModuleCatalogOnce, isFeatureLinked } from '../module-catalog';
import type { BillingPeriodKey, ContractTerms } from './types';

type Db = Pick<Prisma.TransactionClient, 'tenant' | 'saaSPlan' | 'saaSModule' | 'tenantCommercialTerms'>;

// A module released by an addendum that is waiting for the signature is stored as blocked with this note (rule "activate after signature"); for the contract it is already contracted.
export const HELD_NOTE_PREFIX = 'Aguardando assinatura do aditivo';
export const PERIOD_LABEL: Record<BillingPeriodKey, string> = { MONTHLY: 'Mensal', QUARTERLY: 'Trimestral', SEMIANNUAL: 'Semestral', ANNUAL: 'Anual' };
export const PAYMENT_METHODS = ['PIX', 'Boleto bancário', 'Cartão de crédito', 'Transferência bancária', 'Débito em conta'] as const;

// ---- Dates as YYYY-MM-DD (the @db.Date columns come back as UTC midnight). ----
export const ymd = (date: Date | null | undefined) => (date ? date.toISOString().slice(0, 10) : null);
export const dateOnly = (value: string | null | undefined) => (value ? new Date(`${value}T00:00:00.000Z`) : null);
export const addMonthsYmd = (value: string, months: number) => addMonths(new Date(`${value}T00:00:00.000Z`), months).toISOString().slice(0, 10);
export const addDaysYmd = (value: string, days: number) => new Date(new Date(`${value}T00:00:00.000Z`).getTime() + days * 86_400_000).toISOString().slice(0, 10);
export const formatDateBr = (value: string | null | undefined) => (value ? value.split('-').reverse().join('/') : '—');
export const formatMoneyBr = (value: number) => `R$ ${value.toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;

// ---- Input of the "Condições comerciais" screen (what the license does not hold). ----
const dateField = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Data inválida').refine(value => !Number.isNaN(Date.parse(`${value}T00:00:00Z`)), 'Data inválida');
const money = z.number().min(0).max(10_000_000);
export const termsInput = z.object({
  setupDiscount: money.nullable(), setupPaymentDate: dateField.nullable(), firstMonthlyAmount: money.nullable(), firstMonthlyDueDate: dateField.nullable(),
  dueDay: z.number().int().min(1).max(31).nullable(), billingStartsAt: dateField.nullable(), paymentMethod: z.string().trim().max(60).nullable(),
  contractStartsAt: dateField.nullable(), indeterminateTerm: z.boolean(), termMonths: z.number().int().min(1).max(240).nullable(), autoRenew: z.boolean(),
  hasLoyalty: z.boolean(), loyaltyMonths: z.number().int().min(1).max(120).nullable(), loyaltyStartsAt: dateField.nullable(), loyaltyEndsAt: dateField.nullable(),
  loyaltyPenaltyPercent: z.number().min(0).max(100), notes: z.string().trim().max(1000).nullable(),
}).partial();
export type TermsInput = z.infer<typeof termsInput>;

export type TermsRow = NonNullable<Awaited<ReturnType<Db['tenantCommercialTerms']['findUnique']>>>;
export const serializeTermsRow = (row: TermsRow | null) => ({
  setupDiscount: row?.setupDiscount ? Number(row.setupDiscount) : null, setupPaymentDate: ymd(row?.setupPaymentDate), firstMonthlyAmount: row?.firstMonthlyAmount ? Number(row.firstMonthlyAmount) : null,
  firstMonthlyDueDate: ymd(row?.firstMonthlyDueDate), dueDay: row?.dueDay ?? null, billingStartsAt: ymd(row?.billingStartsAt), paymentMethod: row?.paymentMethod ?? '',
  contractStartsAt: ymd(row?.contractStartsAt), indeterminateTerm: row?.indeterminateTerm ?? true, termMonths: row?.termMonths ?? null, autoRenew: row?.autoRenew ?? true,
  hasLoyalty: row?.hasLoyalty ?? false, loyaltyMonths: row?.loyaltyMonths ?? null, loyaltyStartsAt: ymd(row?.loyaltyStartsAt), loyaltyEndsAt: ymd(row?.loyaltyEndsAt),
  loyaltyPenaltyPercent: row ? Number(row.loyaltyPenaltyPercent) : 30, notes: row?.notes ?? '',
});

// Loyalty end = start + months - 1 day, unless it was informed.
export function loyaltyEnd(startsAt: string | null, months: number | null, informed: string | null): string | null {
  if (informed) return informed;
  return startsAt && months ? addDaysYmd(addMonthsYmd(startsAt, months), -1) : null;
}

export function termsProblem(input: TermsInput, current: ReturnType<typeof serializeTermsRow>): string | null {
  const next = { ...current, ...input };
  if (next.hasLoyalty) {
    if (!next.loyaltyMonths) return 'Informe o período de fidelidade em meses.';
    if (!next.loyaltyStartsAt) return 'Informe a data de início da fidelidade.';
    const end = loyaltyEnd(next.loyaltyStartsAt, next.loyaltyMonths, next.loyaltyEndsAt);
    if (end && end < next.loyaltyStartsAt) return 'O fim da fidelidade deve ser posterior ao início.';
  }
  if (!next.indeterminateTerm && !next.termMonths) return 'Informe a duração do contrato em meses ou marque prazo indeterminado.';
  return null;
}

export async function saveCommercialTerms(db: Pick<Prisma.TransactionClient, 'tenantCommercialTerms'>, tenantId: string, input: TermsInput) {
  const data: Prisma.TenantCommercialTermsUncheckedUpdateInput = {};
  if (input.setupDiscount !== undefined) data.setupDiscount = input.setupDiscount === null ? null : new Prisma.Decimal(input.setupDiscount);
  if (input.setupPaymentDate !== undefined) data.setupPaymentDate = dateOnly(input.setupPaymentDate);
  if (input.firstMonthlyAmount !== undefined) data.firstMonthlyAmount = input.firstMonthlyAmount === null ? null : new Prisma.Decimal(input.firstMonthlyAmount);
  if (input.firstMonthlyDueDate !== undefined) data.firstMonthlyDueDate = dateOnly(input.firstMonthlyDueDate);
  if (input.dueDay !== undefined) data.dueDay = input.dueDay;
  if (input.billingStartsAt !== undefined) data.billingStartsAt = dateOnly(input.billingStartsAt);
  if (input.paymentMethod !== undefined) data.paymentMethod = input.paymentMethod || null;
  if (input.contractStartsAt !== undefined) data.contractStartsAt = dateOnly(input.contractStartsAt);
  if (input.indeterminateTerm !== undefined) data.indeterminateTerm = input.indeterminateTerm;
  if (input.termMonths !== undefined) data.termMonths = input.termMonths;
  if (input.autoRenew !== undefined) data.autoRenew = input.autoRenew;
  if (input.hasLoyalty !== undefined) data.hasLoyalty = input.hasLoyalty;
  if (input.loyaltyMonths !== undefined) data.loyaltyMonths = input.loyaltyMonths;
  if (input.loyaltyStartsAt !== undefined) data.loyaltyStartsAt = dateOnly(input.loyaltyStartsAt);
  if (input.loyaltyPenaltyPercent !== undefined) data.loyaltyPenaltyPercent = new Prisma.Decimal(input.loyaltyPenaltyPercent);
  if (input.notes !== undefined) data.notes = input.notes || null;
  const existing = await db.tenantCommercialTerms.findUnique({ where: { tenantId } });
  const merged = { ...serializeTermsRow(existing), ...input };
  // A disabled loyalty keeps no dates, so a stale period can never reach a contract.
  if (!merged.hasLoyalty) Object.assign(data, { loyaltyMonths: null, loyaltyStartsAt: null, loyaltyEndsAt: null });
  else data.loyaltyEndsAt = dateOnly(loyaltyEnd(merged.loyaltyStartsAt, merged.loyaltyMonths, input.loyaltyEndsAt ?? null));
  return db.tenantCommercialTerms.upsert({ where: { tenantId }, create: { ...(data as Omit<Prisma.TenantCommercialTermsUncheckedCreateInput, 'tenantId'>), tenantId }, update: data });
}

// ---- Loyalty penalty: Multa = parcelas restantes × mensalidade contratada × percentual (30% by default). ----
const lastDay = (year: number, month: number) => new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
// Installments still to fall due after `reference` (the day the cancellation takes effect) up to the end of the loyalty period.
export function remainingInstallments(loyaltyEndsAt: string, reference: string, dueDay: number | null): number {
  const end = new Date(`${loyaltyEndsAt}T00:00:00Z`); const ref = new Date(`${reference}T00:00:00Z`);
  if (Number.isNaN(end.getTime()) || Number.isNaN(ref.getTime()) || ref >= end) return 0;
  const day = dueDay ?? ref.getUTCDate();
  let count = 0;
  for (let year = ref.getUTCFullYear(), month = ref.getUTCMonth(); Date.UTC(year, month, 1) <= end.getTime(); month += 1) {
    if (month > 11) { month = 0; year += 1; }
    const due = Date.UTC(year, month, Math.min(day, lastDay(year, month)));
    if (due > ref.getTime() && due <= end.getTime()) count += 1;
  }
  return count;
}
export type LoyaltyPenalty = { applicable: boolean; reason: string | null; remainingInstallments: number; monthly: number; percent: number; amount: number };
export function loyaltyPenalty(terms: Pick<ContractTerms, 'loyalty' | 'recurring'>, reference: string): LoyaltyPenalty {
  const { loyalty, recurring } = terms;
  const none = (reason: string): LoyaltyPenalty => ({ applicable: false, reason, remainingInstallments: 0, monthly: recurring.monthly, percent: loyalty.penaltyPercent, amount: 0 });
  if (!loyalty.enabled) return none('O contrato não possui fidelidade: não há multa por quebra de fidelidade.');
  if (!loyalty.endsAt) return none('Período de fidelidade incompleto.');
  const remaining = remainingInstallments(loyalty.endsAt, reference, recurring.dueDay);
  if (remaining === 0) return none('A fidelidade já foi cumprida na data informada: não há multa.');
  // Never above the principal still owed (Código Civil, art. 412): with a percentage up to 100% this holds by construction.
  const cents = Math.round(remaining * toCents(recurring.monthly) * Math.min(100, loyalty.penaltyPercent) / 100);
  return { applicable: true, reason: null, remainingInstallments: remaining, monthly: recurring.monthly, percent: loyalty.penaltyPercent, amount: cents / 100 };
}

// ---- The commercial snapshot: license + modules + negotiated conditions. Same pricing primitives as the invoices (lib/commercial.ts). ----
export async function computeTerms(db: Db, tenantId: string, at = new Date()): Promise<{ terms: ContractTerms; hasLicense: boolean }> {
  await ensureModuleCatalogOnce();
  const tenant = await db.tenant.findUnique({ where: { id: tenantId }, select: { id: true, license: true, modules: true, commercialTerms: true } });
  if (!tenant) throw new Error('Company not found');
  const license = tenant.license; const raw = serializeTermsRow(tenant.commercialTerms);
  const plan = license?.planId ? await db.saaSPlan.findUnique({ where: { id: license.planId }, include: { prices: true, modules: true } }) : null;
  const catalog = (await db.saaSModule.findMany({ where: { status: { not: 'ARCHIVED' } }, orderBy: [{ category: 'asc' }, { name: 'asc' }] })).filter(item => isFeatureLinked(item.key));
  const period = (license?.billingPeriod ?? 'MONTHLY') as BillingPeriodKey; const months = PERIOD_MONTHS[period];
  const planPrice = license?.contractedPrice ?? plan?.prices.find(item => item.period === period)?.amount ?? null;
  const planCents = toCents(planPrice);
  const includedByPlan = new Set(plan?.modules.filter(item => !item.optional).map(item => item.moduleKey) ?? []);
  const optionalPrices = new Map(plan?.modules.filter(item => item.optional && item.priceOverride !== null).map(item => [item.moduleKey, item.priceOverride!]) ?? []);

  let addonsCents = 0;
  const modules = catalog.map(item => {
    const grant = tenant.modules.find(row => row.moduleKey === item.key);
    const included = Boolean(grant) && (grant!.source !== 'ADDON' || includedByPlan.has(item.key));
    const held = Boolean(grant?.blocked && grant.notes?.startsWith(HELD_NOTE_PREFIX));
    const blocked = Boolean(grant?.blocked) && !held;
    let value: number | null = null; let note = '';
    if (grant && !included) {
      // The contract states the nominal recurring price: the validity window and the temporary hold of the module do not change what was negotiated.
      const cents = addonRecurringCents({ ...grant, blocked: false, startsAt: null, endsAt: null, unitPrice: grant.unitPrice ?? optionalPrices.get(item.key) }, item, period, at);
      addonsCents += blocked ? 0 : cents;
      value = Math.round(cents / months) / 100;
      if (grant.free) note = 'Cortesia';
      else if (item.billing === 'ONE_TIME') note = `Taxa única ${formatMoneyBr(Number(grant.unitPrice ?? item.oneTimePrice))}`;
      else if (item.billing === 'FREE') note = 'Gratuito';
    } else if (included) { value = 0; note = 'Incluso no plano'; }
    const status = !grant ? 'Não contratado' : held ? 'Ativação após a assinatura do aditivo' : blocked ? 'Bloqueado' : grant.startsAt && grant.startsAt > at ? `A partir de ${formatDateBr(ymd(grant.startsAt))}` : grant.endsAt && grant.endsAt < at ? 'Encerrado' : 'Ativo';
    return { key: item.key, name: item.name, description: item.description ?? '', contracted: Boolean(grant), included, blocked, value, status, note };
  });

  const recurringCents = planCents + addonsCents;
  const discountPercent = Math.min(100, Math.max(0, Number(license?.discountPercent ?? 0)));
  const discountCents = Math.round(recurringCents * discountPercent / 100);
  const totalCents = recurringCents - discountCents;
  const activationFee = Number(license?.activationFee ?? 0);
  const setupFee = Number(license?.setupFee ?? 0) + activationFee;
  const setupDiscount = Math.min(setupFee, raw.setupDiscount ?? 0);
  const endsAt = !raw.indeterminateTerm && raw.contractStartsAt && raw.termMonths ? addDaysYmd(addMonthsYmd(raw.contractStartsAt, raw.termMonths), -1) : null;
  const terms: ContractTerms = {
    plan: { id: plan?.id ?? null, name: plan?.name ?? 'Assinatura personalizada' }, period, periodMonths: months, modules,
    setup: { fee: setupFee, discount: setupDiscount, final: Math.round((setupFee - setupDiscount) * 100) / 100, activationFee, paymentDate: raw.setupPaymentDate },
    recurring: {
      planPerPeriod: planCents / 100, addonsPerPeriod: addonsCents / 100, discountPercent, discountAmount: discountCents / 100, totalPerPeriod: totalCents / 100, monthly: Math.round(totalCents / months) / 100,
      firstAmount: raw.firstMonthlyAmount, firstDueDate: raw.firstMonthlyDueDate, dueDay: raw.dueDay, billingStartsAt: raw.billingStartsAt, paymentMethod: raw.paymentMethod,
    },
    validity: { startsAt: raw.contractStartsAt, indeterminate: raw.indeterminateTerm, termMonths: raw.indeterminateTerm ? null : raw.termMonths, endsAt, autoRenew: raw.autoRenew },
    loyalty: { enabled: raw.hasLoyalty, months: raw.hasLoyalty ? raw.loyaltyMonths : null, startsAt: raw.hasLoyalty ? raw.loyaltyStartsAt : null, endsAt: raw.hasLoyalty ? raw.loyaltyEndsAt : null, penaltyPercent: raw.loyaltyPenaltyPercent },
    license: { status: license?.status ?? 'PENDING', validUntil: ymd(license?.validUntil), maxUnits: license?.maxUnits ?? null, maxUsers: license?.maxUsers ?? null },
  };
  return { terms, hasLicense: Boolean(license) };
}

export type Problem = { section: 'empresa' | 'endereco' | 'responsavel' | 'financeiro' | 'comercial' | 'modelo'; field: string; message: string };

// What stops a contract from being generated/sent: the commercial half of the readiness check (the registry and template halves live in service.ts).
export function commercialProblems(terms: ContractTerms, hasLicense: boolean): Problem[] {
  const out: Problem[] = []; const add = (field: string, message: string) => out.push({ section: 'comercial', field, message });
  if (!hasLicense) { add('license', 'Cadastre a licença do cliente (plano, periodicidade e valores) em Clientes e assinaturas.'); return out; }
  if (terms.recurring.planPerPeriod <= 0) add('contractedPrice', 'Informe o valor contratado da mensalidade na licença do cliente.');
  if (!terms.modules.some(item => item.contracted && !item.blocked)) add('modules', 'Selecione ao menos um módulo contratado e habilitado.');
  if (!terms.recurring.dueDay) add('dueDay', 'Informe o dia de vencimento.');
  if (!terms.recurring.billingStartsAt) add('billingStartsAt', 'Informe a data de início da cobrança.');
  if (!terms.recurring.paymentMethod) add('paymentMethod', 'Informe a forma de pagamento.');
  if (!terms.validity.startsAt) add('contractStartsAt', 'Informe o início da vigência do contrato.');
  if (!terms.validity.indeterminate && !terms.validity.termMonths) add('termMonths', 'Informe a duração do contrato ou marque prazo indeterminado.');
  if (terms.setup.final > 0 && !terms.setup.paymentDate) add('setupPaymentDate', 'Informe a data de pagamento da implantação.');
  if (terms.loyalty.enabled && (!terms.loyalty.months || !terms.loyalty.startsAt || !terms.loyalty.endsAt)) add('loyalty', 'Complete o período de fidelidade (meses e datas).');
  return out;
}
