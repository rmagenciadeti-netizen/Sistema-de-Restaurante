import path from "node:path";
import { fileURLToPath } from "node:url";

// Pin the project root to this folder, so a lockfile in a parent folder (for example in your home
// folder) doesn't make Next.js guess a different workspace root.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

// System routes (login, admin, app screens and the old app's API proxy) stay on the old deployment,
// proxied under the same domain so the address bar keeps www.rmrestaurant.com.br.
const legacySystemOrigin = (process.env.LEGACY_SYSTEM_URL ?? "https://sistema-de-restaurante-smoky.vercel.app").replace(/\/$/, "");
const systemRoutes = [
  "acesso-negado", "ai", "ai-core", "admin", "app", "assinar", "audit", "bank-reconciliation", "banking", "bi",
  "birthdays", "bulk-adjust", "carriers", "cash", "catalog", "categories", "category-hours", "change-password",
  "comandas", "command-center", "commercial", "commercial-site", "commissions", "companies", "contingency", "contracts",
  "coupons", "couriers", "cover-events", "crm", "cst-map", "customers", "dashboard", "delivery", "demo", "downloads",
  "employees", "financial", "financial-categories", "fiscal", "fiscal-xmls", "forgot-password", "history", "homologations",
  "integrations", "intelligence", "inventory", "kds", "licenses", "loja", "login", "logout", "m", "marketing",
  "migrations", "mobile", "modules", "monitor", "natures", "network", "order-statuses", "orders", "payment-methods", "pdv",
  "plans", "platform-services", "pricing", "production", "products", "profit", "promotions", "provisioning", "purchasing",
  "received-invoices", "reconciliation", "releases", "reports", "reservations", "reset-password", "scale-file",
  "schedule-settings", "scheduled", "settings", "shifts", "signatures", "store", "support", "tables", "tax-rules",
  "units", "users", "wa-reports", "whatsapp", "zero-falhas",
];

/** @type {import("next").NextConfig} */
const nextConfig = {
  allowedDevOrigins: ["*.vercel.run", "*.p6.mlaiworld.com", "*.p3.mlaiworld.com"],
  turbopack: { root },
  outputFileTracingRoot: root,
  reactStrictMode: true,
  poweredByHeader: false,
  images: { unoptimized: true },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
        ],
      },
    ];
  },
  async rewrites() {
    return {
      beforeFiles: [
        ...systemRoutes.map(route => ({ source: `/${route}`, destination: `${legacySystemOrigin}/${route}` })),
        ...systemRoutes.map(route => ({ source: `/${route}/:path*`, destination: `${legacySystemOrigin}/${route}/:path*` })),
        { source: "/api-proxy/:path*", destination: `${legacySystemOrigin}/api-proxy/:path*` },
      ],
      afterFiles: [],
      fallback: [],
    };
  },
};

export default nextConfig;
