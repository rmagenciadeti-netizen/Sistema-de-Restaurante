import { FEATURES, screenPermission } from './catalog';
import type { EffectiveAccess } from './effective';
import { READ_ACTIONS } from './types';

// What a user may do on a screen, from the effective permissions: view = the screen's own permission; edit = any action beyond reading on the screen's feature
// or on the features it needs to work (the PDV changes things through the orders it launches). Used by the guide and the assistant to tell the truth about access.
export function screenAccess(access: EffectiveAccess, href: string): { view: boolean; edit: boolean } {
  const at = href.indexOf('?');
  const permission = screenPermission(at === -1 ? href : href.slice(0, at), at === -1 ? '' : href.slice(at));
  if (permission === null) return { view: true, edit: true };
  if (permission === undefined) return { view: access.fullAccess, edit: access.fullAccess };
  const feature = permission.slice(0, permission.lastIndexOf(':'));
  const spec = FEATURES.get(feature)!.spec;
  const writes = (key: string) => !READ_ACTIONS.includes(key.slice(key.lastIndexOf(':') + 1) as never) && access.has(key);
  return { view: access.has(permission), edit: Object.keys(spec.actions).some(action => writes(`${feature}:${action}`)) || spec.requires.some(writes) };
}
