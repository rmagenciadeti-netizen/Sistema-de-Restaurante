import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { BillingPeriod, CatalogStatus, Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from './prisma';
import { ensureSystemGroups } from './access/groups';
import { addMonths, computeQuote, fromCents, PERIOD_MONTHS, toCents } from './commercial';
import { createContract, ContractError } from './contracts/service';
import { saveRegistry } from './contracts/registry';
import { isValidCnpj } from './cnpj';
import { isValidCpf, onlyDigits } from './contracts/crypto';
import { ensureSiteBootstrap, getSiteSetting, listPublishedPlans, recordLead, type PlanSnapshot } from './site-public';
import { createProviderCharge, environmentOf, openCredentials, PaymentProviderError, providerDefinition, verifyWebhookSignature } from './site-payments';

export class CheckoutError extends Error {
  constructor(message: string, readonly status = 400, readonly code = 'CHECKOUT_ERROR', readonly details?: unknown) { super(message); }
}

const json = (value: unknown) => JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
const normalize = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'empresa';
const randomToken = () => crypto.randomBytes(24).toString('hex');
const friendlyDocument = (value: string) => value.replace(/\D/g, '');

const addressSchema = z.object({
  zip: z.string().trim().max(12).default(''), street: z.string().trim().max(160).default(''), number: z.string().trim().max(12).default(''),
  complement: z.string().trim().max(120).default(''), district: z.string().trim().max(80).default(''), city: z.string().trim().max(80).default(''), state: z.string().trim().max(2).default(''),
});

export const checkoutInputSchema = z.object({
  planSlug: z.string().trim().min(1, 'Escolha um plano.').max(80),
  billingPeriod: z.enum(['MONTHLY', 'ANNUAL']).default('MONTHLY'),
  company: z.object({
    legalName: z.string().trim().min(2, 'Informe a razão social.').max(160), tradeName: z.string().trim().min(2, 'Informe o nome fantasia.').max(160),
    document: z.string().trim().min(11, 'Informe o CNPJ ou CPF.').max(20), email: z.string().trim().toLowerCase().email('E-mail inválido.').max(160),
    phone: z.string().trim().min(10, 'Informe um WhatsApp válido.').max(30), segment: z.string().trim().max(80).optional().default('restaurantes'),
    responsibleName: z.string().trim().max(120).optional().default(''), responsibleCpf: z.string().trim().max(20).optional().default(''),
    address: addressSchema.default({ zip: '', street: '', number: '', complement: '', district: '', city: '', state: '' }),
  }),
  adminName: z.string().trim().min(2, 'Informe o nome do administrador.').max(120),
  adminEmail: z.string().trim().toLowerCase().email('E-mail de acesso inválido.').max(160),
  adminPassword: z.string().min(8, 'A senha deve ter ao menos 8 caracteres.').max(72),
  couponCode: z.string().trim().max(40).optional().default(''),
  paymentMethod: z.enum(['PIX', 'BOLETO', 'CREDIT_CARD']).default('PIX'),
  provider: z.string().trim().max(40).optional(),
  proposalToken: z.string().trim().max(80).optional(),
  acceptedTerms: z.boolean().refine(value => value === true, { message: 'É necessário aceitar os termos para contratar.' }),
  source: z.string().trim().max(60).optional(), medium: z.string().trim().max(60).optional(), campaign: z.string().trim().max(120).optional(), landingPath: z.string().trim().max(200).optional(),
});

type CheckoutInput = z.infer<typeof checkoutInputSchema>;

async function validateCoupon(code: string, plan: PlanSnapshot, recurringCents: number, now = new Date()) {
  const coupon = await prisma.saaSCoupon.findUnique({ where: { code: code.trim().toUpperCase() } });
  if (!coupon || coupon.status !== CatalogStatus.ACTIVE) throw new CheckoutError('Cupom inválido ou inativo.', 422, 'COUPON_INVALID');
  if (coupon.startsAt && coupon.startsAt > now) throw new CheckoutError('Cupom ainda não está vigente.', 422, 'COUPON_NOT_STARTED');
  if (coupon.validUntil && coupon.validUntil < now) throw new CheckoutError('Cupom expirado.', 422, 'COUPON_EXPIRED');
  if (coupon.planIds.length > 0 && plan.planId && !coupon.planIds.includes(plan.planId)) throw new CheckoutError('Cupom não válido para este plano.', 422, 'COUPON_PLAN');
  if (coupon.minAmount && recurringCents < toCents(coupon.minAmount)) throw new CheckoutError('Valor mínimo do cupom não atingido.', 422, 'COUPON_MIN');
  if (coupon.maxUses !== null) {
    const uses = await prisma.saaSCouponRedemption.count({ where: { couponId: coupon.id } });
    if (uses >= coupon.maxUses) throw new CheckoutError('Cupom atingiu o limite de usos.', 422, 'COUPON_LIMIT');
  }
  return coupon;
}

export function publicCheckoutView(checkout: Awaited<ReturnType<typeof loadCheckout>>) {
  if (!checkout) return null;
  const latestCharge = checkout.charges?.find(charge => charge.status === 'PENDING') ?? checkout.charges?.[0] ?? null;
  const snapshot = checkout.planSnapshot as unknown as PlanSnapshot;
  return {
    id: checkout.id, protocol: checkout.protocol, status: checkout.status, plan: { slug: snapshot.slug, key: snapshot.key, name: snapshot.name, headline: snapshot.headline, description: snapshot.description, benefits: snapshot.benefits, modules: snapshot.modules.map(item => ({ key: item.key, name: item.name })) },
    company: checkout.company, contactName: checkout.contactName, email: checkout.email, phone: checkout.phone, document: checkout.document, segment: checkout.segment,
    billingPeriod: checkout.billingPeriod, installFee: Number(checkout.installFee), monthlyPrice: Number(checkout.monthlyPrice), discount: Number(checkout.discount), totalDue: Number(checkout.totalDue),
    couponCode: checkout.couponCode, paymentMethod: checkout.paymentMethod, provider: checkout.provider, acceptedTerms: checkout.acceptedTerms, acceptedTermsAt: checkout.acceptedTermsAt, termsVersion: checkout.termsVersion,
    paidAt: checkout.paidAt, provisionedAt: checkout.provisionedAt, contractId: checkout.contractId, tenantId: checkout.tenantId, lastError: checkout.lastError, createdAt: checkout.createdAt,
    charge: latestCharge ? { id: latestCharge.id, method: latestCharge.method, status: latestCharge.status, dueDate: latestCharge.dueDate, pixPayload: latestCharge.pixPayload, pixQrCode: latestCharge.pixQrCode, boletoUrl: latestCharge.boletoUrl, invoiceUrl: latestCharge.invoiceUrl } : null,
  };
}

const loadCheckout = (where: Prisma.CommercialCheckoutWhereUniqueInput) => prisma.commercialCheckout.findUnique({ where, include: { charges: { orderBy: { createdAt: 'desc' } } } });

export async function publicCheckout(protocol: string, token: string) {
  const checkout = await prisma.commercialCheckout.findUnique({ where: { protocol }, include: { charges: { orderBy: { createdAt: 'desc' } } } });
  if (!checkout || !token || checkout.accessToken !== token) throw new CheckoutError('Contrato não encontrado.', 404, 'CHECKOUT_NOT_FOUND');
  return publicCheckoutView(checkout);
}

export async function createCheckout(raw: unknown, meta: { idempotencyKey?: string; ip?: string | null } = {}) {
  await ensureSiteBootstrap();
  const parsed = checkoutInputSchema.safeParse(raw);
  if (!parsed.success) throw new CheckoutError(parsed.error.issues[0]?.message ?? 'Confira os dados informados.', 400, 'VALIDATION', parsed.error.flatten());
  const input = parsed.data;
  const requestHash = crypto.createHash('sha256').update(JSON.stringify({ plan: input.planSlug, period: input.billingPeriod, doc: friendlyDocument(input.company.document), mail: input.adminEmail, coupon: input.couponCode, proposal: input.proposalToken ?? null })).digest('hex');
  if (meta.idempotencyKey) {
    const existing = await prisma.commercialCheckout.findUnique({ where: { idempotencyKey: meta.idempotencyKey } });
    if (existing) {
      if (existing.requestHash !== requestHash) throw new CheckoutError('Idempotency-Key já utilizada para outra contratação.', 409, 'IDEMPOTENCY_CONFLICT');
      return { checkout: existing, token: existing.accessToken, duplicate: true };
    }
  }
  const document = friendlyDocument(input.company.document);
  if (document.length === 11 ? !isValidCpf(document) : document.length === 14 ? !isValidCnpj(document) : true) throw new CheckoutError('CNPJ ou CPF inválido.', 422, 'INVALID_DOCUMENT');
  if (await prisma.user.findUnique({ where: { email: input.adminEmail }, select: { id: true } })) throw new CheckoutError('Este e-mail já possui acesso ao sistema. Use outro e-mail para o administrador.', 409, 'EMAIL_IN_USE');

  const proposal = input.proposalToken ? await prisma.commercialProposal.findUnique({ where: { token: input.proposalToken } }) : null;
  if (input.proposalToken && (!proposal || ['CANCELLED', 'REJECTED', 'EXPIRED'].includes(proposal.status))) throw new CheckoutError('Proposta comercial indisponível ou expirada.', 404, 'PROPOSAL_UNAVAILABLE');

  let plan: PlanSnapshot; let planPublicationId: string | null = null; let installFeeCents: number; let recurringCents: number; let discountCents: number; let totalCents: number; let coupon: Awaited<ReturnType<typeof validateCoupon>> | null = null;
  let period: BillingPeriod = input.billingPeriod === 'ANNUAL' ? BillingPeriod.ANNUAL : BillingPeriod.MONTHLY;
  const now = new Date();
  const terms = await getSiteSetting('checkout');
  const termsVersion = String(terms.termsVersion ?? '2026.12');

  if (proposal) {
    plan = proposal.planSnapshot as unknown as PlanSnapshot;
    period = proposal.billingPeriod;
    installFeeCents = toCents(proposal.installFee); recurringCents = toCents(proposal.monthlyPrice); discountCents = toCents(proposal.discount);
    totalCents = toCents(proposal.totalFirstPayment);
    planPublicationId = null;
  } else {
    const published = await listPublishedPlans();
    const found = published.find(item => item.slug === input.planSlug || item.key === input.planSlug);
    if (!found) throw new CheckoutError('Plano indisponível para contratação on-line.', 404, 'PLAN_UNAVAILABLE');
    plan = found;
    const amount = plan.prices[period];
    if (!amount || amount <= 0) throw new CheckoutError('Este plano não possui preço publicado para o período escolhido.', 422, 'PLAN_PERIOD_UNAVAILABLE');
    const publication = await prisma.planPublication.findFirst({ where: { planId: plan.planId, version: found.version }, select: { id: true } });
    planPublicationId = publication?.id ?? null;
    installFeeCents = toCents(plan.activationFee);
    recurringCents = toCents(amount);
    if (input.couponCode) {
      coupon = await validateCoupon(input.couponCode, plan, recurringCents, now);
      const rule = coupon.discountType === 'PERCENT' ? { label: coupon.name, type: 'PERCENT' as const, value: Number(coupon.discountValue), source: 'COUPON' as const } : { label: coupon.name, type: 'FIXED' as const, value: Number(coupon.discountValue), source: 'COUPON' as const };
      const quote = computeQuote({ planLabel: `Plano ${plan.name} (${period})`, planCents: recurringCents, addons: [], fees: [{ label: 'Taxa de implantação', cents: installFeeCents }], discounts: [rule] });
      discountCents = toCents(quote.discount); totalCents = toCents(quote.total);
    } else { discountCents = 0; totalCents = installFeeCents + recurringCents; }
  }

  const passwordHash = await bcrypt.hash(input.adminPassword, 12);
  const protocol = `RM-${now.toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  const accessToken = randomToken();
  const company = { ...input.company, document: friendlyDocument(input.company.document) };
  const contactName = company.responsibleName || input.adminName;
  let checkout;
  try {
    checkout = await prisma.commercialCheckout.create({ data: {
      protocol, idempotencyKey: meta.idempotencyKey ?? null, requestHash, status: 'PENDING_PAYMENT', planId: plan.planId, planPublicationId, planSnapshot: json(plan),
      company: json(company), segment: company.segment || null, contactName, email: company.email, phone: company.phone, document: company.document,
      adminName: input.adminName, adminEmail: input.adminEmail, adminPasswordHash: passwordHash, billingPeriod: period,
      installFee: fromCents(installFeeCents), monthlyPrice: fromCents(recurringCents), discount: fromCents(discountCents), totalDue: fromCents(totalCents),
      couponCode: coupon?.code ?? proposal?.couponCode ?? null, couponId: coupon?.id ?? null, paymentMethod: input.paymentMethod, provider: input.provider?.toUpperCase() ?? null,
      acceptedTerms: true, acceptedTermsAt: now, termsVersion, accessToken, proposalId: proposal?.id ?? null,
    } });
  } catch (error) {
    if (meta.idempotencyKey && error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      const previous = await prisma.commercialCheckout.findUnique({ where: { idempotencyKey: meta.idempotencyKey } });
      if (previous && previous.requestHash === requestHash) return { checkout: previous, token: previous.accessToken, duplicate: true };
      throw new CheckoutError('Idempotency-Key já utilizada para outra contratação.', 409, 'IDEMPOTENCY_CONFLICT');
    }
    throw error;
  }
  if (proposal) {
    await prisma.commercialProposal.update({ where: { id: proposal.id }, data: { status: 'ACCEPTED', acceptedAt: now, checkoutId: checkout.id, company: company.tradeName || company.legalName, contactName, email: company.email, phone: company.phone, segment: company.segment || null } });
    if (proposal.leadId) {
      await prisma.saaSLead.update({ where: { id: proposal.leadId }, data: { stage: 'AWAITING_PAYMENT', status: 'CONTACTED' } }).catch(() => undefined);
      await prisma.saaSLeadInteraction.create({ data: { leadId: proposal.leadId, kind: 'PROPOSAL_ACCEPTED', description: `Proposta #${proposal.number} aceita; checkout ${protocol} gerado.`, toStage: 'AWAITING_PAYMENT' } }).catch(() => undefined);
    }
  } else {
    await recordLead({ name: contactName, company: company.tradeName || company.legalName, email: company.email, phone: company.phone, city: company.address.city, kind: 'CHECKOUT', segment: company.segment, planInterest: plan.name, source: input.source ?? 'site', medium: input.medium, campaign: input.campaign, landingPath: input.landingPath, companyDocument: company.document, message: `Iniciou contratação do plano ${plan.name}. Protocolo ${protocol}.` }).catch(() => undefined);
    await prisma.saaSLead.updateMany({ where: { email: company.email, stage: { notIn: ['WON', 'LOST'] } }, data: { stage: 'AWAITING_PAYMENT', planInterest: plan.name, status: 'CONTACTED' } }).catch(() => undefined);
  }
  return { checkout, token: accessToken, duplicate: false };
}

// Public payment options: only enabled providers with their methods. No secrets are ever returned.
export async function publicPaymentOptions(planSlug?: string) {
  await ensureSiteBootstrap();
  const configs = await prisma.paymentProviderConfig.findMany({ where: { enabled: true, provider: 'ASAAS' }, orderBy: { environment: 'asc' } });
  const usable = configs.filter(config => { try { return def(config) && Object.keys(openCredentials(config)).length > 0; } catch { return false; } });
  const apiProviders = [...new Set(usable.map(config => config.provider))];
  const methods = apiProviders.includes('ASAAS') ? ['PIX', 'BOLETO', 'CREDIT_CARD'] : [];
  return { online: methods.length > 0, methods, providers: apiProviders, message: methods.length > 0 ? null : 'O pagamento on-line está aguardando a configuração do provedor de pagamento. Seu pedido pode ser registrado e o administrador concluirá a cobrança com segurança.', planSlug: planSlug ?? null };
}
const def = (config: { provider: string }) => providerDefinition(config.provider)?.implemented ?? false;

export async function startCheckoutPayment(protocol: string, token: string, body: { method?: string; provider?: string }) {
  const checkout = await prisma.commercialCheckout.findUnique({ where: { protocol }, include: { charges: true } });
  if (!checkout || !token || checkout.accessToken !== token) throw new CheckoutError('Contrato não encontrado.', 404, 'CHECKOUT_NOT_FOUND');
  if (['PAID', 'PROVISIONING', 'PROVISIONED'].includes(checkout.status)) return publicCheckoutView(checkout);
  const method = (body.method ?? checkout.paymentMethod ?? 'PIX').toUpperCase();
  if (!['PIX', 'BOLETO', 'CREDIT_CARD'].includes(method)) throw new CheckoutError('Forma de pagamento inválida.', 422, 'METHOD_INVALID');
  const pending = checkout.charges.find(charge => charge.status === 'PENDING' && charge.method === method);
  const snapshot = checkout.planSnapshot as unknown as PlanSnapshot;
  const providerKey = (body.provider ?? checkout.provider ?? String((await getSiteSetting('checkout')).defaultProvider ?? 'ASAAS')).toUpperCase();
  const configs = await prisma.paymentProviderConfig.findMany({ where: { provider: providerKey, enabled: true }, orderBy: { environment: 'asc' } });
  const config = configs.find(item => environmentOf(item) === 'PRODUCTION') ?? configs[0];
  if (!config) {
    await prisma.commercialCheckout.update({ where: { id: checkout.id }, data: { paymentMethod: method, provider: providerKey, status: 'AWAITING_PROVIDER', lastError: `Provedor ${providerKey} não está ativo. Configure e teste o provedor no Admin > Integrações financeiras.` } });
    const updated = await loadCheckout({ id: checkout.id });
    return publicCheckoutView(updated);
  }
  if (pending) return publicCheckoutView(checkout);
  const amount = Number(checkout.totalDue);
  const dueDate = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000);
  try {
    const result = await createProviderCharge(config, {
      checkoutId: checkout.id, amount, method, dueDate, description: `${snapshot.name} — RM Restaurant (${checkout.protocol})`, externalReference: checkout.protocol,
      customer: { name: checkout.contactName || String((checkout.company as { tradeName?: string } | null)?.tradeName ?? checkout.adminName), email: checkout.email, phone: checkout.phone, document: checkout.document },
    });
    await prisma.$transaction([
      prisma.gatewayCharge.create({ data: { checkoutId: checkout.id, provider: config.provider, environment: environmentOf(config), externalId: result.externalId, method, amount, status: 'PENDING', dueDate, pixPayload: result.pixPayload, pixQrCode: result.pixQrCode, boletoUrl: result.boletoUrl, invoiceUrl: result.invoiceUrl, rawResponse: json(result.raw) } }),
      prisma.commercialCheckout.update({ where: { id: checkout.id }, data: { paymentMethod: method, provider: config.provider, providerChargeId: result.externalId, status: 'PENDING_PAYMENT', lastError: null } }),
    ]);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Falha ao gerar a cobrança.';
    await prisma.commercialCheckout.update({ where: { id: checkout.id }, data: { paymentMethod: method, provider: config.provider, lastError: message.slice(0, 500) } });
    if (error instanceof PaymentProviderError) throw new CheckoutError(message, error.status >= 500 ? 502 : error.status, error.code);
    throw new CheckoutError(message, 502, 'CHARGE_FAILED');
  }
  return publicCheckoutView(await loadCheckout({ id: checkout.id }));
}

// Verifies the provider webhook, records it exactly once (provider + eventId) and only then triggers activation.
export async function processPaymentWebhook(providerKey: string, headers: Record<string, string | string[] | undefined>, rawBody: string) {
  const provider = providerKey.toUpperCase();
  let payload: Record<string, unknown>;
  try { payload = JSON.parse(rawBody) as Record<string, unknown>; } catch { throw new CheckoutError('Corpo do webhook inválido.', 400, 'WEBHOOK_INVALID_BODY'); }
  const configs = await prisma.paymentProviderConfig.findMany({ where: { provider } });
  const verified = configs.map(config => ({ config, check: verifyWebhookSignature(provider, config, headers, rawBody) }));
  const match = verified.find(item => item.check.ok);
  if (!match) {
    const eventId = String(payload.id ?? payload.event ?? crypto.createHash('sha256').update(rawBody).digest('hex'));
    await prisma.gatewayWebhookEvent.upsert({ where: { provider_eventId: { provider, eventId } }, create: { provider, eventId, eventType: payload.event ? String(payload.event) : null, payload: json(payload), processed: false, processingResult: verified.map(item => item.check.reason).filter(Boolean).join('; ') || 'Assinatura inválida' }, update: {} }).catch(() => undefined);
    throw new CheckoutError(verified.find(item => item.check.reason)?.check.reason ?? 'Assinatura do webhook inválida.', 401, 'WEBHOOK_UNAUTHORIZED');
  }
  const eventId = String(payload.id ?? payload.event ?? crypto.createHash('sha256').update(rawBody).digest('hex'));
  const eventType = payload.event ? String(payload.event) : null;
  const existing = await prisma.gatewayWebhookEvent.findUnique({ where: { provider_eventId: { provider, eventId } } });
  if (existing?.processed) return { duplicate: true, result: existing.processingResult };
  const event = existing ?? await prisma.gatewayWebhookEvent.create({ data: { provider, eventId, eventType, payload: json(payload) } });
  let result = 'IGNORED';
  try {
    const payment = (payload.payment ?? payload.charge ?? payload.data ?? payload) as Record<string, unknown>;
    const externalId = String(payment.id ?? payment.chargeId ?? '');
    const status = String(payment.status ?? payload.event ?? '').toUpperCase();
    if (externalId) {
      const charge = await prisma.gatewayCharge.findUnique({ where: { provider_externalId: { provider, externalId } } });
      if (charge) {
        const mapped = ['RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH', 'PAID'].includes(status) ? 'PAID' : ['OVERDUE', 'VENCIDO'].includes(status) ? 'OVERDUE' : ['REFUNDED', 'ESTORNED'].includes(status) ? 'REFUNDED' : ['FAILED', 'DECLINED'].includes(status) ? 'FAILED' : charge.status;
        await prisma.gatewayCharge.update({ where: { id: charge.id }, data: { status: mapped, paidAt: mapped === 'PAID' ? (payment.paymentDate || payment.confirmedDate ? new Date(String(payment.paymentDate ?? payment.confirmedDate)) : new Date()) : charge.paidAt, rawResponse: json(payment) } });
        if (mapped === 'PAID' && charge.checkoutId) {
          const outcome = await confirmCheckoutPayment(charge.checkoutId, { provider, chargeExternalId: externalId, paidAt: payment.paymentDate ? new Date(String(payment.paymentDate)) : new Date(), eventId });
          result = outcome.alreadyProcessed ? 'ALREADY_PROCESSED' : outcome.checkout.status;
        } else if (mapped === 'PAID' && charge.invoiceId) {
          await prisma.saaSInvoice.updateMany({ where: { id: charge.invoiceId, status: 'OPEN' }, data: { status: 'PAID', paidAt: new Date(), paymentReference: externalId } });
          result = 'INVOICE_PAID';
        } else result = `CHARGE_${mapped}`;
      }
    }
  } catch (error) {
    result = `ERROR: ${error instanceof Error ? error.message.slice(0, 200) : 'falha'}`;
    await prisma.gatewayWebhookEvent.update({ where: { id: event.id }, data: { processed: false, processingResult: result, processedAt: new Date() } });
    throw new CheckoutError('Falha ao processar o webhook; o provedor tentará novamente.', 500, 'WEBHOOK_PROCESSING_FAILED');
  }
  await prisma.gatewayWebhookEvent.update({ where: { id: event.id }, data: { processed: true, processingResult: result, processedAt: new Date() } });
  return { duplicate: false, result };
}

// Activation happens ONLY from a verified provider confirmation (webhook or authenticated reconciliation of a PAID charge).
export async function confirmCheckoutPayment(checkoutId: string, info: { provider: string; chargeExternalId: string; paidAt: Date; eventId?: string }) {
  const claim = await prisma.commercialCheckout.updateMany({ where: { id: checkoutId, status: { notIn: ['PAID', 'PROVISIONING', 'PROVISIONED'] } }, data: { status: 'PROVISIONING', paidAt: info.paidAt, provider: info.provider, providerChargeId: info.chargeExternalId, lastError: null } });
  if (claim.count === 0) {
    const current = await prisma.commercialCheckout.findUnique({ where: { id: checkoutId } });
    if (!current) throw new CheckoutError('Contratação não encontrada.', 404, 'CHECKOUT_NOT_FOUND');
    if (current.status === 'PROVISIONED') return { checkout: current, alreadyProcessed: true };
    if (current.status === 'PROVISIONING') return { checkout: current, alreadyProcessed: true };
  }
  try {
    const checkout = await prisma.commercialCheckout.findUniqueOrThrow({ where: { id: checkoutId } });
    const snapshot = checkout.planSnapshot as unknown as PlanSnapshot;
    const company = checkout.company as { legalName: string; tradeName: string; document: string; email: string; phone: string; segment?: string; responsibleName?: string; responsibleCpf?: string; address?: { zip?: string; street?: string; number?: string; complement?: string; district?: string; city?: string; state?: string } };
    const legacyPlan = /enterprise/i.test(snapshot.key) ? 'ENTERPRISE' as const : /evolution|premium/i.test(snapshot.key) ? 'PREMIUM' as const : /professional|pro/i.test(snapshot.key) ? 'PRO' as const : 'BASIC' as const;
    const periodEnd = addMonths(info.paidAt, PERIOD_MONTHS[checkout.billingPeriod]);
    const baseSlug = normalize(company.tradeName || company.legalName || checkout.contactName);
    let slug = baseSlug; let attempt = 1;
    while (await prisma.tenant.findUnique({ where: { slug }, select: { id: true } })) { attempt += 1; slug = `${baseSlug}-${attempt}`; }
    const created = await prisma.$transaction(async tx => {
      const tenant = await tx.tenant.create({ data: { name: company.tradeName || company.legalName, slug, status: 'ACTIVE', plan: legacyPlan } });
      const unit = await tx.unit.create({ data: { tenantId: tenant.id, name: 'Unidade Matriz', code: 'MATRIZ' } });
      const user = await tx.user.create({ data: { tenantId: tenant.id, unitId: unit.id, name: checkout.adminName, email: checkout.adminEmail, passwordHash: checkout.adminPasswordHash, role: 'ADMIN' } });
      await ensureSystemGroups(tenant.id, tx);
      const modules = snapshot.modules.filter(item => !item.optional).map(item => item.key);
      await tx.tenantLicense.create({ data: {
        tenantId: tenant.id, planId: snapshot.planId, status: 'ACTIVE', validUntil: periodEnd, maxUnits: snapshot.maxUnits, maxUsers: snapshot.maxUsers,
        billingPeriod: checkout.billingPeriod, contractedPrice: checkout.monthlyPrice, activationFee: checkout.installFee, setupFee: snapshot.setupFee,
        discountPercent: Number(checkout.monthlyPrice) > 0 ? Math.min(100, Math.round((Number(checkout.discount) / (Number(checkout.monthlyPrice) * (checkout.billingPeriod === 'ANNUAL' ? 1 : 1))) * 10000) / 100) : 0,
      } });
      if (modules.length) await tx.tenantModule.createMany({ data: modules.map(moduleKey => ({ tenantId: tenant.id, moduleKey })), skipDuplicates: true });
      await saveRegistry(tx, tenant.id, {
        company: { cnpj: company.document.length === 14 ? company.document : '', legalName: company.legalName, tradeName: company.tradeName, email: company.email, phone: company.phone, whatsapp: company.phone },
        address: { zip: company.address?.zip ?? '', street: company.address?.street ?? '', number: company.address?.number ?? '', complement: company.address?.complement ?? '', district: company.address?.district ?? '', city: company.address?.city ?? '', state: (company.address?.state ?? '').toUpperCase(), country: 'Brasil' },
        legalRep: { name: company.responsibleName || checkout.adminName, cpf: company.responsibleCpf || null, email: company.email, phone: company.phone, whatsapp: company.phone, role: 'Responsável legal' },
        finance: { name: company.responsibleName || checkout.adminName, email: company.email, phone: company.phone, whatsapp: company.phone },
      });
      await tx.tenantCommercialTerms.create({ data: {
        tenantId: tenant.id, dueDay: Math.min(28, Math.max(1, info.paidAt.getUTCDate())), billingStartsAt: info.paidAt, contractStartsAt: info.paidAt,
        paymentMethod: checkout.paymentMethod || 'PIX', indeterminateTerm: true, autoRenew: true, setupPaymentDate: info.paidAt,
      } });
      const completedSteps = ['PAYMENT_CONFIRMED', 'TENANT_CREATED', 'COMPANY_CREATED', 'OWNER_CREATED', 'ADMIN_CREATED', 'PERMISSIONS_READY', 'LICENSE_CREATED', 'MODULES_PREPARED', 'ENVIRONMENT_READY'];
      await tx.tenantProvisioning.create({ data: { tenantId: tenant.id, idempotencyKey: `checkout:${checkout.id}`, requestHash: checkout.requestHash ?? checkout.protocol, status: 'COMPLETED', step: 'ENVIRONMENT_READY', attempts: 1, completedSteps, startedAt: checkout.createdAt, completedAt: new Date() } });
      const items = [
        { label: `Taxa de implantação — ${snapshot.name}`, amount: Number(checkout.installFee) },
        { label: `Plano ${snapshot.name} (${checkout.billingPeriod === 'ANNUAL' ? 'anual' : 'mensal'})`, amount: Number(checkout.monthlyPrice) },
        ...(Number(checkout.discount) > 0 ? [{ label: checkout.couponCode ? `Desconto cupom ${checkout.couponCode}` : 'Desconto comercial', amount: -Number(checkout.discount) }] : []),
      ];
      const invoice = await tx.saaSInvoice.create({ data: {
        tenantId: tenant.id, planId: snapshot.planId, reference: `CHECKOUT-${checkout.protocol}`, status: 'PAID', period: checkout.billingPeriod, items: json(items),
        subtotal: Number(checkout.installFee) + Number(checkout.monthlyPrice), discount: checkout.discount, total: checkout.totalDue, dueDate: info.paidAt, paidAt: info.paidAt,
        paymentMethod: checkout.paymentMethod, paymentReference: `${info.provider}:${info.chargeExternalId}`, couponId: checkout.couponId, notes: `Contratação on-line ${checkout.protocol}`, paidBy: 'SITE_CHECKOUT',
      } });
      if (checkout.couponId) await tx.saaSCouponRedemption.create({ data: { couponId: checkout.couponId, tenantId: tenant.id, invoiceId: invoice.id, amount: checkout.discount, actorUserId: user.id } });
      await tx.auditLog.create({ data: { tenantId: tenant.id, actorUserId: user.id, action: 'TENANT_PROVISIONED_FROM_CHECKOUT', entityType: 'CommercialCheckout', entityId: checkout.id, metadata: { protocol: checkout.protocol, plan: snapshot.key, provider: info.provider, eventId: info.eventId ?? null } } });
      return { tenant, unit, user, invoice };
    }, { maxWait: 10_000, timeout: 30_000 });

    // Contract: generated from the existing contracts module when registry + template are complete; otherwise flagged for completion.
    let contractId: string | null = null; let contractNote: string | null = null;
    try {
      const contract = await createContract({ userId: created.user.id, name: created.user.name, email: created.user.email, ip: null }, created.tenant.id);
      contractId = contract.contract.id;
    } catch (error) {
      if (error instanceof ContractError) {
        const problems = (error.details as { problems?: Array<{ message?: string }> } | undefined)?.problems;
        contractNote = `Contrato aguardando complemento: ${error.message}${Array.isArray(problems) && problems.length ? ` (${problems.slice(0, 4).map(item => item.message ?? JSON.stringify(item)).join('; ')})` : ''}`;
      } else contractNote = 'Contrato não pôde ser gerado automaticamente.';
    }
    const updated = await prisma.commercialCheckout.update({ where: { id: checkout.id }, data: { status: 'PROVISIONED', tenantId: created.tenant.id, invoiceId: created.invoice.id, contractId, provisionedAt: new Date(), lastError: contractNote } });
    await prisma.saaSLead.updateMany({ where: { email: checkout.email }, data: { stage: 'WON', status: 'WON', convertedAt: new Date() } }).catch(() => undefined);
    await prisma.saaSLeadInteraction.createMany({ data: (await prisma.saaSLead.findMany({ where: { email: checkout.email }, select: { id: true } })).map(lead => ({ leadId: lead.id, kind: 'WON', description: `Contrato ${checkout.protocol} pago e provisionado (tenant ${created.tenant.id}).`, fromStage: 'AWAITING_PAYMENT', toStage: 'WON' })) }).catch(() => undefined);
    return { checkout: updated, alreadyProcessed: false };
  } catch (error) {
    if (error instanceof CheckoutError) {
      await prisma.commercialCheckout.update({ where: { id: checkoutId }, data: { status: 'FAILED', lastError: error.message.slice(0, 500) } }).catch(() => undefined);
      throw error;
    }
    const message = error instanceof Error ? error.message : 'Falha no provisionamento.';
    await prisma.commercialCheckout.update({ where: { id: checkoutId }, data: { status: 'FAILED', lastError: message.slice(0, 500) } });
    throw new CheckoutError(`Pagamento confirmado, mas o provisionamento falhou: ${message}`, 500, 'PROVISIONING_FAILED');
  }
}

// Admin reconciliation: asks the provider for the real charge status; a PAID status follows the same activation path as a webhook.
export async function reconcileCheckoutCharge(checkoutId: string) {
  const checkout = await prisma.commercialCheckout.findUnique({ where: { id: checkoutId }, include: { charges: { orderBy: { createdAt: 'desc' } } } });
  if (!checkout) throw new CheckoutError('Contratação não encontrada.', 404, 'CHECKOUT_NOT_FOUND');
  if (checkout.status === 'PROVISIONED') return { checkout, message: 'Já provisionado.' };
  const charge = checkout.charges[0];
  if (!charge) throw new CheckoutError('Esta contratação ainda não possui cobrança no provedor.', 409, 'NO_CHARGE');
  const config = await prisma.paymentProviderConfig.findUnique({ where: { provider_environment: { provider: charge.provider, environment: charge.environment } } });
  if (!config) throw new CheckoutError('Configuração do provedor não encontrada.', 409, 'PROVIDER_NOT_CONFIGURED');
  const { fetchProviderCharge } = await import('./site-payments');
  const remote = await fetchProviderCharge(config, charge.externalId);
  if (['RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH', 'PAID'].includes(remote.status.toUpperCase())) {
    await prisma.gatewayCharge.update({ where: { id: charge.id }, data: { status: 'PAID', paidAt: remote.paidAt ?? new Date() } });
    const result = await confirmCheckoutPayment(checkout.id, { provider: charge.provider, chargeExternalId: charge.externalId, paidAt: remote.paidAt ?? new Date(), eventId: `reconcile:${charge.id}` });
    return { checkout: result.checkout, message: 'Pagamento confirmado pelo provedor e ambiente provisionado.' };
  }
  const mapped = ['OVERDUE'].includes(remote.status.toUpperCase()) ? 'OVERDUE' : charge.status;
  await prisma.gatewayCharge.update({ where: { id: charge.id }, data: { status: mapped } });
  return { checkout, message: `Provedor informa status ${remote.status}.` };
}

export async function proposalByToken(token: string) {
  const proposal = await prisma.commercialProposal.findUnique({ where: { token } });
  if (!proposal) throw new CheckoutError('Proposta não encontrada.', 404, 'PROPOSAL_NOT_FOUND');
  if (proposal.status === 'SENT' && !proposal.viewedAt) await prisma.commercialProposal.update({ where: { id: proposal.id }, data: { viewedAt: new Date(), status: 'VIEWED' } });
  const expired = proposal.validUntil && proposal.validUntil < new Date();
  return {
    id: proposal.id, number: proposal.number, status: proposal.status, expired: Boolean(expired), company: proposal.company, contactName: proposal.contactName, email: proposal.email, phone: proposal.phone,
    segment: proposal.segment, plan: proposal.planSnapshot, billingPeriod: proposal.billingPeriod, installFee: Number(proposal.installFee), monthlyPrice: Number(proposal.monthlyPrice),
    discount: Number(proposal.discount), totalFirstPayment: Number(proposal.totalFirstPayment), couponCode: proposal.couponCode, notes: proposal.notes, validUntil: proposal.validUntil, acceptedAt: proposal.acceptedAt, createdAt: proposal.createdAt,
  };
}
