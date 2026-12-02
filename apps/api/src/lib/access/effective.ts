import { PERMISSION_KEYS } from './catalog';
import type { PermissionKey, SystemGroupKey } from './types';

// Pure computation of what a user may do. Precedence, from the strongest to the weakest:
//   1. Full-access group (Administrador): everything in the catalog, including permissions added later; nothing can restrict it.
//   2. Individual explicit DENY: removes the permission even if the group grants it.
//   3. Individual GRANT: adds a permission the group does not have.
//   4. Group permissions (inherited). An inactive group contributes nothing.
//   5. Anything else is denied (deny by default).

export type UnitScope = 'ALL_UNITS' | 'OWN_UNIT' | 'SELECTED_UNITS';
export type GroupData = {
  id: string; name: string; color: string | null; icon: string | null; systemKey: SystemGroupKey | null; baseRole: string; fullAccess: boolean; active: boolean;
  unitScope: UnitScope; crossUnitRead: boolean; consolidatedReports: boolean; unitIds: readonly string[]; grants: ReadonlySet<PermissionKey>; version: number;
};
export type OverrideData = { grants: ReadonlySet<PermissionKey>; denies: ReadonlySet<PermissionKey> };
export type UnitAccess = { scope: UnitScope; unitIds: readonly string[]; crossUnitRead: boolean; consolidatedReports: boolean };

const ALL_PERMISSIONS: ReadonlySet<PermissionKey> = new Set(PERMISSION_KEYS);
const KNOWN = ALL_PERMISSIONS;

export class EffectiveAccess {
  constructor(
    readonly fullAccess: boolean, readonly permissions: ReadonlySet<PermissionKey>,
    readonly groupId: string | null, readonly groupName: string | null, readonly systemKey: SystemGroupKey | null, readonly version: number, readonly units: UnitAccess,
  ) {}
  has(key: string): boolean { return this.permissions.has(key as PermissionKey); }
  hasAny(...keys: string[]): boolean { return keys.some(key => this.has(key)); }
  hasAll(...keys: string[]): boolean { return keys.every(key => this.has(key)); }
  get list(): PermissionKey[] { return [...this.permissions].sort(); }
}

const OPEN_UNITS: UnitAccess = { scope: 'ALL_UNITS', unitIds: [], crossUnitRead: false, consolidatedReports: false };
const unitsOf = (group: GroupData | null): UnitAccess => (group ? { scope: group.unitScope, unitIds: group.unitIds, crossUnitRead: group.crossUnitRead, consolidatedReports: group.consolidatedReports } : OPEN_UNITS);

export function computeAccess(group: GroupData | null, override: OverrideData | undefined, version: number): EffectiveAccess {
  const active = Boolean(group?.active);
  if (group && active && group.fullAccess) return new EffectiveAccess(true, ALL_PERMISSIONS, group.id, group.name, group.systemKey, version, { ...unitsOf(group), scope: 'ALL_UNITS' });
  const granted = new Set<PermissionKey>();
  if (group && active) for (const key of group.grants) if (KNOWN.has(key)) granted.add(key);
  for (const key of override?.grants ?? []) if (KNOWN.has(key)) granted.add(key);
  for (const key of override?.denies ?? []) granted.delete(key);
  return new EffectiveAccess(false, granted, group?.id ?? null, group?.name ?? null, group?.systemKey ?? null, version, unitsOf(group));
}

// Where each permission of a user comes from (for the "permissões efetivas" screen). Same precedence as computeAccess.
export type PermissionSource = 'FULL_ACCESS' | 'GROUP' | 'USER_GRANT' | 'USER_DENY' | 'NONE';
export function explainPermission(key: PermissionKey, group: GroupData | null, override: OverrideData | undefined): { allowed: boolean; source: PermissionSource; inherited: boolean } {
  if (group?.active && group.fullAccess) return { allowed: true, source: 'FULL_ACCESS', inherited: true };
  const inGroup = Boolean(group?.active && group.grants.has(key));
  if (override?.denies.has(key)) return { allowed: false, source: 'USER_DENY', inherited: inGroup };
  if (override?.grants.has(key)) return { allowed: true, source: 'USER_GRANT', inherited: inGroup };
  return inGroup ? { allowed: true, source: 'GROUP', inherited: true } : { allowed: false, source: 'NONE', inherited: false };
}

// ---- Unit scope ---------------------------------------------------------------------------------------------------------------------------------------

export type UnitDecision = { ok: true; unitId: string | null; widened: boolean } | { ok: false; message: string };
const READ_METHODS = new Set(['GET', 'HEAD']);

// The unit the request works in. `ownUnitId` is the unit the user is bound to (null = company-wide); `requestedUnitId` is the unit picked in the
// unit switcher (only honored for a group that operates in selected units and a user that is not bound to one).
// Writes always stay inside the resolved unit; reads may be widened to every unit of the restaurant by the group's "consult other units" and
// "consolidated reports" options (the latter only for the consolidated features).
export function resolveUnit(units: UnitAccess, ownUnitId: string | null, requestedUnitId: string | null, method: string, consolidatedFeature: boolean): UnitDecision {
  let unitId: string | null;
  if (units.scope === 'OWN_UNIT') {
    if (!ownUnitId) return { ok: false, message: 'Este grupo só acessa a própria unidade e o usuário não tem unidade vinculada' };
    unitId = ownUnitId;
  } else if (units.scope === 'SELECTED_UNITS') {
    if (units.unitIds.length === 0) return { ok: false, message: 'Este grupo não tem unidades liberadas' };
    if (ownUnitId) {
      if (!units.unitIds.includes(ownUnitId)) return { ok: false, message: 'A unidade do usuário não está liberada para o grupo' };
      unitId = ownUnitId;
    } else if (requestedUnitId) {
      if (!units.unitIds.includes(requestedUnitId)) return { ok: false, message: 'Unidade não liberada para o grupo' };
      unitId = requestedUnitId;
    } else unitId = units.unitIds[0];
  } else unitId = ownUnitId;
  const widen = READ_METHODS.has(method.toUpperCase()) && unitId !== null && (units.crossUnitRead || (units.consolidatedReports && consolidatedFeature));
  return { ok: true, unitId: widen ? null : unitId, widened: widen };
}
