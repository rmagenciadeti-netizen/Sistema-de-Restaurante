// Pure helpers of the RM Conexão Bancária screen. Everything here is honest by construction: an institution is
// only "registered" when the company has a real BankAccount row, and NO bank is ever shown as "connected" —
// automatic connections (Open Finance) depend on external accreditation that does not exist yet (INVENTARIO.md).

// THE single source of truth for bank institutions (master scope round 15 §4.1): the SAME catalog feeds the
// institutions grid, the manual account form, the account list filters and the Open Finance form — there is no
// second hardcoded list anywhere (the backend no longer serves one). `slug` is the stable identifier, `logo`
// points to the official asset in /public/brands when one exists (never invented), and `category` says what the
// institution is — a bank, a fintech or a payment method — without ever implying an API integration.
export type BankInstitutionCategory = 'banco' | 'fintech' | 'meios-pagamento';
export type BankInstitution = { slug: string; label: string; category: BankInstitutionCategory; accent: string | null; logo: string | null; wordmark: string; keywords: string[] };

// Official brand files in /public/brands (Simple Icons: official symbol + official colour). Institutions whose
// asset was not reachable get a typographic wordmark on a neutral tile — never an invented symbol. Accents are
// only the colours that are unmistakable and publicly well known; unconfirmed colours stay neutral.
export const BANK_INSTITUTIONS: BankInstitution[] = [
  { slug: 'sicredi', label: 'Sicredi', category: 'banco', accent: '#146e37', logo: '/brands/sicredi.svg', wordmark: 'Sicredi', keywords: ['sicredi'] },
  { slug: 'sicoob', label: 'Sicoob', category: 'banco', accent: null, logo: null, wordmark: 'Sicoob', keywords: ['sicoob'] },
  { slug: 'bb', label: 'Banco do Brasil', category: 'banco', accent: '#FDB913', logo: '/brands/bancodobrasil.svg', wordmark: 'Banco do Brasil', keywords: ['banco do brasil', 'bb', 'bancobrasil'] },
  { slug: 'caixa', label: 'Caixa', category: 'banco', accent: '#0070AB', logo: null, wordmark: 'Caixa', keywords: ['caixa', 'cef'] },
  { slug: 'itau', label: 'Itaú', category: 'banco', accent: '#FF6200', logo: '/brands/itau.svg', wordmark: 'Itaú', keywords: ['itau', 'itaú', 'unibanco'] },
  { slug: 'bradesco', label: 'Bradesco', category: 'banco', accent: '#CC092F', logo: '/brands/bradesco.svg', wordmark: 'bradesco', keywords: ['bradesco'] },
  { slug: 'santander', label: 'Santander', category: 'banco', accent: '#EC0000', logo: '/brands/santander.svg', wordmark: 'Santander', keywords: ['santander'] },
  { slug: 'inter', label: 'Inter', category: 'banco', accent: '#FF7A00', logo: '/brands/inter.svg', wordmark: 'inter', keywords: ['inter', 'bancointer'] },
  { slug: 'nubank', label: 'Nubank', category: 'banco', accent: '#820AD1', logo: '/brands/nubank.svg', wordmark: 'Nubank', keywords: ['nubank'] },
  { slug: 'c6', label: 'C6 Bank', category: 'banco', accent: '#111111', logo: null, wordmark: 'C6 Bank', keywords: ['c6'] },
  { slug: 'btg', label: 'BTG Pactual', category: 'banco', accent: '#111111', logo: '/brands/btg.svg', wordmark: 'BTG Pactual', keywords: ['btg', 'pactual'] },
  { slug: 'mercadopago', label: 'Mercado Pago', category: 'meios-pagamento', accent: '#00B1EA', logo: '/brands/mercadopago.svg', wordmark: 'Mercado Pago', keywords: ['mercado pago', 'mercadopago'] },
  { slug: 'pagbank', label: 'PagBank', category: 'meios-pagamento', accent: null, logo: null, wordmark: 'PagBank', keywords: ['pagbank', 'pagseguro'] },
  { slug: 'picpay', label: 'PicPay', category: 'meios-pagamento', accent: '#21C25E', logo: '/brands/picpay.svg', wordmark: 'PicPay', keywords: ['picpay'] },
];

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