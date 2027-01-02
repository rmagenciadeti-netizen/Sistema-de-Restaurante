import { ALL, CASHIERS, DELIVERY, FIN, MGMT, PROD, SALES } from '../types';
import { feat, menu, mod } from './dsl';

// OPERAÇÃO — the daily service: PDV, orders, cash, tables, delivery, kitchen and printing.
export const operation = mod('operation', 'Operação', '🧾', [
  menu('operation.sales', 'Vendas e pedidos', [
    feat('pdv', 'PDV (frente de caixa)', {
      screens: ['/pdv'], description: 'Tela do PDV. Para vender, o grupo também precisa lançar pedidos e consultar produtos, categorias e formas de pagamento.',
      requires: ['orders:create', 'orders:query', 'products:query', 'products.categories:query', 'catalog.modifiers:query', 'payment-methods:query', 'tables:query', 'cash:query'],
    }, { view: [SALES] }),
    feat('pdv.release', 'Liberações no PDV sem senha do administrador', { description: 'Conceder desconto e lançar pedido de mesa sem pedir a senha de liberação do administrador.' }, { approve: { legacy: MGMT, label: 'Liberar descontos e pedidos de mesa sem senha' } }),
    feat('orders', 'Pedidos e vendas (operações)', { description: 'Dados e operações de pedidos usados pelo PDV, mesas, comandas, monitor e histórico.' }, {
      query: [ALL, 'GET /orders'],
      create: { legacy: SALES, routes: ['POST /orders', 'GET /orders/sellers'], label: 'Lançar pedido ou venda' },
      edit: { legacy: 'AMC', routes: ['PATCH /orders/:id', 'POST /orders/:id/return'], label: 'Alterar itens, descontos, devoluções e dados do pedido' },
    }),
    feat('pos.terminal', 'POS Maquininha (API multicanal)', { description: 'Consulta de catálogo autorizado, saldo central em tempo real, registro de vendas, cancelamento e devolução pelo futuro aplicativo POS Maquininha.' }, {
      query: [SALES, 'GET /pos-terminal/catalog', 'GET /pos-terminal/products/:id/stock'],
      create: { legacy: SALES, routes: ['POST /pos-terminal/orders'], label: 'Registrar venda pela maquininha (POS)' },
      cancel: { legacy: MGMT, routes: ['POST /pos-terminal/orders/:id/cancel', 'POST /pos-terminal/orders/:id/return'], label: 'Cancelar ou registrar devolução de venda POS' },
    }),
    feat('orders.progress', 'Andamento do pedido', { description: 'Preparar, marcar como pronto, finalizar ou cancelar pedidos.', requires: ['orders:query'] }, {
      edit: { legacy: PROD, routes: ['PATCH /orders/:id/status'], label: 'Alterar o andamento (preparo, pronto)' },
      finalize: [PROD, 'PATCH /orders/:id/status [body.status=COMPLETED]'],
      cancel: [PROD, 'PATCH /orders/:id/status [body.status=CANCELLED]'],
    }),
    feat('orders.promissory', 'Pedido a prazo (fiado)', { requires: ['orders:query'] }, { create: [CASHIERS, 'POST /orders/:id/promissory'] }),
    feat('orders.monitor', 'Monitor de pedidos', { screens: ['/monitor'], requires: ['orders:query', 'orders.progress:edit'] }, { view: [ALL] }),
    feat('orders.history', 'Histórico de vendas e pedidos', { screens: ['/history', '/history?channel=TABLE'], requires: ['orders:query'] }, { view: [ALL] }),
    feat('orders.manual', 'Lançamento manual de pedido', { screens: ['/orders'], requires: ['orders:create', 'products:query', 'products.categories:query', 'customers:query'] }, { view: [SALES] }),
    feat('orders.scheduled', 'Vendas agendadas', { screens: ['/scheduled'], requires: ['orders:query'] }, {
      view: [ALL],
      edit: { legacy: SALES, routes: ['PATCH /orders/:id/schedule'], label: 'Reagendar pedido' },
      approve: { legacy: SALES, routes: ['POST /orders/:id/release'], label: 'Liberar pedido agendado para a produção' },
    }),
    feat('releases', 'Liberações por senha', { screens: ['/releases'], description: 'Autorizações dadas com a senha do administrador (descontos, cancelamentos).' }, {
      view: [MGMT],
      query: [MGMT, 'GET /releases'],
      approve: { legacy: ALL, routes: ['POST /releases'], label: 'Pedir/registrar liberação por senha' },
    }),
  ]),
  menu('operation.cash', 'Caixa e pagamentos', [
    feat('cash', 'Caixa (abertura e fechamento)', { screens: ['/cash'], requires: ['cash.payments:query', 'orders:query', 'payment-methods:query'] }, {
      view: [CASHIERS],
      query: [CASHIERS, 'GET /cash/sessions'],
      create: { legacy: CASHIERS, routes: ['POST /cash/sessions'], label: 'Abrir caixa' },
      finalize: { legacy: CASHIERS, routes: ['POST /cash/sessions/:id/close'], label: 'Fechar caixa' },
    }),
    feat('cash.payments', 'Pagamentos e recebimentos no caixa', { requires: ['cash:query'] }, {
      query: [CASHIERS, 'GET /cash/payments'],
      create: [CASHIERS, 'POST /cash/payments'],
      cancel: { legacy: FIN, routes: ['POST /cash/payments/:id/refund'], label: 'Estornar pagamento' },
    }),
    feat('payments.online', 'Cobranças online (PIX e cartão)', {}, {
      query: [CASHIERS, 'GET /payments/charges', 'GET /payments/providers'],
      create: [CASHIERS, 'POST /payments/charges'],
      edit: { legacy: CASHIERS, routes: ['POST /payments/charges/:id/sync'], label: 'Consultar o estado da cobrança junto ao provedor' },
      cancel: [CASHIERS, 'POST /payments/charges/:id/cancel'],
    }),
    feat('tef', 'TEF (pagamentos em cartão)', { description: 'Transações em maquininha integrada. Quem não tem "Gerenciar" vê só as próprias transações e não vê valores de outros operadores.' }, {
      query: [CASHIERS, 'GET /tef/providers', 'GET /tef/transactions', 'GET /tef/transactions/:id', 'GET /tef/monitor'],
      create: [CASHIERS, 'POST /tef/transactions'],
      edit: { legacy: CASHIERS, routes: ['POST /tef/transactions/:id/sync', 'POST /tef/transactions/:id/undo', 'POST /tef/recover'], label: 'Consultar, desfazer e recuperar transações' },
      cancel: { legacy: FIN, routes: ['POST /tef/transactions/:id/cancel'], label: 'Cancelar transação aprovada' },
      manage: { legacy: FIN, label: 'Ver todas as transações e valores de todos os operadores' },
      configure: [MGMT, 'PUT /tef/config/:provider', 'POST /tef/config/:provider/test'],
    }),
    feat('tef.audit', 'TEF — eventos e conciliação', {}, { query: [FIN, 'GET /tef/events', 'GET /tef/reconciliation'] }),
  ]),
  menu('operation.tables', 'Mesas, comandas e reservas', [
    feat('tables', 'Mesas e QR Code das mesas', { screens: ['/tables'] }, {
      view: [SALES],
      query: [SALES, 'GET /tables'],
      register: [MGMT, 'POST /tables'],
      edit: [MGMT, 'PATCH /tables/:id'],
      manage: { legacy: MGMT, routes: ['POST /tables/:id/rotate-qr'], label: 'Gerar novo QR Code da mesa' },
    }),
    feat('comandas', 'Controle de comandas', { screens: ['/comandas'], requires: ['tables:query', 'orders:query', 'table-requests:query'] }, { view: [SALES] }),
    feat('table-requests', 'Chamados e pedidos pendentes das mesas', { requires: ['tables:query'] }, {
      query: [SALES, 'GET /table-requests', 'GET /table-requests/pending-orders'],
      finalize: { legacy: SALES, routes: ['POST /table-requests/:id/done'], label: 'Concluir chamado' },
      cancel: { legacy: SALES, routes: ['POST /table-requests/pending-orders/:id/refuse'], label: 'Recusar pedido pendente' },
    }),
    feat('reservations', 'Reservas', { screens: ['/reservations'], requires: ['tables:query'] }, {
      view: [SALES],
      query: [SALES, 'GET /reservations'],
      create: [SALES, 'POST /reservations'],
      edit: [SALES, 'PATCH /reservations/:id'],
    }),
    feat('cover-events', 'Couvert artístico', { screens: ['/cover-events'] }, {
      view: [ALL],
      query: [ALL, 'GET /cover-events', 'GET /cover-events/current'],
      register: [MGMT, 'POST /cover-events'],
      edit: [MGMT, 'PATCH /cover-events/:id'],
      delete: [MGMT, 'DELETE /cover-events/:id'],
    }),
  ]),
  menu('operation.delivery', 'Delivery e retirada', [
    feat('delivery', 'Central de delivery', { screens: ['/delivery'], requires: ['orders:query', 'couriers:query', 'delivery.zones:query'] }, {
      view: [DELIVERY],
      query: [DELIVERY, 'GET /delivery', 'GET /delivery/summary', 'GET /delivery/routes', 'GET /delivery/stream'],
      create: [DELIVERY, 'POST /delivery'],
      manage: { legacy: DELIVERY, routes: ['POST /delivery/orders/:orderId/dispatch'], label: 'Despachar pedido para entrega' },
      edit: { legacy: DELIVERY, routes: ['PATCH /delivery/:id/courier', 'PATCH /delivery/:id/status'], label: 'Atribuir entregador e atualizar o status da entrega' },
    }),
    feat('delivery.zones', 'Zonas de entrega', { screens: ['/settings?tab=fulfillment'] }, {
      view: [DELIVERY],
      query: [DELIVERY, 'GET /delivery/zones'],
      register: [MGMT, 'POST /delivery/zones'],
      edit: [MGMT, 'PATCH /delivery/zones/:id'],
      configure: { legacy: MGMT, routes: ['PUT /settings/fulfillment'], label: 'Configurar a entrega e a retirada' },
    }),
    feat('couriers', 'Entregadores', { screens: ['/couriers'] }, {
      view: [ALL],
      query: [ALL, 'GET /couriers', 'GET /couriers/:id/report', 'GET /couriers/:id/location', 'GET /couriers/:id/live'],
      register: [MGMT, 'POST /couriers'],
      edit: [MGMT, 'PATCH /couriers/:id'],
      manage: { legacy: MGMT, routes: ['POST /couriers/:id/access-link', 'POST /couriers/:id/access-revoke'], label: 'Gerar e revogar o link do entregador' },
      delete: [MGMT, 'DELETE /couriers/:id'],
    }),
  ]),
  menu('operation.kitchen', 'Cozinha e produção', [
    feat('kds', 'Painel de produção (KDS)', { screens: ['/kds'] }, {
      view: [PROD],
      query: [PROD, 'GET /production/kds', 'GET /production/history'],
      edit: { legacy: PROD, routes: ['PATCH /production/items/:id/status'], label: 'Atualizar o status dos itens' },
      manage: { legacy: PROD, routes: ['POST /production/orders/:id/priority'], label: 'Priorizar pedidos na fila' },
    }),
    feat('production.sectors', 'Setores de produção', { screens: ['/production'] }, {
      view: [PROD],
      query: [PROD, 'GET /production/sectors'],
      register: [MGMT, 'POST /production/sectors'],
      edit: [MGMT, 'PATCH /production/sectors/:id'],
    }),
    feat('production.stages', 'Etapas do painel de produção', {}, { query: [PROD, 'GET /production/stages'], configure: [MGMT, 'PUT /production/stages', 'PUT /settings/kdsStages'] }),
    feat('quality', 'Qualidade inteligente (checklists e ocorrências)', { screens: ['/quality'], requires: [] }, {
      view: [PROD, 'GET /quality/checklists', 'GET /quality/runs'],
      register: [MGMT, 'POST /quality/checklists', 'PUT /quality/checklists/:id', 'POST /quality/checklists/:id/runs'],
      edit: [PROD, 'POST /quality/runs/:id/complete', 'POST /quality/occurrences'],
      delete: [MGMT, 'POST /quality/occurrences/:id/resolve'],
    }),
  ]),
  menu('operation.printing', 'Impressão', [
    feat('printing.printers', 'Impressoras', {}, {
      query: [PROD, 'GET /printing/printers'],
      register: [MGMT, 'POST /printing/printers'],
      edit: [MGMT, 'PATCH /printing/printers/:id'],
      manage: { legacy: MGMT, routes: ['POST /printing/printers/:id/test'], label: 'Imprimir página de teste' },
    }),
    feat('printing.agents', 'Agentes de impressão', {}, {
      query: [PROD, 'GET /printing/agents'],
      register: [MGMT, 'POST /printing/agents'],
      edit: [MGMT, 'PATCH /printing/agents/:id'],
    }),
    feat('printing.jobs', 'Fila de impressão e comandas', { description: 'Impressão de pedidos na cozinha e fila de trabalhos de impressão.' }, {
      query: [PROD, 'GET /printing/jobs'],
      print: { legacy: MGMT, routes: ['POST /printing/orders/:orderId/print'], label: 'Imprimir pedido/comanda' },
      edit: { legacy: MGMT, routes: ['POST /printing/jobs/:id/retry'], label: 'Reenviar trabalho de impressão' },
    }),
    feat('printing.receipts', 'Comprovantes e recibos', { description: 'Imprimir recibo do pedido, do pagamento em cartão e do documento fiscal.' }, {
      print: [CASHIERS, 'POST /printing/receipts/fiscal/:documentId', 'POST /printing/receipts/order/:orderId', 'POST /printing/receipts/tef/:transactionId'],
    }),
  ]),
  menu('operation.command', 'RM Central de Comando', [
    feat('command-center', 'RM Central de Comando', {
      screens: ['/command-center', '/command-center?tab=alertas', '/command-center?tab=autopilot', '/command-center?tab=comunicacao', '/zero-falhas'],
      description: 'Painel executivo que consolida vendas, financeiro, bancário, fiscal, estoque, integrações, IA e monitoramento; reúne os alertas, o RM Autopilot e o RM Zero Falhas como áreas próprias. Cada seção respeita a permissão do módulo correspondente (ex.: sem financial:query os blocos financeiros aparecem bloqueados).',
      requires: ['orders:query', 'financial:query', 'inventory:query'],
    }, {
      view: [ALL],
      query: [ALL, 'GET /command-center/overview', 'GET /command-center/alerts', 'GET /command-center/services', 'GET /command-center/comunicacao'],
    }),
  ]),
  menu('operation.mobile', 'RM Mobile Gerencial', [
    feat('mobile.manager', 'RM Mobile Gerencial', {
      screens: ['/mobile'],
      description: 'Painel mobile para empresários e gestores: faturamento, pedidos, ticket, lucro estimado, estoque, caixas, entregas, equipe, tempo real e alertas inteligentes.',
    }, {
      view: [MGMT],
      query: [MGMT, 'GET /mobile/manager'],
    }),
  ]),
  menu('operation.alerts', 'Central global de alertas', [
    feat('alerts', 'Central global de alertas (todas as telas)', {
      description: 'Avisos globais em tempo real dentro de qualquer tela do sistema: chamada de garçom/pedir conta pelo QR da mesa, pedidos aguardando aceite, solicitação de atendente humano no WhatsApp e eventos de impressão. O conteúdo de cada bloco respeita a permissão do módulo de origem (mesas, pedidos, WhatsApp, impressão); o feed é a mesma fonte usada pelo RM Central de Comando.',
      requires: ['tables:query', 'orders:query'],
    }, {
      view: [ALL],
      query: [ALL, 'GET /alerts/feed'],
    }),
  ]),
]);
