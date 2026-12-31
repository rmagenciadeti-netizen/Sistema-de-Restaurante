import { NextRequest, NextResponse } from "next/server";

const target = () => (process.env.API_INTERNAL_URL ?? process.env.NEXT_PUBLIC_API_URL ?? (process.env.NODE_ENV === "production" ? "https://rm-restaurant-api.onrender.com/api/v1" : "http://127.0.0.1:4000/api/v1")).replace(/\/$/, "");

async function forward(request: NextRequest, context: { params: Promise<{ path: string[] }> }) {
  const { path } = await context.params;
  const url = `${target()}/site/${path.map(encodeURIComponent).join("/")}${request.nextUrl.search}`;
  const headers: Record<string, string> = { accept: "application/json" };
  const contentType = request.headers.get("content-type");
  if (contentType) headers["content-type"] = contentType;
  for (const name of ["idempotency-key", "x-checkout-token"]) {
    const value = request.headers.get(name);
    if (value) headers[name] = value;
  }
  try {
    const response = await fetch(url, { method: request.method, headers, body: request.method === "GET" ? undefined : await request.text(), cache: "no-store" });
    const text = await response.text();
    return new NextResponse(text, { status: response.status, headers: { "content-type": response.headers.get("content-type") ?? "application/json" } });
  } catch {
    return NextResponse.json({ message: "Serviço temporariamente indisponível. Tente novamente em instantes." }, { status: 502 });
  }
}

export const GET = forward;
export const POST = forward;
