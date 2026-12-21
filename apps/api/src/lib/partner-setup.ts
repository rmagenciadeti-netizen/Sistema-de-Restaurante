// RM Connect — partner setup & homologation. The status is DERIVED from real facts (establishment data, stored
// credentials, connection test, registered protocol, the partner's own external approval, live traffic) — nobody
// "sets" a partner as homologated. Every derived status carries the exact missing pieces, who provides them and
// the action that unblocks, so "A validar" never becomes a dead end.

export type PartnerStatus =
  | 'NOT_CONFIGURED' | 'AWAITING_DATA' | 'AWAITING_CREDENTIALS' | 'CONFIGURED' | 'TEST_PENDING'
  | 'ERROR' | 'CONNECTION_VALIDATED' | 'HOMOLOGATION_REQUESTED' | 'IN_PARTNER_ANALYSIS'
  | 'AWAITING_EXTERNAL_APPROVAL' | 'HOMOLOGATED' | 'PRODUCTION_RELEASED' | 'OPERATIONAL'
  | 'DEGRADED' | 'REJECTED' | 'SUSPENDED';

export const PARTNER_STATUS_LABEL: Record<PartnerStatus, string> = {
  NOT_CONFIGURED: 'Não configurado',
  AWAITING_DATA: 'Aguardando dados do estabelecimento',
  AWAITING_CREDENTIALS: 'Aguardando credenciais',
  CONFIGURED: 'Configurado',
  TEST_PENDING: 'Teste pendente',
  ERROR: 'Erro',
  CONNECTION_VALIDATED: 'Conexão validada',
  HOMOLOGATION_REQUESTED: 'Homologação solicitada',
  IN_PARTNER_ANALYSIS: 'Em análise pelo parceiro',
  AWAITING_EXTERNAL_APPROVAL: 'Aguardando aprovação externa',
  HOMOLOGATED: 'Homologado',
  PRODUCTION_RELEASED: 'Produção liberada',
  OPERATIONAL: 'Operacional',
  DEGRADED: 'Degradado',
  REJECTED: 'Reprovado',
  SUSPENDED: 'Suspenso',
};

export type ExternalStatus = 'AWAITING_PARTNER' | 'IN_ANALYSIS' | 'APPROVED' | 'REJECTED';

export type PartnerStatusInput = {
  establishmentComplete: boolean;
  credentialsConfigured: boolean;
  missingRequiredCredentials: number;
  lastTestOk: boolean | null;
  protocol: string | null;
  externalStatus: ExternalStatus | null;
  suspended: boolean;
  lastCycleFailed: boolean;
  ordersFlowing: boolean;
};

export type DerivedPartnerStatus = { status: PartnerStatus; missing: { what: string; who: string; action: string }[] };

// The derivation itself. Precedence: suspension/rejection end the flow; then data, credentials, test, protocol,
// the partner's own analysis/approval and finally live traffic. `missing` explains whatever keeps the partner
// from the next state.
export function derivePartnerStatus(input: PartnerStatusInput): DerivedPartnerStatus {
  if (input.suspended) return { status: 'SUSPENDED', missing: [{ what: 'Reativação do fluxo', who: 'RM Restaurant (administrador)', action: 'Retome o fluxo na tela do parceiro.' }] };

  const missing: DerivedPartnerStatus['missing'] = [];
  if (!input.establishmentComplete) missing.push({ what: 'Dados do estabelecimento (CNPJ, razão social, código da loja)', who: 'Estabelecimento (você)', action: 'Complete o cadastro do estabelecimento no painel do parceiro.' });
  if (!input.credentialsConfigured) missing.push({ what: `Credenciais do parceiro (${input.missingRequiredCredentials} campo(s) obrigatório(s))`, who: 'Estabelecimento (você), com os dados fornecidos pelo parceiro', action: 'Cadastre as credenciais no painel do parceiro.' });
  if (!input.establishmentComplete || !input.credentialsConfigured) {
    // The pending piece names the state: without credentials it is AWAITING_CREDENTIALS, with credentials but
    // incomplete establishment data it is AWAITING_DATA.
    return { status: input.credentialsConfigured ? 'AWAITING_DATA' : 'AWAITING_CREDENTIALS', missing };
  }

  if (input.lastTestOk === false) return { status: 'ERROR', missing: [{ what: 'Correção das credenciais/dados reprovados no teste', who: 'Estabelecimento (você)', action: 'Confira os campos e o ambiente informado e rode o teste de conexão novamente.' }] };
  if (input.lastTestOk === null) return { status: 'TEST_PENDING', missing: [{ what: 'Teste de conexão', who: 'Estabelecimento (você)', action: 'Rode "Testar conexão" no painel do parceiro.' }] };

  if (input.externalStatus === 'REJECTED') return { status: 'REJECTED', missing: [{ what: 'Reprovação do parceiro', who: 'Parceiro externo', action: 'Leia o retorno do parceiro, corrija e solicite reanálise.' }] };

  if (!input.protocol) return { status: 'CONNECTION_VALIDATED', missing: [{ what: 'Solicitação de homologação', who: 'Estabelecimento (você)', action: 'Solicite a homologação técnica para gerar o protocolo.' }] };

  if (input.externalStatus === null || input.externalStatus === 'AWAITING_PARTNER') return { status: 'HOMOLOGATION_REQUESTED', missing: [{ what: 'Registro/retorna do protocolo pelo parceiro', who: 'Parceiro externo', action: `Protocolo ${input.protocol} entregue — aguarde o retorno ou cobre pelo contato técnico do parceiro.` }] };
  if (input.externalStatus === 'IN_ANALYSIS') return { status: 'IN_PARTNER_ANALYSIS', missing: [{ what: 'Parecer de homologação', who: 'Parceiro externo', action: 'Acompanhe pelo protocolo registrado; o RM avisa quando houver retorno.' }] };

  if (input.externalStatus === 'APPROVED') {
    if (input.lastCycleFailed) return { status: 'DEGRADED', missing: [{ what: 'Recuperação do último ciclo de integração', who: 'RM Restaurant / parceiro', action: 'Abra o diagnóstico de integração e reprocesse os eventos com falha.' }] };
    if (input.ordersFlowing) return { status: 'OPERATIONAL', missing: [] };
    return { status: 'PRODUCTION_RELEASED', missing: [{ what: 'Primeiros pedidos em produção', who: 'Parceiro externo (habilitação da loja)', action: 'Confirme com o parceiro a habilitação da loja para receber pedidos.' }] };
  }

  return { status: 'AWAITING_EXTERNAL_APPROVAL', missing: [{ what: 'Homologação técnica do parceiro', who: 'Parceiro externo (credenciamento/aprovação comercial)', action: `Aguardando o parceiro sobre o protocolo ${input.protocol}. Nada no RM aprova por ele.` }] };
}

// Protocol of an internal homologation request (stored, shown to the user, quoted when talking to the partner).
export const homologationProtocol = (now = new Date(), seed = Math.random()): string => `RM-HOM-${now.getUTCFullYear()}-${Math.floor(seed * 1_000_000).toString().padStart(6, '0')}`;

// Establishment completeness: the fields every partner flow requires before any credential matters.
export type EstablishmentInput = { cnpj?: string | null; legalName?: string | null; storeCode?: string | null };
export const establishmentComplete = (input: EstablishmentInput): boolean =>
  (input.cnpj ?? '').replace(/\D/g, '').length >= 11 && (input.legalName ?? '').trim().length >= 3 && (input.storeCode ?? '').trim().length >= 1;