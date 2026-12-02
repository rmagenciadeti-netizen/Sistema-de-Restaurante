import { isValidCnpj, maskCnpj } from './cnpj';
import type { Cnae, CnpjLookup, ContractStatus, RegistryView, SignatureStatus } from './types-contracts';

// ---- Labels ----
export const statusLabels: Record<ContractStatus, string> = { DRAFT: 'Em elaboração', AWAITING_SIGNATURE: 'Aguardando assinatura', SIGNED: 'Assinado', REFUSED: 'Recusado', EXPIRED: 'Expirado', CANCELLED: 'Cancelado' };
export const statusTones: Record<ContractStatus, 'neutral' | 'amber' | 'green' | 'red'> = { DRAFT: 'neutral', AWAITING_SIGNATURE: 'amber', SIGNED: 'green', REFUSED: 'red', EXPIRED: 'red', CANCELLED: 'neutral' };
export const signatureLabels: Record<SignatureStatus, string> = { PENDING: 'Aguardando assinatura', SIGNED: 'Assinada', REFUSED: 'Recusada', EXPIRED: 'Expirada', CANCELLED: 'Cancelada' };
export const signatureTones: Record<SignatureStatus, 'neutral' | 'amber' | 'green' | 'red'> = { PENDING: 'amber', SIGNED: 'green', REFUSED: 'red', EXPIRED: 'red', CANCELLED: 'neutral' };
export const licenseStatusLabels: Record<string, string> = { PENDING: 'Pendente', ACTIVE: 'Ativa', SUSPENDED: 'Suspensa', REVOKED: 'Revogada', CANCELLED: 'Cancelada' };
export const periodLabels: Record<string, string> = { MONTHLY: 'Mensal', QUARTERLY: 'Trimestral', SEMIANNUAL: 'Semestral', ANNUAL: 'Anual' };
export const paymentMethods = ['PIX', 'Boleto bancário', 'Cartão de crédito', 'Transferência bancária', 'Débito em conta'];

// Every event type the API records in a contract's history (apps/api/src/lib/contracts, routes/contracts.ts).
export const eventLabels: Record<string, string> = {
  CREATED: 'Contrato gerado', VERSION_CREATED: 'Nova versão do documento', REOPENED: 'Documento reaberto para envio', SENT_FOR_SIGNATURE: 'Enviado para assinatura',
  INVITATION_SENT: 'Convite enviado por e-mail', INVITATION_RESENT: 'Convite reenviado por e-mail', SEND_FAILED: 'Falha no envio do e-mail', DOCUMENT_RESENT: 'Documento reenviado por e-mail',
  LINK_COPIED: 'Link de assinatura copiado', REQUEST_CANCELLED: 'Solicitação de assinatura cancelada', CANCELLED: 'Documento cancelado', EXPIRED: 'Prazo de assinatura expirado',
  VIEWED: 'Visualizado pelo signatário', CODE_SENT: 'Código de verificação enviado', SIGN_ATTEMPT_FAILED: 'Tentativa de assinatura não validada', SIGNED: 'Assinado eletronicamente',
  SIGNED_COPY_SENT: 'Cópia assinada enviada por e-mail', SIGNED_COPY_NOT_SENT: 'Cópia assinada não enviada (e-mail indisponível)', REFUSED: 'Recusado pelo signatário',
  MODULES_ACTIVATED: 'Módulos ativados pela assinatura', ADDENDUM_GENERATED: 'Aditivo gerado pela liberação de módulos', AUTO_SEND_FAILED: 'Falha no envio automático do aditivo',
  PDF_VIEWED: 'PDF visualizado', PDF_DOWNLOADED: 'PDF baixado',
};
export const eventLabel = (type: string) => eventLabels[type] ?? type;
export const auditLabels: Record<string, string> = {
  TENANT_MODULES_UPDATED: 'Módulos da empresa atualizados', LICENSE_UPDATED: 'Licença atualizada', SUBSCRIPTION_PLAN_CHANGED: 'Plano alterado', ADDON_ADD: 'Módulo adicional liberado', ADDON_REMOVE: 'Módulo adicional removido',
  ADDON_BLOCK: 'Módulo bloqueado', ADDON_UNBLOCK: 'Módulo desbloqueado', ADDON_UPDATE: 'Condições do módulo alteradas', ADDENDUM_GENERATED: 'Aditivo gerado', ADDENDUM_MODULES_ACTIVATED: 'Módulos ativados pela assinatura do aditivo',
};

// ---- Areas of the management screen (the sidebar opens each one through ?tab=) ----
export const contractAreas = [
  { key: 'ALL', label: 'Todos os contratos' }, { key: 'DRAFT', label: 'Em elaboração' }, { key: 'AWAITING_SIGNATURE', label: 'Aguardando assinatura' }, { key: 'SIGNED', label: 'Assinados' },
  { key: 'REFUSED', label: 'Recusados' }, { key: 'EXPIRED', label: 'Expirados' }, { key: 'CANCELLED', label: 'Cancelados' }, { key: 'ADDENDA', label: 'Aditivos contratuais' },
  { key: 'history', label: 'Histórico de alterações' }, { key: 'template', label: 'Modelo do contrato' },
] as const;
export type ContractArea = (typeof contractAreas)[number]['key'];
export const areaFromQuery = (value: string | null): ContractArea => contractAreas.find(item => item.key === value)?.key ?? 'ALL';

// ---- Formatting ----
export const dateBr = (value: string | null | undefined) => (value ? new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T12:00:00` : value).toLocaleDateString('pt-BR') : '—');
export const dateTimeBr = (value: string | null | undefined) => (value ? new Date(value).toLocaleString('pt-BR') : '—');

// Readable form of an event's metadata (the API stores plain keys): Portuguese labels, formatted dates and amounts, no raw booleans.
const metadataLabels: Record<string, string> = {
  version: 'versão', previousVersion: 'versão anterior', templateVersion: 'versão do modelo', legalReviewed: 'revisão jurídica aprovada', previousStatus: 'situação anterior', to: 'e-mail', signerEmail: 'e-mail do signatário',
  expiresAt: 'expira em', error: 'erro', validityDays: 'validade (dias)', signed: 'documento assinado', reason: 'motivo', modules: 'módulos', message: 'mensagem', parent: 'contrato original', addedKeys: 'módulos acrescentados',
  previousMonthly: 'mensalidade anterior', newMonthly: 'nova mensalidade', effectiveDate: 'vigência do aditivo', source: 'origem', held: 'aguardam a assinatura', attempt: 'tentativa', signatureHash: 'hash da assinatura', documentHash: 'hash do documento',
};
export function metadataText(metadata: Record<string, unknown> | null | undefined): string {
  const format = (key: string, value: unknown): string | null => {
    if (value === null || value === undefined || value === '') return null;
    if (typeof value === 'boolean') return value ? 'sim' : 'não';
    if (Array.isArray(value)) return value.length ? value.map(String).join(', ') : null;
    if (typeof value === 'object') return null;
    const text = String(value);
    if (key === 'previousMonthly' || key === 'newMonthly') return moneyBr(Number(value));
    if (key === 'expiresAt') return dateTimeBr(text);
    if (key === 'effectiveDate') return dateBr(text);
    if (key === 'previousStatus') return statusLabels[text as ContractStatus] ?? text;
    if (key === 'source') return text === 'MANUAL' ? 'geração manual' : auditLabels[text] ?? text;
    if (/hash$/i.test(key) && text.length > 16) return `${text.slice(0, 12)}…`;
    return text;
  };
  return Object.entries(metadata ?? {}).map(([key, value]) => { const shown = format(key, value); return shown === null ? null : `${metadataLabels[key] ?? key}: ${shown}`; }).filter(Boolean).join(' · ');
}
export const moneyBr = (value: number | string | null | undefined) => `R$ ${Number(value ?? 0).toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;
export const digitsOnly = (value: string) => value.replace(/\D/g, '');
export const maskCpf = (value: string) => digitsOnly(value).slice(0, 11).replace(/^(\d{3})(\d)/, '$1.$2').replace(/^(\d{3})\.(\d{3})(\d)/, '$1.$2.$3').replace(/\.(\d{3})(\d)/, '.$1-$2');
export const maskZip = (value: string) => digitsOnly(value).slice(0, 8).replace(/^(\d{5})(\d)/, '$1-$2');
export function maskPhone(value: string) {
  const d = digitsOnly(value).slice(0, 11);
  if (d.length <= 2) return d;
  return d.length <= 10 ? d.replace(/^(\d{2})(\d{0,4})(\d{0,4})$/, (_m, a, b, c) => `(${a}) ${b}${c ? `-${c}` : ''}`) : d.replace(/^(\d{2})(\d{5})(\d{0,4})$/, '($1) $2-$3');
}
export function isValidCpf(value: string): boolean {
  const cpf = digitsOnly(value);
  if (cpf.length !== 11 || /^(\d)\1{10}$/.test(cpf)) return false;
  const check = (length: number) => { const rest = (Array.from(cpf.slice(0, length)).reduce((sum, digit, index) => sum + Number(digit) * (length + 1 - index), 0) * 10) % 11; return rest === 10 ? 0 : rest; };
  return check(9) === Number(cpf[9]) && check(10) === Number(cpf[10]);
}
export const slugify = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);

// ---- Company registry form ----
export type RegistryForm = {
  name: string; slug: string; plan: string;
  cnpj: string; legalName: string; tradeName: string; activity: string; stateRegistration: string; municipalRegistration: string; legalNature: string; companySize: string; openedAt: string; registrationStatus: string;
  mainCnaeCode: string; mainCnaeDescription: string; secondaryCnaes: Cnae[]; email: string; phone: string; whatsapp: string;
  zip: string; street: string; number: string; complement: string; district: string; city: string; state: string; country: string;
  repName: string; repCpf: string; repRg: string; repRole: string; repEmail: string; repPhone: string; repWhatsapp: string;
  finName: string; finEmail: string; finPhone: string; finWhatsapp: string;
  lookupSource: string; lookupCheckedAt: string;
};
export const emptyRegistryForm: RegistryForm = {
  name: '', slug: '', plan: 'BASIC', cnpj: '', legalName: '', tradeName: '', activity: '', stateRegistration: '', municipalRegistration: '', legalNature: '', companySize: '', openedAt: '', registrationStatus: '',
  mainCnaeCode: '', mainCnaeDescription: '', secondaryCnaes: [], email: '', phone: '', whatsapp: '', zip: '', street: '', number: '', complement: '', district: '', city: '', state: '', country: 'Brasil',
  repName: '', repCpf: '', repRg: '', repRole: '', repEmail: '', repPhone: '', repWhatsapp: '', finName: '', finEmail: '', finPhone: '', finWhatsapp: '', lookupSource: '', lookupCheckedAt: '',
};

// CPF and RG are never sent back by the API (only masked): the inputs start empty and an empty input means "keep what is stored".
export function registryToForm(view: RegistryView, tenant: { plan: string }): RegistryForm {
  return {
    name: view.name, slug: view.slug, plan: tenant.plan, cnpj: view.company.cnpj, legalName: view.company.legalName, tradeName: view.company.tradeName, activity: view.company.activity,
    stateRegistration: view.company.stateRegistration, municipalRegistration: view.company.municipalRegistration, legalNature: view.company.legalNature, companySize: view.company.companySize, openedAt: view.company.openedAt,
    registrationStatus: view.company.registrationStatus, mainCnaeCode: view.company.mainCnae?.code ?? '', mainCnaeDescription: view.company.mainCnae?.description ?? '', secondaryCnaes: view.company.secondaryCnaes,
    email: view.company.email, phone: view.company.phone, whatsapp: view.company.whatsapp, ...view.address,
    repName: view.legalRep.name, repCpf: '', repRg: '', repRole: view.legalRep.role, repEmail: view.legalRep.email, repPhone: view.legalRep.phone, repWhatsapp: view.legalRep.whatsapp,
    finName: view.finance.name, finEmail: view.finance.email, finPhone: view.finance.phone, finWhatsapp: view.finance.whatsapp, lookupSource: '', lookupCheckedAt: '',
  };
}

// Receita Federal answer → form. The administrator then checks and edits everything: public data wins over what is typed, except contact fields that are only filled when empty.
export function applyLookup(form: RegistryForm, lookup: CnpjLookup): RegistryForm {
  const pick = (fresh: string, current: string) => (fresh.trim() ? fresh.trim() : current);
  const registrations = lookup.stateRegistrations.filter(item => item.active);
  const stateRegistration = (registrations.find(item => item.state === lookup.state) ?? registrations[0])?.number ?? form.stateRegistration;
  const name = form.name || lookup.tradeName || lookup.legalName;
  return {
    ...form,
    name, slug: form.slug || slugify(name),
    cnpj: maskCnpj(lookup.cnpj), legalName: pick(lookup.legalName, form.legalName), tradeName: pick(lookup.tradeName, form.tradeName), stateRegistration,
    legalNature: pick(lookup.legalNature, form.legalNature), companySize: pick(lookup.companySize, form.companySize), openedAt: lookup.openedAt ?? form.openedAt, registrationStatus: pick(lookup.registrationStatus, form.registrationStatus),
    mainCnaeCode: lookup.mainCnae?.code ?? form.mainCnaeCode, mainCnaeDescription: lookup.mainCnae?.description ?? form.mainCnaeDescription, secondaryCnaes: lookup.secondaryCnaes.length ? lookup.secondaryCnaes : form.secondaryCnaes,
    zip: lookup.zip ? maskZip(lookup.zip) : form.zip, street: pick(lookup.street, form.street), number: pick(lookup.number, form.number), complement: pick(lookup.complement, form.complement), district: pick(lookup.district, form.district),
    city: pick(lookup.city, form.city), state: pick(lookup.state, form.state), country: lookup.country || form.country || 'Brasil',
    email: form.email || lookup.email, phone: form.phone || maskPhone(lookup.phone),
    lookupSource: lookup.sources.join('+'), lookupCheckedAt: lookup.fetchedAt,
  };
}

export function validateRegistry(form: RegistryForm): Partial<Record<keyof RegistryForm, string>> {
  const found: Partial<Record<keyof RegistryForm, string>> = {};
  const email = (key: 'email' | 'repEmail' | 'finEmail') => { if (form[key] && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form[key])) found[key] = 'E-mail inválido.'; };
  const phone = (key: 'phone' | 'whatsapp' | 'repPhone' | 'repWhatsapp' | 'finPhone' | 'finWhatsapp') => { const n = digitsOnly(form[key]).length; if (form[key] && (n < 10 || n > 13)) found[key] = 'Informe DDD + número.'; };
  if (form.name.trim().length < 2) found.name = 'Informe o nome da empresa.';
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(form.slug)) found.slug = 'Use letras minúsculas, números e hífens.';
  if (form.cnpj && !isValidCnpj(form.cnpj)) found.cnpj = 'CNPJ inválido.';
  if (form.zip && digitsOnly(form.zip).length !== 8) found.zip = 'CEP deve ter 8 dígitos.';
  if (form.state && !/^[A-Za-z]{2}$/.test(form.state)) found.state = 'Use a sigla da UF.';
  if (form.repCpf && !isValidCpf(form.repCpf)) found.repCpf = 'CPF inválido.';
  if (form.openedAt && !/^\d{4}-\d{2}-\d{2}$/.test(form.openedAt)) found.openedAt = 'Data inválida.';
  email('email'); email('repEmail'); email('finEmail'); phone('phone'); phone('whatsapp'); phone('repPhone'); phone('repWhatsapp'); phone('finPhone'); phone('finWhatsapp');
  return found;
}

export function registryPayload(form: RegistryForm) {
  const t = (value: string) => value.trim();
  return {
    company: {
      cnpj: t(form.cnpj), legalName: t(form.legalName), tradeName: t(form.tradeName), activity: t(form.activity), stateRegistration: t(form.stateRegistration), municipalRegistration: t(form.municipalRegistration),
      legalNature: t(form.legalNature), companySize: t(form.companySize), openedAt: t(form.openedAt), registrationStatus: t(form.registrationStatus),
      mainCnae: t(form.mainCnaeCode) ? { code: t(form.mainCnaeCode), description: t(form.mainCnaeDescription) } : null,
      secondaryCnaes: form.secondaryCnaes.filter(item => item.code.trim()).map(item => ({ code: item.code.trim(), description: item.description.trim() })), email: t(form.email).toLowerCase(), phone: t(form.phone), whatsapp: t(form.whatsapp),
    },
    address: { zip: t(form.zip), street: t(form.street), number: t(form.number), complement: t(form.complement), district: t(form.district), city: t(form.city), state: t(form.state).toUpperCase(), country: t(form.country) || 'Brasil' },
    legalRep: { name: t(form.repName), role: t(form.repRole), email: t(form.repEmail).toLowerCase(), phone: t(form.repPhone), whatsapp: t(form.repWhatsapp), ...(t(form.repCpf) ? { cpf: t(form.repCpf) } : {}), ...(t(form.repRg) ? { rg: t(form.repRg) } : {}) },
    finance: { name: t(form.finName), email: t(form.finEmail).toLowerCase(), phone: t(form.finPhone), whatsapp: t(form.finWhatsapp) },
    ...(form.lookupSource && form.lookupCheckedAt ? { lookup: { source: form.lookupSource, checkedAt: form.lookupCheckedAt } } : {}),
  };
}

// The company identity (name, slug, plan) is saved by the tenants API; only what changed is sent.
export function identityPatch(form: RegistryForm, original: { name: string; slug: string; plan: string }) {
  return { ...(form.name !== original.name ? { name: form.name.trim() } : {}), ...(form.slug !== original.slug ? { slug: form.slug } : {}), ...(form.plan !== original.plan ? { plan: form.plan } : {}) };
}

export const contractPdfPath = (id: string, options: { variant?: 'signed' | 'original'; version?: number; download?: boolean } = {}) =>
  `/contracts/${id}/pdf?${new URLSearchParams({ ...(options.variant ? { variant: options.variant } : {}), ...(options.version ? { version: String(options.version) } : {}), ...(options.download ? { disposition: 'attachment' } : {}) })}`;

// Loyalty end = start + N months - 1 day (same rule as the API: apps/api/src/lib/contracts/terms.ts), month ends are clamped (31/01 + 1 month = 28/02).
export function loyaltyEndFor(start: string, months: number): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !Number.isInteger(months) || months < 1) return '';
  const from = new Date(`${start}T00:00:00Z`); const day = from.getUTCDate();
  const target = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + months, 1));
  target.setUTCDate(Math.min(day, new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate()));
  return new Date(target.getTime() - 86_400_000).toISOString().slice(0, 10);
}
