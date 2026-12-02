import type { Prisma } from '@prisma/client';
import { isValidCnpj, normalizeCnpj } from '../cnpj';
import { canonicalJson, hmacHex, isValidCpf, onlyDigits } from './crypto';
import { getRegistry, loadRepSecrets } from './registry';
import { providerProblems, type TemplateView } from './template';
import { commercialProblems, computeTerms, type Problem } from './terms';
import type { ContractContext } from './types';

type Db = Pick<Prisma.TransactionClient, 'tenant' | 'tenantSettings' | 'tenantProfile' | 'tenantCommercialTerms' | 'saaSPlan' | 'saaSModule' | '$queryRaw'>;

// Everything a document is built from: the company registry, the legal representative (CPF/RG decrypted, in memory only) and the commercial snapshot.
export async function buildContext(db: Db, tenantId: string, at = new Date()): Promise<{ context: ContractContext; hasLicense: boolean } | null> {
  const registry = await getRegistry(db, tenantId);
  if (!registry) return null;
  const secrets = await loadRepSecrets(db, tenantId);
  const { terms, hasLicense } = await computeTerms(db, tenantId, at);
  const c = registry.company; const a = registry.address;
  return {
    hasLicense,
    context: {
      tenantId,
      client: { cnpj: c.cnpj, legalName: c.legalName, tradeName: c.tradeName, stateRegistration: c.stateRegistration, municipalRegistration: c.municipalRegistration, legalNature: c.legalNature, companySize: c.companySize, openedAt: c.openedAt || null, registrationStatus: c.registrationStatus, mainCnae: c.mainCnae, email: c.email, phone: c.phone, address: { ...a } },
      legalRep: { name: registry.legalRep.name, cpf: secrets.cpf, rg: secrets.rg, role: registry.legalRep.role || 'Representante legal', email: registry.legalRep.email, phone: registry.legalRep.phone, whatsapp: registry.legalRep.whatsapp },
      finance: { ...registry.finance },
      terms,
    },
  };
}

// What a signature binds the parties to. Time-dependent texts (module status labels) and the license state are left out, so a hash only changes when the
// parties or the negotiated conditions change.
export function bindingHash(context: ContractContext): string {
  const t = context.terms;
  return hmacHex('binding', canonicalJson({
    cnpj: normalizeCnpj(context.client.cnpj), legalName: context.client.legalName.trim(), rep: { name: context.legalRep.name.trim(), cpf: onlyDigits(context.legalRep.cpf) },
    terms: {
      plan: t.plan, period: t.period, setup: t.setup, recurring: t.recurring, validity: t.validity, loyalty: t.loyalty, limits: { units: t.license.maxUnits, users: t.license.maxUsers },
      modules: t.modules.map(m => ({ key: m.key, contracted: m.contracted, included: m.included, blocked: m.blocked, value: m.value, note: m.note })),
    },
  }));
}

// The approval flag is part of it: approving the template must let a draft generated as a minuta be regenerated as the real document.
export const inputHash = (context: ContractContext, template: TemplateView, extra: unknown = null) => hmacHex('input', canonicalJson({ context, templateVersion: template.version, approved: template.approved, clauses: template.clauses, settings: template.settings, extra }));

// What stops a document from being generated or sent: registry, commercial conditions and the provider data of the template.
export async function readiness(db: Db, tenantId: string, template: TemplateView): Promise<{ ready: boolean; problems: Problem[]; context: ContractContext | null }> {
  const built = await buildContext(db, tenantId);
  if (!built) return { ready: false, problems: [{ section: 'empresa', field: 'tenant', message: 'Empresa não encontrada.' }], context: null };
  const { context, hasLicense } = built; const problems: Problem[] = [];
  const add = (section: Problem['section'], field: string, message: string) => problems.push({ section, field, message });
  const c = context.client; const a = c.address;
  if (!isValidCnpj(c.cnpj)) add('empresa', 'cnpj', 'Informe um CNPJ válido.');
  if (!c.legalName.trim()) add('empresa', 'legalName', 'Informe a razão social.');
  for (const [field, label] of [['zip', 'CEP'], ['street', 'logradouro'], ['number', 'número'], ['district', 'bairro'], ['city', 'cidade'], ['state', 'estado']] as const) if (!a[field].trim()) add('endereco', field, `Informe ${label === 'CEP' ? 'o' : 'o'} ${label} do endereço da empresa.`);
  if (!context.legalRep.name.trim()) add('responsavel', 'legalRep.name', 'Informe o nome completo do responsável legal.');
  if (!isValidCpf(context.legalRep.cpf)) add('responsavel', 'legalRep.cpf', 'Informe um CPF válido do responsável legal.');
  if (!context.legalRep.email.trim()) add('responsavel', 'legalRep.email', 'Informe o e-mail do responsável legal (é para ele que o contrato é enviado).');
  if (!context.finance.name.trim()) add('financeiro', 'finance.name', 'Informe o nome do responsável financeiro.');
  if (!context.finance.email.trim()) add('financeiro', 'finance.email', 'Informe o e-mail financeiro.');
  problems.push(...commercialProblems(context.terms, hasLicense));
  for (const item of providerProblems(template.settings)) problems.push({ section: 'modelo', field: item.field, message: item.message });
  return { ready: problems.length === 0, problems, context };
}
