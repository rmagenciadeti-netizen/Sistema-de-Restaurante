import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getBootstrap, getPage } from "../../lib/site-api";
import { Sections } from "../../components/site-sections";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const data = await getPage(slug);
  const page = data?.page;
  if (!page) return { title: "Página não encontrada" };
  return { title: page.seoTitle || page.title, description: page.seoDescription || page.subheadline || undefined, alternates: { canonical: `/${slug}` } };
}

export default async function ContentPage({ params }: Props) {
  const { slug } = await params;
  const [boot, data] = await Promise.all([getBootstrap(), getPage(slug)]);
  if (!boot || !data?.page) {
    if (!data) notFound();
    return (
      <section className="mx-auto max-w-xl px-4 py-24">
        <h1 className="rm-display text-4xl">{boot ? "Página não encontrada" : "Conteúdo temporariamente indisponível"}</h1>
        <p className="mt-4 text-[#a79f91]">{boot ? "O endereço acessado não existe ou foi despublicado." : "Não foi possível falar com o servidor agora. Tente novamente em instantes."}</p>
        <Link href="/" className="rm-btn rm-btn-primary mt-8">Voltar ao início</Link>
      </section>
    );
  }
  const page = data.page;
  return (
    <>
      {page.kind !== "SEGMENT" && page.kind !== "HOME" && (
        <section className="border-b border-white/10 bg-[#0b0b0e]">
          <div className="mx-auto max-w-6xl px-4 py-14 sm:px-6">
            <p className="text-xs font-semibold uppercase tracking-[0.24em] text-[#d8b25a]">{page.eyebrow || "RM Restaurant Evolution"}</p>
            <h1 className="rm-display mt-3 text-[clamp(2rem,4.4vw,3.4rem)] leading-tight">{page.headline || page.title}</h1>
            {(page.subheadline) && <p className="mt-4 max-w-[65ch] leading-relaxed text-[#a79f91]">{page.subheadline}</p>}
          </div>
        </section>
      )}
      <Sections sections={page.content?.sections ?? []} boot={boot} />
    </>
  );
}
