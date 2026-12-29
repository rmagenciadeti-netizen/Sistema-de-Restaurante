'use client';

import { useEffect } from 'react';

// Registers the service worker (application shell for offline use). Skipped in development so hot reload is never served from a cache.
export function PwaRegister() {
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    if (process.env.NODE_ENV !== 'production') {
      // A service worker left by an earlier production preview would keep serving cached bundles in development.
      navigator.serviceWorker.getRegistrations().then(list => list.forEach(registration => void registration.unregister())).catch(() => undefined);
      if ('caches' in window) caches.keys().then(names => Promise.all(names.filter(name => name.startsWith('rm-')).map(name => caches.delete(name)))).catch(() => undefined);
      return;
    }
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => undefined);
  }, []);
  return null;
}
