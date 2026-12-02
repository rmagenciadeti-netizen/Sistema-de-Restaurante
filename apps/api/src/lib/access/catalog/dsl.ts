import type { ActionKey, ActionSpec, CatalogNode, FeatureSpec } from '../types';

// Compact authoring format of the catalog: an action is [legacyRoleLetters, ...routes] (or an object when it needs a label).
type ActionInput = [legacy: string, ...routes: string[]] | { legacy: string; routes?: string[]; label?: string };
export type FeatureActions = Partial<Record<ActionKey, ActionInput>>;
type FeatureOptions = { screens?: string[]; requires?: string[]; description?: string; children?: CatalogNode[] };

function toSpec(input: ActionInput): ActionSpec {
  if (Array.isArray(input)) { const [legacy, ...routes] = input; return { legacy, routes }; }
  return { legacy: input.legacy, routes: input.routes ?? [], ...(input.label ? { label: input.label } : {}) };
}

// A feature: one screen or one capability, with the actions that apply to it. Its key is stable (permissions are stored as "<key>:<action>").
export function feat(key: string, label: string, options: FeatureOptions, actions: FeatureActions): CatalogNode {
  const feature: FeatureSpec = {
    key, label, ...(options.description ? { description: options.description } : {}), screens: options.screens ?? [], requires: options.requires ?? [],
    actions: Object.fromEntries(Object.entries(actions).map(([action, input]) => [action, toSpec(input as ActionInput)])) as FeatureSpec['actions'],
  };
  return { key, label, children: options.children ?? [], feature };
}
// A menu / submenu: groups features, sub-menus and sub-features. It carries no permission itself, so "select the whole menu" is an editor convenience.
// Menu keys get a prefix so they can never collide with a feature key.
export const menu = (key: string, label: string, children: CatalogNode[], icon?: string): CatalogNode => ({ key: `menu:${key}`, label, ...(icon ? { icon } : {}), children });
export const mod = (key: string, label: string, icon: string, children: CatalogNode[]): CatalogNode => ({ key, label, icon, children });
