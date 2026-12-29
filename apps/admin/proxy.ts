import { NextResponse, type NextRequest } from 'next/server';
import { guardSession } from '../web/lib/session-guard';
import { contentSecurityPolicy, randomNonce } from '../web/lib/csp';

const apiUrl = () => process.env.API_INTERNAL_URL ?? 'http://127.0.0.1:4000/api/v1';

// Authenticated screens must never be served from a shared or browser back/forward cache.
function privatePage(request: NextRequest, response: NextResponse) {
  if (request.cookies.has('rm_session')) {
    response.headers.set('Cache-Control', 'private, no-store, no-cache, must-revalidate, max-age=0');
    response.headers.set('Pragma', 'no-cache');
    response.headers.set('Expires', '0');
  }
  return response;
}

export async function proxy(request: NextRequest) {
  if (request.nextUrl.pathname.startsWith('/api-proxy')) {
    const origin = request.headers.get('origin');
    const host = request.headers.get('host');
    if (host && (origin === `http://${host}` || origin === `https://${host}`)) {
      const headers = new Headers(request.headers);
      headers.delete('origin');
      return NextResponse.next({ request: { headers } });
    }
    return NextResponse.next();
  }
  const nonce = randomNonce();
  const csp = contentSecurityPolicy(nonce);
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('x-nonce', nonce);
  requestHeaders.set('Content-Security-Policy', csp);
  const denied = await guardSession(request, { cookieName: 'rm_session', apiUrl: apiUrl() });
  const response = denied ?? NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set('Content-Security-Policy', csp);
  return privatePage(request, response);
}

export const config = { matcher: ['/api-proxy/:path*', '/((?!_next/|api-proxy|favicon\\.ico|.*\\.[a-zA-Z0-9]+$).*)'] };
