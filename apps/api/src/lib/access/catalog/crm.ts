import { ALL, CASHIERS, MGMT, SALES } from '../types';
import { feat, menu, mod } from './dsl';

// CLIENTES E RELACIONAMENTO — cadastro, fidelização, cupons, WhatsApp e suporte.
export const crm = mod('relationship', 'Clientes e relacionamento', '🙂', [
  menu('crm.customers', 'Clientes e fidelização', [
    feat('customers', 'Cadastro de clientes', { screens: ['/customers'], requires: ['crm.loyalty:query'] }, {
      view: [SALES],
      query: [SALES, 'GET /customers', 'GET /customers/:id', 'GET /customers/predictions'],
      register: [SALES, 'POST /customers'],
      edit: [SALES, 'PATCH /customers/:id'],
    }),
    feat('customers.privacy', 'Dados pessoais dos clientes (LGPD)', { requires: ['customers:query'] }, {
      export: { legacy: MGMT, routes: ['GET /customers/:id/export'], label: 'Exportar os dados de um cliente' },
      delete: { legacy: MGMT, routes: ['POST /customers/:id/anonymize'], label: 'Anonimizar um cliente' },
    }),
    feat('crm', 'Clientes VIP, segmentos e campanhas', { screens: ['/crm'], requires: ['customers:query', 'crm.loyalty:query'] }, {
      view: [MGMT], query: [MGMT, 'GET /customers/segments', 'GET /customers/campaigns'],
    }),
    feat('crm.loyalty', 'Programa de fidelidade', { requires: ['customers:query'] }, {
      query: [SALES, 'GET /customers/:id/loyalty'],
      create: { legacy: SALES, routes: ['POST /customers/:id/loyalty/redeem'], label: 'Resgatar pontos do cliente' },
      edit: { legacy: MGMT, routes: ['POST /customers/:id/loyalty/adjust'], label: 'Ajustar pontos manualmente' },
    }),
    feat('coupons', 'Cupons de desconto', { screens: ['/coupons'] }, {
      view: [SALES], query: [SALES, 'GET /coupons'], register: [MGMT, 'POST /coupons'], edit: [MGMT, 'PATCH /coupons/:id'],
    }),
  ]),
  menu('crm.whatsapp', 'WhatsApp e atendimento', [
    feat('whatsapp', 'WhatsApp (atendimento e pedidos)', { screens: ['/whatsapp'], requires: ['whatsapp.conversations:query', 'whatsapp.connection:query'] }, { view: [CASHIERS] }),
    feat('whatsapp.conversations', 'Conversas do WhatsApp', {}, {
      query: [CASHIERS, 'GET /whatsapp/conversations', 'GET /whatsapp/conversations/:id/messages', 'GET /whatsapp/stats'],
      create: { legacy: CASHIERS, routes: ['POST /whatsapp/conversations/:id/messages', 'POST /whatsapp/conversations/:id/messages/:messageId/retry'], label: 'Enviar e reenviar mensagens' },
      edit: [CASHIERS, 'PATCH /whatsapp/conversations/:id'],
    }),
    feat('whatsapp.outbox', 'Fila de envio do WhatsApp', {}, {
      query: [CASHIERS, 'GET /whatsapp/outbox'], create: [CASHIERS, 'POST /whatsapp/outbox'], edit: { legacy: CASHIERS, routes: ['POST /whatsapp/outbox/:id/retry'], label: 'Reenviar mensagem da fila' },
    }),
    feat('whatsapp.connection', 'Conexão do WhatsApp', {}, {
      query: [CASHIERS, 'GET /whatsapp/session'],
      manage: { legacy: MGMT, routes: ['POST /whatsapp/session/renew', 'POST /whatsapp/session/connect', 'POST /whatsapp/session/disconnect'], label: 'Conectar, renovar e desconectar o número' },
    }),
    feat('whatsapp.messages', 'Mensagens automáticas', {}, {
      query: [CASHIERS, 'GET /whatsapp/auto-messages'], configure: [MGMT, 'PUT /whatsapp/auto-messages/:key', 'POST /whatsapp/auto-messages/:key/reset'],
    }),
    feat('whatsapp.knowledge', 'Base de conhecimento do robô', {}, {
      query: [CASHIERS, 'GET /whatsapp/knowledge', 'GET /whatsapp/unanswered'],
      register: [MGMT, 'POST /whatsapp/knowledge'],
      edit: [MGMT, 'PATCH /whatsapp/knowledge/:id'],
      delete: [MGMT, 'DELETE /whatsapp/knowledge/:id', 'DELETE /whatsapp/unanswered/:id'],
    }),
    feat('whatsapp.agent', 'Robô e agente de IA do WhatsApp', {}, {
      query: { legacy: CASHIERS, routes: ['GET /whatsapp/agent/status', 'GET /whatsapp/agent/actions', 'GET /whatsapp/conversations/:id/agent', 'POST /whatsapp/bot/simulate', 'POST /whatsapp/agent/simulate'], label: 'Consultar e testar o robô' },
      manage: { legacy: MGMT, routes: ['POST /whatsapp/conversations/:id/agent/reset'], label: 'Reiniciar o atendimento do robô' },
      configure: { legacy: MGMT, routes: ['PUT /settings/whatsapp'], label: 'Configurar o robô e o agente' },
    }),
    feat('wa.marketing', 'RM Marketing do WhatsApp (campanhas e aniversariantes)', { screens: ['/marketing', '/birthdays'] }, {
      view: [MGMT],
      query: [MGMT, 'GET /whatsapp/comunicacao/campaigns', 'GET /whatsapp/comunicacao/campaigns/:id/events', 'GET /whatsapp/comunicacao/campaigns/:id/results', 'GET /whatsapp/comunicacao/marketing/overview', 'GET /whatsapp/comunicacao/marketing/promotions', 'GET /whatsapp/comunicacao/marketing/promotions/:promotionId/history', 'GET /whatsapp/comunicacao/marketing/calendar', 'GET /whatsapp/comunicacao/marketing/templates', 'GET /whatsapp/comunicacao/birthdays', 'GET /whatsapp/comunicacao/birthdays/config', 'GET /whatsapp/comunicacao/birthdays/overview', 'GET /whatsapp/comunicacao/birthdays/preview', 'GET /whatsapp/comunicacao/birthdays/history', 'GET /whatsapp/comunicacao/outbox/overview', 'GET /whatsapp/comunicacao/outbox/messages'],
      create: { legacy: MGMT, routes: ['POST /whatsapp/comunicacao/campaigns', 'POST /whatsapp/comunicacao/campaigns/:id/send', 'POST /whatsapp/comunicacao/campaigns/audience/preview', 'POST /whatsapp/comunicacao/marketing/preview', 'POST /whatsapp/comunicacao/marketing/templates', 'POST /whatsapp/comunicacao/birthdays/preview', 'POST /whatsapp/comunicacao/birthdays/send', 'POST /whatsapp/comunicacao/birthdays/test', 'POST /whatsapp/comunicacao/outbox/retry', 'POST /whatsapp/comunicacao/outbox/messages/:id/retry'], label: 'Criar, disparar e reenviar campanhas, aniversariantes e mensagens não enviadas de WhatsApp' },
      edit: [MGMT, 'PATCH /whatsapp/comunicacao/campaigns/:id', 'PATCH /whatsapp/comunicacao/marketing/promotions/:promotionId', 'POST /whatsapp/comunicacao/marketing/promotions/:promotionId/publish', 'POST /whatsapp/comunicacao/marketing/promotions/:promotionId/schedule', 'POST /whatsapp/comunicacao/marketing/promotions/:promotionId/pause', 'POST /whatsapp/comunicacao/marketing/promotions/:promotionId/cancel'],
      delete: [MGMT, 'DELETE /whatsapp/comunicacao/marketing/templates/:id'],
      configure: { legacy: MGMT, routes: ['PUT /whatsapp/comunicacao/birthdays/config', 'PUT /settings/birthdays'], label: 'Configurar aniversariantes' },
    }),
    feat('wa.reports', 'RM Relatórios WhatsApp (destinatários e agendamentos)', { screens: ['/wa-reports'] }, {
      view: [MGMT],
      query: [MGMT, 'GET /whatsapp/comunicacao/reports/recipients', 'GET /whatsapp/comunicacao/reports/schedules', 'GET /whatsapp/comunicacao/reports/preview/:kind'],
      create: { legacy: MGMT, routes: ['POST /whatsapp/comunicacao/reports/recipients', 'POST /whatsapp/comunicacao/reports/schedules', 'POST /whatsapp/comunicacao/reports/send/:kind'], label: 'Cadastrar destinatários, agendamentos e enviar relatórios' },
      edit: [MGMT, 'PATCH /whatsapp/comunicacao/reports/recipients/:id', 'PATCH /whatsapp/comunicacao/reports/schedules/:id'],
      delete: [MGMT, 'DELETE /whatsapp/comunicacao/reports/recipients/:id', 'DELETE /whatsapp/comunicacao/reports/schedules/:id'],
    }),
    feat('support', 'Suporte e chamados', { screens: ['/support'] }, {
      view: [ALL], query: [ALL, 'GET /support/tickets', 'GET /support/tickets/:id'], create: [ALL, 'POST /support/tickets', 'POST /support/tickets/:id/messages'],
    }),
  ]),
]);
