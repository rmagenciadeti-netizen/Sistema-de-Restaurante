'use client';

import { AppShell } from '../app-shell';
import { AccessDenied, AccessUnavailable } from './access-denied';

// What the user sees instead of a screen they may not open (or when the permissions could not be loaded), inside the normal shell so they can go elsewhere.
export function DeniedScreen({ permission, unavailable = false }: { permission?: string | null; unavailable?: boolean }) {
  return <AppShell title={unavailable ? 'Permissões indisponíveis' : 'Acesso negado'}>{unavailable ? <AccessUnavailable /> : <AccessDenied permission={permission} />}</AppShell>;
}
