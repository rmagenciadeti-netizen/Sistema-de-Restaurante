import Link from "next/link";
import { getBootstrap, getPage } from "../lib/site-api";
import { Sections } from "../components/site-sections";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const [boot, page] = await Promise.all([getBootstrap(), getPage("home")]);
  if (!boot || !page?.page) {
    return (
      <section className="mx-auto flex max-w-xl flex-col items-center px-4 py-28 text-center">
        <p className="text-xs font-semibold uppercase tracking-[0.24em] text-[#d8b25a]">RM Restaurant Evolution</p>
        <h1 className="rm-display mt-4 text-4xl">Não foi possível carregar o site agora.</h1>
        <p className="mt-4 text-[#a79f91]">O conteúdo comercial está temporariamente indisponível. Tente novamente em instantes.</p>
        <Link href="/" className="rm-btn rm-btn-primary mt-8">Tentar novamente</Link>
      </section>
    );
  }
  return <Sections sections={page.page.content?.sections ?? []} boot={boot} />;
}
