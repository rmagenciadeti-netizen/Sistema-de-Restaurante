import { prisma } from './prisma';
import { MODULE_CATALOG, MODULE_KEYS, type ModuleKey } from './licensing';

export const isFeatureLinked = (key: string) => (MODULE_KEYS as readonly string[]).includes(key);

// Validates a set of module keys against the commercial catalog: they must exist, be linked to a real feature, not be archived and have their dependencies in the same set.
export async function moduleSetProblem(keys: string[], alreadyContracted: string[] = []): Promise<string | null> {
  const unique = [...new Set(keys)];
  if (unique.length === 0) return null;
  const found = await prisma.saaSModule.findMany({ where: { key: { in: unique } }, select: { key: true, name: true, status: true, dependsOn: true } });
  for (const key of unique) {
    const module = found.find(item => item.key === key);
    if (!module) return `Módulo inexistente no catálogo: ${key}`;
    if (!isFeatureLinked(key)) return `Módulo "${module.name}" não implementado/indisponível: não possui funcionalidade vinculada`;
    if (module.status === 'ARCHIVED' && !alreadyContracted.includes(key)) return `Módulo "${module.name}" está arquivado`;
    // Modules still awaiting homologation/publication cannot be contracted by new tenants (companies that already hold it keep it).
    if (module.status === 'DRAFT' && !alreadyContracted.includes(key)) return `Módulo "${module.name}" aguarda homologação e publicação no catálogo comercial`;
    const missing = module.dependsOn.filter(dependency => !unique.includes(dependency));
    if (missing.length > 0) return `Módulo "${module.name}" depende de: ${missing.join(', ')}`;
  }
  return null;
}

// Catalog data for every module the system enforces. Typed as Record<ModuleKey, ...>: adding a key to MODULE_CATALOG without describing it here
// fails the build, so the admin panel never depends on someone typing keys by hand.
export const MODULE_DEFAULTS: Record<ModuleKey, { description: string; category: string; icon: string }> = {
  pos: { description: 'PDV, comandas, pedidos e carrinho de mesa', category: 'Operação', icon: '🖥️' },
  tables: { description: 'Mapa de mesas, QR Code e reservas', category: 'Operação', icon: '🪑' },
  delivery: { description: 'Central de delivery, zonas e entregadores', category: 'Operação', icon: '🛵' },
  kds: { description: 'Painel de produção por setor', category: 'Operação', icon: '👨‍🍳' },
  printing: { description: 'Impressoras, setores e agente de impressão', category: 'Operação', icon: '🖨️' },
  inventory: { description: 'Estoque, ficha técnica, fornecedores e compras', category: 'Gestão', icon: '📦' },
  financial: { description: 'Contas a pagar/receber, caixa e formas de pagamento', category: 'Gestão', icon: '💰' },
  employees: { description: 'Equipe, escalas e comissões', category: 'Gestão', icon: '👥' },
  reports: { description: 'Central de relatórios e exportações', category: 'Gestão', icon: '📊' },
  fiscal: { description: 'NF-e, NFC-e e regras tributárias', category: 'Fiscal', icon: '📄' },
  marketing: { description: 'Cupons, promoções e fidelização de clientes', category: 'Relacionamento', icon: '🏷️' },
  whatsapp: { description: 'Atendimento e pedidos via WhatsApp', category: 'Relacionamento', icon: '💬' },
  integrations: { description: 'PIX, POS e marketplaces', category: 'Integrações', icon: '🔌' },
  intelligence: { description: 'Assistente, previsões e alertas com os dados reais do restaurante', category: 'Inteligência', icon: '🧠' },
  profit: { description: 'Rentabilidade, CMV, ficha técnica com custos e resultado operacional', category: 'Gestão', icon: '💹' },
  network: { description: 'Comparação e consolidado entre unidades e preço por unidade', category: 'Gestão', icon: '🏢' },
  'command-center': { description: 'Centralização executiva e operacional de todos os módulos, indicadores, alertas, pendências, integrações e inteligências do RM Restaurant', category: 'Gestão e Inteligência', icon: '🛰️' },
  'wa-seller': { description: 'Vendedor com IA no WhatsApp: entende pedidos soltos ("carne", "mais um", "troca por outro"), monta o carrinho, confirma e cria o pedido', category: 'Relacionamento', icon: '🤖' },
  'wa-order-notices': { description: 'Mensagens automáticas de confirmação, preparo, pronto e saída/entrega dos pedidos no WhatsApp do cliente', category: 'Relacionamento', icon: '📦' },
  'wa-marketing': { description: 'Área de relacionamento e campanhas no WhatsApp: audiências, consentimentos e mensagens promocionais por estabelecimento', category: 'Relacionamento', icon: '📣' },
  'wa-birthdays': { description: 'Mensagem automática de aniversário para clientes no dia, com cupom opcional', category: 'Relacionamento', icon: '🎂' },
  'wa-campaigns': { description: 'Campanhas promocionais segmentadas (melhores clientes, retomada de ausentes) com dedup e opt-out', category: 'Relacionamento', icon: '🚀' },
  'wa-reports': { description: 'Relatórios do negócio por WhatsApp: destinatários com permissões, agendamentos (hora a hora, caixa, diário, financeiro) e resumo para o dono', category: 'Relacionamento', icon: '📤' },
};

// Creates the catalog rows of modules the code enforces but the database does not have yet. Never touches existing rows, so names, prices,
// promotions, status and global blocks edited in the admin panel are kept; running it twice changes nothing.
export async function ensureModuleCatalog(): Promise<number> {
  const existing = new Set((await prisma.saaSModule.findMany({ select: { key: true } })).map(row => row.key));
  const missing = MODULE_CATALOG.filter(item => !existing.has(item.key));
  if (missing.length === 0) {
    await publishCommandCenterIfDrafted();
    return 0;
  }
  const result = await prisma.saaSModule.createMany({
    data: missing.map(item => ({
      key: item.key,
      name: item.name,
      ...MODULE_DEFAULTS[item.key],
      dependsOn: 'dependsOn' in item ? [...item.dependsOn] : [],
      standalone: 'standalone' in item ? item.standalone : true,
    })),
    skipDuplicates: true,
  });
  await publishCommandCenterIfDrafted();
  return result.count;
}

// The RM Central de Comando shipped already published: a catalog row left in DRAFT (from an earlier seed) would make
// the module uncontractable right after the deploy. This only lifts the DRAFT status; prices and blocks stay as edited.
async function publishCommandCenterIfDrafted(): Promise<void> {
  await prisma.saaSModule.updateMany({ where: { key: 'command-center', status: 'DRAFT' }, data: { status: 'ACTIVE' } }).catch(() => undefined);
}

// Provisioning of the RM Central de Comando: every active company receives the module grant once (aditive and
// reversible — the MASTER_ADMIN suspends it per company on the licences screen, and the API keeps enforcing it).
// This fixes the post-deploy absence of the module: it existed in code but no company held the grant, so both the
// menu and the API hid it.
// Guard-rails required by the owner:
//  1. Companies whose licence the MASTER_ADMIN suspended/revoked/cancelled are never touched (the grant does not
//     reactivate a suspended licence — only ACTIVE/TRIAL licences and licence-less legacy tenants are eligible).
//  2. The automatic grant is recorded in the audit log and never repeats: if the MASTER_ADMIN later removes the
//     module from a company, the boot will not grant it back.
export async function ensureCommandCenterGrants(): Promise<number> {
  const tenants = await prisma.tenant.findMany({
    where: {
      status: { in: ['ACTIVE', 'TRIAL'] },
      OR: [{ license: null }, { license: { status: { in: ['ACTIVE'] } } }],
    },
    select: { id: true, modules: { select: { moduleKey: true } } },
  });
  const missing = tenants.filter(tenant => !tenant.modules.some(module => module.moduleKey === 'command-center'));
  if (missing.length === 0) return 0;
  // Idempotency: a tenant already auto-granted once (and from which the module was later withdrawn) is skipped.
  const alreadyGranted = new Set(
    (await prisma.auditLog.findMany({ where: { action: 'COMMAND_CENTER_AUTO_GRANT', tenantId: { in: missing.map(tenant => tenant.id) } }, select: { tenantId: true } })).map(row => row.tenantId),
  );
  const pending = missing.filter(tenant => !alreadyGranted.has(tenant.id));
  if (pending.length === 0) return 0;
  const now = new Date();
  await prisma.$transaction([
    prisma.tenantModule.createMany({ data: pending.map(tenant => ({ tenantId: tenant.id, moduleKey: 'command-center', source: 'PLAN', free: true })) }),
    prisma.auditLog.createMany({ data: pending.map(tenant => ({ tenantId: tenant.id, action: 'COMMAND_CENTER_AUTO_GRANT', entityType: 'TenantModule', entityId: 'command-center', metadata: { moduleKey: 'command-center', reason: 'provisioning' } })) }),
  ]);
  return pending.length;
}

let ensured: Promise<number> | null = null;
// Once per process (startup and first admin request); a failure is not cached so the next request retries.
export function ensureModuleCatalogOnce(): Promise<number> {
  ensured ??= ensureModuleCatalog().catch(error => { ensured = null; throw error; });
  return ensured;
}
