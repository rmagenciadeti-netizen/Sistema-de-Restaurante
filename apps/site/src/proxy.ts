import { NextResponse, type NextRequest } from "next/server";

const legacyOrigin = (process.env.LEGACY_SYSTEM_URL ?? "https://sistema-de-restaurante-smoky.vercel.app").replace(/\/$/, "");
const assetCheckHeader = "x-rm-asset-check";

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

export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  if (!pathname.startsWith("/_next/static/") || request.method !== "GET") return NextResponse.next();
  if (request.headers.get(assetCheckHeader)) return NextResponse.next();

  const own = await fetch(`${request.nextUrl.origin}${pathname}${search}`, {
    headers: { [assetCheckHeader]: "1" },
  });
  if (isAsset(own)) return responseWithoutEncoding(own);

  const legacy = await fetch(`${legacyOrigin}${pathname}${search}`);
  if (isAsset(legacy)) return responseWithoutEncoding(legacy);
  return NextResponse.next();
}

export const config = {
  matcher: ["/_next/static/:path*"],
};
