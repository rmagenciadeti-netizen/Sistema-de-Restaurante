import { createHmac, timingSafeEqual } from 'node:crypto';

// The login code of "Minha Conta": the customer proves a phone is theirs with a code sent to it on WhatsApp.
// Nothing is stored: the code is derived from the restaurant, the phone and the time (HMAC); it is valid in the 5-minute window it was made and in the next one.
export const ACCOUNT_CODE_TEMPLATE = 'account_code';
export const CODE_WINDOW_MS = 5 * 60_000;

const secret = () => { const value = process.env.JWT_SECRET; if (!value || value.length < 32) throw new Error('JWT_SECRET must be set to at least 32 characters'); return value; };
const codeFor = (tenantId: string, phone: string, window: number) => String(createHmac('sha256', secret()).update(`store-account-code:${tenantId}:${phone}:${window}`).digest().readUInt32BE(0) % 1_000_000).padStart(6, '0');

export const accessCode = (tenantId: string, phone: string, now = Date.now()) => codeFor(tenantId, phone, Math.floor(now / CODE_WINDOW_MS));
export function validAccessCode(tenantId: string, phone: string, code: string, now = Date.now()): boolean {
  if (!/^\d{6}$/.test(code)) return false;
  const window = Math.floor(now / CODE_WINDOW_MS);
  const given = Buffer.from(code);
  return [window, window - 1].map(value => timingSafeEqual(Buffer.from(codeFor(tenantId, phone, value)), given)).some(Boolean);
}
export const accessCodeText = (payload: Record<string, unknown>) => `Seu código de acesso ao ${String(payload.restaurante ?? '')}: *${String(payload.codigo ?? '')}*\n\nVale por 10 minutos. Não compartilhe este código com ninguém.`;
