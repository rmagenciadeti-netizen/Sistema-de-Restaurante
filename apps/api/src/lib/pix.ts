import { validCnpj, validCpf } from './migration/normalize';

// Pix "copia e cola" (BR Code) for a static charge: the customer pays the restaurant's own Pix key, with the value of the order inside the code.
// This system only makes the code; the money goes straight to the restaurant's bank, and it is the restaurant who sees (and confirms) the payment there.
export type PixKeyType = 'CPF' | 'CNPJ' | 'PHONE' | 'EMAIL' | 'EVP';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const EVP = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// The key as the bank wants it. A phone must be typed with "+55" and the area code, so it is never mistaken for a CPF.
export function normalizePixKey(raw: string): { key: string; type: PixKeyType } | null {
  const text = raw.trim();
  if (!text || text.length > 77) return null;
  if (EMAIL.test(text)) return { key: text.toLowerCase(), type: 'EMAIL' };
  if (EVP.test(text)) return { key: text.toLowerCase(), type: 'EVP' };
  const digits = text.replace(/\D/g, '');
  if (text.startsWith('+')) return /^55\d{10,11}$/.test(digits) ? { key: `+${digits}`, type: 'PHONE' } : null;
  if (digits.length === 11 && validCpf(digits)) return { key: digits, type: 'CPF' };
  if (digits.length === 14 && validCnpj(digits)) return { key: digits, type: 'CNPJ' };
  return null;
}

// CRC-16/CCITT-FALSE (polynomial 0x1021, start 0xFFFF) over the whole code up to and including "6304".
export function crc16(text: string): string {
  let crc = 0xffff;
  for (const byte of Buffer.from(text, 'utf8')) {
    crc ^= byte << 8;
    for (let bit = 0; bit < 8; bit += 1) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

const field = (id: string, value: string) => `${id}${String(value.length).padStart(2, '0')}${value}`;
// Names and cities in a BR Code are plain upper-case letters, digits and a few signs.
const plain = (text: string, max: number) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9 .-]/g, ' ').replace(/\s+/g, ' ').trim().toUpperCase().slice(0, max).trim();
// The transaction id shown on the payer's receipt: the order code without signs, so the restaurant finds the payment of each order on its statement.
export const pixTxid = (orderCode: string) => orderCode.replace(/[^A-Za-z0-9]/g, '').slice(0, 25) || '***';

export type PixCharge = { key: string; merchantName: string; city: string; amount: number; txid: string };
export function buildPixCode(charge: PixCharge): string {
  const amount = Math.round(charge.amount * 100) / 100;
  if (!(amount > 0) || amount > 999_999_999.99) throw new Error('INVALID_PIX_AMOUNT');
  const body = [
    field('00', '01'), field('01', '11'),
    field('26', field('00', 'br.gov.bcb.pix') + field('01', charge.key)),
    field('52', '0000'), field('53', '986'), field('54', amount.toFixed(2)), field('58', 'BR'),
    field('59', plain(charge.merchantName, 25) || 'RESTAURANTE'), field('60', plain(charge.city, 15) || 'BRASIL'),
    field('62', field('05', charge.txid.replace(/[^A-Za-z0-9]/g, '').slice(0, 25) || '***')),
  ].join('');
  const withCrcId = `${body}6304`;
  return `${withCrcId}${crc16(withCrcId)}`;
}

// What the confirmation screen needs to charge by Pix; null when the restaurant has no (valid) key or the order is not paid by Pix.
export function pixForOrder(args: { pixKey: string; merchantName: string; city: string; total: number; orderCode: string }): { code: string; amount: number } | null {
  const key = normalizePixKey(args.pixKey);
  if (!key || !(args.total > 0)) return null;
  return { code: buildPixCode({ key: key.key, merchantName: args.merchantName, city: args.city, amount: args.total, txid: pixTxid(args.orderCode) }), amount: Math.round(args.total * 100) / 100 };
}
