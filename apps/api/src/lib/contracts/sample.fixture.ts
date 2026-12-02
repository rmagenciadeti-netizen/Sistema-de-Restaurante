import { DEFAULT_CLAUSES, DEFAULT_SETTINGS } from './default-template';
import type { BuildInput } from './document';
import type { ContractContext, TemplateSettings } from './types';

// A complete, valid company/license used by the contract unit tests (and nothing else): never part of any production path.
export const sampleSettings: TemplateSettings = {
  ...DEFAULT_SETTINGS,
  provider: { ...DEFAULT_SETTINGS.provider, cnpj: '00.000.000/0001-91', address: 'Rua Exemplo, 100, Centro, Brasília/DF', city: 'Brasília', state: 'DF', representativeName: 'Representante Teste', email: 'contratos@rmagencia.example' },
  forumCity: 'Brasília/DF',
};

const moduleRows = [['pos', 'PDV e Pedidos'], ['tables', 'Gestão de Mesas e Reservas'], ['delivery', 'Delivery'], ['inventory', 'Estoque e Compras'], ['financial', 'Financeiro e Caixas'], ['whatsapp', 'WhatsApp'], ['intelligence', 'RM Inteligência']] as const;

export function sampleContext(overrides: { loyalty?: boolean; indeterminate?: boolean } = {}): ContractContext {
  const loyalty = overrides.loyalty ?? true;
  return {
    tenantId: 't1',
    client: { cnpj: '12.345.678/0001-95', legalName: 'RESTAURANTE SABOR DA CASA LTDA', tradeName: 'Sabor da Casa', stateRegistration: '123.456.789.110', municipalRegistration: '4455', legalNature: '206-2 - Sociedade Empresária Limitada', companySize: 'MICRO EMPRESA', openedAt: '2015-03-02', registrationStatus: 'ATIVA', mainCnae: { code: '5611-2/01', description: 'Restaurantes e similares' }, email: 'contato@sabordacasa.com.br', phone: '11999990000', address: { zip: '01310100', street: 'AVENIDA PAULISTA', number: '1000', complement: 'SALA 12', district: 'BELA VISTA', city: 'SAO PAULO', state: 'SP', country: 'Brasil' } },
    legalRep: { name: 'João da Silva Pereira', cpf: '52998224725', rg: '12.345.678-9', role: 'Sócio-administrador', email: 'joao@sabordacasa.com.br', phone: '11988887777', whatsapp: '11988887777' },
    finance: { name: 'Maria Souza', email: 'financeiro@sabordacasa.com.br', phone: '1133334444', whatsapp: '' },
    terms: {
      plan: { id: 'p1', name: 'Profissional' }, period: 'MONTHLY', periodMonths: 1,
      modules: moduleRows.map(([key, name], index) => ({ key, name, description: `Descrição de ${name}`, contracted: index < 6, included: index < 2, blocked: false, value: index < 2 ? 0 : index < 6 ? 49.9 + index : null, status: index < 6 ? 'Ativo' : 'Não contratado', note: index < 2 ? 'Incluso no plano' : '' })),
      setup: { fee: 1500, discount: 300, final: 1200, activationFee: 0, paymentDate: '2026-12-10' },
      recurring: { planPerPeriod: 299.9, addonsPerPeriod: 199.6, discountPercent: 10, discountAmount: 49.95, totalPerPeriod: 449.55, monthly: 449.55, firstAmount: null, firstDueDate: '2027-01-10', dueDay: 10, billingStartsAt: '2027-01-01', paymentMethod: 'PIX' },
      validity: overrides.indeterminate ? { startsAt: '2026-12-10', indeterminate: true, termMonths: null, endsAt: null, autoRenew: true } : { startsAt: '2026-12-10', indeterminate: false, termMonths: 12, endsAt: '2027-12-09', autoRenew: true },
      loyalty: loyalty ? { enabled: true, months: 12, startsAt: '2026-12-10', endsAt: '2027-12-09', penaltyPercent: 30 } : { enabled: false, months: null, startsAt: null, endsAt: null, penaltyPercent: 30 },
      license: { status: 'ACTIVE', validUntil: null, maxUnits: 3, maxUsers: 15 },
    },
  };
}

export function sampleInput(overrides: Partial<BuildInput> & { loyalty?: boolean; indeterminate?: boolean; approved?: boolean } = {}): BuildInput {
  const { loyalty, indeterminate, approved, ...rest } = overrides;
  return {
    kind: 'CONTRACT', number: 'RM-2026-000001', version: 1, issuedAt: new Date('2026-12-02T15:04:05Z'), contextHash: 'ctx', inputHash: 'inp',
    context: sampleContext({ loyalty, indeterminate }), template: { key: 'rm', version: 1, clauses: DEFAULT_CLAUSES, settings: sampleSettings, approved: approved ?? true }, ...rest,
  };
}
