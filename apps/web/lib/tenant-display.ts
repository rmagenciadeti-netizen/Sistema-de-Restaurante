// Identificação do estabelecimento no cabeçalho superior (escopo mestre — Parte E): sempre "RM + nome fantasia".
// O CNPJ e a razão social nunca ocupam esse espaço; sem nome fantasia válido, o cabeçalho mostra apenas "RM".
// Funções puras — o mesmo cálculo vale para qualquer tenant (isolamento: só recebem os dados do próprio estabelecimento).

const CNPJ_LIKE = /\b\d{2}\.\d{3}\.\d{3}(\/?\d{4}-?\d{2})?\b|\b\d{14}\b/;
const LEGAL_SUFFIX = /\b(?:LTDA|EIRELI|EPP|MEI)\b|\bS\.?\/?A\.?(?=\s|$)/i;

export const looksLikeCnpj = (value: string | null | undefined): boolean => CNPJ_LIKE.test((value ?? '').trim());
export const looksLikeLegalName = (value: string | null | undefined): boolean => LEGAL_SUFFIX.test((value ?? '').trim());

export type HeaderBrandInput = {
  master?: boolean;
  tradeName?: string | null;
  tenantName?: string | null;
  legalName?: string | null;
};

// 1) Painel Admin mantém o rótulo próprio. 2) Nome fantasia cadastrado (settings.company.tradeName) → "RM <nome fantasia>".
// 3) Sem nome fantasia: usa a identificação comercial do próprio estabelecimento (tenant.name) somente quando ela não é
//    CNPJ, não tem cara de razão social e não é igual à razão social cadastrada. 4) Caso contrário: apenas "RM".
export const headerBrand = ({ master = false, tradeName, tenantName, legalName }: HeaderBrandInput): string => {
  if (master) return 'RM Painel Admin';
  const trade = (tradeName ?? '').trim();
  if (trade) return `RM ${trade}`;
  const tenant = (tenantName ?? '').trim();
  const legal = (legalName ?? '').trim().toLowerCase();
  const usableTenant = Boolean(tenant) && !looksLikeCnpj(tenant) && !looksLikeLegalName(tenant) && tenant.toLowerCase() !== legal;
  return usableTenant ? `RM ${tenant}` : 'RM';
};
