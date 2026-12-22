// Dados fictícios do PLAYGROUND do RM Central de Comando (master scope §6): um conjunto DETERMINÍSTICO e
// claramente fictício para experimentar a experiência da Central (componentes, alertas, filtros, interações e
// resoluções) sem tocar em dados reais. Nada aqui fala com a API, grava no banco ou dispara ações externas —
// é dado em memória, gerado no navegador, e cada valor carrega a marca de demonstração na própria tela.
// As datas derivam do relógio do navegador (para o gráfico e os "últimos eventos" parecerem vivos), mas os
// VALORES são sempre os mesmos: a mesma entrada produz a mesma saída (testável).

import type { AlertsResponse, AuditResponse, Overview, RmConnectOverview, ServicesResponse } from '../components/command-center/kit';

const round2 = (value: number) => Math.round(value * 100) / 100;

function dayKey(offsetFromToday: number): string {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + offsetFromToday);
  return date.toISOString().slice(0, 10);
}

// Curva fixa de vendas fictícias (padrão de restaurante: pico no fim de semana) — índice 0 = primeiro dia.
const DEMO_TREND_PATTERN = [3120.4, 2786.15, 3450.8, 4120.35, 5380.9, 6742.6, 5890.25];

export function buildDemoOverview(days = 7): Overview {
  const span = Math.max(1, Math.min(90, days));
  const points = Array.from({ length: span }, (_, index) => ({
    day: dayKey(index - (span - 1)),
    total: DEMO_TREND_PATTERN[index % DEMO_TREND_PATTERN.length],
  }));
  const periodTotal = round2(points.reduce((sum, point) => sum + point.total, 0));
  const from = points[0]?.day ?? dayKey(0);
  return {
    generatedAt: new Date().toISOString(),
    window: { days: span, from, through: dayKey(0) },
    sectionStatus: { sales: 'OK', orders: 'OK', customers: 'OK', finance: 'OK', banking: 'OK', stock: 'OK', fiscal: 'OK' },
    cards: {
      salesToday: { value: 5890.25, orders: 67 },
      salesMonth: { value: 88420.5 },
      salesPeriod: { value: periodTotal, change: 12.4 },
      ordersPeriod: { count: 486, change: 8.1 },
      openOrders: 7,
      customers: { total: 412, new: 18, active: 306 },
      averageTicket: { value: 76.6 },
      estimatedProfit: { value: 12480.4 },
      receivables: { open: 5320.9, overdue: { count: 2, value: 740.5 }, dueSoon: { count: 3, value: 1890 } },
      payables: { open: 8740.15 },
      banking: {
        accounts: [
          { id: 'demo-1', name: 'Conta matriz (demonstração)', bank: 'Itaú', active: true, balance: 24310.55 },
          { id: 'demo-2', name: 'Conta caixa (demonstração)', bank: 'Sicredi', active: true, balance: 4820.3 },
          { id: 'demo-3', name: 'Reserva (demonstração)', bank: 'Inter', active: true, balance: 15000 },
        ],
        consolidated: 44130.85,
        unreconciled: 6,
      },
      stock: { controlled: 128, low: { count: 3, items: [{ name: 'Pão brioche (demonstração)', stock: 4, minimum: 10 }, { name: 'Cheddar fatiado (demonstração)', stock: 2, minimum: 6 }, { name: 'Refrigerante lata (demonstração)', stock: 8, minimum: 24 }] }, out: { count: 1 } },
      tables: { active: 22, occupied: 9, available: 13 },
    },
    salesTrend: points,
    channels: [
      { channel: 'SALON', label: 'Salão', orders: 212, total: round2(periodTotal * 0.52) },
      { channel: 'DELIVERY', label: 'Delivery próprio', orders: 148, total: round2(periodTotal * 0.31) },
      { channel: 'IFOOD', label: 'iFood', orders: 86, total: round2(periodTotal * 0.12) },
      { channel: 'RAPPI', label: 'Rappi', orders: 40, total: round2(periodTotal * 0.05) },
    ],
    fiscal: { authorized: 214, pending: 3, rejected: 1, contingency: 0, environment: 'production', provider: 'Focus NFe (demonstração)' },
    ai: [
      { key: 'sales', name: 'RM Inteligência de Vendas', icon: '📈', description: 'Especialista fictício no playground', href: '/ai', mayOpen: true },
      { key: 'finance', name: 'RM Análise Inteligente de Gestão Financeira', icon: '💰', description: 'Especialista fictício no playground', href: '/ai', mayOpen: true },
      { key: 'stock', name: 'RM Inteligência de Estoque', icon: '📦', description: 'Especialista fictício no playground', href: '/ai', mayOpen: true },
      { key: 'management', name: 'RM Inteligência Gerencial', icon: '🧭', description: 'Especialista fictício no playground', href: '/ai', mayOpen: true },
    ],
    degraded: [],
  };
}

export function buildDemoAlerts(): AlertsResponse {
  return {
    alerts: [
      { key: 'demo-stock-out', severity: 'CRITICAL', category: 'STOCK', origin: 'Estoque (demonstração)', title: 'Produto zerado: Cheddar fatiado (demonstração)', description: 'O item controlado chegou a 0 unidade(s) — o mínimo cadastrado é 6. Dado fictício do playground.', impact: 'Pedidos do item podem parar na produção.', recommendation: 'Reponha o item ou ajuste o mínimo cadastrado.', href: '/inventory', actionLabel: 'Abrir Estoque', createdAt: null },
      { key: 'demo-boletos', severity: 'HIGH', category: 'FINANCE', origin: 'RM Conexão Bancária · DDA (demonstração)', title: 'Boletos DDA vencidos: 2', description: '2 boleto(s) fictício(s) venceram sem pagamento (total 1180,40). Dado do playground.', impact: 'Juros e multa acumulando com fornecedores.', recommendation: 'Confirme o pagamento no DDA ou renegocie.', href: '/banking', actionLabel: 'Abrir DDA', createdAt: null },
      { key: 'demo-recon', severity: 'MEDIUM', category: 'BANKING', origin: 'RM Conexão Bancária (demonstração)', title: '6 lançamento(s) pago(s) sem conciliação', description: 'Movimentações fictícias pagas ainda não casadas com o extrato importado.', impact: 'O saldo conferido fica diferente do extrato do banco.', recommendation: 'Importe o extrato (OFX/CSV) e confira as correspondências.', href: '/banking', actionLabel: 'Conciliar', createdAt: null },
      { key: 'demo-ifood-test', severity: 'MEDIUM', category: 'INTEGRATION', origin: 'RM Connect (demonstração)', title: 'Teste de conexão do iFood reprovado', description: 'O último teste fictício do canal retornou falha de credencial expirada (dado do playground).', impact: 'Pedidos do canal param de entrar enquanto durar a falha.', recommendation: 'Refaça o cadastro de credenciais e execute o teste de conexão.', href: '/integrations?tab=marketplaces&partner=ifood', actionLabel: 'Abrir parceiro', createdAt: null },
      { key: 'demo-tables', severity: 'LOW', category: 'OPERATION', origin: 'Salão (demonstração)', title: '9 mesa(s) ocupada(s) há mais de 45 minutos', description: 'Mesas fictícias com atendimento longo sem registro de pagamento.', impact: 'Rotatividade do salão abaixo do esperado.', recommendation: 'Confira as comandas abertas dessas mesas.', href: '/comandas', actionLabel: 'Abrir Comandas', createdAt: null },
    ],
    blocked: [],
    pending: [
      { category: 'OPERATION', total: 4, critical: 0 },
      { category: 'FINANCE', total: 7, critical: 2 },
      { category: 'STOCK', total: 3, critical: 1 },
    ],
    degraded: [],
    generatedAt: new Date().toISOString(),
  };
}

export function buildDemoServices(): ServicesResponse {
  return {
    services: [
      { key: 'database', name: 'Banco de dados', status: 'ONLINE', detail: 'PostgreSQL de demonstração — nada real é consultado.', href: '#' },
      { key: 'api', name: 'API do RM', status: 'ONLINE', detail: 'Resposta simulada do playground (sem chamada real).', href: '#' },
      { key: 'worker', name: 'Worker de sincronização', status: 'DEGRADED', detail: 'Fila fictícia com 1 tarefa em atraso (demonstração).', href: '#' },
      { key: 'ifood', name: 'iFood', status: 'AWAITING_SETUP', detail: 'Canal fictício aguardando credenciais de demonstração.', href: '#' },
      { key: 'marketplaces', name: 'Marketplaces', status: 'ONLINE', detail: '3 canais fictícios monitorados a cada ciclo.', href: '#' },
      { key: 'whatsapp', name: 'WhatsApp', status: 'ONLINE', detail: 'Sessão fictícia conectada.', href: '#' },
    ],
    degraded: [],
    generatedAt: new Date().toISOString(),
  };
}

export function buildDemoRmOverview(): RmConnectOverview {
  return {
    partners: { total: 15, connected: 3, operational: 3, awaitingCredentials: 9, awaitingExternal: 3, failing: 0, notConfigured: 9 },
    ordersBySource: [{ source: 'ifood', orders: 86 }, { source: 'rappi', orders: 40 }, { source: 'keeta', orders: 12 }],
    ordersTotal: 138,
    lastSync: { at: new Date(Date.now() - 2 * 60_000).toISOString(), status: 'OK', provider: 'ifood', consecutiveFailures: 0 },
    webhook: { total7d: 24, failed7d: 0 },
    inbound: { active: 2 },
  };
}

export function buildDemoAudit(): AuditResponse {
  const minute = 60_000;
  return {
    items: [
      { id: 'demo-a1', action: 'BANK_RECONCILED', entityType: 'FinancialEntry', entityId: null, createdAt: new Date(Date.now() - 6 * minute).toISOString(), actor: { id: 'demo', name: 'Maria (demonstração)' } },
      { id: 'demo-a2', action: 'ORDER_CREATED', entityType: 'Order', entityId: null, createdAt: new Date(Date.now() - 14 * minute).toISOString(), actor: { id: 'demo', name: 'João (demonstração)' } },
      { id: 'demo-a3', action: 'PRODUCT_UPDATED', entityType: 'Product', entityId: null, createdAt: new Date(Date.now() - 32 * minute).toISOString(), actor: { id: 'demo', name: 'Maria (demonstração)' } },
      { id: 'demo-a4', action: 'BANK_ACCOUNT_CREATED', entityType: 'BankAccount', entityId: null, createdAt: new Date(Date.now() - 58 * minute).toISOString(), actor: { id: 'demo', name: 'Ana (demonstração)' } },
      { id: 'demo-a5', action: 'CASH_OPENED', entityType: 'CashSession', entityId: null, createdAt: new Date(Date.now() - 90 * minute).toISOString(), actor: { id: 'demo', name: 'Caixa (demonstração)' } },
    ],
    total: 5,
  };
}