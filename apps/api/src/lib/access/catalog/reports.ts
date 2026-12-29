import { FIN } from '../types';
import { feat, menu, mod } from './dsl';
import type { CatalogNode } from '../types';

// RELATÓRIOS — central de relatórios, um recurso por relatório (consultar, exportar, imprimir) e desempenho por funcionário.
// [kind, title, group]: every kind of GET /reports/x/:kind must be listed here (a test compares this list with the API), otherwise it stays blocked for everyone but the administrator.
export const REPORT_KINDS = [
  ['sales', 'Vendas', 'sales'], ['service-fee', 'Taxa de serviço', 'sales'], ['couvert', 'Couvert artístico', 'sales'], ['cancellations', 'Análise de cancelamentos', 'sales'], ['scheduled-sales', 'Vendas agendadas', 'sales'],
  ['product-classification', 'Classificação de produtos', 'products'], ['products-sold', 'Produtos vendidos', 'products'], ['profit-margin', 'Margem de lucro dos produtos', 'products'],
  ['promoted-products', 'Produtos em promoção', 'products'], ['availability', 'Controle de disponibilidade', 'products'],
  ['dre', 'DRE simplificado', 'finance'], ['sales-by-payment', 'Vendas por forma de pagamento', 'finance'], ['payables', 'Contas a pagar', 'finance'], ['receivables', 'Contas a receber', 'finance'], ['cash-closings', 'Conferência de fechamentos de caixa', 'finance'],
  ['delivery-zones', 'Zonas de entrega', 'delivery'], ['loyal-customers', 'Clientes fiéis', 'delivery'], ['bot-conversations', 'Atendimentos via robô', 'delivery'],
] as const;

const reportFeature = ([kind, title]: readonly [string, string, string]): CatalogNode => feat(`reports.${kind}`, `Relatório: ${title}`, { screens: [`/reports?r=${kind}`], requires: ['reports.central:query'] }, {
  view: [FIN],
  query: [FIN, `GET /reports/x/${kind}`],
  export: { legacy: FIN, routes: [`GET /reports/x/${kind} [query.format=csv|xlsx]`], label: 'Exportar para CSV ou Excel' },
  print: { legacy: FIN, routes: [`GET /reports/x/${kind} [query.format=pdf]`], label: 'Gerar PDF para impressão' },
});
const ofGroup = (group: string) => REPORT_KINDS.filter(kind => kind[2] === group).map(reportFeature);

export const reports = mod('reports', 'Relatórios', '📊', [
  menu('reports.central', 'Central de relatórios', [
    feat('reports.central', 'Central de relatórios', { screens: ['/reports', '/bi'], description: 'Abre a central, o painel RM BI e permite exportar/imprimir a tabela exibida na tela.', requires: ['reports.overview:query'] }, {
      view: [FIN],
      query: [FIN, 'GET /reports/x'],
      export: { legacy: FIN, routes: ['POST /reports/render'], label: 'Exportar a tabela exibida (CSV/Excel)' },
      print: { legacy: FIN, routes: ['POST /reports/render [body.format=pdf]'], label: 'Gerar PDF da tabela exibida' },
    }),
    feat('reports.overview', 'Resumo de vendas do período', {}, { query: [FIN, 'GET /reports/overview'] }),
    feat('reports.other', 'Relatórios novos (ainda não classificados)', { description: 'Relatórios criados depois desta configuração nascem bloqueados e só aparecem aqui até serem classificados.' }, {
      query: ['', 'GET /reports/x/:kind'],
      export: ['', 'GET /reports/x/:kind [query.format=csv|xlsx]'],
      print: ['', 'GET /reports/x/:kind [query.format=pdf]'],
    }),
  ]),
  menu('reports.sales', 'Vendas', ofGroup('sales')),
  menu('reports.products', 'Produtos', ofGroup('products')),
  menu('reports.finance', 'Financeiros e caixa', ofGroup('finance')),
  menu('reports.delivery', 'Entrega e clientes', ofGroup('delivery')),
  menu('reports.staff', 'Funcionários e desempenho', [
    feat('reports.employees', 'Desempenho por funcionário e taxa de serviço', {}, { query: [FIN, 'GET /reports/waiters', 'GET /reports/service-fee-distribution'] }),
  ]),
]);
