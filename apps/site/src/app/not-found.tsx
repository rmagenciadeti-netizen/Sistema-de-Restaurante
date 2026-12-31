import Link from "next/link";

export default function NotFound() {
  return (
    <section className="mx-auto max-w-xl px-4 py-28 text-center">
      <p className="text-xs font-semibold uppercase tracking-[0.24em] text-[#d8b25a]">Erro 404</p>
      <h1 className="rm-display mt-3 text-4xl">Página não encontrada</h1>
      <p className="mt-4 text-[#a79f91]">O endereço acessado não existe ou foi movido.</p>
      <Link href="/" className="rm-btn rm-btn-primary mt-8">Voltar ao início</Link>
    </section>
  );
}
