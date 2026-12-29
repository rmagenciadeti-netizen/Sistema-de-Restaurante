import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { Request, Response } from 'express';

export const SESSION_COOKIE = 'rm_session';
export const CSRF_COOKIE = 'rm_csrf';
export const CSRF_HEADER = 'x-csrf-token';
export const SESSION_MAX_AGE_SECONDS = 8 * 60 * 60;
const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export function parseCookies(header: string | undefined): Record<string, string> {
  const cookies: Record<string, string> = {};
  for (const part of (header ?? '').split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    const name = part.slice(0, index).trim();
    if (!name || name in cookies) continue;
    try { cookies[name] = decodeURIComponent(part.slice(index + 1).trim()); } catch { cookies[name] = part.slice(index + 1).trim(); }
  }
  return cookies;
}

export function bearerToken(req: Request): string | null {
  return req.headers.authorization?.match(/^Bearer\s+(.+)$/i)?.[1] ?? null;
}

export function sessionCookieToken(req: Request): string | null {
  return parseCookies(req.headers.cookie)[SESSION_COOKIE] || null;
}

export function sessionToken(req: Request): { token: string; viaCookie: boolean } | null {
  const header = bearerToken(req);
  if (header) return { token: header, viaCookie: false };
  const cookie = sessionCookieToken(req);
  return cookie ? { token: cookie, viaCookie: true } : null;
}

const secureCookie = (req: Request) => req.secure || process.env.NODE_ENV === 'production';

function baseOptions(req: Request) {
  return { secure: secureCookie(req), sameSite: 'lax' as const, path: '/' };
}

// The session token lives only in an HttpOnly cookie; the CSRF cookie is readable by the app so it can echo it in the header on writes (double submit).
export function setSessionCookies(req: Request, res: Response, token: string, maxAgeSeconds = SESSION_MAX_AGE_SECONDS) {
  res.cookie(SESSION_COOKIE, token, { ...baseOptions(req), httpOnly: true, maxAge: maxAgeSeconds * 1000 });
  res.cookie(CSRF_COOKIE, randomBytes(32).toString('hex'), { ...baseOptions(req), httpOnly: false, maxAge: maxAgeSeconds * 1000 });
}

export function clearSessionCookies(req: Request, res: Response) {
  res.clearCookie(SESSION_COOKIE, { ...baseOptions(req), httpOnly: true });
  res.clearCookie(CSRF_COOKIE, { ...baseOptions(req), httpOnly: false });
}

export function isMutating(req: Request) { return MUTATING.has(req.method.toUpperCase()); }

export function csrfHeaderMatches(req: Request): boolean {
  const header = req.headers[CSRF_HEADER];
  const cookie = parseCookies(req.headers.cookie)[CSRF_COOKIE];
  if (typeof header !== 'string' || !header || !cookie) return false;
  const a = Buffer.from(header); const b = Buffer.from(cookie);
  return a.length === b.length && timingSafeEqual(a, b);
}

function configuredOrigins(): string[] {
  return [process.env.RM_RESTAURANT_URL, process.env.RM_ADMIN_URL, ...(process.env.CORS_ORIGIN ?? '').split(',')]
    .flatMap(value => { try { return value && value.trim() ? [new URL(value.trim()).origin] : []; } catch { return []; } });
}

// Origin validation for cookie-authenticated writes: a browser sends Origin on cross-site form/fetch posts, so an origin that is
// neither the host serving the request nor a configured app origin is refused (defense in depth on top of double submit).
export function requestOriginAllowed(req: Request): boolean {
  const origin = req.headers.origin;
  if (typeof origin !== 'string' || !origin) return req.headers['sec-fetch-site'] !== 'cross-site';
  let parsed: URL;
  try { parsed = new URL(origin); } catch { return false; }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
  if (configuredOrigins().includes(parsed.origin)) return true;
  const forwarded = String(req.headers['x-forwarded-host'] ?? '').split(',')[0].trim().toLowerCase();
  const host = forwarded || String(req.headers.host ?? '').toLowerCase();
  return Boolean(host) && parsed.host.toLowerCase() === host;
}

// Bearer tokens are sent explicitly by API clients/scripts and are not attached by the browser, so CSRF applies only to cookie-authenticated writes.
export function csrfValidFor(req: Request, viaCookie: boolean) { return !viaCookie || !isMutating(req) || (csrfHeaderMatches(req) && requestOriginAllowed(req)); }
