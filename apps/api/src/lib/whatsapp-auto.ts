import { Prisma, PrismaClient } from '@prisma/client';
import { loadSettings } from './settings';
import { autoMessageDef, renderTemplate } from './whatsapp-messages';
import { formatLocal } from './whatsapp-text';

type Db = PrismaClient | Prisma.TransactionClient;

export const last8 = (phone: string) => phone.replace(/\D/g, '').slice(-8);

const isBrazilianNationalNumber = (digits: string): boolean => {
  if (digits.length === 10) return /^[1-9][1-9]\d{8}$/.test(digits);
  if (digits.length === 11) return /^[1-9][1-9]9\d{8}$/.test(digits);
  return false;
};


/**
 * Normaliza telefone brasileiro para o formato WhatsApp (55 + DDD + número).
 * Aceita: 11999999999, 5511999999999, (11) 99999-9999, 99999-9999, etc.
 * Retorna string normalizada ou string vazia se inválido.
 */
export function normalizePhoneBR(phone: string): string {
  const digits = phone.replace(/\D/g, '');

  // Nacional (DDD + fixo/celular) ou já com DDI 55; o nacional é testado primeiro
  // para que um número local com DDD 55 não perca o 55.
  if (isBrazilianNationalNumber(digits)) return `55${digits}`;
  if (digits.startsWith('55') && isBrazilianNationalNumber(digits.slice(2))) return digits;
  return '';
}

/**
 * Compatibilidade: mantém a função antiga mas usa a nova normalização
 */
export const toWhatsappDigits = (phone: string): string => {
  const normalized = normalizePhoneBR(phone);
  if (!normalized) {
    // Fallback: comportamento antigo para não quebrar fluxos existentes
    const digits = phone.replace(/\D/g, '');
    return digits.length === 10 || digits.length === 11 ? `55${digits}` : digits;
  }
  return normalized;
};

export async function isOptedOut(db: Db, tenantId: string, phone: string): Promise<boolean> {
  if (last8(phone).length < 8) return false;
  return Boolean(await db.whatsappConversation.findFirst({ where: { tenantId, optOut: true, phone: { endsWith: last8(phone) } }, select: { id: true } }));
}

export type AutoMessageContext = { restaurant: string; vars: Record<string, string | number | null | undefined> };

// Queues an automatic message when the tenant keeps automatic messages on, the specific template is enabled and the customer did not opt out.
// Sending happens in the session manager (QR) or the Cloud worker; nothing is marked as sent here.
export async function enqueueAutoMessage(db: Db, args: { tenantId: string; key: string; phone: string | null | undefined; orderId?: string | null; vars: Record<string, string | number | null | undefined> }): Promise<boolean> {
  const def = autoMessageDef(args.key);
  if (!def || !args.phone || args.phone.replace(/\D/g, '').length < 8) return false;


  const [settings, override, tenant] = await Promise.all([
    loadSettings(db, args.tenantId),
    db.whatsappAutoMessage.findUnique({ where: { tenantId_key: { tenantId: args.tenantId, key: args.key } } }),
    db.tenant.findUnique({ where: { id: args.tenantId }, select: { name: true } }),
  ]);
  if (!settings.whatsapp.autoMessagesEnabled) return false;
  if (!(override ? override.enabled : def.defaultEnabled)) return false;
  if (await isOptedOut(db, args.tenantId, args.phone)) return false;
  const restaurant = settings.company.tradeName || tenant?.name || '';
  await db.whatsappMessage.create({ data: { tenantId: args.tenantId, orderId: args.orderId ?? null, toPhone: args.phone, template: args.key, payload: { restaurante: restaurant, ...args.vars } as Prisma.InputJsonObject } });
  return true;
}

export const orderLabel = (order: { number?: number | null; code: string }) => (order.number ? `#${order.number}` : order.code);
export const brl = (value: Prisma.Decimal | number | string) => `R$ ${Number(value).toFixed(2).replace('.', ',')}`;
export function scheduledSuffix(scheduledFor: Date | null | undefined, timeZone: string) {
  return scheduledFor ? ` Agendado para ${formatLocal(scheduledFor, timeZone)}.` : '';
}

export function renderStored(body: string, payload: unknown) {
  const values = payload && typeof payload === 'object' ? payload as Record<string, string | number> : {};
  return renderTemplate(body, values);
}
