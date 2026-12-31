import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import Link from "next/link";
import "./globals.css";
import { getBootstrap, NAV_LINKS } from "../lib/site-api";
import { MobileMenu } from "../components/mobile-menu";

export async function generateMetadata(): Promise<Metadata> {
  const boot = await getBootstrap();
  const seo = boot?.settings?.seo ?? {};
  const title = String(seo.title ?? "RM Restaurant Evolution — Sistema de gestão para restaurantes");
  const description = String(seo.description ?? "Pedidos, salão, cozinha, delivery, caixa, estoque, financeiro e Vendedor IA em uma única plataforma para o seu restaurante.");
  const structured = {
    "@context": "https://schema.org", "@type": "SoftwareApplication", name: "RM Restaurant Evolution",
    applicationCategory: "BusinessApplication", operatingSystem: "Web",
    description, offers: (boot?.plans ?? []).map(plan => ({ "@type": "Offer", name: plan.name, price: plan.prices.MONTHLY ?? 0, priceCurrency: "BRL" })),
  };
  return {
    metadataBase: new URL(process.env.SITE_URL ?? "https://www.rmrestaurant.com.br"),
    title: { default: title, template: `%s · RM Restaurant` }, description,
    openGraph: { title, description, type: "website", locale: "pt_BR", siteName: "RM Restaurant Evolution" },
    alternates: { canonical: "/" },
    robots: { index: true, follow: true },
    other: { "application/ld+json": JSON.stringify(structured) },
  };
}

export const viewport: Viewport = { colorScheme: "dark", themeColor: "#070708" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="pt-BR">
      <body>
        <a href="#conteudo" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[100] focus:rounded-full focus:bg-[#d8b25a] focus:px-4 focus:py-2 focus:text-black">Ir para o conteúdo</a>
        <header className="sticky top-0 z-50 border-b border-white/10 bg-[#070708]/85 backdrop-blur-xl">
          <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6">
            <Link href="/" className="flex min-h-11 items-center gap-2.5" aria-label="RM Restaurant Evolution, página inicial">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl border border-[#d8b25a]/50 bg-[#d8b25a]/10 text-sm font-bold text-[#d8b25a]">RM</span>
              <span className="leading-tight"><span className="block text-[15px] font-semibold tracking-tight">RM Restaurant</span><span className="block text-[9px] font-semibold uppercase tracking-[0.24em] text-[#d8b25a]">Evolution</span></span>
            </Link>
            <nav aria-label="Principal" className="hidden items-center gap-1 lg:flex">
              {NAV_LINKS.map(link => <Link key={link.href} href={link.href} className="rounded-full px-3.5 py-2 text-sm text-[#c9c1b2] transition hover:bg-white/5 hover:text-[#f4efe4]">{link.label}</Link>)}
            </nav>
            <div className="flex items-center gap-2">
              <a href={`${(process.env.NEXT_PUBLIC_WEB_URL ?? "https://sistema-de-restaurante-smoky.vercel.app").replace(/\/$/, "")}/login`} className="hidden min-h-11 items-center rounded-full px-3 text-sm text-[#c9c1b2] transition hover:bg-white/5 hover:text-[#f4efe4] sm:inline-flex">Entrar</a>
              <Link href="/demonstracao" className="rm-btn rm-btn-ghost hidden min-h-10 px-4 text-sm sm:inline-flex">Demonstração</Link>
              <Link href="/planos" className="rm-btn rm-btn-primary hidden min-h-10 px-4 text-sm sm:inline-flex">Contratar on-line</Link>
              <MobileMenu links={NAV_LINKS} />
            </div>
          </div>
        </header>
        <main id="conteudo">{children}</main>
        <footer className="border-t border-white/10 bg-[#0a0a0c]">
          <div className="mx-auto grid max-w-6xl gap-10 px-4 py-14 sm:grid-cols-2 sm:px-6 lg:grid-cols-4">
            <div>
              <div className="rm-display text-2xl">RM Restaurant <span className="rm-gold-text">Evolution</span></div>
              <p className="mt-3 max-w-xs text-sm leading-relaxed text-[#a79f91]">Gestão completa para restaurantes, pizzarias, hamburguerias e redes. Operação, delivery, IA e inteligência em uma plataforma.</p>
            </div>
            <div><h2 className="text-xs font-semibold uppercase tracking-[0.2em] text-[#d8b25a]">Plataforma</h2><ul className="mt-4 space-y-2 text-sm text-[#c9c1b2]">{["recursos", "ia", "modulos", "planos"].map(slug => <li key={slug}><Link href={`/${slug}`} className="hover:text-white">{slug === "ia" ? "Vendedor IA" : slug[0].toUpperCase() + slug.slice(1)}</Link></li>)}</ul></div>
            <div><h2 className="text-xs font-semibold uppercase tracking-[0.2em] text-[#d8b25a]">Segmentos</h2><ul className="mt-4 grid grid-cols-2 gap-2 text-sm text-[#c9c1b2]">{["restaurantes", "pizzarias", "hamburguerias", "pastelarias", "lanchonetes", "delivery", "franquias"].map(slug => <li key={slug}><Link href={`/${slug}`} className="hover:text-white">{slug[0].toUpperCase() + slug.slice(1)}</Link></li>)}</ul></div>
            <div><h2 className="text-xs font-semibold uppercase tracking-[0.2em] text-[#d8b25a]">Institucional</h2><ul className="mt-4 space-y-2 text-sm text-[#c9c1b2]"><li><Link href="/demonstracao" className="hover:text-white">Solicitar demonstração</Link></li><li><Link href="/contato" className="hover:text-white">Contato</Link></li><li><Link href="/faq" className="hover:text-white">Perguntas frequentes</Link></li><li><Link href="/privacidade" className="hover:text-white">Privacidade</Link></li><li><Link href="/termos" className="hover:text-white">Termos de uso</Link></li></ul></div>
          </div>
          <div className="border-t border-white/10 py-5 text-center text-xs text-[#a79f91]">© {new Date().getFullYear()} RM Restaurant Evolution. Todos os direitos reservados.</div>
        </footer>
      </body>
    </html>
  );
}
