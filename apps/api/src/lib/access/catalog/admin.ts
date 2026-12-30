import { ADMIN_ONLY, ALL, CASHIERS, FIN, MGMT, NOBODY } from '../types';
import { feat, menu, mod } from './dsl';

// ADMINISTRAÇÃO — usuários, grupos e permissões, unidades, configurações, integrações, auditoria e capacidades transversais.
export const admin = mod('admin', 'Administração', '⚙️', [
  menu('admin.people', 'Usuários, funcionários e acessos', [
    feat('users', 'Usuários e funcionários (contas de acesso)', { screens: ['/users'], requires: ['access.groups:query', 'employees:query'] }, {
      view: [MGMT],
      query: [MGMT, 'GET /users', 'GET /users/:id'],
      register: [MGMT, 'POST /users'],
      edit: { legacy: MGMT, routes: ['PATCH /users/:id'], label: 'Editar, ativar e desativar usuários' },
      delete: { legacy: ADMIN_ONLY, routes: ['DELETE /users/:id'], label: 'Excluir usuários' },
    }),
    feat('employees', 'Funcionários (cadastro)', { screens: ['/employees'] }, {
      view: [MGMT], query: [MGMT, 'GET /employees'], register: [MGMT, 'POST /employees'], edit: [MGMT, 'PATCH /employees/:id'],
    }),
    feat('shifts', 'Escalas', { screens: ['/shifts'], requires: ['employees:query'] }, {
      view: [ALL], query: [ALL, 'GET /shifts'], register: [MGMT, 'POST /shifts'], edit: [MGMT, 'PATCH /shifts/:id'], delete: [MGMT, 'DELETE /shifts/:id'],
    }),
    feat('access.groups', 'Grupos e perfis de permissões', { screens: ['/users?tab=groups'], description: 'Criar grupos, escolher o que cada grupo pode fazer e em quais unidades.' }, {
      view: [MGMT],
      query: [MGMT, 'GET /access/catalog', 'GET /access/groups', 'GET /access/groups/:id', 'GET /access/groups/:id/users'],
      register: { legacy: ADMIN_ONLY, routes: ['POST /access/groups', 'POST /access/groups/:id/duplicate'], label: 'Criar e duplicar grupos' },
      edit: { legacy: ADMIN_ONLY, routes: ['PATCH /access/groups/:id', 'PUT /access/groups/:id/permissions', 'POST /access/groups/:id/restore-defaults', 'POST /access/groups/:id/copy-from'], label: 'Editar grupos e suas permissões' },
      delete: { legacy: ADMIN_ONLY, routes: ['DELETE /access/groups/:id'], label: 'Excluir grupos (transferindo os usuários)' },
    }),
    feat('access.assignments', 'Exceções individuais e acessos do usuário', { description: 'Liberar ou retirar permissões de um funcionário específico, ver as permissões efetivas e encerrar sessões.' }, {
      query: { legacy: MGMT, routes: ['GET /access/users/:id/permissions'], label: 'Consultar as permissões efetivas e a origem de cada uma' },
      edit: { legacy: ADMIN_ONLY, routes: ['PUT /access/users/:id/overrides', 'DELETE /access/users/:id/overrides'], label: 'Liberar/retirar permissões individuais e restaurar as herdadas' },
      manage: { legacy: ADMIN_ONLY, routes: ['POST /access/users/:id/revoke-sessions'], label: 'Encerrar as sessões do usuário' },
    }),
    feat('access.history', 'Histórico de permissões', { screens: ['/users?tab=history'], description: 'Quem liberou ou retirou cada acesso, de qual valor para qual valor e quando.' }, {
      view: [MGMT], query: [MGMT, 'GET /access/history'],
    }),
  ]),
  menu('admin.company', 'Empresa e unidades', [
    feat('units', 'Unidades', { screens: ['/units'] }, { view: [ALL], register: [MGMT, 'POST /units'], edit: [MGMT, 'PATCH /units/:id'] }),
    feat('network', 'Rede de unidades e comparativos', { screens: ['/network'], description: 'Comparação e consolidado entre unidades.' }, {
      view: [FIN], query: { legacy: FIN, routes: ['GET /network/comparison', 'GET /network/royalties', 'GET /units/compare'], label: 'Ver o consolidado de todas as unidades' },
    }),
    feat('settings.company', 'Dados da empresa, horários, logotipos e agendamento', { screens: ['/settings', '/settings?tab=company', '/settings?tab=branding', '/settings?tab=hours', '/schedule-settings'] }, {
      view: [ALL], configure: [MGMT, 'PUT /settings/company', 'PUT /settings/branding', 'PUT /settings/hours', 'PUT /settings/scheduling'],
    }),
    feat('settings.layout', 'Personalização do sistema (menus e aparência padrão)', { screens: ['/settings?tab=menuLayout'] }, {
      view: [ALL], configure: [MGMT, 'PUT /settings/menuLayout', 'PUT /settings/appearance'],
    }),
    feat('settings.store', 'Loja virtual e link da loja', { screens: ['/store', '/settings?tab=store'] }, {
      view: [ALL], query: [ALL, 'GET /settings/store-image/:kind'], configure: [MGMT, 'PUT /settings/store', 'PUT /settings/store-image/:kind'], delete: { legacy: MGMT, routes: ['DELETE /settings/store-image/:kind'], label: 'Remover imagem da loja' },
    }),
  ]),
  menu('admin.settings', 'Configurações do sistema', [
    feat('settings.products', 'Configurações de produtos, preços e balança', { screens: ['/settings?tab=products', '/settings?tab=scale'] }, {
      view: [ALL], configure: [MGMT, 'PUT /settings/products', 'PUT /settings/scale', 'PUT /settings/pricing'],
    }),
    feat('settings.pdv', 'Configurações do PDV, pré-venda e status dos pedidos', { screens: ['/settings?tab=pdv', '/settings?tab=orders', '/settings?tab=orderStatuses', '/order-statuses'] }, {
      view: [ALL], configure: [MGMT, 'PUT /settings/pdv', 'PUT /settings/orders', 'PUT /settings/orderStatuses', 'PUT /settings/order-counter'],
    }),
    feat('settings.printing', 'Configurações de impressão', { screens: ['/settings?tab=printing', '/settings?tab=ticket'] }, {
      view: [ALL], configure: [MGMT, 'PUT /settings/printing', 'PUT /settings/ticket'],
    }),
    feat('settings.payments', 'Configurações de pagamento e financeiro', { screens: ['/settings?tab=financial'] }, {
      view: [ALL], configure: [MGMT, 'PUT /settings/financial'],
    }),
    feat('fiscal.settings', 'Configurações fiscais', { screens: ['/settings?tab=fiscal'], description: 'Emitente, certificado digital, séries e ambiente fiscal.' }, {
      view: [CASHIERS],
      query: [CASHIERS, 'GET /fiscal/settings', 'GET /fiscal/settings/units/:unitId'],
      configure: [MGMT, 'PUT /fiscal/settings', 'POST /fiscal/settings/certificate', 'DELETE /fiscal/settings/certificate', 'POST /fiscal/settings/certificate/test', 'POST /fiscal/settings/test-connection',
        'PUT /fiscal/settings/units/:unitId', 'POST /fiscal/settings/units/:unitId/certificate', 'DELETE /fiscal/settings/units/:unitId/certificate'],
    }),
    feat('settings.intelligence', 'Configurações de inteligência, lucro e fidelidade', {}, {
      configure: [MGMT, 'PUT /settings/ai', 'PUT /settings/intelligence', 'PUT /settings/profit', 'PUT /settings/loyalty', 'PUT /settings/automations'],
    }),
    feat('settings.security', 'Senha de liberação do administrador', { description: 'Senha usada para liberar descontos e cancelamentos.' }, {
      configure: { legacy: ADMIN_ONLY, routes: ['POST /settings/admin-password'], label: 'Definir a senha de liberação' },
    }),
    feat('settings.other', 'Outras configurações (novas, ainda não classificadas)', { description: 'Seções de configuração criadas depois desta configuração nascem bloqueadas.' }, {
      configure: [NOBODY, 'PUT /settings/:section'],
    }),
  ]),
  menu('admin.integrations', 'Integrações', [
    feat('integrations.api', 'Marketplaces e API', { screens: ['/integrations'] }, {
      view: [MGMT], query: [MGMT, 'GET /integrations', 'GET /integrations/providers', 'GET /integrations/marketplace/providers', 'GET /integrations/marketplace/ifood/runs', 'GET /integrations/marketplace/keeta/runs', 'GET /integrations/marketplace/rappi/runs', 'GET /webhooks', 'GET /webhooks/events', 'GET /webhooks/:id/deliveries', 'GET /api-credentials', 'GET /api-credentials/usage', 'GET /api-credentials/:id/logs', 'GET /rm-connect/catalog', 'GET /rm-connect/overview', 'GET /rm-connect/:provider/setup', 'GET /rm-connect/:provider/history', 'GET /rm-connect/dda/boletos', 'GET /rm-connect/dda/summary', 'GET /rm-connect/bank-connections', 'GET /rm-connect/bank-credentials', 'GET /rm-connect/bank-credentials/:institution', 'GET /rm-connect/bank-connections/selection'], register: [MGMT, 'POST /integrations', 'POST /webhooks', 'POST /webhooks/:id/test', 'POST /webhooks/:id/rotate-secret', 'POST /webhooks/deliveries/:id/replay', 'POST /api-credentials', 'POST /api-credentials/:id/rotate', 'POST /api-credentials/:id/revoke'], edit: [MGMT, 'PATCH /integrations/:id', 'PATCH /webhooks/:id', 'PATCH /api-credentials/:id'], delete: [MGMT, 'DELETE /webhooks/:id'],
      configure: { legacy: MGMT, routes: ['PUT /integrations/marketplace/:provider/credentials', 'DELETE /integrations/marketplace/:provider/credentials', 'POST /integrations/marketplace/ifood/poll', 'POST /integrations/marketplace/keeta/poll', 'POST /integrations/marketplace/rappi/poll', 'PUT /rm-connect/:provider/setup', 'POST /rm-connect/:provider/test', 'POST /rm-connect/:provider/test-suite', 'POST /rm-connect/:provider/setup/request-homologation', 'POST /rm-connect/:provider/setup/external', 'POST /rm-connect/:provider/setup/suspend', 'POST /rm-connect/dda/boletos', 'POST /rm-connect/dda/boletos/:id/identify', 'POST /rm-connect/dda/boletos/:id/link-supplier', 'POST /rm-connect/dda/boletos/:id/payable', 'POST /rm-connect/dda/boletos/:id/settle', 'POST /rm-connect/dda/boletos/:id/cancel', 'POST /rm-connect/bank-connections', 'PATCH /rm-connect/bank-connections/:id', 'DELETE /rm-connect/bank-connections/:id', 'PUT /rm-connect/bank-credentials/:institution/:service', 'DELETE /rm-connect/bank-credentials/:institution/:service', 'POST /rm-connect/bank-credentials/:institution/:service/files/:fieldKey', 'DELETE /rm-connect/bank-credentials/:institution/:service/files/:fieldKey', 'POST /rm-connect/bank-credentials/:institution/:service/test', 'PUT /rm-connect/bank-connections/selection'], label: 'Cadastrar credenciais cifradas do provedor, testar conexões, conduzir a homologação, operar o DDA e as conexões Open Finance' },
    }),
    feat('integrations.pos', 'Integração com maquininhas (POS)', { screens: ['/integrations?tab=pos'] }, {
      view: [MGMT], query: [MGMT, 'GET /integrations/pos', 'GET /integrations/pos/providers'], register: [MGMT, 'POST /integrations/pos'], edit: [MGMT, 'PATCH /integrations/pos/:id'], delete: [MGMT, 'DELETE /integrations/pos/:id'],
    }),
    feat('integrations.payments', 'Integração de pagamentos (PIX)', { screens: ['/integrations?tab=payments'], requires: ['payments.online:query'] }, { view: [MGMT] }),
  ]),
  menu('admin.audit', 'Auditoria e alertas', [
    feat('audit', 'Auditoria geral do sistema', { screens: ['/audit'] }, { view: [MGMT], query: [MGMT, 'GET /audit', 'GET /audit/fraud-signals'] }),
    feat('automations', 'Alertas e automações', {}, { query: [MGMT, 'GET /notifications/rules'], manage: { legacy: MGMT, routes: ['POST /notifications/run'], label: 'Executar as regras de alerta agora' } }),
    feat('dashboard.financial', 'Painel inicial — indicadores financeiros', { description: 'Faturamento, resultado e demais valores financeiros do painel inicial.' }, { query: { legacy: FIN, label: 'Ver os indicadores financeiros' } }),
    feat('notifications.financial', 'Avisos financeiros', { description: 'Receber avisos de contas, caixa e fiscais no sino de notificações.' }, { query: { legacy: FIN, label: 'Receber avisos financeiros' } }),
  ]),
]);
