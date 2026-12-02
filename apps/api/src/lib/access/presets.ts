import { PERMISSIONS, PERMISSION_KEYS } from './catalog';
import { LEGACY_ROLE_BY_LETTER, SYSTEM_GROUP_KEYS } from './types';
import type { PermissionKey, SystemGroupKey } from './types';

// The nine standard groups created for every restaurant. They are starting points: after creation the administrator edits them freely
// (except the Administrador group, which always holds everything).
export type SystemGroupDefinition = { key: SystemGroupKey; name: string; description: string; color: string; icon: string; baseRole: string; fullAccess: boolean; sortOrder: number; letter: string | null };

export const SYSTEM_GROUPS: Record<SystemGroupKey, SystemGroupDefinition> = {
  ADMIN: { key: 'ADMIN', name: 'Administrador', description: 'Acesso administrativo completo ao restaurante, inclusive às funcionalidades criadas no futuro. Não pode ser reduzido.', color: '#C9A227', icon: '👑', baseRole: 'ADMIN', fullAccess: true, sortOrder: 1, letter: 'A' },
  MANAGER: { key: 'MANAGER', name: 'Gerente', description: 'Operação, funcionários autorizados, relatórios gerenciais, estoque e financeiro conforme a configuração.', color: '#2563EB', icon: '🧭', baseRole: 'MANAGER', fullAccess: false, sortOrder: 2, letter: 'M' },
  SUPERVISOR: { key: 'SUPERVISOR', name: 'Supervisor', description: 'Acesso operacional e de acompanhamento, com aprovações (descontos, liberações) e relatórios operacionais.', color: '#7C3AED', icon: '🔎', baseRole: 'SUPERVISOR', fullAccess: false, sortOrder: 3, letter: null },
  CASHIER: { key: 'CASHIER', name: 'Caixa', description: 'PDV, abertura e fechamento de caixa, pagamentos e operações autorizadas.', color: '#059669', icon: '💳', baseRole: 'CASHIER', fullAccess: false, sortOrder: 4, letter: 'C' },
  WAITER: { key: 'WAITER', name: 'Garçom', description: 'Mesas, comandas, pedidos e consulta de produtos.', color: '#D97706', icon: '🍽️', baseRole: 'WAITER', fullAccess: false, sortOrder: 5, letter: 'W' },
  KITCHEN: { key: 'KITCHEN', name: 'Cozinha', description: 'Pedidos, produção, impressão e acompanhamento de comandas.', color: '#DC2626', icon: '👨‍🍳', baseRole: 'KITCHEN', fullAccess: false, sortOrder: 6, letter: 'K' },
  DELIVERY: { key: 'DELIVERY', name: 'Entregador', description: 'Pedidos de entrega, informações necessárias para entregar e atualização de status.', color: '#0891B2', icon: '🛵', baseRole: 'DELIVERY', fullAccess: false, sortOrder: 7, letter: 'D' },
  FINANCE: { key: 'FINANCE', name: 'Financeiro', description: 'Contas, despesas, receitas, fluxo de caixa, conciliação e relatórios financeiros.', color: '#16A34A', icon: '💵', baseRole: 'FINANCE', fullAccess: false, sortOrder: 8, letter: 'F' },
  SUPPORT: { key: 'SUPPORT', name: 'Suporte', description: 'Acesso técnico limitado e configurável, sem exposição automática de informações financeiras ou dados sensíveis.', color: '#64748B', icon: '🎧', baseRole: 'SUPPORT', fullAccess: false, sortOrder: 9, letter: 'S' },
};

// Supervisor has no legacy role: it receives what the operational roles (cashier, waiter, kitchen, delivery) could do plus the extras below.
// Everything it gets must also be held by the Gerente, so a manager always outranks a supervisor.
const OPERATIONAL_LETTERS = 'CWKD';
export const SUPERVISOR_EXTRAS: readonly PermissionKey[] = [
  'pdv.discount:approve',
  'reports.cancellations:view', 'reports.cancellations:query', 'reports.cancellations:print',
  'reports.scheduled-sales:view', 'reports.scheduled-sales:query', 'reports.scheduled-sales:print',
  'reports.availability:view', 'reports.availability:query', 'reports.availability:print',
  'reports.delivery-zones:view', 'reports.delivery-zones:query', 'reports.delivery-zones:print',
];

export function defaultPermissionsFor(key: SystemGroupKey): PermissionKey[] {
  const definition = SYSTEM_GROUPS[key];
  if (definition.fullAccess) return []; // full access is a flag: it covers every permission, including future ones
  if (key === 'SUPERVISOR') return PERMISSION_KEYS.filter(permission => [...PERMISSIONS.get(permission)!.legacy].some(letter => OPERATIONAL_LETTERS.includes(letter)) || SUPERVISOR_EXTRAS.includes(permission));
  return PERMISSION_KEYS.filter(permission => PERMISSIONS.get(permission)!.legacy.includes(definition.letter!));
}

export const isSystemGroupKey = (value: string | null | undefined): value is SystemGroupKey => Boolean(value) && (SYSTEM_GROUP_KEYS as readonly string[]).includes(value as string);
// The standard group a user belongs to when no group was chosen: the one of the user's role (STAFF and MASTER_ADMIN have none).
export const systemKeyOfRole = (role: string): SystemGroupKey | null => (isSystemGroupKey(role) ? role : null);
export const roleOfLetter = (letter: string) => LEGACY_ROLE_BY_LETTER[letter as keyof typeof LEGACY_ROLE_BY_LETTER];
