import { cache } from "react";

export type SiteSection = { id?: string; type: string; [key: string]: any };
export type SitePageView = {
  slug: string; kind: string; title: string; eyebrow?: string | null; headline?: string | null; subheadline?: string | null;
  seoTitle?: string | null; seoDescription?: string | null; content?: { sections?: SiteSection[]; [key: string]: any };
};
export type PlanView = {
  planId: string; key: string; slug: string; name: string; headline?: string | null; description?: string | null; benefits?: string[];
  highlight?: string | null; trialDays?: number; maxUnits?: number | null; maxUsers?: number | null; activationFee: number;
  setupFee?: number; conditions?: string | null; originalPrice?: number | null; promoPrice?: number | null;
  prices: Record<string, number>; modules: { key: string; name: string; description?: string; category?: string; optional?: boolean }[]; version?: number;
};
export type BootstrapView = {
  settings: { general?: Record<string, any>; seo?: Record<string, any>; analytics?: Record<string, any> };
  termsVersion: string; segments: { slug: string; name: string; eyebrow?: string; headline?: string; subheadline?: string }[];
  pages: { slug: string; kind: string; title: string; headline?: string | null; updatedAt?: string | null }[]; plans: PlanView[];
};

export const apiBase = () => (process.env.API_INTERNAL_URL ?? process.env.NEXT_PUBLIC_API_URL ?? (process.env.NODE_ENV === "production" ? "https://rm-restaurant-api.onrender.com/api/v1" : "http://127.0.0.1:4000/api/v1")).replace(/\/$/, "");

export async function apiGet<T>(path: string): Promise<T | null> {
  try {
    const response = await fetch(`${apiBase()}${path}`, { cache: "no-store", headers: { accept: "application/json" } });
    if (!response.ok) return null;
    return (await response.json()) as T;
  } catch {
    return null;
  }
}

export const getBootstrap = cache(async () => apiGet<BootstrapView>("/site/bootstrap"));
export const getPage = cache(async (slug: string) => apiGet<{ page: SitePageView }>(`/site/pages?slug=${encodeURIComponent(slug)}`));
export const getPlans = cache(async () => apiGet<{ items: PlanView[] }>("/site/plans"));
export const getPlan = cache(async (slug: string) => apiGet<{ plan: PlanView }>(`/site/plans/${encodeURIComponent(slug)}`));

export const money = (value: number | string | null | undefined) => Number(value ?? 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
export const dateBr = (value: string | Date | null | undefined) => value ? new Date(value).toLocaleDateString("pt-BR") : "";

export const NAV_LINKS = [
  { href: "/recursos", label: "Recursos" }, { href: "/ia", label: "Vendedor IA" }, { href: "/modulos", label: "Módulos" },
  { href: "/planos", label: "Planos" }, { href: "/faq", label: "FAQ" }, { href: "/contato", label: "Contato" },
];
