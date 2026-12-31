import type { MetadataRoute } from "next";
import { getBootstrap } from "../lib/site-api";

export const dynamic = "force-dynamic";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const base = (process.env.SITE_URL ?? "https://www.rmrestaurant.com.br").replace(/\/$/, "");
  const boot = await getBootstrap();
  const pages = (boot?.pages ?? []).filter(page => page.kind === "PAGE" || page.kind === "SEGMENT").map(page => ({ url: `${base}/${page.slug}`, lastModified: page.updatedAt ? new Date(page.updatedAt) : new Date(), priority: page.slug === "home" ? 1 : 0.7 }));
  const plans = (boot?.plans ?? []).map(plan => ({ url: `${base}/planos/${plan.slug}`, lastModified: new Date(), priority: 0.8 }));
  const fixed = ["", "/planos", "/faq", "/contato", "/demonstracao", "/privacidade", "/termos"].map(path => ({ url: `${base}${path || "/"}`, lastModified: new Date(), priority: path === "" ? 1 : 0.6 }));
  const seen = new Set<string>();
  return [...fixed, ...plans, ...pages].filter(item => seen.has(item.url) ? false : (seen.add(item.url), true));
}
