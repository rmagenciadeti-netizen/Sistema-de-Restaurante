import { FiscalKind, OrderStatus, Prisma } from '@prisma/client';
import { emitForOrder } from './fiscal-service';
import { prisma } from './prisma';
import { loadSettings } from './settings';
import type { FiscalRecipient } from './providers';
import { allows } from './whatsapp-agent/capabilities';

export type SellerFiscalResult = { action: 'NONE' | 'NOT_FULLY_PAID' | 'EMITTED' | 'FAILED'; kind?: FiscalKind; message?: string };

type RecipientRow = {
  name: string; document: string | null; email: string | null; street: string | null; addressNumber: string | null;
  complement: string | null; district: string | null; city: string | null; cityIbge: string | null; state: string | null; zip: string | null;
  stateRegistration: string | null; contributorIndicator: string | null;
};

// Complete NF-e (model 55) recipient built ONLY from persisted customer data; returns null when any legally required field is missing.
export function recipientForNfe(customer: RecipientRow | null | undefined): FiscalRecipient | null {
  if (!customer) return null;
  const doc = (customer.document ?? '').replace(/\D/g, '');
  if (doc.length !== 11 && doc.length !== 14) return null;
  const street = (customer.street ?? '').trim(); const number = (customer.addressNumber ?? '').trim();
  const district = (customer.district ?? '').trim(); const city = (customer.city ?? '').trim();
  const cityIbge = (customer.cityIbge ?? '').replace(/\D/g, ''); const uf = (customer.state ?? '').trim().toUpperCase();
  const cep = (customer.zip ?? '').replace(/\D/g, '');
  if (street.length < 2 || !number || district.length < 2 || city.length < 2 || !/^\d{7}$/.test(cityIbge) || !/^[A-Z]{2}$/.test(uf) || !/^\d{8}$/.test(cep)) return null;
  const ind = customer.contributorIndicator === '1' || customer.contributorIndicator === '2' || customer.contributorIndicator === '9' ? customer.contributorIndicator : '9';
  return {
    name: customer.name, document: doc, email: customer.email ?? null, stateRegistration: customer.stateRegistration ?? null, contributorIndicator: ind,
    address: { street, number, ...(customer.complement?.trim() ? { complement: customer.complement.trim() } : {}), district, city, cityIbge, uf, cep },
  };
}

// Fiscal document (NF-e when enabled and customer has complete fiscal data, otherwise NFC-e when enabled) of a WhatsApp seller order.
export async function emitForSellerOrder(tenantId: string, orderId: string | null | undefined, userId: string | null = null): Promise<SellerFiscalResult> {
  if (!orderId) return { action: 'NONE' };
  const order = await prisma.order.findFirst({
    where: { id: orderId, tenantId, clientRequestId: { startsWith: 'wa-' } },
    select: {
      id: true, status: true, total: true, deliveryFee: true, serviceFee: true, couvertFee: true, fiscalMode: true,
      payments: { where: { status: 'CONFIRMED' }, select: { amount: true } },
      customer: { select: { name: true, document: true, email: true, street: true, addressNumber: true, complement: true, district: true, city: true, cityIbge: true, state: true, zip: true, stateRegistration: true, contributorIndicator: true } },
    },
  });
  if (!order || order.status === OrderStatus.CANCELLED || order.fiscalMode) return { action: 'NONE' };
  const agent = (await loadSettings(prisma, tenantId)).whatsapp.agent;
  const wantNfe = allows(agent, 'autoNfe'); const wantNfce = allows(agent, 'autoNfce');
  if (!wantNfe && !wantNfce) return { action: 'NONE' };
  const paid = order.payments.reduce((sum, payment) => sum.add(payment.amount), new Prisma.Decimal(0));
  if (paid.lt(order.total)) return { action: 'NOT_FULLY_PAID' };
  const recipient = wantNfe ? recipientForNfe(order.customer) : null;
  let kind: FiscalKind;
  if (wantNfe && recipient) kind = FiscalKind.NFE;
  else if (wantNfce) kind = FiscalKind.NFCE;
  else {
    const message = 'NF-e automática exige CPF/CNPJ e endereço fiscal completo (logradouro, número, bairro, município, IBGE, UF e CEP) no cadastro do cliente.';
    await prisma.auditLog.create({ data: { tenantId, actorUserId: userId, action: 'SELLER_NFE_INCOMPLETE_RECIPIENT', entityType: 'Order', entityId: order.id, metadata: { message } } });
    return { action: 'FAILED', kind: FiscalKind.NFE, message };
  }
  const deliveryFee = Number(order.deliveryFee); const otherFees = Number(order.serviceFee.add(order.couvertFee));
  const fees = Number(order.deliveryFee.add(order.serviceFee).add(order.couvertFee));
  const result = await emitForOrder(
    { tenantId, userId, unitId: null }, order.id,
    kind === FiscalKind.NFE ? { kind, recipient, ...(deliveryFee > 0 ? { freight: deliveryFee } : {}), ...(otherFees > 0 ? { otherExpenses: otherFees } : {}) } : { kind, ...(fees > 0 ? { otherExpenses: fees } : {}) },
  );
  if (result.status === 201 || result.status === 202) return { action: 'EMITTED', kind };
  if (result.status === 409) return { action: 'NONE', kind };
  const message = (result.body as { message?: string; error?: string }).message ?? (result.body as { error?: string }).error ?? `HTTP ${result.status}`;
  await prisma.auditLog.create({ data: { tenantId, actorUserId: userId, action: kind === FiscalKind.NFE ? 'SELLER_NFE_FAILED' : 'SELLER_NFCE_FAILED', entityType: 'Order', entityId: order.id, metadata: { kind, message: message.slice(0, 300) } } });
  return { action: 'FAILED', kind, message };
}

export const emitForSellerOrderLater = (tenantId: string, orderId: string | null | undefined, userId: string | null = null): void => {
  void emitForSellerOrder(tenantId, orderId, userId).catch(error => console.error('[fiscal] emissão fiscal automática do vendedor falhou:', error instanceof Error ? error.message : error));
};
