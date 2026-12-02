// Shapes returned by the contract / company-registry API (apps/api/src/routes/contracts.ts, company-registry.ts, public-contracts.ts). MASTER_ADMIN screens only,
// except the public signing page that uses `PublicContractView`.
export type ContractStatus = 'DRAFT' | 'AWAITING_SIGNATURE' | 'SIGNED' | 'REFUSED' | 'EXPIRED' | 'CANCELLED';
export type SignatureStatus = 'PENDING' | 'SIGNED' | 'REFUSED' | 'EXPIRED' | 'CANCELLED';
export type ContractKind = 'CONTRACT' | 'ADDENDUM';
export type Cnae = { code: string; description: string };
export type Problem = { section: string; field: string; message: string };

export type DocBlock =
  | { t: 'title'; text: string } | { t: 'subtitle'; text: string } | { t: 'heading'; text: string } | { t: 'para'; text: string; bold?: boolean } | { t: 'list'; items: string[] }
  | { t: 'table'; head: string[]; widths: number[]; rows: string[][]; align?: ('L' | 'R' | 'C')[] } | { t: 'kv'; rows: [string, string][] }
  | { t: 'signatures'; parties: { role: string; name: string; detail: string }[] } | { t: 'spacer'; h: number };
export type DocMeta = { number: string; version: number; kind: ContractKind; title: string; issuedAt: string; legalReviewed?: boolean };

export type SignatureRow = {
  id: string; contractId: string; versionId: string; status: SignatureStatus; signerName: string; signerEmail: string; signerCpfMasked: string | null; message: string | null;
  expiresAt: string; sentAt: string | null; lastSentAt: string | null; sendCount: number; lastSendError: string | null; viewedAt: string | null; viewCount: number;
  signedAt: string | null; signerIp: string | null; signerUserAgent: string | null; signatureHash: string | null; evidenceSeal: string | null; signedPdfHash: string | null;
  refusedAt: string | null; refusalReason: string | null; cancelledAt: string | null; cancelReason: string | null; createdAt: string; createdByName?: string | null;
};

export type ContractListRow = {
  id: string; number: string; kind: ContractKind; status: ContractStatus; tenantId: string; title: string; currentVersion: number; clientName: string; clientCnpj: string;
  sentAt: string | null; signedAt: string | null; startsAt: string | null; endsAt: string | null; createdAt: string; cancelledAt: string | null;
  parent: { id: string; number: string } | null; signatures: SignatureRow[];
};
export type ContractCounts = { ALL: number; DRAFT: number; AWAITING_SIGNATURE: number; SIGNED: number; REFUSED: number; EXPIRED: number; CANCELLED: number; ADDENDA: number };
export type Page<T> = { items: T[]; total: number; page: number; pageSize: number };

export type TermsModule = { key: string; name: string; description: string; contracted: boolean; included: boolean; blocked: boolean; value: number | null; status: string; note: string };
export type TermsSnapshot = {
  plan: { id: string | null; name: string }; period: string; periodMonths: number; modules: TermsModule[];
  setup: { fee: number; discount: number; final: number; activationFee: number; paymentDate: string | null };
  recurring: { planPerPeriod: number; addonsPerPeriod: number; discountPercent: number; discountAmount: number; totalPerPeriod: number; monthly: number; firstAmount: number | null; firstDueDate: string | null; dueDay: number | null; billingStartsAt: string | null; paymentMethod: string };
  validity: { startsAt: string | null; indeterminate: boolean; termMonths: number | null; endsAt: string | null; autoRenew: boolean };
  loyalty: { enabled: boolean; months: number | null; startsAt: string | null; endsAt: string | null; penaltyPercent: number };
  license: { status: string; validUntil: string | null; maxUnits: number | null; maxUsers: number | null };
};

export type ContractEvent = { id: string; contractId: string; signatureId: string | null; type: string; actorType: 'USER' | 'SIGNER' | 'SYSTEM'; actorUserId: string | null; actorLabel: string | null; actorName?: string | null; ip: string | null; userAgent: string | null; metadata: Record<string, unknown> | null; createdAt: string };
export type ContractVersionRow = { id: string; version: number; contentHash: string; pdfHash: string; pdfSize: number; templateVersion: number | null; reason: string | null; createdAt: string; createdByName?: string | null };
export type ContractDetail = {
  id: string; number: string; kind: ContractKind; status: ContractStatus; tenantId: string; title: string; currentVersion: number; clientName: string; clientCnpj: string;
  sentAt: string | null; signedAt: string | null; startsAt: string | null; endsAt: string | null; createdAt: string; cancelledAt: string | null; cancelReason: string | null; createdByName?: string | null;
  parent: { id: string; number: string; status: ContractStatus; signedAt: string | null } | null; addenda: { id: string; number: string; status: ContractStatus; createdAt: string; signedAt: string | null }[];
  terms: { snapshot: TermsSnapshot; addendum: { addedKeys: string[]; previousMonthly: number; effectiveDate: string; blockedKeys: string[]; source: string; reason: string | null; authorizedBy: { userId: string; name: string } | null } | null };
  versions: ContractVersionRow[]; signatures: SignatureRow[]; events: ContractEvent[];
  legalReviewed: boolean; divergence: string | null; readiness: { ready: boolean; problems: Problem[] } | null;
  actions: { canRegenerate: boolean; canSend: boolean; canResend: boolean; canCopyLink: boolean; canCancel: boolean; canVerify: boolean };
};
export type SendResult = { id: string; status?: ContractStatus; signatureId: string | null; to?: string; emailSent: boolean; emailError: string | null; link: string | null; expiresAt: string | null; mode?: string };
export type IntegrityReport = { ok: boolean; checkedAt: string; checks: { label: string; ok: boolean; detail?: string }[] };

export type SignaturePanelRow = SignatureRow & { contract: { id: string; number: string; kind: ContractKind; status: ContractStatus; clientName: string; clientCnpj: string; currentVersion: number; tenantId: string }; version: { version: number } };
export type SignatureSummary = { sent: number; pending: number; signed: number; refused: number; expired: number; needsResend: number };

export type TemplateClause = { id: string; title: string; paragraphs: string[]; items?: string[]; paragraphsNoLoyalty?: string[] };
export type TemplateSettings = {
  provider: { name: string; legalName: string; cnpj: string; address: string; city: string; state: string; representativeName: string; representativeRole: string; email: string; phone: string };
  forumCity: string; signatureValidityDays: number; otpValidityMinutes: number; noticeDays: number; dataAvailabilityDays: number; lateFeePercent: number; lateInterestMonthlyPercent: number;
  implantationIncluded: string[]; implantationExtra: string[]; addendum: { activationRule: 'IMMEDIATE' | 'AFTER_SIGNATURE'; autoSend: boolean }; notifyEmail: string;
};
export type TemplateView = { id: string; key: string; name: string; version: number; clauses: { contract: TemplateClause[]; addendum: TemplateClause[] }; settings: TemplateSettings; approved: boolean; reviewedAt: string | null; reviewNotes: string | null; updatedAt: string };

export type RegistryView = {
  tenantId: string; name: string; slug: string;
  company: { cnpj: string; legalName: string; tradeName: string; activity: string; stateRegistration: string; municipalRegistration: string; legalNature: string; companySize: string; openedAt: string; registrationStatus: string; mainCnae: Cnae | null; secondaryCnaes: Cnae[]; email: string; phone: string; whatsapp: string };
  address: { zip: string; street: string; number: string; complement: string; district: string; city: string; state: string; country: string };
  legalRep: { name: string; cpfMasked: string; hasCpf: boolean; rgMasked: string; hasRg: boolean; role: string; email: string; phone: string; whatsapp: string };
  finance: { name: string; email: string; phone: string; whatsapp: string };
  lookup: { checkedAt: string | null; source: string | null };
};
export type CnpjLookup = {
  cnpj: string; legalName: string; tradeName: string; registrationStatus: string; registrationStatusDate: string | null; openedAt: string | null; legalNature: string; companySize: string;
  mainCnae: Cnae | null; secondaryCnaes: Cnae[]; stateRegistrations: { number: string; state: string; active: boolean }[];
  zip: string; street: string; number: string; complement: string; district: string; city: string; state: string; country: string; email: string; phone: string; branchType: 'MATRIZ' | 'FILIAL' | null; sources: string[]; fetchedAt: string;
};
export type CommercialTermsForm = {
  setupDiscount: number | null; setupPaymentDate: string | null; firstMonthlyAmount: number | null; firstMonthlyDueDate: string | null; dueDay: number | null; billingStartsAt: string | null; paymentMethod: string;
  contractStartsAt: string | null; indeterminateTerm: boolean; termMonths: number | null; autoRenew: boolean; hasLoyalty: boolean; loyaltyMonths: number | null; loyaltyStartsAt: string | null; loyaltyEndsAt: string | null; loyaltyPenaltyPercent: number; notes: string;
};
export type CommercialTermsResponse = { terms: CommercialTermsForm; computed: TermsSnapshot; hasLicense: boolean; problems: Problem[] };
export type LoyaltyPenalty = { date: string; applicable: boolean; reason: string | null; remainingInstallments: number; monthly: number; percent: number; amount: number };

export type TenantDocumentRow = { id: string; number: string; kind: ContractKind; status: ContractStatus; title: string; currentVersion: number; createdAt: string; sentAt: string | null; signedAt: string | null; startsAt: string | null; endsAt: string | null; parentId: string | null; createdByName: string | null; signatures: SignatureRow[] };
export type TenantDocuments = {
  drift: { diverged: boolean; lastSignedNumber: string; lastSignedAt: string | null; added: { key: string; name: string }[]; removed: { key: string; name: string }[]; monthlyBefore: number; monthlyNow: number; periodBefore: string; periodNow: string } | null;
  original: TenantDocumentRow | null; current: TenantDocumentRow | null; signed: TenantDocumentRow[]; addenda: TenantDocumentRow[]; previous: TenantDocumentRow[]; inProgress: TenantDocumentRow[];
  moduleHistory: { id: string; action: string; at: string; by: string | null; metadata: Record<string, unknown> | null }[];
  valueHistory: { number: string; kind: ContractKind; signedAt: string | null; monthly: number; totalPerPeriod: number; period: string; setup: number; modules: string[] }[];
  sendHistory: { id: string; type: string; at: string; contract: string; by: string | null; metadata: Record<string, unknown> | null }[];
};

export type PublicContractView = {
  state: 'PENDING' | 'SIGNED' | 'REFUSED' | 'EXPIRED' | 'CANCELLED' | 'SUPERSEDED';
  contract: { number: string; kind: ContractKind; title: string; version: number; clientName: string; clientCnpj: string };
  provider: { name: string }; signer: { firstName: string; emailMasked: string; cpfMasked: string | null };
  expiresAt: string; signedAt: string | null; refusedAt: string | null; codeSentAt: string | null; codeValidityMinutes: number;
  document: { meta: DocMeta; blocks: DocBlock[] } | null; integrity: { signatureHash: string | null; documentHash: string | null } | null;
};
