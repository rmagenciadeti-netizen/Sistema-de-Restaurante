import type { MetadataRoute } from "next";

export default function robots(): MetadataRoute.Robots {
  const base = (process.env.SITE_URL ?? "https://www.rmrestaurant.com.br").replace(/\/$/, "");
  return { rules: { userAgent: "*", allow: "/", disallow: ["/checkout/", "/proposta/"] }, sitemap: `${base}/sitemap.xml` };
}
