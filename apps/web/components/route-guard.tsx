'use client';

import { Suspense, useSyncExternalStore, type ReactNode } from 'react';
import dynamic from 'next/dynamic';
import { usePathname, useSearchParams } from 'next/navigation';
import { isAdminApp, storedUser, tokenStorageKey } from '../lib/api';
import { canOpen, screenPermissionOfHref } from '../lib/access';
import { isMasterOnlyPath, isPublicPath } from '../lib/route-kinds';
import { useShellProfile } from '../lib/shell-profile';
import { PanelSkeleton } from './ui';

// The denied view carries the whole shell (menu, header); it loads only when someone actually lands on a screen they may not open.
const DeniedScreen = dynamic(() => import('./access/denied-screen').then(module => module.DeniedScreen), { loading: () => <GuardSkeleton /> });

const never = () => () => undefined;
// false while the server renders and while the browser hydrates, true afterwards: the guard shows the same placeholder on both sides, then decides.
const useMounted = () => useSyncExternalStore(never, () => true, () => false);
const useHasToken = () => useSyncExternalStore(never, () => Boolean(localStorage.getItem(tokenStorageKey)), () => false);

function GuardSkeleton() {
  return <div className="p-6"><PanelSkeleton lines={6} label="Verificando permissões…" /></div>;
}

// Decides, for every screen of the restaurant app, whether the signed-in user's group may open it. The screen is not even rendered when it may not (so it never fires
// requests that would end in a 403), and while the permissions are unknown nothing is opened on a guess. The API enforces the same rules on every request.
function GuardedRoute({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const query = useSearchParams().toString();
  const href = query ? `${pathname}?${query}` : pathname;
  const mounted = useMounted();
  const hasToken = useHasToken();
  const profile = useShellProfile(mounted && hasToken);
  if (!mounted) return <GuardSkeleton />;
  const permission = screenPermissionOfHref(href);
  // No session: the shell sends the user to the login screen. The Master user works outside the restaurant permission groups. Screens open to everyone never wait.
  if (!hasToken || permission === null || storedUser().role === 'MASTER_ADMIN') return <>{children}</>;
  if (!profile.ready) return <GuardSkeleton />;
  if (!profile.access) return <DeniedScreen unavailable />;
  return canOpen(profile.access, href) ? <>{children}</> : <DeniedScreen permission={permission} />;
}

export function RouteGuard({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  // The root address only redirects; public and Master-only screens have no permission group (the server answers them on its own).
  if (isAdminApp || pathname === '/' || isPublicPath(pathname) || isMasterOnlyPath(pathname)) return <>{children}</>;
  return <Suspense fallback={<GuardSkeleton />}><GuardedRoute>{children}</GuardedRoute></Suspense>;
}
