'use client';

import { useCallback, useSyncExternalStore } from 'react';
import { isAdminApp, storedUser } from './api';
import { holds } from './access';
import { EMPTY_PROFILE, getShellProfile, subscribeShellProfile } from './shell-profile';
import type { AccessSummary } from './types-access';

// The platform's Master user works outside the restaurant permission groups: it opens every screen of the admin panel.
export const MASTER_ACCESS: AccessSummary = { version: 0, fullAccess: true, permissions: [], group: null, units: { scope: 'ALL_UNITS', unitIds: [], crossUnitRead: true, consolidatedReports: true } };
const isMaster = () => isAdminApp || storedUser().role === 'MASTER_ADMIN';

// Access of the signed-in user right now (event handlers, effects); null while it is not known.
export function currentAccess(): AccessSummary | null { return getShellProfile().access ?? (typeof window !== 'undefined' && isMaster() ? MASTER_ACCESS : null); }
// Does the user hold the permission? false while the access is unknown: nothing sensitive is offered on a guess (the API decides anyway).
export const can = (permission: string): boolean => holds(currentAccess(), permission);

// Reactive access: re-renders when the profile loads or an administrator changes the user's permissions.
export function useAccess(): AccessSummary | null {
  const profile = useSyncExternalStore(subscribeShellProfile, getShellProfile, () => EMPTY_PROFILE);
  return profile.access ?? (typeof window !== 'undefined' && isMaster() ? MASTER_ACCESS : null);
}
export function useCan(): (permission: string) => boolean {
  const access = useAccess();
  return useCallback((permission: string) => holds(access, permission), [access]);
}
