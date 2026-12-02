import crypto from 'node:crypto';
import { keyFor, openBufferWith, openWith, sealBufferWith, sealWith } from '../secret-box';

// Server-side secrets that protect contract data. MFA_ENCRYPTION_KEY is mandatory in production, so sealing works without extra configuration;
// CONTRACT_ENCRYPTION_KEY may be set to use a dedicated key (do not change it once documents exist: sealed data could no longer be opened).
export const CONTRACT_KEY_ENVS = ['CONTRACT_ENCRYPTION_KEY', 'MFA_ENCRYPTION_KEY', 'FISCAL_ENCRYPTION_KEY'];

export const sha256Hex = (data: crypto.BinaryLike) => crypto.createHash('sha256').update(data).digest('hex');

// JSON with sorted keys and no insignificant whitespace: the same data always gives the same bytes, so hashes are reproducible.
export function canonicalJson(value: unknown): string {
  const normalize = (item: unknown): unknown => {
    if (item instanceof Date) return item.toISOString();
    if (Array.isArray(item)) return item.map(normalize);
    if (item && typeof item === 'object') return Object.fromEntries(Object.entries(item as Record<string, unknown>).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, v]) => [k, normalize(v)]));
    return item;
  };
  return JSON.stringify(normalize(value));
}

export const sealText = (purpose: string, plain: string) => sealWith(`contracts:${purpose}`, CONTRACT_KEY_ENVS, plain);
export const openText = (purpose: string, sealed: string) => openWith(`contracts:${purpose}`, CONTRACT_KEY_ENVS, sealed);
export const sealBytes = (purpose: string, plain: Buffer) => sealBufferWith(`contracts:${purpose}`, CONTRACT_KEY_ENVS, plain);
export const openBytes = (purpose: string, sealed: Buffer | Uint8Array) => openBufferWith(`contracts:${purpose}`, CONTRACT_KEY_ENVS, Buffer.from(sealed));

// Tamper-evident seal: only the server can produce it, so evidence edited in the database no longer matches.
export const hmacHex = (purpose: string, value: string) => crypto.createHmac('sha256', keyFor(`contracts:${purpose}`, CONTRACT_KEY_ENVS)).update(value).digest('hex');

export function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a); const right = Buffer.from(b);
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

// 256-bit link token. Only its hash is used for lookup; the token itself is sealed so the administrator can copy the same link again.
export const newToken = () => crypto.randomBytes(32).toString('base64url');
export const hashToken = (token: string) => sha256Hex(`contract-token:${token}`);

export const newOtp = () => String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
export const hashOtp = (token: string, code: string) => hmacHex('otp', `${hashToken(token)}:${code.trim()}`);

export const onlyDigits = (value: string) => value.replace(/\D/g, '');
export function isValidCpf(value: string): boolean {
  const cpf = onlyDigits(value);
  if (cpf.length !== 11 || /^(\d)\1{10}$/.test(cpf)) return false;
  const check = (length: number) => {
    const sum = Array.from(cpf.slice(0, length)).reduce((total, digit, index) => total + Number(digit) * (length + 1 - index), 0);
    const rest = (sum * 10) % 11;
    return rest === 10 ? 0 : rest;
  };
  return check(9) === Number(cpf[9]) && check(10) === Number(cpf[10]);
}
export const formatCpf = (value: string) => onlyDigits(value).replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4');
export const maskCpf = (value: string) => { const cpf = onlyDigits(value); return cpf.length === 11 ? `***.${cpf.slice(3, 6)}.${cpf.slice(6, 9)}-**` : ''; };
export function maskEmail(value: string): string {
  const [name = '', domain = ''] = value.split('@');
  return `${name.slice(0, 1)}${'*'.repeat(Math.max(2, Math.min(6, name.length - 1)))}@${domain}`;
}

// Name comparison that ignores case, accents and repeated spaces ("JOÃO  da Silva" = "joao da silva").
export const normalizeName = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
