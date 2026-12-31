import { NextResponse, type NextRequest } from 'next/server.js';
import { canOpen } from './access.ts';
import { isMasterOnlyPath, isPublicPath } from './route-kinds.ts';
import type { AccessSummary } from './types-access.ts';

export { isMasterOnlyPath, isPublicPath };

// Server-side guard for page navigations. The session token lives only in an HttpOnly cookie set by the API (never readable by page scripts),
// so the server can see it: a missing, expired or API-rejected session is answered with a redirect to /login (and the cookie is cleared)
// instead of rendering the page or leaking a bare HTTP 401. The API still enforces authentication.
// With `screens` on (restaurant app) a signed-in user who opens the address of a screen their group does not allow is sent to /acesso-negado; the API enforces the same permissions on every request.
const CHECK_TTL_MS = 15_000;
// A denial is double-checked against fresh permissions (an administrator may have just granted the access), at most this often per session.
const RECHECK_MS = 2_000;
const SESSION_COOKIE = 'rm_session';
type Verified = { at: number; access: AccessSummary | null };
const verified = new Map<string, Verified>();

export function tokenExpired(token: string, now = Date.now()): boolean {
  const payload = token.split('.')[1];
  if (!payload) return true;
  try {
    const { exp } = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { exp?: number };
    return typeof exp === 'number' && exp * 1000 <= now;
  } catch { return true; }
}

// Next requires an absolute URL here; it is built from the host the browser used (x-forwarded-* behind Codespaces/reverse proxies).
function siteUrl(request: NextRequest, path: string): string {
  const first = (value: string | null) => value?.split(',')[0].trim() || null;
  const host = first(request.headers.get('x-forwarded-host')) ?? request.headers.get('host') ?? request.nextUrl.host;
  const proto = first(request.headers.get('x-forwarded-proto')) ?? request.nextUrl.protocol.replace(':', '');
  return `${proto}://${host}${path}`;
}
export const loginUrl = (request: NextRequest): string => siteUrl(request, '/login');

export function redirectToLogin(request: NextRequest, cookieName: string): NextResponse {
  const response = NextResponse.redirect(loginUrl(request), 307);
  response.headers.set('cache-control', 'no-store');
  response.cookies.set({ name: cookieName, value: '', path: '/', maxAge: 0, httpOnly: true });
  response.cookies.set({ name: 'rm_csrf', value: '', path: '/', maxAge: 0 });
  return response;
}

type GuardOptions = { cookieName: string; apiUrl: string; fetchImpl?: typeof fetch; now?: number; screens?: boolean };

// Asks the API who the token belongs to. 'rejected' = the session is gone (401); null = no answer (outage, 403): fail open, every API call is authenticated anyway.
async function lookup(token: string, apiUrl: string, fetchImpl: typeof fetch, now: number): Promise<Verified | 'rejected' | null> {
  try {
    const response = await fetchImpl(`${apiUrl.replace(/\/$/, '')}/auth/me`, { headers: { cookie: `${SESSION_COOKIE}=${encodeURIComponent(token)}` }, cache: 'no-store', signal: AbortSignal.timeout(3000) });
    if (response.status === 401) return 'rejected';
    if (!response.ok) return null;
    const body = await response.json().catch(() => null) as { user?: { access?: AccessSummary | null } } | null;
    return { at: now, access: body?.user?.access ?? null };
  } catch { return null; }
}
function remember(token: string, entry: Verified) { if (verified.size > 500) verified.clear(); verified.set(token, entry); }

// Link prefetching must not be answered with a redirect; the screen is checked when it is really opened.
const isPrefetch = (request: NextRequest) => request.headers.has('next-router-prefetch') || request.headers.get('purpose') === 'prefetch';

export function redirectToDenied(request: NextRequest, href: string): NextResponse {
  const response = NextResponse.redirect(siteUrl(request, `/acesso-negado?from=${encodeURIComponent(href)}`), 307);
  response.headers.set('cache-control', 'no-store');
  return response;
}

// Returns a redirect when the session is not valid (or the screen is not allowed), or null to let the request continue.
export async function guardSession(request: NextRequest, { cookieName, apiUrl, fetchImpl = fetch, now = Date.now(), screens = false }: GuardOptions): Promise<NextResponse | null> {
  if (isPublicPath(request.nextUrl.pathname)) return null;
  const token = request.cookies.get(cookieName)?.value;
  if (!token || tokenExpired(token, now)) return redirectToLogin(request, cookieName);
  let entry = verified.get(token);
  if (!entry || now - entry.at >= CHECK_TTL_MS) {
    const found = await lookup(token, apiUrl, fetchImpl, now);
    if (found === 'rejected') { verified.delete(token); return redirectToLogin(request, cookieName); }
    entry = found ?? undefined;
    if (entry) remember(token, entry);
  }
  // Without the user's permissions (Master user, outage) the screen is not judged here: the page and the API decide.
  if (!screens || !entry?.access || isPrefetch(request)) return null;
  const href = `${request.nextUrl.pathname}${request.nextUrl.search}`;
  if (canOpen(entry.access, href)) return null;
  if (now - entry.at >= RECHECK_MS) {
    const fresh = await lookup(token, apiUrl, fetchImpl, now);
    if (fresh === 'rejected') { verified.delete(token); return redirectToLogin(request, cookieName); }
    if (fresh) { remember(token, fresh); if (!fresh.access || canOpen(fresh.access, href)) return null; }
  }
  return redirectToDenied(request, href);
}
