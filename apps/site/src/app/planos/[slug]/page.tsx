import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getPlan, money } from "../../../lib/site-api";

export const dynamic = "force-dynamic";
type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const data = await getPlan(slug);
  if (!data?.plan) return { title: "Plano não encontrado" };
  return { title: `${data.plan.name} — plano`, description: data.plan.headline || data.plan.description || undefined };
}

export default async function PlanDetailPage({ params }: Props) {
  const { slug } = await params;
  const data = await getPlan(slug);
  if (!data?.plan) notFound();
  const plan = data.plan;
  const monthly = plan.prices?.MONTHLY ?? 0;
  const promo = plan.promoPrice && plan.promoPrice > 0 ? plan.promoPrice : null;
  const shown = promo && promo !== monthly ? promo : monthly;
  const strike = plan.originalPrice && plan.originalPrice > shown ? plan.originalPrice : promo && promo !== monthly && monthly > promo ? monthly : null;
  return (
    <section className="rm-section">
      <div className="mx-auto grid max-w-6xl gap-10 px-4 sm:px-6 lg:grid-cols-[1.2fr_0.8fr]">
        <div>
          <Link href="/planos" className="text-sm text-[#d8b25a] hover:underline">← Todos os planos</Link>
          <h1 className="rm-display mt-4 text-[clamp(2.1rem,4.6vw,3.5rem)] leading-tight">{plan.name}</h1>
          <p className="mt-4 max-w-[62ch] text-lg leading-relaxed text-[#b8b0a1]">{plan.headline || plan.description}</p>
          {(plan.benefits ?? []).length > 0 && <ul className="mt-7 grid gap-2.5 sm:grid-cols-2">{(plan.benefits ?? []).map(item => <li key={item} className="flex gap-2 text-sm text-[#e2dbcd]"><span aria-hidden className="text-[#d8b25a]">✓</span>{item}</li>)}</ul>}
          <h2 className="rm-display mt-10 text-2xl">Módulos inclusos ({plan.modules.length})</h2>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">{plan.modules.map(item => <div key={item.key} className="rm-card p-4"><p className="text-sm font-semibold">{item.name}</p>{item.description && <p className="mt-1 text-xs leading-relaxed text-[#a79f91]">{item.description}</p>}</div>)}</div>
        </div>
        <aside className="rm-card h-fit p-6 lg:sticky lg:top-24">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[#d8b25a]">Investimento</p>
          <div className="mt-3 flex items-baseline gap-2"><span className="rm-display text-4xl tabular-nums">{money(shown)}</span>{strike ? <span className="text-sm text-[#a79f91] line-through">{money(strike)}</span> : null}<span className="text-sm text-[#a79f91]">/mês</span></div>
          {plan.prices?.ANNUAL ? <p className="mt-1 text-sm text-[#a79f91]">ou {money(plan.prices.ANNUAL)}/ano</p> : null}
          <p className="mt-3 text-sm text-[#c9c1b2]">Implantação: <strong className="text-[#f0d58f]">{money(plan.activationFee)}</strong></p>
          {plan.setupFee ? <p className="mt-1 text-sm text-[#c9c1b2]">Setup: <strong className="text-[#f0d58f]">{money(plan.setupFee)}</strong></p> : null}
          {plan.trialDays ? <p className="mt-1 text-sm text-[#c9c1b2]">{plan.trialDays} dias de teste</p> : null}
          {plan.maxUnits ? <p className="mt-1 text-sm text-[#c9c1b2]">Até {plan.maxUnits} unidades</p> : null}
          {plan.maxUsers ? <p className="mt-1 text-sm text-[#c9c1b2]">Até {plan.maxUsers} usuários</p> : null}
          {plan.conditions ? <p className="mt-3 whitespace-pre-line text-xs leading-relaxed text-[#a79f91]">{plan.conditions}</p> : null}
          <Link href={`/checkout/${plan.slug}`} className="rm-btn rm-btn-primary mt-6 w-full">Contratar agora</Link>
          <Link href="/demonstracao" className="rm-btn rm-btn-ghost mt-2 w-full">Falar com especialista</Link>
          <p className="mt-4 text-xs leading-relaxed text-[#8f8779]">Pagamento processado pelo provedor configurado. A conta é liberada somente após a confirmação do pagamento.</p>
        </aside>
      </div>
    </section>
  );
}
