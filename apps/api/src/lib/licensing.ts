import { LicenseStatus, type Prisma, type PrismaClient } from '@prisma/client';

// Modules sold individually. Anything not listed in ROUTE_MODULES (auth, units, users, dashboard, audit, catalog, products, customers) is core.
export const MODULE_CATALOG = [
  { key: 'pos', name: 'PDV e Pedidos' },
  { key: 'tables', name: 'Gestão de Mesas e Reservas' },
  { key: 'delivery', name: 'Delivery' },
  { key: 'inventory', name: 'Estoque e Compras' },
  { key: 'financial', name: 'Financeiro e Caixas' },
  { key: 'employees', name: 'Funcionários, Escalas e Comissões' },
  { key: 'kds', name: 'KDS e Setores de Produção' },
  { key: 'printing', name: 'Impressão' },
  { key: 'whatsapp', name: 'WhatsApp' },
  { key: 'marketing', name: 'Cupons e Promoções' },
  { key: 'fiscal', name: 'Documentos Fiscais' },
  { key: 'reports', name: 'Relatórios Avançados' },
  { key: 'integrations', name: 'Integrações e Pagamentos' },
  { key: 'intelligence', name: 'RM Inteligência' },
  { key: 'profit', name: 'RM Controle de Lucro' },
  { key: 'network', name: 'Gestão Multiunidades e Rede' },
  { key: 'command-center', name: 'RM Central de Comando' },
  // RM Comunicação 360°: branches of the WhatsApp module. The parent release opens the branch; each one can be
  // suspended alone (blocked row) without touching the siblings.
  { key: 'wa-seller', name: 'RM Vendedor IA', dependsOn: ['whatsapp'], standalone: false },
  { key: 'wa-order-notices', name: 'RM Notificações de Pedidos', dependsOn: ['whatsapp'], standalone: false },
  { key: 'wa-marketing', name: 'RM Marketing Inteligente', dependsOn: ['whatsapp'], standalone: false },
  { key: 'wa-birthdays', name: 'RM Aniversariantes Automáticos', dependsOn: ['whatsapp'], standalone: false },
  { key: 'wa-campaigns', name: 'RM Campanhas Promocionais', dependsOn: ['whatsapp'], standalone: false },
  { key: 'wa-reports', name: 'RM Relatórios WhatsApp', dependsOn: ['whatsapp'], standalone: false },
] as const;

export type ModuleKey = typeof MODULE_CATALOG[number]['key'];
export const MODULE_KEYS = MODULE_CATALOG.map(item => item.key) as [ModuleKey, ...ModuleKey[]];

// Code-side mirror of the catalog dependencies (SaaSModule.dependsOn) for the per-request license gate: the
// inheritance runs on every request, so it cannot cost a catalog query. Kept in step with MODULE_CATALOG.
export const SUBMODULE_PARENTS: Partial<Record<ModuleKey, ModuleKey>> = {
  'wa-seller': 'whatsapp',
  'wa-order-notices': 'whatsapp',
  'wa-marketing': 'whatsapp',
  'wa-birthdays': 'whatsapp',
  'wa-campaigns': 'whatsapp',
  'wa-reports': 'whatsapp',
};

const ROUTE_MODULES: Record<string, ModuleKey> = {
  orders: 'pos', tables: 'tables', reservations: 'tables', delivery: 'delivery', inventory: 'inventory', purchasing: 'inventory',
  financial: 'financial', 'bank-reconciliation': 'financial', cash: 'financial', employees: 'employees', shifts: 'employees', commissions: 'employees', production: 'kds', printing: 'printing',
  whatsapp: 'whatsapp', coupons: 'marketing', fiscal: 'fiscal', reports: 'reports', integrations: 'integrations', payments: 'integrations',
  releases: 'pos', scale: 'pos', couriers: 'delivery', carriers: 'inventory', 'payment-methods': 'financial', 'financial-categories': 'financial',
  promotions: 'marketing', 'cover-events': 'tables', 'table-requests': 'tables', 'tax-rules': 'fiscal', 'fiscal-registry': 'fiscal',
  intelligence: 'intelligence', profit: 'profit', pricing: 'profit', tef: 'integrations', network: 'network', 'command-center': 'command-center',
  'wa-marketing': 'wa-marketing', 'wa-reports': 'wa-reports',
};

// API route prefixes that belong to a module (what the license gate protects); shown in the admin panel so the link is never typed by hand.
export const routesOfModule = (key: string) => Object.entries(ROUTE_MODULES).filter(([, module]) => module === key).map(([route]) => `/${route}`).sort();

export function moduleForPath(originalUrl: string): ModuleKey | null {
  const segment = originalUrl.split('?')[0].match(/^\/api\/v1\/([^/]+)/)?.[1];
  return segment ? ROUTE_MODULES[segment] ?? null : null;
}

export type LicenseSnapshot = { status: LicenseStatus; validUntil: Date | null; graceDays?: number } | null;
export type ModuleGrant = { moduleKey: string; blocked?: boolean; startsAt?: Date | null; endsAt?: Date | null };

// Single entitlement rule: a granted module is usable inside its dates, when not blocked for the tenant and not blocked globally in the catalog.
// Submodules (RM Comunicação 360°) inherit from their parent: the parent grant opens the branch, a blocked child row suspends only that branch,
// and a child grant without the parent is worthless. Tenants granted before the submodules existed keep them (no child row = inherits).
export function effectiveModules(grants: ModuleGrant[], globallyBlocked: ReadonlySet<string> | string[] = [], now = new Date()): string[] {
  const blocked = new Set(globallyBlocked);
  const valid = new Set(
    grants
      .filter(grant => !grant.blocked && !blocked.has(grant.moduleKey) && (!grant.startsAt || grant.startsAt <= now) && (!grant.endsAt || grant.endsAt >= now))
      .map(grant => grant.moduleKey),
  );
  const suspended = new Set(grants.filter(grant => grant.blocked).map(grant => grant.moduleKey));
  for (const [child, parent] of Object.entries(SUBMODULE_PARENTS)) {
    if (!valid.has(parent) || blocked.has(child) || suspended.has(child)) { valid.delete(child); continue; }
    valid.add(child);
  }
  return [...valid];
}

let blockedCache: { keys: Set<string>; at: number } | null = null;
export function invalidateBlockedModules() { blockedCache = null; }
// Short-lived cache so the per-request license check does not add a catalog query to every call.
export async function globallyBlockedModules(load: () => Promise<string[]>, now = Date.now()): Promise<Set<string>> {
  if (blockedCache && now - blockedCache.at < 15_000) return blockedCache.keys;
  blockedCache = { keys: new Set(await load()), at: now };
  return blockedCache.keys;
}

// Tenants without a license row predate licensing and keep unrestricted access; data is never removed, only access is gated.
export function licenseDenial(license: LicenseSnapshot, enabledModules: string[], originalUrl: string, now = new Date()): string | null {
  const required = moduleForPath(originalUrl);
  // RM Central de Comando: an explicit module grant is required even for tenants without a license row — the legacy
  // "no license = unrestricted" rule never applies to this module. Suspended/expired licenses keep the general rule below.
  if (required === 'command-center' && !enabledModules.includes('command-center')) return 'Módulo não contratado: RM Central de Comando. Solicite a contratação ao suporte.';
  if (!license) return null;
  // A restaurant must always be able to reach support, even with a suspended or expired license.
  if (/^\/api\/v1\/support(?:[/?]|$)/.test(originalUrl)) return null;
  if (license.status !== LicenseStatus.ACTIVE) return 'License is not active';
  const graceMs = (license.graceDays ?? 0) * 86_400_000;
  if (license.validUntil && license.validUntil.getTime() + graceMs < now.getTime()) return 'License expired';
  if (required && !enabledModules.includes(required)) return `Module not included in the license: ${required}`;
  return null;
}

// Submodule guard for routes that live inside an existing prefix (the WhatsApp routes are one router): denies when
// the RM Comunicação 360° branch is not effective for the tenant. MASTER_ADMIN passes (sees everything).
export function moduleDenied(required: ModuleKey, auth: { modules?: string[]; role?: string } | undefined): string | null {
  if (!auth || auth.role === 'MASTER_ADMIN') return null;
  if (!auth.modules) return null; // no license row: unrestricted, the same rule as licenseDenial
  if (!auth.modules.includes(required)) return `Módulo não contratado: ${MODULE_CATALOG.find(item => item.key === required)?.name ?? required}. Solicite a contratação ao suporte.`;
  return null;
}

// Same as moduleDenied for endpoints shared by more than one branch (campaign endpoints serve the marketing area
// and the campaigns module): one of the keys is enough.
export function moduleDeniedAny(required: ModuleKey[], auth: { modules?: string[]; role?: string } | undefined): string | null {
  if (!auth || auth.role === 'MASTER_ADMIN') return null;
  if (!auth.modules || required.some(key => auth.modules!.includes(key))) return null;
  const names = required.map(key => MODULE_CATALOG.find(item => item.key === key)?.name ?? key).join(' ou ');
  return `Módulo não contratado: ${names}. Solicite a contratação ao suporte.`;
}

// Gate for work that runs outside a request (order notices, WhatsApp seller replies, outbox): tenants without a
// license row stay unrestricted and a submodule follows the same effectiveModules rule as the in-request guard
// (inherits from the parent, suspended when its own row is blocked or the catalog blocks it).
export async function tenantAllowsModule(db: PrismaClient | Prisma.TransactionClient, tenantId: string, required: ModuleKey, now = new Date()): Promise<boolean> {
  const tenant = await db.tenant.findUnique({
    where: { id: tenantId },
    select: { license: { select: { status: true } }, modules: { select: { moduleKey: true, blocked: true, startsAt: true, endsAt: true } } },
  });
  if (!tenant || !tenant.license) return true;
  const blocked = await globallyBlockedModules(async () => (await db.saaSModule.findMany({ where: { blocked: true }, select: { key: true } })).map(item => item.key), now.getTime());
  return effectiveModules(tenant.modules, blocked, now).includes(required);
}
