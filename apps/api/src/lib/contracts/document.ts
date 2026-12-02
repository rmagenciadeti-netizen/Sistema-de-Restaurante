import { formatCpf, maskCpf } from './crypto';
import { formatDateBr, formatMoneyBr, loyaltyPenalty, PERIOD_LABEL } from './terms';
import type { ContractContext, ContractDocument, DocBlock, TemplateClause, TemplateClauses, TemplateSettings, TermsModule } from './types';

export type BuildInput = {
  kind: 'CONTRACT' | 'ADDENDUM'; number: string; version: number; issuedAt: Date; contextHash: string; inputHash: string;
  context: ContractContext;
  template: { key: string; version: number; clauses: TemplateClauses; settings: TemplateSettings; approved: boolean };
  parent?: { number: string; signedAt: string | null };
  // Addendum: what changed (modules released, monthly total before the change).
  addendum?: { date: string; addedKeys: string[]; previousMonthly: number };
};

const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
export const dateExtenso = (date: Date) => `${date.getUTCDate()} de ${MONTHS[date.getUTCMonth()]} de ${date.getUTCFullYear()}`;
const zip = (value: string) => value.replace(/^(\d{5})(\d{3})$/, '$1-$2');

export function addressLine(a: ContractContext['client']['address']): string {
  const street = [a.street, a.number ? `nº ${a.number}` : '', a.complement].filter(Boolean).join(', ');
  return [street, a.district, [a.city, a.state].filter(Boolean).join('/'), a.zip ? `CEP ${zip(a.zip)}` : ''].filter(Boolean).join(', ');
}

// Every {{placeholder}} a template may use. Built from a real context for documents and from an empty one to validate templates when they are saved.
export function placeholderValues(input: Pick<BuildInput, 'context' | 'template' | 'parent' | 'addendum' | 'issuedAt'> & { number?: string; version?: number }): Record<string, string> {
  const { context: c, template, parent, addendum } = input; const s = template.settings; const t = c.terms;
  const penalty = loyaltyPenalty(t, t.loyalty.startsAt ?? input.issuedAt.toISOString().slice(0, 10));
  return {
    'provider.name': s.provider.name, 'provider.legalName': s.provider.legalName, 'provider.cnpj': s.provider.cnpj, 'provider.address': s.provider.address, 'provider.city': s.provider.city,
    'provider.state': s.provider.state, 'provider.representativeName': s.provider.representativeName, 'provider.representativeRole': s.provider.representativeRole, 'provider.email': s.provider.email, 'provider.phone': s.provider.phone,
    'client.legalName': c.client.legalName, 'client.tradeName': c.client.tradeName, 'client.cnpj': c.client.cnpj, 'client.stateRegistration': c.client.stateRegistration, 'client.municipalRegistration': c.client.municipalRegistration,
    'client.legalNature': c.client.legalNature, 'client.companySize': c.client.companySize, 'client.addressLine': addressLine(c.client.address), 'client.email': c.client.email, 'client.phone': c.client.phone,
    'legalRep.name': c.legalRep.name, 'legalRep.cpf': c.legalRep.cpf ? formatCpf(c.legalRep.cpf) : '', 'legalRep.rg': c.legalRep.rg, 'legalRep.role': c.legalRep.role, 'legalRep.email': c.legalRep.email, 'legalRep.phone': c.legalRep.phone,
    'finance.name': c.finance.name, 'finance.email': c.finance.email, 'finance.phone': c.finance.phone,
    'settings.noticeDays': String(s.noticeDays), 'settings.dataAvailabilityDays': String(s.dataAvailabilityDays), 'settings.forumCity': s.forumCity,
    'settings.lateFeePercent': String(s.lateFeePercent), 'settings.lateInterestMonthlyPercent': String(s.lateInterestMonthlyPercent),
    'loyalty.months': String(t.loyalty.months ?? ''), 'loyalty.start': formatDateBr(t.loyalty.startsAt), 'loyalty.end': formatDateBr(t.loyalty.endsAt), 'loyalty.percent': String(t.loyalty.penaltyPercent).replace('.', ','),
    'loyalty.monthly': formatMoneyBr(t.recurring.monthly),
    'loyalty.example': t.loyalty.enabled && penalty.applicable ? `Como ilustração, se o cancelamento produzisse efeito no início da fidelidade (${formatDateBr(t.loyalty.startsAt)}), restariam ${penalty.remainingInstallments} parcelas e a multa seria de ${formatMoneyBr(penalty.amount)}, valor que diminui a cada parcela cumprida.` : '',
    'contract.number': input.number ?? '', 'contract.version': String(input.version ?? ''), 'contract.date': formatDateBr(input.issuedAt.toISOString().slice(0, 10)),
    'parent.number': parent?.number ?? '', 'parent.signedAt': formatDateBr(parent?.signedAt ?? null), 'addendum.date': formatDateBr(addendum?.date ?? null),
  };
}
export const KNOWN_PLACEHOLDERS = (template: BuildInput['template'], context: ContractContext): string[] => Object.keys(placeholderValues({ context, template, issuedAt: new Date(0) }));

// A context with no data, only to learn which placeholders exist (template validation) and to render previews of an empty template.
export function emptyContext(): ContractContext {
  return {
    tenantId: '', client: { cnpj: '', legalName: '', tradeName: '', stateRegistration: '', municipalRegistration: '', legalNature: '', companySize: '', openedAt: null, registrationStatus: '', mainCnae: null, email: '', phone: '', address: { zip: '', street: '', number: '', complement: '', district: '', city: '', state: '', country: 'Brasil' } },
    legalRep: { name: '', cpf: '', rg: '', role: '', email: '', phone: '', whatsapp: '' }, finance: { name: '', email: '', phone: '', whatsapp: '' },
    terms: {
      plan: { id: null, name: '' }, period: 'MONTHLY', periodMonths: 1, modules: [], setup: { fee: 0, discount: 0, final: 0, activationFee: 0, paymentDate: null },
      recurring: { planPerPeriod: 0, addonsPerPeriod: 0, discountPercent: 0, discountAmount: 0, totalPerPeriod: 0, monthly: 0, firstAmount: null, firstDueDate: null, dueDay: null, billingStartsAt: null, paymentMethod: '' },
      validity: { startsAt: null, indeterminate: true, termMonths: null, endsAt: null, autoRenew: true }, loyalty: { enabled: false, months: null, startsAt: null, endsAt: null, penaltyPercent: 30 },
      license: { status: 'PENDING', validUntil: null, maxUnits: null, maxUsers: null },
    },
  };
}
export const KNOWN_TOKENS = ['MODULES_TABLE', 'LIMITS', 'SETUP_TABLE', 'RECURRING_TABLE', 'LATE_PAYMENT', 'IMPLANTATION_INCLUDED', 'IMPLANTATION_EXTRA', 'VALIDITY_BLOCK', 'ADDED_MODULES', 'ADDENDUM_VALUES'];

const render = (text: string, vars: Record<string, string>, unknown: Set<string>) => text.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_m, key: string) => { if (!(key in vars)) { unknown.add(key); return ''; } return vars[key]; });

function modulesTable(modules: TermsModule[]): DocBlock {
  const value = (m: TermsModule) => (!m.contracted ? '—' : m.included ? 'Incluso' : m.value ? formatMoneyBr(m.value) : m.note || formatMoneyBr(0));
  const status = (m: TermsModule) => `${m.status}${m.note && m.note !== 'Incluso no plano' && m.contracted ? ` (${m.note})` : ''}`;
  return { t: 'table', head: ['Módulo', 'Contratado', 'Valor mensal', 'Situação'], widths: [0.38, 0.14, 0.2, 0.28], align: ['L', 'C', 'R', 'L'], rows: modules.map(m => [m.name, m.contracted ? 'Sim' : 'Não', value(m), status(m)]) };
}

function setupBlock(c: ContractContext): DocBlock {
  const s = c.terms.setup;
  return { t: 'kv', rows: [['Valor da implantação', formatMoneyBr(s.fee)], ['Desconto da implantação', s.discount > 0 ? `- ${formatMoneyBr(s.discount)}` : formatMoneyBr(0)], ['Valor final da implantação', formatMoneyBr(s.final)], ['Data de pagamento da implantação', s.final > 0 ? formatDateBr(s.paymentDate) : 'Sem cobrança de implantação']] };
}

function recurringBlock(c: ContractContext): DocBlock {
  const r = c.terms.recurring; const rows: [string, string][] = [
    ['Plano', c.terms.plan.name], ['Periodicidade', `${PERIOD_LABEL[c.terms.period]}${c.terms.periodMonths > 1 ? ` (a cada ${c.terms.periodMonths} meses)` : ''}`],
    ['Valor do plano (por período)', formatMoneyBr(r.planPerPeriod)], ['Módulos adicionais (por período)', formatMoneyBr(r.addonsPerPeriod)],
    ['Descontos', r.discountPercent > 0 ? `${String(r.discountPercent).replace('.', ',')}% (- ${formatMoneyBr(r.discountAmount)})` : 'Sem desconto'],
    ['Valor total por período', formatMoneyBr(r.totalPerPeriod)], ['Valor total mensal', formatMoneyBr(r.monthly)],
    ['Primeira mensalidade', `${formatMoneyBr(r.firstAmount ?? r.totalPerPeriod)}${r.firstDueDate ? `, com vencimento em ${formatDateBr(r.firstDueDate)}` : ''}`],
    ['Valor das mensalidades seguintes', formatMoneyBr(r.totalPerPeriod)], ['Dia de vencimento', r.dueDay ? `Dia ${r.dueDay}` : '—'], ['Início da cobrança', formatDateBr(r.billingStartsAt)], ['Forma de pagamento', r.paymentMethod || '—'],
  ];
  return { t: 'kv', rows };
}

function validityBlocks(c: ContractContext): DocBlock[] {
  const v = c.terms.validity;
  const term = v.indeterminate ? 'por prazo indeterminado' : `por prazo determinado de ${v.termMonths} meses, com término em ${formatDateBr(v.endsAt)}`;
  const out: DocBlock[] = [{ t: 'para', text: `7.1. O presente contrato inicia a sua vigência em ${formatDateBr(v.startsAt)}, ${term}.` }];
  out.push({ t: 'para', text: v.indeterminate
    ? '7.2. Por ser de prazo indeterminado, o contrato permanece em vigor até que seja cancelado por qualquer das partes, nos termos da cláusula 8.'
    : v.autoRenew ? '7.2. Ao final do prazo, o contrato será renovado automaticamente por períodos iguais, salvo manifestação em contrário de qualquer das partes com a antecedência prevista na cláusula 8, e as condições comerciais vigentes serão mantidas, salvo ajuste por aditivo.' : '7.2. Ao final do prazo, o contrato se encerra automaticamente, salvo renovação expressa por aditivo assinado pelas partes.' });
  return out;
}

function clauseBlocks(clause: TemplateClause, input: BuildInput, vars: Record<string, string>, unknown: Set<string>): DocBlock[] {
  const { context: c, template } = input; const s = template.settings;
  const noLoyalty = clause.id === 'fidelidade' && !c.terms.loyalty.enabled && clause.paragraphsNoLoyalty;
  const out: DocBlock[] = [{ t: 'heading', text: render(clause.title, vars, unknown) }];
  for (const raw of noLoyalty ? clause.paragraphsNoLoyalty! : clause.paragraphs) {
    const token = /^\[\[([A-Z_]+)\]\]$/.exec(raw.trim())?.[1];
    if (!token) { const text = render(raw, vars, unknown).trim(); if (text) out.push({ t: 'para', text }); continue; }
    if (token === 'MODULES_TABLE') out.push(modulesTable(c.terms.modules));
    else if (token === 'LIMITS') { const parts = [c.terms.license.maxUsers ? `até ${c.terms.license.maxUsers} usuários` : '', c.terms.license.maxUnits ? `até ${c.terms.license.maxUnits} unidades` : ''].filter(Boolean); if (parts.length) out.push({ t: 'para', text: `2.4. Limites da licença: ${parts.join(' e ')}.` }); }
    else if (token === 'SETUP_TABLE') out.push({ t: 'para', text: 'Implantação', bold: true }, setupBlock(c));
    else if (token === 'RECURRING_TABLE') out.push({ t: 'para', text: 'Licença de uso (mensalidades)', bold: true }, recurringBlock(c));
    else if (token === 'LATE_PAYMENT') { if (s.lateFeePercent > 0 || s.lateInterestMonthlyPercent > 0) out.push({ t: 'para', text: `3.3. O atraso no pagamento sujeitará o CLIENTE a multa moratória de ${String(s.lateFeePercent).replace('.', ',')}% sobre o valor em atraso e a juros de ${String(s.lateInterestMonthlyPercent).replace('.', ',')}% ao mês, calculados pro rata die, sem prejuízo da suspensão do acesso ao software, após notificação, enquanto perdurar a inadimplência.` }); }
    else if (token === 'IMPLANTATION_INCLUDED') out.push({ t: 'list', items: s.implantationIncluded });
    else if (token === 'IMPLANTATION_EXTRA') out.push({ t: 'list', items: s.implantationExtra });
    else if (token === 'VALIDITY_BLOCK') out.push(...validityBlocks(c));
    else if (token === 'ADDED_MODULES') {
      const added = c.terms.modules.filter(m => input.addendum?.addedKeys.includes(m.key));
      out.push({ t: 'table', head: ['Módulo incluído', 'Descrição', 'Valor mensal'], widths: [0.3, 0.5, 0.2], align: ['L', 'L', 'R'], rows: added.map(m => [m.name, m.description || '—', m.note && !m.value ? m.note : formatMoneyBr(m.value ?? 0)]) });
    } else if (token === 'ADDENDUM_VALUES') {
      const previous = input.addendum?.previousMonthly ?? 0; const next = c.terms.recurring.monthly;
      out.push({ t: 'kv', rows: [['Mensalidade anterior', formatMoneyBr(previous)], ['Acréscimo mensal', formatMoneyBr(Math.round((next - previous) * 100) / 100)], ['Nova mensalidade total', formatMoneyBr(next)], ['Valor total por período', formatMoneyBr(c.terms.recurring.totalPerPeriod)], ['Em vigor a partir de', formatDateBr(input.addendum?.date ?? null)]] });
    }
  }
  if (clause.items?.length) out.push({ t: 'list', items: clause.items.map(item => render(item, vars, unknown)) });
  return out;
}

// Builds the document of a contract or addendum from the data and the template. Deterministic: same input, same document (the issue date is an input).
export function buildDocument(input: BuildInput): { document: ContractDocument; unknownPlaceholders: string[] } {
  const { context: c, template } = input; const s = template.settings; const unknown = new Set<string>();
  const vars = placeholderValues(input);
  const isAddendum = input.kind === 'ADDENDUM';
  const title = isAddendum ? `ADITIVO CONTRATUAL Nº ${input.number}` : 'CONTRATO DE LICENCIAMENTO DE USO DE SOFTWARE (SaaS)';
  const blocks: DocBlock[] = [
    { t: 'title', text: title },
    { t: 'subtitle', text: isAddendum ? `Ao Contrato nº ${input.parent?.number ?? ''} — RM Restaurant` : 'RM Restaurant — Licenciamento na modalidade SaaS' },
    { t: 'kv', rows: [[isAddendum ? 'Aditivo nº' : 'Contrato nº', input.number], ['Versão do documento', `v${input.version}`], ['Data de emissão', formatDateBr(input.issuedAt.toISOString().slice(0, 10))]] },
    { t: 'heading', text: 'DAS PARTES' },
    { t: 'para', text: `CONTRATADA: ${s.provider.legalName || s.provider.name}, pessoa jurídica de direito privado, inscrita no CNPJ sob o nº ${s.provider.cnpj}, com sede em ${s.provider.address}, neste ato representada por ${s.provider.representativeName}, ${s.provider.representativeRole}, doravante denominada RM AGÊNCIA DE TI.` },
    { t: 'para', text: `CONTRATANTE: ${c.client.legalName}${c.client.tradeName ? ` (nome fantasia: ${c.client.tradeName})` : ''}, pessoa jurídica de direito privado, inscrita no CNPJ sob o nº ${c.client.cnpj}${c.client.stateRegistration ? `, Inscrição Estadual nº ${c.client.stateRegistration}` : ''}${c.client.municipalRegistration ? `, Inscrição Municipal nº ${c.client.municipalRegistration}` : ''}, com sede em ${addressLine(c.client.address)}, neste ato representada por ${c.legalRep.name}, ${c.legalRep.role}, inscrito(a) no CPF sob o nº ${formatCpf(c.legalRep.cpf)}${c.legalRep.rg ? `, RG nº ${c.legalRep.rg}` : ''}, e-mail ${c.legalRep.email}, doravante denominada CLIENTE.` },
    { t: 'para', text: 'As partes acima identificadas resolvem celebrar o presente instrumento, que se regerá pelas cláusulas e condições a seguir.' },
  ];
  for (const clause of isAddendum ? template.clauses.addendum : template.clauses.contract) blocks.push(...clauseBlocks(clause, input, vars, unknown));
  blocks.push(
    { t: 'para', text: `E, por estarem de acordo, as partes assinam eletronicamente este instrumento${s.provider.city ? `, em ${s.provider.city}${s.provider.state ? `/${s.provider.state}` : ''}` : ''}, em ${dateExtenso(input.issuedAt)}. A assinatura eletrônica registra a identificação dos signatários, a data, a hora e as evidências de validação, que constam do certificado de assinatura anexado ao documento assinado.` },
    { t: 'signatures', parties: [
      { role: 'RM AGÊNCIA DE TI', name: s.provider.representativeName, detail: `${s.provider.legalName || s.provider.name} — CNPJ ${s.provider.cnpj}` },
      { role: 'CLIENTE', name: c.legalRep.name, detail: `${c.client.legalName} — CNPJ ${c.client.cnpj} — CPF ${maskCpf(c.legalRep.cpf)}` },
    ] },
  );
  const document: ContractDocument = {
    meta: {
      number: input.number, version: input.version, kind: input.kind, title, issuedAt: input.issuedAt.toISOString(),
      provider: { name: s.provider.name, legalName: s.provider.legalName || s.provider.name, cnpj: s.provider.cnpj }, client: { name: c.client.legalName, cnpj: c.client.cnpj },
      templateKey: template.key, templateVersion: template.version, legalReviewed: template.approved, contextHash: input.contextHash, inputHash: input.inputHash,
    },
    blocks,
  };
  return { document, unknownPlaceholders: [...unknown] };
}
