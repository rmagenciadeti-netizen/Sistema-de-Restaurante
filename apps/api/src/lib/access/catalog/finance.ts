import { ALL, CASHIERS, FIN, MGMT } from '../types';
import { feat, menu, mod } from './dsl';

// FINANCEIRO — contas, formas de pagamento, conciliação, comissões, formação de preços e visão de custos.
export const finance = mod('finance', 'Financeiro', '💵', [
  menu('finance.accounts', 'Contas a pagar e a receber', [
    feat('financial', 'Visão geral do financeiro e fluxo de caixa', { screens: ['/financial'], description: 'Resumo, fluxo de caixa e todos os lançamentos (contas a pagar e a receber).' }, {
      view: [FIN],
      query: [FIN, 'GET /financial/summary', 'GET /financial/overview', 'GET /financial/entries', 'GET /financial/bank-accounts', 'GET /financial/cost-centers'],
      create: [FIN, 'POST /financial/entries'],
    }),
    feat('financial.payables', 'Contas a pagar (despesas)', { screens: ['/financial?type=EXPENSE'], description: 'A tela também mostra o resumo geral: inclua "Visão geral do financeiro — Consultar" para abri-la.', requires: ['financial:query', 'financial.categories:query'] }, {
      view: [FIN],
      query: [FIN, 'GET /financial/entries [query.type=EXPENSE]'],
      create: [FIN, 'POST /financial/entries [body.type=EXPENSE]'],
    }),
    feat('financial.receivables', 'Contas a receber (receitas)', { screens: ['/financial?type=INCOME'], requires: ['financial:query', 'financial.categories:query'] }, {
      view: [FIN],
      query: [FIN, 'GET /financial/entries [query.type=INCOME]'],
      create: [FIN, 'POST /financial/entries [body.type=INCOME]'],
    }),
    feat('financial.settlement', 'Baixa de contas', { description: 'Registrar o pagamento ou o recebimento de uma conta (a pagar ou a receber).' }, {
      finalize: { legacy: FIN, routes: ['POST /financial/entries/:id/settle'], label: 'Baixar conta (pagar ou receber)' },
    }),
    feat('financial.categories', 'Categorias financeiras', { screens: ['/financial-categories', '/financial-categories?type=EXPENSE', '/financial-categories?type=INCOME'] }, {
      view: [FIN], query: [FIN, 'GET /financial-categories'], register: [FIN, 'POST /financial-categories'], edit: [FIN, 'PATCH /financial-categories/:id'], delete: [FIN, 'DELETE /financial-categories/:id'],
    }),
    feat('finance.costs', 'Custos, margens e valores financeiros', { description: 'Ver custos, margens e valores financeiros dentro de telas operacionais (produtos, estoque, pedidos, painel).' }, {
      query: { legacy: FIN, label: 'Ver custos e margens' },
    }),
  ]),
  menu('finance.methods', 'Formas de pagamento', [
    feat('payment-methods', 'Formas de pagamento', { screens: ['/payment-methods'] }, {
      view: [ALL],
      query: [ALL, 'GET /payment-methods', 'GET /payment-methods/options'],
      register: [MGMT, 'POST /payment-methods'],
      edit: [MGMT, 'PATCH /payment-methods/:id'],
      delete: [MGMT, 'DELETE /payment-methods/:id'],
      manage: { legacy: MGMT, routes: ['POST /payment-methods/defaults'], label: 'Criar as formas de pagamento padrão' },
    }),
  ]),
  menu('finance.reconciliation', 'Conciliação e comissões', [
    feat('bank-reconciliation', 'Conciliação bancária', { screens: ['/bank-reconciliation'], requires: ['financial:query'] }, {
      view: [FIN],
      query: { legacy: FIN, routes: ['POST /bank-reconciliation/match'], label: 'Comparar o extrato com os lançamentos' },
      approve: { legacy: FIN, routes: ['POST /bank-reconciliation/confirm'], label: 'Confirmar a conciliação' },
    }),
    feat('banking.connections', 'RM Conexão Bancária', { screens: ['/banking'], description: 'Contas bancárias da empresa, saldo real por conta, movimentações registradas e conciliação por importação de extrato (OFX/CSV). A conexão automática (Open Finance) depende de credenciamento externo e é exibida como "aguardando" até existir.', requires: ['financial:query'] }, {
      view: [FIN],
      query: { legacy: FIN, routes: ['GET /financial/bank-accounts/balances', 'GET /financial/reconciliation/history'], label: 'Ver saldos, movimentações e o histórico de conciliações por conta' },
      register: [FIN, 'POST /financial/bank-accounts'],
      edit: [FIN, 'PATCH /financial/bank-accounts/:id'],
      delete: [FIN, 'DELETE /financial/bank-accounts/:id'],
    }),
    feat('commissions', 'Comissões (apuração)', { screens: ['/commissions'], requires: ['commissions.rules:query', 'commissions.closings:query'] }, {
      view: [FIN], query: [FIN, 'GET /commissions/statement'],
    }),
    feat('commissions.rules', 'Regras de comissão', {}, {
      query: [MGMT, 'GET /commissions/rules'], register: [MGMT, 'POST /commissions/rules'], edit: [MGMT, 'PUT /commissions/rules/:id'], delete: [MGMT, 'DELETE /commissions/rules/:id'],
    }),
    feat('commissions.closings', 'Fechamento de comissões', {}, {
      query: [FIN, 'GET /commissions/closings'], finalize: { legacy: FIN, routes: ['POST /commissions/closings'], label: 'Fechar o período de comissões' },
    }),
  ]),
  menu('finance.pricing', 'Formação de preços e margem', [
    feat('pricing', 'Formação de preço e rentabilidade', { screens: ['/pricing'], requires: ['products:query'] }, {
      view: [FIN],
      query: [FIN, 'GET /pricing/panel', 'GET /pricing/products/:id', 'GET /pricing/settings', 'POST /pricing/simulate', 'POST /pricing/bulk/preview'],
      edit: [FIN, 'PUT /pricing/products/:id'],
      configure: [FIN, 'PUT /pricing/settings'],
      approve: { legacy: FIN, routes: ['POST /pricing/products/:id/apply-price', 'POST /pricing/bulk/apply'], label: 'Aplicar o preço calculado ao cardápio' },
    }),
  ]),
]);

// FISCAL — documentos fiscais, tributos, cadastros fiscais e notas recebidas. (As configurações fiscais ficam em Administração.)
export const fiscal = mod('fiscal', 'Fiscal e tributos', '📄', [
  menu('fiscal.documents', 'Documentos fiscais', [
    feat('fiscal.documents', 'Documentos fiscais (NFC-e/NF-e)', { screens: ['/fiscal', '/fiscal/danfe'] }, {
      view: [FIN],
      query: [FIN, 'GET /fiscal/documents', 'GET /fiscal/documents/:id', 'GET /fiscal/events/:id/xml', 'GET /fiscal/registration/:document', 'POST /fiscal/documents/consult', 'POST /fiscal/documents/:id/consult', 'POST /fiscal/documents/:id/receipt', 'POST /fiscal/distribute'],
      create: { legacy: FIN, routes: ['POST /fiscal/documents/transmit'], label: 'Transmitir documento fiscal' },
      edit: { legacy: FIN, routes: ['POST /fiscal/documents/:id/correction'], label: 'Emitir carta de correção' },
      cancel: [FIN, 'POST /fiscal/documents/:id/cancel'],
      export: [FIN, 'GET /fiscal/xml/export'],
    }),
    feat('fiscal.issue', 'Emissão fiscal no caixa (NFC-e)', { description: 'Emitir o documento fiscal da venda e baixar o XML durante o atendimento.' }, {
      query: [CASHIERS, 'GET /fiscal/providers', 'GET /fiscal/documents/:id/xml', 'POST /fiscal/orders/:orderId/preview'],
      create: [CASHIERS, 'POST /fiscal/orders/:orderId/emit', 'POST /fiscal/orders/:orderId/checkout'],
    }),
    feat('fiscal.inutilization', 'Inutilização de numeração', {}, { query: [CASHIERS, 'GET /fiscal/inutilizations'], create: [CASHIERS, 'POST /fiscal/inutilizations'] }),
    feat('fiscal.numbering', 'Numeração fiscal', {}, { query: [FIN, 'GET /fiscal/numbering'], configure: [MGMT, 'PUT /fiscal/numbering'] }),
    feat('fiscal.xmls', 'XMLs fiscais', { screens: ['/fiscal-xmls'] }, { view: [FIN], query: [FIN, 'GET /fiscal-registry/xmls'] }),
    feat('fiscal.contingency', 'Contingências', { screens: ['/contingency'] }, {
      view: [FIN], query: [FIN, 'GET /fiscal-registry/contingency'],
      manage: { legacy: MGMT, routes: ['POST /fiscal-registry/contingency/start', 'POST /fiscal-registry/contingency/end'], label: 'Iniciar e encerrar contingência' },
    }),
  ]),
  menu('fiscal.registry', 'Tributos e cadastros fiscais', [
    feat('fiscal.tax-rules', 'Correlação e regras de tributos', { screens: ['/tax-rules', '/tax-rules?tab=icms', '/tax-rules?tab=pis'], requires: ['products:query'] }, {
      view: [FIN],
      query: [FIN, 'GET /tax-rules', 'GET /tax-rules/:id/products'],
      register: [MGMT, 'POST /tax-rules'],
      edit: [MGMT, 'PATCH /tax-rules/:id', 'POST /tax-rules/:id/assign', 'POST /tax-rules/:id/unassign'],
      delete: [MGMT, 'DELETE /tax-rules/:id'],
    }),
    feat('fiscal.natures', 'Naturezas de operação', { screens: ['/natures'] }, {
      view: [FIN], query: [FIN, 'GET /fiscal-registry/natures'], register: [MGMT, 'POST /fiscal-registry/natures'], edit: [MGMT, 'PATCH /fiscal-registry/natures/:id'], delete: [MGMT, 'DELETE /fiscal-registry/natures/:id'],
    }),
    feat('fiscal.cst-map', 'Correlação CST ICMS × entrada', { screens: ['/cst-map'] }, {
      view: [FIN], query: [FIN, 'GET /fiscal-registry/cst-map'], register: [MGMT, 'POST /fiscal-registry/cst-map'], edit: [MGMT, 'PATCH /fiscal-registry/cst-map/:id'], delete: [MGMT, 'DELETE /fiscal-registry/cst-map/:id'],
    }),
    feat('fiscal.invoices', 'Notas recebidas e entrada de NF-e', { screens: ['/received-invoices', '/received-invoices?tab=entry'] }, {
      view: [FIN],
      query: [FIN, 'GET /fiscal-registry/invoices', 'GET /fiscal-registry/invoices/:id/xml', 'POST /fiscal-registry/invoices/parse-xml'],
      register: [FIN, 'POST /fiscal-registry/invoices'],
      finalize: { legacy: FIN, routes: ['POST /fiscal-registry/invoices/:id/enter'], label: 'Dar entrada da NF-e no estoque' },
      cancel: [MGMT, 'POST /fiscal-registry/invoices/:id/cancel'],
    }),
    feat('fiscal.reconciliation', 'Conciliação tributária', { screens: ['/reconciliation'] }, { view: [FIN], query: [FIN, 'GET /fiscal-registry/reconciliation'] }),
  ]),
]);
