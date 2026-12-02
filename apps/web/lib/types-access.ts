// Types of the access-control API (apps/api/src/routes/access.ts, users.ts and /auth/me). The API is the authority; the web only mirrors its answers.

export type UnitScope = 'ALL_UNITS' | 'OWN_UNIT' | 'SELECTED_UNITS';

// What /auth/me says about the signed-in user's access. `permissions` is empty for the full-access group (Administrador), which holds every permission.
export type AccessSummary = {
  version: number; fullAccess: boolean; permissions: string[];
  group: { id: string; name: string; color: string | null; icon: string | null; systemKey: string | null } | null;
  units: { scope: UnitScope; unitIds: string[]; crossUnitRead: boolean; consolidatedReports: boolean };
};

export type CatalogAction = { action: string; key: string; label: string; hint?: string };
export type CatalogFeature = { key: string; description?: string; requires: string[]; screens: string[]; actions: CatalogAction[] };
export type CatalogNode = { key: string; label: string; icon?: string; feature?: CatalogFeature; children: CatalogNode[] };
export type CatalogResponse = { actions: { key: string; label: string }[]; readActions: string[]; modules: CatalogNode[]; total: number };

export type AccessGroup = {
  id: string; name: string; description: string | null; color: string | null; icon: string | null; systemKey: string | null; baseRole: string; fullAccess: boolean; active: boolean;
  unitScope: UnitScope; crossUnitRead: boolean; consolidatedReports: boolean; unitIds: string[]; sortOrder: number; version: number; userCount: number; permissionCount: number;
  createdAt: string; updatedAt: string; editable?: boolean;
};
export type AccessGroupDetail = AccessGroup & { permissions: string[]; defaultPermissions: string[] | null; editable: boolean };
export type GroupMember = { id: string; name: string; username: string | null; email: string; role: string; status: string; unitId: string | null; lastAccessAt: string | null };

export type PermissionSource = 'FULL_ACCESS' | 'GROUP' | 'USER_GRANT' | 'USER_DENY' | 'NONE';
export type EffectivePermission = { key: string; allowed: boolean; source: PermissionSource; inherited: boolean };
export type UserOverride = { permissionKey: string; effect: 'GRANT' | 'DENY'; reason: string | null; createdAt: string; updatedAt: string; createdBy: string | null };
export type UserPermissions = {
  user: { id: string; name: string; email: string; username: string | null; role: string; status: string; unitId: string | null; lastAccessAt: string | null };
  version: number; fullAccess: boolean; editable: boolean;
  group: { id: string; name: string; systemKey: string | null; fullAccess: boolean; active: boolean; unitScope: UnitScope; crossUnitRead: boolean; consolidatedReports: boolean; unitIds: string[] } | null;
  permissions: EffectivePermission[]; overrides: UserOverride[];
};

export type HistoryItem = {
  id: string; createdAt: string; actorUserId: string | null; actorName: string | null; targetType: 'GROUP' | 'USER'; targetId: string | null; targetName: string | null; action: string;
  permissionKey: string | null; permissionLabel: string | null; field: string | null; previousValue: string | null; newValue: string | null; unitId: string | null; source: string | null; ip: string | null;
};

// Users as listed by GET /users.
export type ManagedUser = {
  id: string; name: string; username: string | null; email: string; role: string; status: 'ACTIVE' | 'INACTIVE' | 'BLOCKED'; unitId: string | null; employeeId: string | null; commissionPercent: string | number | null;
  createdAt: string; lastAccessAt: string | null; permissionGroupId: string | null; overrideCount: number;
  permissionGroup: { id: string; name: string; color: string | null; icon: string | null; fullAccess: boolean; active: boolean } | null;
};
