// Vocabulary of the access engine (see catalog/ for the declarations and the README section "Controle de acesso" for the rules).

// Every action a permission can express. A feature only declares the ones that apply to it.
//   view  = the screen/menu entry is available; query = the data of the feature can be read through the API.
export const ACTIONS = [
  ['view', 'Visualizar'], ['query', 'Consultar'], ['create', 'Criar'], ['register', 'Cadastrar'], ['edit', 'Editar'], ['delete', 'Excluir'], ['print', 'Imprimir'],
  ['export', 'Exportar'], ['approve', 'Aprovar'], ['cancel', 'Cancelar'], ['finalize', 'Finalizar'], ['reopen', 'Reabrir'], ['manage', 'Gerenciar'], ['configure', 'Configurar'],
] as const;
export type ActionKey = typeof ACTIONS[number][0];
export const ACTION_KEYS = ACTIONS.map(([key]) => key) as ActionKey[];
export const ACTION_LABELS: Record<ActionKey, string> = Object.fromEntries(ACTIONS) as Record<ActionKey, string>;
// Actions that only read; "somente visualização" in the editor selects exactly these.
export const READ_ACTIONS: readonly ActionKey[] = ['view', 'query'];

export type PermissionKey = `${string}:${ActionKey}`;
export const permissionKey = (feature: string, action: ActionKey): PermissionKey => `${feature}:${action}`;
export function splitPermissionKey(key: string): { feature: string; action: string } {
  const at = key.lastIndexOf(':');
  return { feature: key.slice(0, at), action: key.slice(at + 1) };
}

// Letters of the legacy roles (the matrix that existed before the configurable access engine): A=ADMIN M=MANAGER C=CASHIER W=WAITER K=KITCHEN D=DELIVERY F=FINANCE S=SUPPORT.
export const LEGACY_LETTERS = 'AMCWKDFS';
export const LEGACY_ROLE_BY_LETTER = { A: 'ADMIN', M: 'MANAGER', C: 'CASHIER', W: 'WAITER', K: 'KITCHEN', D: 'DELIVERY', F: 'FINANCE', S: 'SUPPORT' } as const;
export const ALL = 'AMCWKDFS'; export const MGMT = 'AM'; export const FIN = 'AMF'; export const CASHIERS = 'AMCF'; export const SALES = 'AMCW';
export const PROD = 'AMCWK'; export const DELIVERY = 'AMCD'; export const ADMIN_ONLY = 'A'; export const NOBODY = '';

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
// 'GET /orders', 'PATCH /orders/:id/status [body.status=CANCELLED]', 'GET /reports/x/sales [query.format=csv|xlsx]'.
export type RouteSpec = string;

export type ActionSpec = {
  // Roles that could do this before the engine existed; seeds the default permissions of the standard groups.
  legacy: string;
  routes: RouteSpec[];
  // Shown as a hint in the editor when the action has a particular meaning ("Baixar contas").
  label?: string;
};

export type FeatureSpec = {
  key: string;
  label: string;
  description?: string;
  // Web screens (path with an optional query) that need this feature's `view`.
  screens: string[];
  // Permissions the feature needs to work, offered (not forced) in the editor when the feature is ticked.
  requires: string[];
  actions: Partial<Record<ActionKey, ActionSpec>>;
};

export type CatalogNode = { key: string; label: string; icon?: string; children: CatalogNode[]; feature?: FeatureSpec };

// What the API and the editor receive: a flat description of one permission.
export type PermissionInfo = { key: PermissionKey; feature: string; action: ActionKey; label: string; actionLabel: string; moduleKey: string };

export const SYSTEM_GROUP_KEYS = ['ADMIN', 'MANAGER', 'SUPERVISOR', 'CASHIER', 'WAITER', 'KITCHEN', 'DELIVERY', 'FINANCE', 'SUPPORT'] as const;
export type SystemGroupKey = typeof SYSTEM_GROUP_KEYS[number];
