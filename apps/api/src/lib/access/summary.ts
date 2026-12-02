import type { EffectiveAccess, GroupData } from './effective';

// What the web app needs to know about the signed-in user's access: the effective permissions (omitted for the full-access group, which has all of them),
// the group to show in the profile menu, the unit rules and the version used to notice a change made by an administrator.
export function accessSummary(access: EffectiveAccess, group: GroupData | null) {
  return {
    version: access.version, fullAccess: access.fullAccess, permissions: access.fullAccess ? [] : access.list,
    group: group ? { id: group.id, name: group.name, color: group.color, icon: group.icon, systemKey: group.systemKey } : null,
    units: { scope: access.units.scope, unitIds: access.units.unitIds, crossUnitRead: access.units.crossUnitRead, consolidatedReports: access.units.consolidatedReports },
  };
}
