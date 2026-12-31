import generated from './access-screens.generated.json' with { type: 'json' };
import type { AccessSummary } from './types-access';

// Screens and permissions as the web app sees them. The map comes from the API catalog (scripts/generate-access-screens.mjs); the API enforces every rule on the
// server regardless of what the screens show, so this only decides what to offer, what to open and what to hide.
type Generated = { screens: Record<string, string>; settingsSections: Record<string, string | null>; labels: Record<string, string>; universal: string[]; broader: Record<string, string[]> };
const data = generated as Generated;

// Permission required to open a page. `search` is the query string ("?tab=fiscal"); an exact "path?name=value" match wins over the bare path.
// null = open to every signed-in user, undefined = not part of the catalog (only the Administrador group reaches it).
export function screenPermission(pathname: string, search = ''): string | null | undefined {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  let found: string | null | undefined; let matched = false;
  new URLSearchParams(search).forEach((value, name) => {
    if (matched) return;
    const exact = `${path}?${name}=${value}`;
    if (data.universal.includes(exact)) { found = null; matched = true; } else if (data.screens[exact]) { found = data.screens[exact]; matched = true; }
  });
  if (matched) return found;
  if (data.universal.includes(path)) return null;
  return data.screens[path];
}
export const screenPermissionOfHref = (href: string): string | null | undefined => { const at = href.indexOf('?'); return at === -1 ? screenPermission(href) : screenPermission(href.slice(0, at), href.slice(at)); };
export const permissionLabel = (key: string): string => data.labels[key] ?? key;
// Permission that lets a user save a tab of "Configurações da empresa" (PUT /settings/:section); null = section not classified, only the full-access group changes it.
export const settingsPermission = (section: string): string | null => data.settingsSections[section] ?? null;

const sets = new WeakMap<AccessSummary, Set<string>>();
const setOf = (access: AccessSummary) => { let value = sets.get(access); if (!value) { value = new Set(access.permissions); sets.set(access, value); } return value; };

// Does the user hold the permission? The full-access group holds everything; a narrower filtered view is also opened by the broader permission it is part of.
export function holds(access: AccessSummary | null | undefined, key: string): boolean {
  if (!access) return false;
  if (access.fullAccess) return true;
  const own = setOf(access);
  return own.has(key) || (data.broader[key] ?? []).some(broader => own.has(broader));
}
export const holdsAny = (access: AccessSummary | null | undefined, keys: string[]) => keys.some(key => holds(access, key));

// May the user open this screen (address with an optional query)? Unknown access = only the universal pages; an uncatalogued page = administrators only.
export function canOpen(access: AccessSummary | null | undefined, href: string): boolean {
  const permission = screenPermissionOfHref(href);
  if (permission === null) return true;
  if (!access) return false;
  return permission === undefined ? access.fullAccess : holds(access, permission);
}

// The unit the user works in when the group lets them move between units (operate in selected units, no unit of their own).
export const roams = (access: AccessSummary | null | undefined, homeUnitId: string | null | undefined) => Boolean(access && !homeUnitId && access.units.scope === 'SELECTED_UNITS' && access.units.unitIds.length > 0);
