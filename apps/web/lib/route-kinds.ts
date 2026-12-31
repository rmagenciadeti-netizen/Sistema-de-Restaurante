// Kinds of address the restaurant app knows by name. Shared by the server guard (lib/session-guard.ts) and the screen guard (components/route-guard.tsx); kept free of
// server-only imports so the browser bundle can use it.

// /assinar, /entregador and /acompanhar are public pages: the individual link in the path is the credential, there is no login.
const PUBLIC_PREFIXES = ['/login', '/forgot-password', '/reset-password', '/loja', '/m', '/demo', '/assinar', '/entregador', '/acompanhar'];
export const isPublicPath = (pathname: string) => PUBLIC_PREFIXES.some(prefix => pathname === prefix || pathname.startsWith(`${prefix}/`));

// Screens that belong to the RM Painel Admin only: the restaurant app answers 404 for them (the API enforces MASTER_ADMIN regardless).
const MASTER_ONLY_PREFIXES = [
  '/migrations', '/contracts', '/signatures', '/platform-services', '/commercial', '/commercial-site', '/plans',
  '/licenses', '/modules', '/homologations', '/companies', '/provisioning', '/ai-core',
];
export const isMasterOnlyPath = (pathname: string) => MASTER_ONLY_PREFIXES.some(prefix => pathname === prefix || pathname.startsWith(`${prefix}/`));
