import { NextResponse, type NextRequest } from "next/server";
import systemRoutes from "../system-routes.json";

const legacyOrigin = (process.env.LEGACY_SYSTEM_URL ?? (process.env.NODE_ENV === "development" ? "http://127.0.0.1:3002" : "https://www.rmrestaurant.com.br")).replace(/\/$/, "");
const assetCheckHeader = "x-rm-asset-check";
const systemRouteSet = new Set(systemRoutes);

function responseWithoutEncoding(response: Response) {
  const headers = new Headers(response.headers);
  headers.delete("content-encoding");
  headers.delete("content-length");
  headers.delete("transfer-encoding");
  return new Response(response.body, { status: response.status, headers });
}

function isAsset(response: Response) {
  return response.ok && !(response.headers.get("content-type") ?? "").includes("text/html");
}

async function responseWithoutLegacyHmr(response: Response) {
  const headers = new Headers(response.headers);
  headers.delete("content-encoding");
  headers.delete("content-length");
  headers.delete("transfer-encoding");
  const text = await response.text();
  return new Response(text.replaceAll("/_next/hmr?id=", "/_next/hmr-disabled?id="), { status: response.status, headers });
}

function isSystemPath(pathname: string) {
  const first = pathname.split("/")[1] ?? "";
  return systemRouteSet.has(first) || first === "api-proxy";
}

async function fetchAsset(url: string, headers?: Record<string, string>) {
  try {
    const response = await fetch(url, headers ? { headers } : undefined);
    return isAsset(response) ? response : null;
  } catch {
    return null;
  }
}

function fromSystemPage(request: NextRequest) {
  const referer = request.headers.get("referer");
  if (!referer) return false;
  try {
    return isSystemPath(new URL(referer).pathname);
  } catch {
    return false;
  }
}

export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  if (!pathname.startsWith("/_next/static/") || request.method !== "GET") return NextResponse.next();
  if (request.headers.get(assetCheckHeader)) return NextResponse.next();

  const origin = process.env.VERCEL ? request.nextUrl.origin : `http://127.0.0.1:${process.env.PORT ?? "3000"}`;
  const ownUrl = `${origin}${pathname}${search}`;
  const legacyUrl = `${legacyOrigin}${pathname}${search}`;
  const system = fromSystemPage(request);

  const first = await fetchAsset(system ? legacyUrl : ownUrl, system ? undefined : { [assetCheckHeader]: "1" });
  if (first) return system && pathname.endsWith(".js") ? responseWithoutLegacyHmr(first) : responseWithoutEncoding(first);

  const second = await fetchAsset(system ? ownUrl : legacyUrl, system ? { [assetCheckHeader]: "1" } : undefined);
  if (second) return responseWithoutEncoding(second);
  return NextResponse.next();
}

export const config = {
  matcher: ["/_next/static/:path*"],
};
