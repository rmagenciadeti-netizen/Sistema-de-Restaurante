import { ACTION_KEYS, ACTION_LABELS, permissionKey } from '../types';
import type { ActionKey, CatalogNode, FeatureSpec, PermissionInfo, PermissionKey } from '../types';
import { operation } from './operation';
import { stock } from './stock';
import { finance, fiscal } from './finance';
import { reports } from './reports';
import { crm } from './crm';
import { intelligence } from './intelligence';
import { admin } from './admin';

export { REPORT_KINDS } from './reports';
export { AI_DOMAIN_ACCESS } from './intelligence';

// The permission catalog: modules > menus > submenus > screens/capabilities > actions. It is the single declaration the API enforces, the editor shows and the
// menus of the web app follow. A new module only has to declare itself here: it appears in the editor and starts blocked for every group but the Administrador.
export const CATALOG: CatalogNode[] = [operation, stock, finance, fiscal, reports, crm, intelligence, admin];

// Authenticated requests of any restaurant user that need no permission (their own profile and look, shell data, notifications, help).
export const UNIVERSAL_ROUTES: readonly string[] = [
  'GET /auth/me', 'POST /auth/change-password',
  'GET /appearance', 'PUT /appearance/me', 'DELETE /appearance/me',
  'GET /settings', 'GET /units', 'GET /dashboard/restaurant',
  'GET /notifications', 'POST /notifications/read-all', 'POST /notifications/:id/read',
  'POST /guide/ask', 'GET /guide/screen', 'GET /guide/topics', 'GET /guide/topics/:id',
];
// Screens every signed-in user may open (they only show the user's own data or help).
export const UNIVERSAL_SCREENS: readonly string[] = ['/dashboard', '/change-password', '/downloads', '/acesso-negado', '/settings?tab=appearance'];

export type FeatureEntry = { spec: FeatureSpec; moduleKey: string; trail: string[] };
export type PermissionEntry = PermissionInfo & { legacy: string; routes: string[]; hint?: string };

export const FEATURES = new Map<string, FeatureEntry>();
export const PERMISSIONS = new Map<PermissionKey, PermissionEntry>();
// Duplicated keys are programming mistakes; they are collected and surfaced by the catalog test instead of crashing the API at import.
export const CATALOG_DUPLICATES: string[] = [];

function index(node: CatalogNode, moduleKey: string, trail: string[]) {
  if (node.feature) {
    const feature = node.feature;
    if (FEATURES.has(feature.key)) CATALOG_DUPLICATES.push(`feature ${feature.key}`);
    FEATURES.set(feature.key, { spec: feature, moduleKey, trail });
    for (const action of ACTION_KEYS) {
      const spec = feature.actions[action];
      if (!spec) continue;
      const key = permissionKey(feature.key, action);
      if (PERMISSIONS.has(key)) CATALOG_DUPLICATES.push(`permission ${key}`);
      PERMISSIONS.set(key, { key, feature: feature.key, action, label: feature.label, actionLabel: spec.label ?? ACTION_LABELS[action], moduleKey, legacy: spec.legacy, routes: spec.routes, ...(spec.label ? { hint: spec.label } : {}) });
    }
  }
  for (const child of node.children) index(child, moduleKey, [...trail, node.key]);
}
for (const module of CATALOG) index(module, module.key, []);

export const PERMISSION_KEYS: PermissionKey[] = [...PERMISSIONS.keys()];
export const isPermissionKey = (value: string): value is PermissionKey => PERMISSIONS.has(value as PermissionKey);
export const permissionsOfFeature = (feature: string): PermissionKey[] => PERMISSION_KEYS.filter(key => PERMISSIONS.get(key)!.feature === feature);

// Screen (path with an optional query) -> the `view` permission it needs.
export const SCREEN_PERMISSIONS = new Map<string, PermissionKey>();
for (const { spec } of FEATURES.values()) {
  if (!spec.actions.view) continue;
  for (const screen of spec.screens) SCREEN_PERMISSIONS.set(screen, permissionKey(spec.key, 'view'));
}

// Permission required to open a page. `search` is the query string of the address ("?tab=fiscal"); an exact match wins over the bare path.
// null = the page is open to every signed-in user, undefined = the page is not part of the catalog (only the Administrador reaches it).
export function screenPermission(pathname: string, search = ''): PermissionKey | null | undefined {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  const params = new URLSearchParams(search);
  for (const [name, value] of params) {
    const exact = `${path}?${name}=${value}`;
    if (UNIVERSAL_SCREENS.includes(exact)) return null;
    const found = SCREEN_PERMISSIONS.get(exact);
    if (found) return found;
  }
  if (UNIVERSAL_SCREENS.includes(path)) return null;
  return SCREEN_PERMISSIONS.get(path);
}

// Flat description of the whole tree for the editor (the tree itself carries the hierarchy).
export type CatalogTreeNode = { key: string; label: string; icon?: string; feature?: { key: string; description?: string; requires: string[]; screens: string[]; actions: { action: ActionKey; key: PermissionKey; label: string; hint?: string }[] }; children: CatalogTreeNode[] };
export function catalogTree(nodes: CatalogNode[] = CATALOG): CatalogTreeNode[] {
  return nodes.map(node => ({
    key: node.key, label: node.label, ...(node.icon ? { icon: node.icon } : {}),
    ...(node.feature ? { feature: {
      key: node.feature.key, ...(node.feature.description ? { description: node.feature.description } : {}), requires: node.feature.requires, screens: node.feature.screens,
      actions: ACTION_KEYS.filter(action => node.feature!.actions[action]).map(action => ({ action, key: permissionKey(node.feature!.key, action), label: ACTION_LABELS[action], ...(node.feature!.actions[action]!.label ? { hint: node.feature!.actions[action]!.label } : {}) })),
    } } : {}),
    children: catalogTree(node.children),
  }));
}
