import type { Metadata } from "next";
import { getBootstrap } from "../../lib/site-api";
import { PlanCard } from "../../components/site-sections";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Planos e preços", description: "Compare os planos do RM Restaurant Evolution: implantação, gestão, delivery, Vendedor IA e módulos inclusos." };

export default async function PlanosPage() {
  const boot = await getBootstrap();
  const plans = boot?.plans ?? [];
  return (
    <>
      <section className="border-b border-white/10 bg-[#0b0b0e]">
        <div className="mx-auto max-w-6xl px-4 py-14 sm:px-6">
          <p className="text-xs font-semibold uppercase tracking-[0.24em] text-[#d8b25a]">Planos</p>
          <h1 className="rm-display mt-3 text-[clamp(2rem,4.4vw,3.4rem)]">Escolha o plano do seu restaurante</h1>
          <p className="mt-4 max-w-[65ch] leading-relaxed text-[#a79f91]">Valores mensais ou anuais com implantação acompanhada. A contratação on-line gera contrato, cobrança e liberação do ambiente.</p>
        </div>
      </section>
      <section className="rm-section">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          {!boot ? <p className="rm-card p-8 text-center text-sm text-[#a79f91]">Não foi possível carregar os planos agora. Recarregue a página em instantes.</p>
            : plans.length === 0 ? <div className="rm-card p-8 text-center"><p className="rm-display text-2xl">Nenhum plano publicado ainda.</p><p className="mt-2 text-sm text-[#a79f91]">Fale com a nossa equipe para receber uma proposta.</p><a href="/demonstracao" className="rm-btn rm-btn-primary mt-5">Solicitar contato</a></div>
            : <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-4">{plans.map(plan => <PlanCard key={plan.slug} plan={plan} />)}</div>}
        </div>
      </section>
    </>
  );
}
