// Pure helpers of the RM Conexão Bancária screen. Everything here is honest by construction: an institution is
// only "registered" when the company has a real BankAccount row, and NO bank is ever shown as "connected" —
// automatic connections (Open Finance) depend on external accreditation that does not exist yet (INVENTARIO.md).

// THE single source of truth for bank institutions (master scope round 15 §4.1): the SAME catalog feeds the
// institutions grid, the manual account form, the account list filters and the Open Finance form — there is no
// second hardcoded list anywhere (the backend no longer serves one). `slug` is the stable identifier, `logo`
// points to the official asset in /public/brands when one exists (never invented), and `category` says what the
// institution is — a bank, a fintech or a payment method — without ever implying an API integration.
export type BankInstitutionCategory = 'banco' | 'fintech' | 'meios-pagamento';

// Escopo mestre 22/12/2026 — padrão bancário 100% PJ: TODA instituição do catálogo é empresarial. A modalidade PJ é o
// padrão inicial de qualquer conexão/homologação; integração ou conta PF nunca é apresentada como PJ (a identificação
// PF do Inter é preservada à parte e não entra nesta homologação — aqui o Inter é o Inter Empresas).
export type BankModality = 'PJ';

// Produtos empresariais oficialmente disponibilizados pelos portais de desenvolvedores de cada instituição.
// A lista abaixo é o que cada banco/fintech documenta para PJ; a homologação no RM continua PENDENTE (sem credenciais).
export type PjServiceKey = 'accounts' | 'balance' | 'statement' | 'pix' | 'charges' | 'payments' | 'webhooks';

// Os dez estados reais do painel de integrações (escopo mestre §8) — nunca "homologado" por haver só tela/botão de teste.
export type PjStatusKey =
  | 'NOT_CONFIGURED'
  | 'AWAITING_PJ_CREDENTIALS'
  | 'AWAITING_CERTIFICATE'
  | 'NOT_TESTED'
  | 'HOMOLOGATION_IN_PROGRESS'
  | 'SANDBOX_HOMOLOGATED'
  | 'AWAITING_BANK_RELEASE'
  | 'OPERATIONAL_PRODUCTION'
  | 'PARTIALLY_AVAILABLE'
  | 'UNAVAILABLE_OFFICIAL_LIMITATION';

export type PjProfile = {
  modality: BankModality;
  status: PjStatusKey;
  // Serviços PJ oficialmente documentados (somente os que a instituição oferece para empresas).
  services: PjServiceKey[];
  // Portal oficial de desenvolvedores (empresas) — null quando não há API PJ pública documentada.
  documentation: string | null;
  // O que o credenciamento empresarial exige (antes de qualquer homologação no RM).
  requirement: string;
  // Bloqueio/limitação oficial, quando existir.
  limitation?: string;
};

export type BankInstitution = { slug: string; label: string; category: BankInstitutionCategory; accent: string | null; logo: string | null; wordmark: string; keywords: string[]; pj: PjProfile };

export const PJ_STATUS: Record<PjStatusKey, { label: string; tone: 'green' | 'amber' | 'red' | 'slate'; hint: string }> = {
  NOT_CONFIGURED: { label: 'Não configurada', tone: 'slate', hint: 'Nenhuma configuração PJ cadastrada para esta instituição.' },
  AWAITING_PJ_CREDENTIALS: { label: 'Aguardando credenciais PJ', tone: 'amber', hint: 'API PJ oficial documentada; faltam as credenciais empresariais (client id/secret) do estabelecimento.' },
  AWAITING_CERTIFICATE: { label: 'Aguardando certificado', tone: 'amber', hint: 'Credenciais cadastradas; falta o certificado digital empresarial (ICP-Brasil) exigido pela instituição.' },
  NOT_TESTED: { label: 'Conexão não testada', tone: 'slate', hint: 'Configuração presente, sem teste de comunicação registrado.' },
  HOMOLOGATION_IN_PROGRESS: { label: 'Homologação em andamento', tone: 'amber', hint: 'Testes em sandbox/homologação oficial em execução.' },
  SANDBOX_HOMOLOGATED: { label: 'Homologada em sandbox', tone: 'amber', hint: 'Fluxos validados em sandbox oficial; produção ainda não liberada.' },
  AWAITING_BANK_RELEASE: { label: 'Aguardando liberação bancária', tone: 'amber', hint: 'Depende de aprovação/liberação da própria instituição.' },
  OPERATIONAL_PRODUCTION: { label: 'Operacional em produção', tone: 'green', hint: 'Homologada com evidência e tráfego real em produção.' },
  PARTIALLY_AVAILABLE: { label: 'Parcialmente disponível', tone: 'amber', hint: 'Somente parte dos serviços PJ está disponível oficialmente.' },
  UNAVAILABLE_OFFICIAL_LIMITATION: { label: 'Indisponível por limitação oficial', tone: 'red', hint: 'A instituição não oferece API bancária PJ pública para este serviço.' },
};

export const PJ_SERVICE_LABELS: Record<PjServiceKey, string> = {
  accounts: 'Contas PJ',
  balance: 'Saldo',
  statement: 'Extrato',
  pix: 'Pix PJ',
  charges: 'Cobranças',
  payments: 'Pagamentos',
  webhooks: 'Webhooks',
};

// Requisitos de credenciamento empresarial (PJ): contas de pessoa jurídica com CNPJ; nunca credenciais/tokens de PF.
const PJ_BANK_REQUIREMENT = 'Credenciais empresariais (client id/secret) da conta PJ com CNPJ + certificado digital ICP-Brasil A1; escopos e webhooks empresariais.';
const PJ_FINTECH_REQUIREMENT = 'Credenciais de produção PJ (Client ID/Access Token) da conta empresarial com CNPJ + webhooks de liquidação.';
const pjServices: PjServiceKey[] = ['accounts', 'balance', 'statement', 'pix', 'charges', 'payments', 'webhooks'];
// Nenhuma instituição tem credenciais PJ, certificado ou homologação no RM hoje: todas ficam em "Aguardando credenciais PJ"
// (fato), exceto o Nubank, que não possui API bancária PJ pública documentada (limitação oficial — não se usa API PF como PJ).
const pjBank = (label: string, documentation: string, services: PjServiceKey[] = pjServices): PjProfile => ({
  modality: 'PJ', status: 'AWAITING_PJ_CREDENTIALS', services, documentation, requirement: `${label}: ${PJ_BANK_REQUIREMENT}`,
});
const pjFintech = (label: string, documentation: string, services: PjServiceKey[]): PjProfile => ({
  modality: 'PJ', status: 'AWAITING_PJ_CREDENTIALS', services, documentation, requirement: `${label}: ${PJ_FINTECH_REQUIREMENT}`,
});

// Official brand files in /public/brands — the 14 owner-supplied artworks (escopo mestre 22/12/2026), copied
// BYTE-FOR-BYTE from docs/RM-CONEXAO-BANCARIA/logos-recebidos (see CATALOGO-LOGOTIPOS.md). The original image is the
// definitive reference: the UI must show it exactly as received (white stays white, colours untouched, no filters).
// `wordmark`/`accent` remain only as a defensive text fallback should a logo ever be missing.
export const BANK_INSTITUTIONS: BankInstitution[] = [
  { slug: 'sicredi', label: 'Sicredi', category: 'banco', accent: '#146e37', logo: '/brands/sicredi.jpg', wordmark: 'Sicredi', keywords: ['sicredi'], pj: pjBank('Sicredi', 'https://developers.sicredi.com.br') },
  { slug: 'sicoob', label: 'Sicoob', category: 'banco', accent: null, logo: '/brands/sicoob.jpg', wordmark: 'Sicoob', keywords: ['sicoob'], pj: pjBank('Sicoob', 'https://developers.sicoob.com.br') },
  { slug: 'bb', label: 'Banco do Brasil', category: 'banco', accent: '#FDB913', logo: '/brands/bb.png', wordmark: 'Banco do Brasil', keywords: ['banco do brasil', 'bb', 'bancobrasil'], pj: pjBank('Banco do Brasil', 'https://developers.bb.com.br') },
  { slug: 'caixa', label: 'Caixa', category: 'banco', accent: '#0070AB', logo: '/brands/caixa.webp', wordmark: 'Caixa', keywords: ['caixa', 'cef'], pj: pjBank('Caixa', 'https://developers.caixa.gov.br') },
  { slug: 'itau', label: 'Itaú', category: 'banco', accent: '#FF6200', logo: '/brands/itau.png', wordmark: 'Itaú', keywords: ['itau', 'itaú', 'unibanco'], pj: pjBank('Itaú', 'https://developer.itau.com.br') },
  { slug: 'bradesco', label: 'Bradesco', category: 'banco', accent: '#CC092F', logo: '/brands/bradesco.jpg', wordmark: 'bradesco', keywords: ['bradesco'], pj: pjBank('Bradesco', 'https://developers.bradesco.com.br') },
  { slug: 'santander', label: 'Santander', category: 'banco', accent: '#EC0000', logo: '/brands/santander.png', wordmark: 'Santander', keywords: ['santander'], pj: pjBank('Santander', 'https://developer.santander.com.br') },
  // Inter: a identificação PF (Banco Inter Pessoa Física) fica preservada à parte e não é usada na homologação — aqui só Inter Empresas (PJ).
  { slug: 'inter', label: 'Inter Empresas', category: 'banco', accent: '#FF7A00', logo: '/brands/inter-empresas.png', wordmark: 'inter empresas', keywords: ['inter empresas', 'inter', 'bancointer'], pj: pjBank('Inter Empresas', 'https://developers.inter.co') },
  {
    slug: 'nubank', label: 'Nubank', category: 'banco', accent: '#820AD1', logo: '/brands/nubank.png', wordmark: 'Nubank', keywords: ['nubank'],
    pj: {
      modality: 'PJ', status: 'UNAVAILABLE_OFFICIAL_LIMITATION', services: [], documentation: null,
      requirement: 'Nubank: não há API bancária PJ pública documentada para empresas; nenhuma API PF é usada como substituta.',
      limitation: 'Indisponível oficialmente para integração automática PJ — a conta PJ continua cadastrável manualmente (contábil, OFX/CSV).',
    },
  },
  { slug: 'c6', label: 'C6 Bank', category: 'banco', accent: '#111111', logo: '/brands/c6.jpg', wordmark: 'C6 Bank', keywords: ['c6'], pj: pjBank('C6 Bank', 'https://developers.c6bank.com.br') },
  { slug: 'btg', label: 'BTG Pactual', category: 'banco', accent: '#111111', logo: '/brands/btg.png', wordmark: 'BTG Pactual', keywords: ['btg', 'pactual'], pj: pjBank('BTG Pactual', 'https://developers.btgpactual.com', ['accounts', 'balance', 'statement', 'pix', 'payments']) },
  { slug: 'mercadopago', label: 'Mercado Pago', category: 'meios-pagamento', accent: '#00B1EA', logo: '/brands/mercado-pago.png', wordmark: 'Mercado Pago', keywords: ['mercado pago', 'mercadopago'], pj: pjFintech('Mercado Pago', 'https://www.mercadopago.com.br/developers', ['pix', 'charges', 'payments', 'webhooks']) },
  { slug: 'pagbank', label: 'PagBank', category: 'meios-pagamento', accent: null, logo: '/brands/pagbank.jpg', wordmark: 'PagBank', keywords: ['pagbank', 'pagseguro'], pj: pjFintech('PagBank', 'https://developer.pagbank.com.br', ['pix', 'charges', 'webhooks']) },
  // A arte recebida do PicPay é a versão "Empresas" (PJ), coerente com o padrão da missão.
  { slug: 'picpay', label: 'PicPay Empresas', category: 'meios-pagamento', accent: '#21C25E', logo: '/brands/picpay.png', wordmark: 'PicPay Empresas', keywords: ['picpay'], pj: pjFintech('PicPay Empresas', 'https://developers.picpay.com', ['pix', 'charges', 'webhooks']) },
];

// Serviços PJ oficialmente disponíveis na instituição, com rótulo legível (para o painel de homologação PJ).
export const pjServiceLabels = (institution: BankInstitution): string[] => institution.pj.services.map(key => PJ_SERVICE_LABELS[key]);

export const bankInstitution = (slug: string): BankInstitution | undefined => BANK_INSTITUTIONS.find(institution => institution.slug === slug);

// Normalises a free-text bank name (as typed in the account form) to an institution slug, accent-insensitively.
export const matchBankInstitution = (bank: string | null | undefined): string | null => {
  const value = (bank ?? '').trim().toLowerCase();
  if (!value) return null;
  const found = BANK_INSTITUTIONS.find(institution => institution.keywords.some(keyword => value.includes(keyword)));
  return found?.slug ?? null;
};

// The only connection states that exist today. "connected"/"syncing"/"failed" would need a real integration —
// until an institution is accredited (Open Finance directory + contract), they must never be shown.
export type ConnectionState = { key: 'registered' | 'available'; label: string; tone: 'green' | 'slate'; hint: string };

export const connectionState = (hasAccount: boolean): ConnectionState =>
  hasAccount
    ? { key: 'registered', label: 'Cadastrada (contábil)', tone: 'green', hint: 'Conta real no RM: saldo e movimentações registradas. Sem conexão automática — a integração depende de credenciamento (Open Finance).' }
    : { key: 'available', label: 'Disponível para configurar', tone: 'slate', hint: 'Cadastre a conta para lançar saldos e movimentações. A conexão automática ainda depende de credenciamento (Open Finance).' };

// Real balance: opening balance plus every PAID movement booked to the account.
export const accountBalance = (initialBalance: number, income: number, expense: number): number => Number(initialBalance.toFixed(2)) + income - expense;