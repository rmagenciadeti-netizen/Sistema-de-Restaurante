import { ApiError } from './api';
import type { Slot } from './settings';
import { isValidCnpj, isValidCpf } from './storefront/mask';

export const MANAGEMENT_ROLES = ['ADMIN', 'MANAGER'];

const passwordAlphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function suggestPassword(length = 6): string {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, byte => passwordAlphabet[byte % passwordAlphabet.length]).join('');
}

// Turns the API validation payload into readable text; falls back to the plain message.
export function saveErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof ApiError) {
    const errors = error.payload.errors as { formErrors?: string[]; fieldErrors?: Record<string, string[]> } | undefined;
    const details = [...(errors?.formErrors ?? []), ...Object.entries(errors?.fieldErrors ?? {}).map(([field, list]) => `${field}: ${list.join(', ')}`)];
    if (details.length > 0) return `Não foi possível salvar. ${details.join(' · ')}`;
    if (error.status === 403) return 'Seu perfil não tem permissão para esta ação.';
  }
  return error instanceof Error ? error.message : fallback;
}

export const eanCheckDigit = (digits: string) => {
  let sum = 0;
  for (let index = digits.length - 1, weight = 3; index >= 0; index -= 1, weight = weight === 3 ? 1 : 3) sum += Number(digits[index]) * weight;
  return (10 - (sum % 10)) % 10;
};

export type ScaleExampleConfig = { prefix: string; codeLength: number; barcodeLength: number; saleType: 'WEIGHT' | 'PRICE' };

// Mirrors the API's buildScaleBarcode so the settings screen can preview the label layout. Returns null when the layout cannot fit.
export function scaleBarcodeExample(config: ScaleExampleConfig, scaleCode: number, value: number) {
  const valueLength = config.barcodeLength - config.prefix.length - config.codeLength - 1;
  if (valueLength < 1) return null;
  const raw = Math.round(config.saleType === 'WEIGHT' ? value * 1000 : value * 100);
  if (!Number.isFinite(raw) || raw < 0 || String(raw).length > valueLength || String(scaleCode).length > config.codeLength) return null;
  const code = String(scaleCode).padStart(config.codeLength, '0');
  const amount = String(raw).padStart(valueLength, '0');
  const body = `${config.prefix}${code}${amount}`;
  return { prefix: config.prefix, code, amount, check: String(eanCheckDigit(body)), barcode: `${body}${eanCheckDigit(body)}` };
}

export function marginSimulation(cost: number, marginPercent: number) {
  const price = Math.round(cost * (1 + marginPercent / 100) * 100) / 100;
  return { price, profit: Math.round((price - cost) * 100) / 100 };
}

// Same rule as the API (lib/pix.ts): CPF, CNPJ, e-mail, phone typed with +55 and the area code, or a random key. Empty is valid: no Pix code is made.
export function isValidPixKey(value: string): boolean {
  const text = value.trim();
  if (text === '') return true;
  if (text.length > 77) return false;
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text)) return true;
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(text)) return true;
  const digits = text.replace(/\D/g, '');
  if (text.startsWith('+')) return /^55\d{10,11}$/.test(digits);
  return (digits.length === 11 && isValidCpf(digits)) || (digits.length === 14 && isValidCnpj(digits));
}

// Shelves of the virtual store: the order the restaurant chose first, then the ones it never placed, alphabetically (the same rule the public menu applies).
export function shelfOrder<T extends { id: string; name: string }>(categories: T[], order: string[]): T[] {
  const rank = (id: string) => { const position = order.indexOf(id); return position < 0 ? Number.MAX_SAFE_INTEGER : position; };
  return categories.slice().sort((a, b) => rank(a.id) - rank(b.id) || a.name.localeCompare(b.name));
}
// One step up (-1) or down (+1); returns the full list of ids to save (the API keeps at most 200).
export function moveShelf(ordered: { id: string }[], id: string, step: -1 | 1): string[] {
  const ids = ordered.map(item => item.id);
  const from = ids.indexOf(id); const to = from + step;
  if (from >= 0 && to >= 0 && to < ids.length) [ids[from], ids[to]] = [ids[to], ids[from]];
  return ids.slice(0, 200);
}

export const slotsOfDay = (slots: Slot[], day: number) => slots.filter(slot => slot.day === day);
export const replaceDaySlots = (slots: Slot[], day: number, next: Slot[]): Slot[] => [...slots.filter(slot => slot.day !== day), ...next.map(slot => ({ ...slot, day }))].sort((a, b) => a.day - b.day || a.start.localeCompare(b.start));
export const invalidSlots = (slots: Slot[]) => slots.filter(slot => !slot.start || !slot.end || slot.start >= slot.end);
export const slotSummary = (slots: Slot[]) => (slots.length === 0 ? 'Sem horários' : slots.map(slot => `${slot.start}–${slot.end}`).join(' · '));

export type PdvModel = 'CLASSIC' | 'ROBOT' | 'PREMIUM';
export type BrandLogoRole = 'PDV' | 'RECEIPT' | 'FISCAL';
export type BrandPlacement = 'PDV' | 'RECEIPT' | 'FISCAL' | 'STORE' | 'MENU' | 'LINK';

// Which PDV screen the establishment loads. Anything other than PREMIUM/ROBOT keeps the basic PDV (safe default for older settings).
export function pdvModelOf(settings: { pdv?: { model?: string | null } | null } | null | undefined): PdvModel {
  const model = settings?.pdv?.model;
  return model === 'PREMIUM' || model === 'ROBOT' ? model : 'CLASSIC';
}

// Image kind used for a logo slot: the slot's own image when uploaded, else the store logo, else none.
export function brandLogoKind(role: BrandLogoRole, images: Partial<Record<string, number>> | null | undefined, identity?: string | null): string | null {
  const specific = `${role}_LOGO`;
  if (images?.[specific]) return specific;
  // When the global identity is the establishment's own logo (CUSTOM), its upload wins over the storefront logo on every role.
  if (identity === 'CUSTOM' && images?.CUSTOM_LOGO) return 'CUSTOM_LOGO';
  return images?.LOGO ? 'LOGO' : null;
}

const PLACEMENT_KEYS: Record<BrandPlacement, 'logoOnPdv' | 'logoOnReceipt' | 'logoOnFiscal' | 'logoOnStore' | 'logoOnMenu' | 'logoOnLink'> = {
  PDV: 'logoOnPdv', RECEIPT: 'logoOnReceipt', FISCAL: 'logoOnFiscal', STORE: 'logoOnStore', MENU: 'logoOnMenu', LINK: 'logoOnLink',
};
export function brandPlacementOn(branding: ({ identity?: string | null } & Partial<Record<string, unknown>>) | null | undefined, placement: BrandPlacement): boolean {
  return branding?.[PLACEMENT_KEYS[placement]] !== false;
}

export type BrandIdentity = 'CROWN' | 'CHEF' | 'ROBOT' | 'CUSTOM';

// Visual identity chosen by the establishment (settings.branding.identity). CROWN keeps the current RM crown, CHEF restores the
// original chef-hat logo, ROBOT uses the RM robot mascot and CUSTOM uses the establishment's own upload. A CUSTOM choice without
// any upload falls back to the store logo and then to the crown, so a screen never renders an empty mark.
export function brandIdentityOf(branding: { identity?: string | null } | null | undefined, storeImages: Partial<Record<string, number>> | null | undefined): BrandIdentity {
  const identity = branding?.identity;
  if (identity === 'CHEF' || identity === 'ROBOT') return identity;
  if (identity === 'CUSTOM') return storeImages?.CUSTOM_LOGO || storeImages?.LOGO ? 'CUSTOM' : 'CROWN';
  return 'CROWN';
}

export type MenuLayoutFile = { app: 'rm-restaurant'; kind: 'menu-layout'; version: 1; hidden: string[] };
export const serializeMenuLayout = (hidden: string[]) => JSON.stringify({ app: 'rm-restaurant', kind: 'menu-layout', version: 1, hidden } satisfies MenuLayoutFile, null, 2);

// Returns only hrefs that exist in the current menu; null when the file is not a menu layout.
export function parseMenuLayout(text: string, validHrefs: string[]): string[] | null {
  try {
    const data = JSON.parse(text) as Partial<MenuLayoutFile>;
    if (data.kind !== 'menu-layout' || !Array.isArray(data.hidden)) return null;
    const valid = new Set(validHrefs);
    return Array.from(new Set(data.hidden.filter((href): href is string => typeof href === 'string' && valid.has(href))));
  } catch { return null; }
}

// Total shown in foreign currency at the terminal. usdRate = R$ per US$, pesoRate = pesos per R$; a rate of 0 hides that currency.
export function foreignTotals(totalBrl: number, rates: { usdRate: number; pesoRate: number }) {
  const rows: { code: 'USD' | 'ARS'; label: string; value: string }[] = [];
  if (rates.usdRate > 0) rows.push({ code: 'USD', label: 'Dólar (US$)', value: (Math.round((totalBrl / rates.usdRate) * 100) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) });
  if (rates.pesoRate > 0) rows.push({ code: 'ARS', label: 'Peso', value: (Math.round(totalBrl * rates.pesoRate * 100) / 100).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) });
  return rows;
}
