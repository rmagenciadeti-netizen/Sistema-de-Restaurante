"use client";

export default function ErrorPage({ reset }: { error: Error; reset: () => void }) {
  return (
    <section className="mx-auto max-w-xl px-4 py-28 text-center">
      <img className="mx-auto mb-5 w-24" src="/brand/rm-logo.png" alt="RM RESTAURANT" width={360} height={342} />
      <p className="rm-eyebrow justify-center">Algo deu errado · RM RESTAURANT</p>
      <h1 className="rm-display mt-3 text-4xl">Não foi possível exibir esta página</h1>
      <p className="mt-4 text-[#a79f91]">Tente novamente. Se o problema continuar, entre em contato com nossa equipe.</p>
      <button type="button" onClick={reset} className="rm-btn rm-btn-primary mt-8">Tentar novamente</button>
    </section>
  );
}
