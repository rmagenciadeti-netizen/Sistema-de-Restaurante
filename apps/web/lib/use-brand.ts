'use client';

// One hook for every screen that shows the establishment's visual identity (scope: global identity).
// It reads the shared shell profile (branding identity cached across screens) and loads the establishment's own
// logo through the authenticated settings endpoint, shared across screens by a module cache.
import { useEffect, useState } from 'react';
import { api } from './api';
import { useShellProfile } from './shell-profile';
import type { BrandIdentity } from './settings-helpers';

export type Brand = { identity: BrandIdentity; customUrl: string | null; ready: boolean };

const cache = new Map<string, string>();
const pending = new Map<string, Promise<string | null>>();

function loadLogo(kind: string): Promise<string | null> {
  if (cache.has(kind)) return Promise.resolve(cache.get(kind)!);
  if (!pending.has(kind)) {
    pending.set(kind, api<{ dataUrl: string }>(`/settings/store-image/${kind}`)
      .then(result => { cache.set(kind, result.dataUrl); pending.delete(kind); return result.dataUrl; })
      .catch(() => { pending.delete(kind); return null; }));
  }
  return pending.get(kind)!;
}

// Uploading, replacing or removing a logo must drop the cached picture so every screen picks up the new one.
export function clearBrandLogoCache() { cache.clear(); pending.clear(); }

export function useBrand(): Brand {
  const profile = useShellProfile();
  const identity = profile.brandIdentity ?? 'CROWN';
  const kind = profile.brandLogoKind;
  const [customUrl, setCustomUrl] = useState<string | null>(kind ? cache.get(kind) ?? null : null);
  useEffect(() => {
    if (identity !== 'CUSTOM' || !kind) { setCustomUrl(null); return; }
    let cancelled = false;
    void loadLogo(kind).then(url => { if (!cancelled) setCustomUrl(url); });
    return () => { cancelled = true; };
  }, [identity, kind]);
  return { identity, customUrl, ready: profile.ready };
}
