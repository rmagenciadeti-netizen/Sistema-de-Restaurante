'use client';

import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { AppShell } from '../../components/app-shell';
import { AccessDenied } from '../../components/access/access-denied';
import { screenPermissionOfHref } from '../../lib/access';

// Direct address of a screen the user may not open (the server redirects here); the screen they tried is in ?from=.
function Denied() {
  const from = useSearchParams().get('from') ?? '';
  const permission = from.startsWith('/') && !from.startsWith('//') ? screenPermissionOfHref(from) : null;
  return <AccessDenied permission={permission} />;
}

export default function AccessDeniedPage() {
  return <AppShell title="Acesso negado"><Suspense fallback={null}><Denied /></Suspense></AppShell>;
}
