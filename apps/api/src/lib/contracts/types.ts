// Structured contract document: the single source of truth for the PDF, the on-screen preview, the print view and the signing page.
export type DocBlock =
  | { t: 'title'; text: string }
  | { t: 'subtitle'; text: string }
  | { t: 'heading'; text: string }
  | { t: 'para'; text: string; bold?: boolean }
  | { t: 'list'; items: string[] }
  | { t: 'table'; head: string[]; widths: number[]; rows: string[][]; align?: ('L' | 'R' | 'C')[] }
  | { t: 'kv'; rows: [string, string][] }
  | { t: 'signatures'; parties: { role: string; name: string; detail: string }[] }
  | { t: 'spacer'; h: number };

export type DocMeta = {
  number: string; version: number; kind: 'CONTRACT' | 'ADDENDUM'; title: string; issuedAt: string;
  provider: { name: string; legalName: string; cnpj: string };
  client: { name: string; cnpj: string };
  templateKey: string; templateVersion: number; legalReviewed: boolean;
  // HMAC of the binding data (parties and commercial conditions) the document was built from; see service.divergence().
  contextHash: string;
  // HMAC of every input of the document (context + template): the same value means a regeneration would produce the same text.
  inputHash: string;
};
export type ContractDocument = { meta: DocMeta; blocks: DocBlock[] };

export type TermsModule = { key: string; name: string; description: string; contracted: boolean; included: boolean; blocked: boolean; value: number | null; status: string; note: string };
export type BillingPeriodKey = 'MONTHLY' | 'QUARTERLY' | 'SEMIANNUAL' | 'ANNUAL';

// Commercial snapshot (money in reais, dates as YYYY-MM-DD) taken from the license, the contracted modules and the negotiated conditions.
export type ContractTerms = {
  plan: { id: string | null; name: string };
  period: BillingPeriodKey; periodMonths: number;
  modules: TermsModule[];
  setup: { fee: number; discount: number; final: number; activationFee: number; paymentDate: string | null };
  recurring: {
    planPerPeriod: number; addonsPerPeriod: number; discountPercent: number; discountAmount: number; totalPerPeriod: number; monthly: number;
    firstAmount: number | null; firstDueDate: string | null; dueDay: number | null; billingStartsAt: string | null; paymentMethod: string;
  };
  validity: { startsAt: string | null; indeterminate: boolean; termMonths: number | null; endsAt: string | null; autoRenew: boolean };
  loyalty: { enabled: boolean; months: number | null; startsAt: string | null; endsAt: string | null; penaltyPercent: number };
  license: { status: string; validUntil: string | null; maxUnits: number | null; maxUsers: number | null };
};

export type Cnae = { code: string; description: string };
export type ContractContext = {
  tenantId: string;
  client: {
    cnpj: string; legalName: string; tradeName: string; stateRegistration: string; municipalRegistration: string; legalNature: string; companySize: string;
    openedAt: string | null; registrationStatus: string; mainCnae: Cnae | null; email: string; phone: string;
    address: { zip: string; street: string; number: string; complement: string; district: string; city: string; state: string; country: string };
  };
  legalRep: { name: string; cpf: string; rg: string; role: string; email: string; phone: string; whatsapp: string };
  finance: { name: string; email: string; phone: string; whatsapp: string };
  terms: ContractTerms;
};

export type TemplateClause = { id: string; title: string; paragraphs: string[]; items?: string[]; paragraphsNoLoyalty?: string[] };
export type TemplateClauses = { contract: TemplateClause[]; addendum: TemplateClause[] };
export type TemplateSettings = {
  provider: { name: string; legalName: string; cnpj: string; address: string; city: string; state: string; representativeName: string; representativeRole: string; email: string; phone: string };
  forumCity: string;
  signatureValidityDays: number; otpValidityMinutes: number;
  noticeDays: number; dataAvailabilityDays: number;
  lateFeePercent: number; lateInterestMonthlyPercent: number;
  implantationIncluded: string[]; implantationExtra: string[];
  addendum: { activationRule: 'IMMEDIATE' | 'AFTER_SIGNATURE'; autoSend: boolean };
  notifyEmail: string;
};
