import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { formatCnpj, isValidCnpj, normalizeCnpj } from '../cnpj';
import { loadSettings, saveSettingsSection } from '../settings';
import { isValidCpf, maskCpf, onlyDigits, openText, sealText } from './crypto';
import { ymd, dateOnly } from './terms';
import type { Cnae } from './types';

type Db = Pick<Prisma.TransactionClient, 'tenant' | 'tenantSettings' | 'tenantProfile' | '$queryRaw'>;

const trimmed = (max: number) => z.string().trim().max(max);
const phone = trimmed(30).refine(value => value === '' || (onlyDigits(value).length >= 10 && onlyDigits(value).length <= 13), 'Telefone inválido (DDD + número)');
const email = z.string().trim().toLowerCase().max(160).refine(value => value === '' || z.string().email().safeParse(value).success, 'E-mail inválido');
const isoDay = z.string().trim().refine(value => value === '' || (/^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`))), 'Data inválida');
const cnae = z.object({ code: trimmed(12), description: trimmed(255) });

// Every part is optional: omitted = keep. CPF/RG: omitted = keep, null = clear, text = replace (stored sealed, never returned in clear).
export const registryInput = z.object({
  company: z.object({
    cnpj: trimmed(20).refine(value => value === '' || isValidCnpj(value), 'CNPJ inválido'), legalName: trimmed(160), tradeName: trimmed(160), activity: trimmed(80),
    stateRegistration: trimmed(30), municipalRegistration: trimmed(30), legalNature: trimmed(120), companySize: trimmed(60), openedAt: isoDay, registrationStatus: trimmed(40),
    mainCnae: cnae.nullable(), secondaryCnaes: z.array(cnae).max(100), email, phone, whatsapp: phone,
  }).partial(),
  address: z.object({
    zip: trimmed(10).refine(value => value === '' || onlyDigits(value).length === 8, 'CEP inválido'), street: trimmed(160), number: trimmed(10), complement: trimmed(120), district: trimmed(80), city: trimmed(80),
    state: trimmed(2).toUpperCase().refine(value => value === '' || /^[A-Z]{2}$/.test(value), 'UF inválida'), country: trimmed(60),
  }).partial(),
  legalRep: z.object({
    name: trimmed(160), cpf: z.string().trim().max(20).refine(value => value === '' || isValidCpf(value), 'CPF inválido').nullable(), rg: trimmed(30).nullable(),
    role: trimmed(80), email, phone, whatsapp: phone,
  }).partial(),
  finance: z.object({ name: trimmed(160), email, phone, whatsapp: phone }).partial(),
  lookup: z.object({ source: trimmed(60), checkedAt: z.string().datetime() }).optional(),
}).partial();
export type RegistryInput = z.infer<typeof registryInput>;

export type RegistryView = {
  tenantId: string; name: string; slug: string;
  company: { cnpj: string; legalName: string; tradeName: string; activity: string; stateRegistration: string; municipalRegistration: string; legalNature: string; companySize: string; openedAt: string; registrationStatus: string; mainCnae: Cnae | null; secondaryCnaes: Cnae[]; email: string; phone: string; whatsapp: string };
  address: { zip: string; street: string; number: string; complement: string; district: string; city: string; state: string; country: string };
  legalRep: { name: string; cpfMasked: string; hasCpf: boolean; rgMasked: string; hasRg: boolean; role: string; email: string; phone: string; whatsapp: string };
  finance: { name: string; email: string; phone: string; whatsapp: string };
  lookup: { checkedAt: string | null; source: string | null };
};

const maskRg = (value: string) => (value ? `${'•'.repeat(Math.max(0, value.length - 2))}${value.slice(-2)}` : '');
const cnaeList = (value: unknown): Cnae[] => (Array.isArray(value) ? value.flatMap(item => (item && typeof item === 'object' && typeof (item as Cnae).code === 'string' ? [{ code: (item as Cnae).code, description: String((item as Cnae).description ?? '') }] : [])) : []);

export async function getRegistry(db: Db, tenantId: string): Promise<RegistryView | null> {
  const tenant = await db.tenant.findUnique({ where: { id: tenantId }, select: { id: true, name: true, slug: true, profile: true } });
  if (!tenant) return null;
  const { company } = await loadSettings(db, tenantId); const p = tenant.profile;
  let rg = '';
  try { rg = p?.legalRepRgSealed ? openText('legal-rep-rg', p.legalRepRgSealed) : ''; } catch { rg = ''; }
  let cpf = '';
  try { cpf = p?.legalRepCpfSealed ? openText('legal-rep-cpf', p.legalRepCpfSealed) : ''; } catch { cpf = ''; }
  return {
    tenantId: tenant.id, name: tenant.name, slug: tenant.slug,
    company: {
      cnpj: company.document, legalName: company.legalName, tradeName: company.tradeName, activity: company.activity, stateRegistration: p?.stateRegistration ?? '', municipalRegistration: p?.municipalRegistration ?? '',
      legalNature: p?.legalNature ?? '', companySize: p?.companySize ?? '', openedAt: ymd(p?.openedAt) ?? '', registrationStatus: p?.registrationStatus ?? '',
      mainCnae: p?.mainCnaeCode ? { code: p.mainCnaeCode, description: p.mainCnaeDescription ?? '' } : null, secondaryCnaes: cnaeList(p?.secondaryCnaes), email: company.email, phone: company.phone, whatsapp: company.whatsapp,
    },
    address: { zip: company.zip, street: company.address, number: company.number, complement: p?.complement ?? '', district: company.district, city: company.city, state: company.state, country: p?.country ?? 'Brasil' },
    legalRep: { name: p?.legalRepName ?? '', cpfMasked: cpf ? maskCpf(cpf) : '', hasCpf: Boolean(cpf), rgMasked: maskRg(rg), hasRg: Boolean(rg), role: p?.legalRepRole ?? '', email: p?.legalRepEmail ?? '', phone: p?.legalRepPhone ?? '', whatsapp: p?.legalRepWhatsapp ?? '' },
    finance: { name: p?.financeName ?? '', email: p?.financeEmail ?? '', phone: p?.financePhone ?? '', whatsapp: p?.financeWhatsapp ?? '' },
    lookup: { checkedAt: p?.cnpjCheckedAt?.toISOString() ?? null, source: p?.cnpjSource ?? null },
  };
}

// Decrypted CPF/RG of the legal representative: only for building the contract and verifying the signer, never for API responses.
export async function loadRepSecrets(db: Pick<Prisma.TransactionClient, 'tenantProfile'>, tenantId: string): Promise<{ cpf: string; rg: string }> {
  const p = await db.tenantProfile.findUnique({ where: { tenantId }, select: { legalRepCpfSealed: true, legalRepRgSealed: true } });
  const open = (purpose: string, sealed: string | null | undefined) => { try { return sealed ? openText(purpose, sealed) : ''; } catch { return ''; } };
  return { cpf: open('legal-rep-cpf', p?.legalRepCpfSealed), rg: open('legal-rep-rg', p?.legalRepRgSealed) };
}

// Two companies must not share a CNPJ (compared without punctuation, letters included for the alphanumeric CNPJ).
export async function cnpjTaken(db: Pick<Prisma.TransactionClient, '$queryRaw'>, tenantId: string, cnpj: string): Promise<boolean> {
  const wanted = normalizeCnpj(cnpj);
  if (!wanted) return false;
  const rows = await db.$queryRaw<{ tenantId: string }[]>`SELECT "tenantId" FROM "TenantSettings" WHERE regexp_replace(upper(coalesce(settings->'company'->>'document', '')), '[^0-9A-Z]', '', 'g') = ${wanted} AND "tenantId" <> ${tenantId} LIMIT 1`;
  return rows.length > 0;
}

export class RegistryError extends Error { constructor(message: string, readonly status = 400) { super(message); } }

// Writes the part that lives in settings.company (shared with the restaurant app) and the master-only profile in one transaction. Returns the changed field names for the audit log.
export async function saveRegistry(tx: Db, tenantId: string, input: RegistryInput): Promise<string[]> {
  const changed: string[] = [];
  const { company, address, legalRep, finance, lookup } = input;
  if (company?.cnpj && await cnpjTaken(tx, tenantId, company.cnpj)) throw new RegistryError('Já existe uma empresa cadastrada com este CNPJ', 409);

  const before = (await loadSettings(tx, tenantId)).company;
  const patch: Record<string, string> = {};
  const put = (key: string, value: string | undefined) => { if (value !== undefined && value !== (before as Record<string, string>)[key]) patch[key] = value; };
  if (company) {
    if (company.cnpj !== undefined) put('document', company.cnpj ? formatCnpj(company.cnpj) : '');
    put('legalName', company.legalName); put('tradeName', company.tradeName); put('activity', company.activity); put('email', company.email); put('phone', company.phone); put('whatsapp', company.whatsapp);
  }
  if (address) {
    put('zip', address.zip); put('address', address.street); put('number', address.number); put('district', address.district); put('city', address.city); put('state', address.state);
  }
  if (Object.keys(patch).length > 0) { await saveSettingsSection(tx, tenantId, 'company', { ...before, ...patch }); changed.push(...Object.keys(patch).map(key => `company.${key}`)); }

  const data: Prisma.TenantProfileUncheckedUpdateInput = {};
  const set = <K extends keyof Prisma.TenantProfileUncheckedUpdateInput>(key: K, value: Prisma.TenantProfileUncheckedUpdateInput[K] | undefined, label: string) => { if (value !== undefined) { data[key] = value; changed.push(label); } };
  const nullable = (value: string | undefined) => (value === undefined ? undefined : value || null);
  if (company) {
    set('stateRegistration', nullable(company.stateRegistration), 'profile.stateRegistration'); set('municipalRegistration', nullable(company.municipalRegistration), 'profile.municipalRegistration');
    set('legalNature', nullable(company.legalNature), 'profile.legalNature'); set('companySize', nullable(company.companySize), 'profile.companySize');
    set('openedAt', company.openedAt === undefined ? undefined : dateOnly(company.openedAt || null), 'profile.openedAt'); set('registrationStatus', nullable(company.registrationStatus), 'profile.registrationStatus');
    if (company.mainCnae !== undefined) { data.mainCnaeCode = company.mainCnae?.code || null; data.mainCnaeDescription = company.mainCnae?.description || null; changed.push('profile.mainCnae'); }
    set('secondaryCnaes', company.secondaryCnaes as Prisma.InputJsonValue | undefined, 'profile.secondaryCnaes');
  }
  if (address) { set('complement', nullable(address.complement), 'profile.complement'); if (address.country !== undefined) set('country', address.country || 'Brasil', 'profile.country'); }
  if (legalRep) {
    set('legalRepName', nullable(legalRep.name), 'legalRep.name'); set('legalRepRole', nullable(legalRep.role), 'legalRep.role'); set('legalRepEmail', nullable(legalRep.email), 'legalRep.email');
    set('legalRepPhone', nullable(legalRep.phone), 'legalRep.phone'); set('legalRepWhatsapp', nullable(legalRep.whatsapp), 'legalRep.whatsapp');
    if (legalRep.cpf !== undefined) set('legalRepCpfSealed', legalRep.cpf ? sealText('legal-rep-cpf', onlyDigits(legalRep.cpf)) : null, 'legalRep.cpf');
    if (legalRep.rg !== undefined) set('legalRepRgSealed', legalRep.rg ? sealText('legal-rep-rg', legalRep.rg) : null, 'legalRep.rg');
  }
  if (finance) { set('financeName', nullable(finance.name), 'finance.name'); set('financeEmail', nullable(finance.email), 'finance.email'); set('financePhone', nullable(finance.phone), 'finance.phone'); set('financeWhatsapp', nullable(finance.whatsapp), 'finance.whatsapp'); }
  if (lookup) { data.cnpjCheckedAt = new Date(lookup.checkedAt); data.cnpjSource = lookup.source || null; changed.push('profile.cnpjLookup'); }
  if (Object.keys(data).length > 0) await tx.tenantProfile.upsert({ where: { tenantId }, create: { ...(data as Omit<Prisma.TenantProfileUncheckedCreateInput, 'tenantId'>), tenantId }, update: data });
  return changed;
}
