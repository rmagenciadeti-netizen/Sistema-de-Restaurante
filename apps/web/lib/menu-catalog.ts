import { canOpen } from './access.ts';
import type { AccessSummary } from './types-access';

export type MenuItem = { href: string; label: string; icon: string; masterOnly?: boolean };
export type MenuGroup = { title: string; icon: string; items: MenuItem[] };

// Single source of truth for the sidebar, the "system personalization" editor and the dashboard shortcuts.
export const reportMenu: MenuItem[] = [
  { href: '/reports', label: 'Central de relatórios', icon: '📊' },
  { href: '/reports?r=sales', label: 'Vendas', icon: '🧾' },
  { href: '/reports?r=service-fee', label: 'Taxa de serviço', icon: '🧮' },
  { href: '/reports?r=couvert', label: 'Couvert artístico', icon: '🎤' },
  { href: '/reports?r=dre', label: 'DRE simplificado', icon: '📈' },
  { href: '/reports?r=cancellations', label: 'Análise de cancelamentos', icon: '🚫' },
  { href: '/reports?r=product-classification', label: 'Classificação de produtos', icon: '🏷️' },
  { href: '/reports?r=scheduled-sales', label: 'Vendas agendadas', icon: '⏰' },
  { href: '/reports?r=products-sold', label: 'Produtos vendidos', icon: '🍽️' },
  { href: '/reports?r=profit-margin', label: 'Margem de lucro dos produtos', icon: '💹' },
  { href: '/reports?r=sales-by-payment', label: 'Vendas por forma de pagamento', icon: '💳' },
  { href: '/reports?r=payables', label: 'Relatório de contas a pagar', icon: '📤' },
  { href: '/reports?r=receivables', label: 'Relatório de contas a receber', icon: '📥' },
  { href: '/reports?r=cash-closings', label: 'Conferência de fechamentos', icon: '🔍' },
  { href: '/reports?r=delivery-zones', label: 'Zonas de entrega', icon: '📍' },
  { href: '/reports?r=loyal-customers', label: 'Clientes fiéis', icon: '💛' },
  { href: '/reports?r=promoted-products', label: 'Produtos em promoção', icon: '🔖' },
  { href: '/reports?r=availability', label: 'Controle de disponibilidade', icon: '✅' },
  { href: '/reports?r=bot-conversations', label: 'Atendimentos via robô', icon: '🤖' },
];

// Áreas funcionais: cada funcionalidade vive em um único grupo, conforme sua finalidade de negócio.
export const menuGroups: MenuGroup[] = [
  { title: 'Início', icon: '🏠', items: [
    { href: '/dashboard', label: 'Visão geral', icon: '🏠' },
    { href: '/mobile', label: 'RM Mobile Gerencial', icon: '📱' },
  ] },
  { title: 'Central e Canais Digitais', icon: '🛰️', items: [
    { href: '/command-center', label: 'RM Central', icon: '🛰️' },
    { href: '/command-center?tab=alertas', label: 'Alertas e pendências', icon: '🚨' },
    { href: '/command-center?tab=autopilot', label: 'RM Autopilot', icon: '🚀' },
    { href: '/zero-falhas', label: 'RM Zero Falhas', icon: '🛡️' },
    { href: '/store', label: 'Link da loja virtual', icon: '🔗' },
    { href: '/settings?tab=store', label: 'Integração Pixel', icon: '🎯' },
  ] },
  { title: 'Operação', icon: '🍽️', items: [
    { href: '/monitor', label: 'Pedidos em tempo real', icon: '🧾' },
    { href: '/pdv', label: 'PDV', icon: '🛒' },
    { href: '/comandas', label: 'Comandas', icon: '📒' },
    { href: '/tables', label: 'Mesas e QR Code', icon: '▦' },
    { href: '/reservations', label: 'Reservas', icon: '📅' },
    { href: '/kds', label: 'RM Cozinha (Produção)', icon: '👨‍🍳' },
    { href: '/quality', label: 'Qualidade inteligente', icon: '✅' },
    { href: '/orders', label: 'Lançamento manual de pedido', icon: '✍️' },
    { href: '/scheduled', label: 'Vendas agendadas', icon: '⏰' },
    { href: '/releases', label: 'Liberações por senha', icon: '🛡️' },
    { href: '/history', label: 'Histórico de vendas/pedidos', icon: '🕓' },
    { href: '/history?channel=TABLE', label: 'Histórico de comandas', icon: '🪑' },
  ] },
  { title: 'Produtos e Suprimentos', icon: '📦', items: [
    { href: '/products', label: 'Produtos', icon: '🍔' },
    { href: '/categories', label: 'Categorias', icon: '📋' },
    { href: '/catalog', label: 'Adicionais e combos', icon: '🧀' },
    { href: '/inventory', label: 'Estoque e fichas', icon: '📦' },
    { href: '/purchasing', label: 'RM Compras e fornecedores', icon: '🛒' },
    { href: '/production', label: 'Setores de produção', icon: '🖨️' },
    { href: '/bulk-adjust', label: 'Ajuste em massa', icon: '🔄' },
    { href: '/category-hours', label: 'Exibição das categorias', icon: '🕘' },
    { href: '/promotions', label: 'Promoções', icon: '🔖' },
    { href: '/scale-file', label: 'Arquivo para balança', icon: '⚖️' },
    { href: '/reports?r=promoted-products', label: 'Produtos em promoção', icon: '🔖' },
    { href: '/reports?r=availability', label: 'Controle de disponibilidade', icon: '✅' },
  ] },
  { title: 'RM Delivery', icon: '🛵', items: [
    { href: '/delivery', label: 'RM Delivery', icon: '🛵' },
    { href: '/reports?r=delivery-zones', label: 'Zonas de entrega', icon: '📍' },
    { href: '/settings?tab=fulfillment', label: 'Configurações e taxas de entrega · zonas não mapeadas', icon: '🗺️' },
    { href: '/carriers', label: 'Transportadoras', icon: '🚚' },
    { href: '/couriers', label: 'Entregadores', icon: '🏍️' },
  ] },
  { title: 'Gestão Financeira', icon: '💰', items: [
    { href: '/financial', label: 'RM Financeiro', icon: '💰' },
    { href: '/financial?type=EXPENSE', label: 'Contas a pagar', icon: '📤' },
    { href: '/financial?type=INCOME', label: 'Contas a receber', icon: '📥' },
    { href: '/financial-categories?type=EXPENSE', label: 'Categorias (Contas a pagar)', icon: '🗂️' },
    { href: '/financial-categories?type=INCOME', label: 'Categorias (Contas a receber)', icon: '🗂️' },
    { href: '/cash', label: 'Caixa e pagamentos', icon: '💳' },
    { href: '/banking', label: 'RM Bancário', icon: '🏦' },
    { href: '/bank-reconciliation', label: 'Conciliação bancária', icon: '🏦' },
    { href: '/payment-methods', label: 'Formas de pagamento', icon: '💶' },
    { href: '/received-invoices', label: 'NFC-es de recebimento', icon: '🧾' },
    { href: '/reports?r=payables', label: 'Relatório de contas a pagar', icon: '📤' },
    { href: '/reports?r=receivables', label: 'Relatório de contas a receber', icon: '📥' },
    { href: '/reports?r=cash-closings', label: 'Conferência de fechamentos', icon: '🔍' },
    { href: '/reports?r=dre', label: 'DRE simplificado', icon: '📈' },
  ] },
  { title: 'Fiscal e Tributos', icon: '📄', items: [
    { href: '/fiscal', label: 'Documentos fiscais', icon: '📄' },
    { href: '/settings?tab=fiscal', label: 'Configurações fiscais', icon: '🛠️' },
    { href: '/tax-rules', label: 'Correlação de tributos', icon: '％' },
    { href: '/tax-rules?tab=icms', label: 'Alíquotas e redução de ICMS', icon: '➗' },
    { href: '/tax-rules?tab=pis', label: 'Percentual PIS/COFINS', icon: '🧮' },
    { href: '/fiscal-xmls', label: 'XMLs', icon: '🧩' },
    { href: '/contingency', label: 'Contingências', icon: '🚨' },
    { href: '/reconciliation', label: 'Conciliação tributária', icon: '⚖️' },
    { href: '/received-invoices?tab=entry', label: 'Entrada de NF-e', icon: '📝' },
    { href: '/natures', label: 'Naturezas de operação', icon: '📑' },
    { href: '/cst-map', label: 'Correlação CST ICMS x Entrada', icon: '🔁' },
  ] },
  { title: 'Relacionamento e Clientes', icon: '👑', items: [
    { href: '/customers', label: 'Cadastro de clientes', icon: '⭐' },
    { href: '/crm', label: 'RM Experiência', icon: '👑' },
    { href: '/coupons', label: 'Cupons de desconto', icon: '🏷️' },
    { href: '/whatsapp', label: 'RM Vendedor IA (WhatsApp)', icon: '💬' },
    { href: '/reports?r=loyal-customers', label: 'Clientes fiéis', icon: '💛' },
    { href: '/reports?r=bot-conversations', label: 'Atendimentos via robô', icon: '🤖' },
  ] },
  { title: 'RM Comunicação', icon: '📣', items: [
    { href: '/command-center?tab=comunicacao', label: 'Monitor de envios 360°', icon: '📡' },
    { href: '/marketing', label: 'RM Marketing', icon: '📣' },
    { href: '/birthdays', label: 'Aniversariantes', icon: '🎂' },
    { href: '/wa-reports', label: 'Relatórios WhatsApp', icon: '📤' },
  ] },
  { title: 'RM INTELLIGENCE', icon: '🧠', items: [
    { href: '/intelligence', label: 'RM Inteligência', icon: '🧠' },
    { href: '/intelligence?tab=assistant', label: 'RM Assistente', icon: '💬' },
    { href: '/ai', label: 'Central de Inteligência Empresarial', icon: '🧭' },
    { href: '/ai/finance', label: 'Análise Inteligente de Gestão Financeira', icon: '💰' },
    { href: '/ai/stock', label: 'Análise Inteligente de Estoque', icon: '📦' },
    { href: '/ai/profit', label: 'Controle de Lucro e Rentabilidade', icon: '💹' },
    { href: '/ai/sales', label: 'Inteligência de Vendas', icon: '📈' },
    { href: '/ai/purchasing', label: 'Inteligência de Compras e Reposição', icon: '🛒' },
    { href: '/ai/customers', label: 'Inteligência de Clientes', icon: '👥' },
    { href: '/ai/delivery', label: 'Inteligência de Delivery', icon: '🛵' },
    { href: '/ai/production', label: 'Inteligência de Produção', icon: '👨‍🍳' },
    { href: '/ai/waste', label: 'Inteligência de Desperdícios', icon: '🗑️' },
    { href: '/ai/management', label: 'Inteligência Gerencial', icon: '📋' },
    { href: '/intelligence?tab=sales', label: 'Painel clássico · Vendas', icon: '📊' },
    { href: '/intelligence?tab=stock', label: 'Painel clássico · Estoque', icon: '🗃️' },
    { href: '/intelligence?tab=business', label: 'Diagnóstico de negócios (IA)', icon: '✨' },
    { href: '/profit', label: 'RM Controle de Lucro', icon: '💹' },
    { href: '/pricing', label: 'Formação de preço e rentabilidade', icon: '🏷️' },
  ] },
  { title: 'Gestão e Resultados', icon: '📊', items: [
    { href: '/employees', label: 'RM Pessoas', icon: '👥' },
    { href: '/shifts', label: 'Escalas', icon: '🕒' },
    { href: '/commissions', label: 'Comissões', icon: '💸' },
    { href: '/bi', label: 'RM BI', icon: '📊' },
    { href: '/units', label: 'RM Multiunidades', icon: '🏢' },
    { href: '/network', label: 'Rede de unidades', icon: '🌐' },
    { href: '/cover-events', label: 'Eventos de couvert artístico', icon: '🎤' },
    { href: '/reports', label: 'Central de relatórios', icon: '📊' },
    { href: '/reports?r=sales', label: 'Vendas', icon: '🧾' },
    { href: '/reports?r=service-fee', label: 'Taxa de serviço', icon: '🧮' },
    { href: '/reports?r=couvert', label: 'Couvert artístico', icon: '🎤' },
    { href: '/reports?r=cancellations', label: 'Análise de cancelamentos', icon: '🚫' },
    { href: '/reports?r=product-classification', label: 'Classificação de produtos', icon: '🏷️' },
    { href: '/reports?r=scheduled-sales', label: 'Vendas agendadas', icon: '⏰' },
    { href: '/reports?r=products-sold', label: 'Produtos vendidos', icon: '🍽️' },
    { href: '/reports?r=profit-margin', label: 'Margem de lucro dos produtos', icon: '💹' },
    { href: '/reports?r=sales-by-payment', label: 'Vendas por forma de pagamento', icon: '💳' },
  ] },
  { title: 'Conectividade', icon: '🔌', items: [
    { href: '/integrations', label: 'RM Integrações', icon: '🔌' },
    { href: '/integrations?tab=payments', label: 'Integração PIX', icon: '💠' },
    { href: '/integrations?tab=pos', label: 'Integração POS', icon: '📟' },
  ] },
  { title: 'Administração', icon: '⚙️', items: [
    { href: '/settings', label: 'Empresa', icon: '⚙️' },
    { href: '/settings?tab=appearance', label: 'Aparência e personalização', icon: '🎨' },
    { href: '/users', label: 'Usuários e permissões', icon: '🔐' },
    { href: '/audit', label: 'Auditoria', icon: '🛡️' },
    { href: '/schedule-settings', label: 'Agendamento de pedidos', icon: '⏰' },
    { href: '/order-statuses', label: 'Status dos pedidos', icon: '📝' },
    { href: '/downloads', label: 'Downloads', icon: '⬇️' },
    { href: '/support', label: 'Suporte e chamados', icon: '🎧' },
  ] },
  { title: 'Integração e Migração', icon: '🔄', items: [
    { href: '/migrations', label: 'Migração de dados (RM Smart Migration)', icon: '🧭', masterOnly: true },
    { href: '/platform-services', label: 'Inteligência do RM e WhatsApp', icon: '🔌', masterOnly: true },
  ] },
  { title: 'RM AI Core', icon: '🤖', items: [
    { href: '/ai-core', label: 'Central de Inteligência Artificial (RM AI Core)', icon: '🤖', masterOnly: true },
  ] },
  { title: 'Gestão de contratos', icon: '📜', items: [
    { href: '/contracts', label: 'Todos os contratos', icon: '📜', masterOnly: true },
    { href: '/contracts?tab=DRAFT', label: 'Em elaboração', icon: '📝', masterOnly: true },
    { href: '/contracts?tab=AWAITING_SIGNATURE', label: 'Aguardando assinatura', icon: '⏳', masterOnly: true },
    { href: '/contracts?tab=SIGNED', label: 'Assinados', icon: '✅', masterOnly: true },
    { href: '/contracts?tab=REFUSED', label: 'Recusados', icon: '🚫', masterOnly: true },
    { href: '/contracts?tab=EXPIRED', label: 'Expirados', icon: '⌛', masterOnly: true },
    { href: '/contracts?tab=CANCELLED', label: 'Cancelados', icon: '❌', masterOnly: true },
    { href: '/contracts?tab=ADDENDA', label: 'Aditivos contratuais', icon: '➕', masterOnly: true },
    { href: '/contracts?tab=history', label: 'Histórico de alterações', icon: '🕘', masterOnly: true },
    { href: '/contracts?tab=template', label: 'Modelo do contrato', icon: '🖋️', masterOnly: true },
    { href: '/signatures', label: 'Painel de assinaturas', icon: '✍️', masterOnly: true },
  ] },
  { title: 'Gestão comercial', icon: '💼', items: [
    { href: '/commercial', label: 'Visão geral comercial', icon: '📊', masterOnly: true },
    { href: '/plans', label: 'Planos e montador', icon: '💎', masterOnly: true },
    { href: '/commercial?tab=modules', label: 'Módulos', icon: '🧩', masterOnly: true },
    { href: '/commercial?tab=campaigns', label: 'Promoções', icon: '🔖', masterOnly: true },
    { href: '/commercial?tab=coupons', label: 'Cupons', icon: '🏷️', masterOnly: true },
    { href: '/licenses', label: 'Clientes e assinaturas', icon: '🔑', masterOnly: true },
    { href: '/modules', label: 'Módulos por empresa', icon: '🧩', masterOnly: true },
    { href: '/homologations', label: 'Homologação de módulos', icon: '🔬', masterOnly: true },
    { href: '/commercial?tab=billing', label: 'Cobranças e financeiro', icon: '🧾', masterOnly: true },
    { href: '/commercial?tab=reports', label: 'Relatórios comerciais', icon: '📑', masterOnly: true },
    { href: '/commercial?tab=history', label: 'Auditoria comercial', icon: '🛡️', masterOnly: true },
  ] },
  { title: 'Gestão Comercial e do Site', icon: '💼', items: [
    { href: '/commercial-site?tab=overview', label: 'Visão geral comercial', icon: '📈', masterOnly: true },
    { href: '/commercial-site?tab=site', label: 'Gestão do site', icon: '🌐', masterOnly: true },
    { href: '/commercial-site?tab=plans', label: 'Planos e publicação', icon: '💎', masterOnly: true },
    { href: '/commercial-site?tab=modules', label: 'Catálogo de módulos', icon: '🧩', masterOnly: true },
    { href: '/commercial-site?tab=customers', label: 'Clientes e contratos', icon: '👥', masterOnly: true },
    { href: '/commercial-site?tab=proposals', label: 'Propostas', icon: '📝', masterOnly: true },
    { href: '/commercial-site?tab=contracts', label: 'Contratos', icon: '📑', masterOnly: true },
    { href: '/commercial-site?tab=payments', label: 'Pagamentos', icon: '💳', masterOnly: true },
    { href: '/commercial-site?tab=gateways', label: 'Gateways e cobrança', icon: '🏦', masterOnly: true },
    { href: '/commercial-site?tab=marketing', label: 'Marketing', icon: '📣', masterOnly: true },
    { href: '/commercial-site?tab=leads', label: 'Leads e CRM', icon: '🎯', masterOnly: true },
    { href: '/commercial-site?tab=coupons', label: 'Cupons', icon: '🏷️', masterOnly: true },
    { href: '/commercial-site?tab=media', label: 'Biblioteca de mídia', icon: '🖼️', masterOnly: true },
    { href: '/commercial-site?tab=content', label: 'Conteúdo do site', icon: '✍️', masterOnly: true },
    { href: '/commercial-site?tab=settings', label: 'Configurações do site', icon: '⚙️', masterOnly: true },
    { href: '/commercial-site?tab=reports', label: 'Relatórios comerciais', icon: '📊', masterOnly: true },
  ] },
  { title: 'Administração da plataforma', icon: '🏢', items: [
    { href: '/companies', label: 'Empresas', icon: '🏢', masterOnly: true },
    { href: '/provisioning', label: 'Provisionamento', icon: '⚙️', masterOnly: true },
  ] },
];

export const topTabs: MenuItem[] = [
  { href: '/monitor', label: 'Pedidos', icon: '🧾' }, { href: '/comandas', label: 'Comandas', icon: '🍽️' }, { href: '/pdv', label: 'PDV', icon: '🖥️' },
];

export const menuCatalog: { href: string; label: string; group: string }[] = menuGroups.flatMap(group => group.items.filter(item => !item.masterOnly).map(item => ({ href: item.href, label: item.label, group: group.title })));

// Items that can never be hidden by the personalization editor, otherwise a tenant could lock itself out of the settings.
export const alwaysVisibleHrefs = ['/dashboard', '/settings'];

export const flows: { title: string; hrefs: string[] }[] = [
  { title: 'Fluxo de vendas', hrefs: ['/tables', '/pdv', '/monitor', '/kds', '/production', '/delivery', '/cash'] },
  { title: 'Cardápio e estoque', hrefs: ['/products', '/categories', '/promotions', '/scale-file', '/catalog', '/inventory', '/purchasing'] },
  { title: 'Equipe', hrefs: ['/employees', '/users', '/shifts', '/commissions'] },
  { title: 'Resultado financeiro', hrefs: ['/cash', '/financial', '/bank-reconciliation', '/reports', '/fiscal', '/reconciliation'] },
  { title: 'Relacionamento', hrefs: ['/customers', '/coupons', '/reservations', '/whatsapp', '/marketing', '/birthdays', '/wa-reports'] },
  { title: 'Plataforma', hrefs: ['/units', '/network', '/integrations', '/audit'] },
];

export const pathOf = (href: string) => href.split('?')[0];
export const moduleLabel = (href: string) => menuGroups.flatMap(group => group.items).find(item => pathOf(item.href) === href)?.label ?? topTabs.find(tab => tab.href === href)?.label ?? href;
export const moduleIcon = (href: string) => menuGroups.flatMap(group => group.items).find(item => pathOf(item.href) === href)?.icon ?? topTabs.find(tab => tab.href === href)?.icon ?? '•';

// Licensed module required by each screen (same keys enforced by the API). Screens not listed are core.
const moduleByPath: Record<string, string> = {
  '/orders': 'pos', '/pdv': 'pos', '/monitor': 'pos', '/comandas': 'pos', '/history': 'pos', '/scheduled': 'pos', '/releases': 'pos', '/scale-file': 'pos',
  '/tables': 'tables', '/reservations': 'tables', '/cover-events': 'tables', '/delivery': 'delivery', '/couriers': 'delivery',
  '/inventory': 'inventory', '/purchasing': 'inventory', '/carriers': 'inventory', '/financial': 'financial', '/cash': 'financial', '/payment-methods': 'financial', '/financial-categories': 'financial',
  '/employees': 'employees', '/shifts': 'employees', '/commissions': 'employees', '/kds': 'kds', '/production': 'kds', '/quality': 'kds', '/whatsapp': 'whatsapp', '/coupons': 'marketing', '/promotions': 'marketing', '/crm': 'marketing',
  '/fiscal': 'fiscal', '/tax-rules': 'fiscal', '/fiscal-xmls': 'fiscal', '/contingency': 'fiscal', '/reconciliation': 'fiscal', '/bank-reconciliation': 'financial', '/received-invoices': 'fiscal', '/natures': 'fiscal', '/cst-map': 'fiscal',
  '/reports': 'reports', '/bi': 'reports', '/integrations': 'integrations', '/intelligence': 'intelligence', '/profit': 'profit', '/pricing': 'profit', '/network': 'network',
  '/command-center': 'command-center', '/zero-falhas': 'command-center',
  '/marketing': 'wa-marketing', '/birthdays': 'wa-birthdays', '/wa-reports': 'wa-reports',
};
// Pages that belong to a module (used by the admin panel to show what each checkbox unlocks).
export const pathsOfModule = (key: string): string[] => Object.entries(moduleByPath).filter(([, module]) => module === key).map(([path]) => path).sort();
export const moduleOfHref = (href: string): string | undefined => moduleByPath[pathOf(href)];
export const hrefAllowed = (href: string, enabledModules: string[] | null | undefined) => {
  const required = moduleOfHref(href);
  // null = company without a licence row (unrestricted, like every other module); the API still enforces the
  // command-center grant on every request, and the boot provisioning seeds that grant once for active companies.
  return !required || !enabledModules || enabledModules.includes(required);
};

// RM Intelligence pages: '/ai' is the central, '/ai/<domain>' a specialist. The server decides which ones the profile may open (license AND permission).
export const aiDomainOfHref = (href: string): string | null => { const match = pathOf(href).match(/^\/ai(?:\/([a-z]+))?$/); return match ? match[1] ?? 'central' : null; };
export type VisibilityContext = { enabledModules: string[] | null | undefined; access: AccessSummary | null | undefined; aiDomains: string[] | null | undefined };
// License (contracted module) and user permission are separate checks: an entry is offered only when the group allows the screen (never a link that ends in a predictable 403)
// and the company has the module. While the license/permissions are still loading, only the screens open to everyone are shown, so menus do not flash and then disappear.
export function hrefVisible(href: string, context: VisibilityContext): boolean {
  if (!canOpen(context.access, href)) return false;
  const ai = aiDomainOfHref(href);
  if (ai !== null) return Boolean(context.aiDomains) && (ai === 'central' ? context.aiDomains!.length > 0 : context.aiDomains!.includes(ai));
  if (moduleOfHref(href) && context.enabledModules === undefined) return false;
  return hrefAllowed(href, context.enabledModules);
}
