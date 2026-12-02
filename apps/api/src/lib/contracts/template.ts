import { ContractTemplateStatus, Prisma } from '@prisma/client';
import { z } from 'zod';
import { isValidCnpj } from '../cnpj';
import { DEFAULT_CLAUSES, DEFAULT_SETTINGS, DEFAULT_TEMPLATE_KEY, DEFAULT_TEMPLATE_NAME } from './default-template';
import { emptyContext, KNOWN_PLACEHOLDERS, KNOWN_TOKENS } from './document';
import type { TemplateClauses, TemplateSettings } from './types';

type Db = Pick<Prisma.TransactionClient, 'contractTemplate'>;

const text = (max: number) => z.string().trim().max(max);
const email = z.string().trim().toLowerCase().max(160).refine(value => value === '' || z.string().email().safeParse(value).success, 'E-mail inválido');
const clause = z.object({
  id: z.string().trim().min(1).max(40).regex(/^[a-z0-9-]+$/, 'Identificador de cláusula inválido'), title: z.string().trim().min(3).max(160),
  paragraphs: z.array(z.string().max(4000)).max(40), items: z.array(z.string().max(1000)).max(30).optional(), paragraphsNoLoyalty: z.array(z.string().max(4000)).max(10).optional(),
});
const settingsSchema = z.object({
  provider: z.object({
    name: text(120), legalName: text(160), cnpj: text(20).refine(value => value === '' || isValidCnpj(value), 'CNPJ da RM Agência de TI inválido'), address: text(240), city: text(80), state: text(2),
    representativeName: text(160), representativeRole: text(80), email, phone: text(30),
  }),
  forumCity: text(120), signatureValidityDays: z.number().int().min(1).max(90), otpValidityMinutes: z.number().int().min(5).max(60), noticeDays: z.number().int().min(0).max(365), dataAvailabilityDays: z.number().int().min(0).max(365),
  lateFeePercent: z.number().min(0).max(20), lateInterestMonthlyPercent: z.number().min(0).max(10),
  implantationIncluded: z.array(text(300)).max(20), implantationExtra: z.array(text(300)).max(20),
  addendum: z.object({ activationRule: z.enum(['IMMEDIATE', 'AFTER_SIGNATURE']), autoSend: z.boolean() }), notifyEmail: email,
});
export const templateInput = z.object({ name: text(160).min(3), clauses: z.object({ contract: z.array(clause).min(1).max(40), addendum: z.array(clause).min(1).max(20) }), settings: settingsSchema }).partial();
export type TemplateInput = z.infer<typeof templateInput>;

export type TemplateView = { id: string; key: string; name: string; version: number; clauses: TemplateClauses; settings: TemplateSettings; status: ContractTemplateStatus; approved: boolean; reviewedAt: Date | null; reviewedById: string | null; reviewNotes: string | null; updatedAt: Date };

export function viewOf(row: NonNullable<Awaited<ReturnType<Db['contractTemplate']['findUnique']>>>): TemplateView {
  const settings = { ...DEFAULT_SETTINGS, ...(row.settings as object) } as TemplateSettings;
  settings.provider = { ...DEFAULT_SETTINGS.provider, ...(settings.provider ?? {}) };
  settings.addendum = { ...DEFAULT_SETTINGS.addendum, ...(settings.addendum ?? {}) };
  return { id: row.id, key: row.key, name: row.name, version: row.version, clauses: row.clauses as unknown as TemplateClauses, settings, status: row.status, approved: row.status === 'APPROVED', reviewedAt: row.reviewedAt, reviewedById: row.reviewedById, reviewNotes: row.reviewNotes, updatedAt: row.updatedAt };
}

// The default template is created on first use and then belongs to the administrator: it is never overwritten by code.
export async function getTemplate(db: Db): Promise<TemplateView> {
  const existing = await db.contractTemplate.findUnique({ where: { key: DEFAULT_TEMPLATE_KEY } });
  if (existing) return viewOf(existing);
  const created = await db.contractTemplate.upsert({
    where: { key: DEFAULT_TEMPLATE_KEY }, update: {},
    create: { key: DEFAULT_TEMPLATE_KEY, name: DEFAULT_TEMPLATE_NAME, clauses: DEFAULT_CLAUSES as unknown as Prisma.InputJsonValue, settings: DEFAULT_SETTINGS as unknown as Prisma.InputJsonValue },
  });
  return viewOf(created);
}

// Unknown {{placeholders}} or [[TOKENS]] would silently print empty text in a legal document: they are rejected when the template is saved.
export function placeholderProblems(clauses: TemplateClauses, settings: TemplateSettings): string[] {
  const known = new Set(KNOWN_PLACEHOLDERS({ key: '', version: 1, clauses, settings, approved: false }, emptyContext()));
  const problems = new Set<string>();
  for (const group of [clauses.contract, clauses.addendum]) for (const item of group) {
    for (const value of [item.title, ...item.paragraphs, ...(item.items ?? []), ...(item.paragraphsNoLoyalty ?? [])]) {
      for (const match of value.matchAll(/\{\{\s*([\w.]+)\s*\}\}/g)) if (!known.has(match[1])) problems.add(`Campo desconhecido {{${match[1]}}} na ${item.title}`);
      for (const match of value.matchAll(/\[\[([A-Z_]+)\]\]/g)) if (!KNOWN_TOKENS.includes(match[1])) problems.add(`Bloco desconhecido [[${match[1]}]] na ${item.title}`);
    }
  }
  return [...problems];
}

export class TemplateError extends Error { constructor(message: string, readonly status = 400) { super(message); } }

// Every edit raises the version and sends the template back to DRAFT: it must be reviewed again before documents can be sent.
export async function updateTemplate(db: Db, input: TemplateInput, actorUserId: string): Promise<{ template: TemplateView; changed: boolean }> {
  const current = await getTemplate(db);
  const next = { name: input.name ?? current.name, clauses: input.clauses ?? current.clauses, settings: input.settings ?? current.settings };
  const same = JSON.stringify([next.name, next.clauses, next.settings]) === JSON.stringify([current.name, current.clauses, current.settings]);
  if (same) return { template: current, changed: false };
  const problems = placeholderProblems(next.clauses as TemplateClauses, next.settings as TemplateSettings);
  if (problems.length) throw new TemplateError(problems.join('; '));
  const row = await db.contractTemplate.update({
    where: { id: current.id },
    data: { name: next.name, clauses: next.clauses as unknown as Prisma.InputJsonValue, settings: next.settings as unknown as Prisma.InputJsonValue, version: current.version + 1, status: 'DRAFT', reviewedAt: null, reviewedById: null, reviewNotes: null, updatedById: actorUserId },
  });
  return { template: viewOf(row), changed: true };
}

export async function approveTemplate(db: Db, notes: string, actorUserId: string): Promise<TemplateView> {
  const current = await getTemplate(db);
  const row = await db.contractTemplate.update({ where: { id: current.id }, data: { status: 'APPROVED', reviewedAt: new Date(), reviewedById: actorUserId, reviewNotes: notes } });
  return viewOf(row);
}

// Fields of the provider that every contract needs (the code never invents RM Agência de TI's legal data).
export function providerProblems(settings: TemplateSettings): { field: string; message: string }[] {
  const p = settings.provider; const out: { field: string; message: string }[] = [];
  if (!p.legalName.trim()) out.push({ field: 'provider.legalName', message: 'Informe a razão social da RM Agência de TI no modelo do contrato.' });
  if (!p.cnpj.trim() || !isValidCnpj(p.cnpj)) out.push({ field: 'provider.cnpj', message: 'Informe o CNPJ da RM Agência de TI no modelo do contrato.' });
  if (!p.address.trim()) out.push({ field: 'provider.address', message: 'Informe o endereço da RM Agência de TI no modelo do contrato.' });
  if (!p.representativeName.trim()) out.push({ field: 'provider.representativeName', message: 'Informe o representante legal da RM Agência de TI no modelo do contrato.' });
  if (!p.email.trim()) out.push({ field: 'provider.email', message: 'Informe o e-mail de contato da RM Agência de TI no modelo do contrato.' });
  if (!settings.forumCity.trim()) out.push({ field: 'forumCity', message: 'Informe a comarca do foro no modelo do contrato.' });
  return out;
}
