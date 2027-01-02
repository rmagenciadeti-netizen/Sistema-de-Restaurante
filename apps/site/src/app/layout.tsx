import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import Link from "next/link";
import "./globals.css";
import { getBootstrap, NAV_LINKS } from "../lib/site-api";
import { MobileMenu } from "../components/mobile-menu";

export async function generateMetadata(): Promise<Metadata> {
  const boot = await getBootstrap();
  const seo = boot?.settings?.seo ?? {};
  const title = String(seo.title ?? "RM RESTAURANT — Sistema de gestão para restaurantes");
  const description = String(seo.description ?? "Pedidos, salão, cozinha, delivery, caixa, estoque, financeiro e Vendedor IA em uma única plataforma para o seu restaurante.");
  const structured = {
    "@context": "https://schema.org", "@type": "SoftwareApplication", name: "RM RESTAURANT",
    applicationCategory: "BusinessApplication", operatingSystem: "Web",
    description, offers: (boot?.plans ?? []).map(plan => ({ "@type": "Offer", name: plan.name, price: plan.prices.MONTHLY ?? 0, priceCurrency: "BRL" })),
  };
  return {
    metadataBase: new URL(process.env.SITE_URL ?? "https://www.rmrestaurant.com.br"),
    title: { default: title, template: `%s · RM RESTAURANT` }, description,
    icons: { icon: "/brand/rm-logo.png", apple: "/brand/rm-logo.png" },
    openGraph: { title, description, type: "website", locale: "pt_BR", siteName: "RM RESTAURANT", images: [{ url: "/brand/rm-logo.png", width: 360, height: 342, alt: "RM RESTAURANT" }] },
    alternates: { canonical: "/" },
    robots: { index: true, follow: true },
    other: { "application/ld+json": JSON.stringify(structured) },
  };
}

export const viewport: Viewport = { colorScheme: "dark", themeColor: "#050506" };

function BrandLockup({ size = "header" }: { size?: "header" | "footer" }) {
  return (
    <span className={`rm-brand ${size === "footer" ? "rm-brand-footer" : ""}`}>
      <img className="rm-brand-logo" src="/brand/rm-logo.png" alt="Logotipo oficial RM" width={360} height={342} style={size === "footer" ? { height: 72 } : undefined} />
      <span className="rm-brand-name">RM <em>RESTAURANT</em></span>
    </span>
  );
}

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="pt-BR">
      <body>
        <div className="rm-topline" aria-hidden="true" />
        <a href="#conteudo" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[100] focus:rounded-full focus:bg-[#f1d27a] focus:px-4 focus:py-2 focus:text-black">Ir para o conteúdo</a>
        <header className="sticky top-0 z-50 border-b border-[#d4a73a]/15 bg-[#050506]/85 backdrop-blur-xl">
          <div className="mx-auto flex h-20 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
            <Link href="/" className="flex min-h-11 shrink-0 items-center" aria-label="RM RESTAURANT, página inicial">
              <BrandLockup />
            </Link>
            <nav aria-label="Principal" className="hidden items-center gap-1 lg:flex">
              {NAV_LINKS.map(link => (
                <Link key={link.href} href={link.href} className="rm-link-underline rounded-full px-3.5 py-2 text-sm text-[#d6cebf] transition hover:text-[#faf7ef]">{link.label}</Link>
              ))}
            </nav>
            <div className="flex items-center gap-2">
              <a href={`${(process.env.NEXT_PUBLIC_WEB_URL ?? "https://sistema-de-restaurante-smoky.vercel.app").replace(/\/$/, "")}/login`} className="hidden min-h-11 items-center rounded-full px-3 text-sm text-[#d6cebf] transition hover:text-[#f1d27a] sm:inline-flex">Entrar</a>
              <Link href="/demonstracao" className="rm-btn rm-btn-ghost hidden min-h-10 px-4 text-sm xl:inline-flex">Demonstração</Link>
              <Link href="/planos" className="rm-btn rm-btn-primary hidden min-h-10 px-5 text-sm sm:inline-flex">Contratar on-line</Link>
              <MobileMenu links={NAV_LINKS} />
            </div>
          </div>
        </header>
        <main id="conteudo">{children}</main>
        <footer className="relative border-t border-[#d4a73a]/20 bg-[#070708]">
          <div className="rm-rule absolute inset-x-0 top-0" aria-hidden="true" />
          <div className="mx-auto grid max-w-6xl gap-10 px-4 py-16 sm:grid-cols-2 sm:px-6 lg:grid-cols-[1.35fr_0.8fr_1fr_0.9fr]">
            <div>
              <BrandLockup size="footer" />
              <p className="mt-5 max-w-xs text-sm leading-relaxed text-[#b3aa99]">Gestão completa para restaurantes, pizzarias, hamburguerias e redes. Operação, delivery, IA e inteligência em uma plataforma.</p>
              <div className="mt-5 flex flex-wrap gap-2">
                <span className="rm-tag">PDV</span><span className="rm-tag">Delivery</span><span className="rm-tag">Vendedor IA</span>
              </div>
            </div>
            <div><h2 className="text-xs font-semibold uppercase tracking-[0.22em] text-[#f1d27a]">Plataforma</h2><ul className="mt-4 space-y-2.5 text-sm">{["recursos", "ia", "modulos", "planos"].map(slug => <li key={slug}><Link href={`/${slug}`} className="rm-footer-link">{slug === "ia" ? "Vendedor IA" : slug[0].toUpperCase() + slug.slice(1)}</Link></li>)}</ul></div>
            <div><h2 className="text-xs font-semibold uppercase tracking-[0.22em] text-[#f1d27a]">Segmentos</h2><ul className="mt-4 grid grid-cols-2 gap-x-4 gap-y-2.5 text-sm">{["restaurantes", "pizzarias", "hamburguerias", "pastelarias", "lanchonetes", "delivery", "franquias"].map(slug => <li key={slug}><Link href={`/${slug}`} className="rm-footer-link">{slug[0].toUpperCase() + slug.slice(1)}</Link></li>)}</ul></div>
            <div><h2 className="text-xs font-semibold uppercase tracking-[0.22em] text-[#f1d27a]">Institucional</h2><ul className="mt-4 space-y-2.5 text-sm"><li><Link href="/demonstracao" className="rm-footer-link">Solicitar demonstração</Link></li><li><Link href="/contato" className="rm-footer-link">Contato</Link></li><li><Link href="/faq" className="rm-footer-link">Perguntas frequentes</Link></li><li><Link href="/privacidade" className="rm-footer-link">Privacidade</Link></li><li><Link href="/termos" className="rm-footer-link">Termos de uso</Link></li></ul></div>
          </div>
          <div className="border-t border-white/10">
            <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-2 px-4 py-6 text-center text-xs text-[#b3aa99] sm:flex-row sm:px-6 sm:text-left">
              <p>© {new Date().getFullYear()} <strong className="font-semibold text-[#faf7ef]">RM RESTAURANT</strong>. Todos os direitos reservados.</p>
              <p>Tecnologia para restaurantes · Brasil</p>
            </div>
          </div>
        </footer>
      </body>
    </html>
  );
}
