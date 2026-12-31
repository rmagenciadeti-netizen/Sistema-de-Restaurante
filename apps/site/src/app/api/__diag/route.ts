import { appendFileSync } from "node:fs";

export async function GET(request: Request) {
  const url = new URL(request.url);
  try {
    appendFileSync("/tmp/rm-diag.log", `${Date.now()} ${url.search}\n`);
  } catch {}
  return new Response(null, { status: 204 });
}
