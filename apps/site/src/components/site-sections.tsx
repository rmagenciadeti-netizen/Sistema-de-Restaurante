import Link from "next/link";
import { money, type BootstrapView, type PlanView, type SiteSection } from "../lib/site-api";
import { LeadForm } from "./lead-form";

function CtaButtons({ primary, secondary }: { primary?: { label: string; href: string }; secondary?: { label: string; href: string } }) {
  if (!primary && !secondary) return null;
  return (
    <div className="mt-7 flex flex-wrap gap-3">
      {primary && <Link href={primary.href} className="rm-btn rm-btn-primary">{primary.label}</Link>}
      {secondary && <Link href={secondary.href} className="rm-btn rm-btn-ghost">{secondary.label}</Link>}
    </div>
  );
}

export function PlanCard({ plan }: { plan: PlanView }) {
  const monthly = plan.prices?.MONTHLY ?? 0;
  const annual = plan.prices?.ANNUAL;
  const promo = plan.promoPrice && plan.promoPrice > 0 ? plan.promoPrice : null;
  const shown = promo && promo !== monthly ? promo : monthly;
  const strike = plan.originalPrice && plan.originalPrice > shown ? plan.originalPrice : promo && promo !== monthly && monthly > promo ? monthly : null;
  return (
    <article className={`rm-card relative flex flex-col p-6 ${plan.highlight ? "ring-1 ring-[#d8b25a]/55" : ""}`}>
      {plan.highlight && <span className="absolute -top-3 left-6 rounded-full bg-[#d8b25a] px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-black">{plan.highlight}</span>}
      <h3 className="rm-display text-2xl">{plan.name}</h3>
      <p className="mt-2 min-h-[44px] text-sm leading-relaxed text-[#a79f91]">{plan.headline || plan.description}</p>
      <div className="mt-5 border-t border-white/10 pt-5">
        <div className="flex items-baseline gap-2"><span className="rm-display text-4xl tabular-nums">{money(shown)}</span>{strike ? <span className="text-sm text-[#a79f91] line-through">{money(strike)}</span> : null}<span className="text-sm text-[#a79f91]">/mês</span></div>
        {annual ? <p className="mt-1 text-xs text-[#a79f91]">ou {money(annual)}/ano</p> : null}
        <p className="mt-2 text-xs text-[#c9c1b2]">Implantação: <strong className="font-semibold text-[#f0d58f]">{money(plan.activationFee)}</strong>{plan.trialDays ? ` · ${plan.trialDays} dias de teste` : ""}</p>
      </div>
      <ul className="mt-5 flex-1 space-y-2 text-sm text-[#d7d0c3]">
        {(plan.benefits ?? []).slice(0, 6).map(item => <li key={item} className="flex gap-2"><span aria-hidden className="text-[#d8b25a]">✓</span><span>{item}</span></li>)}
        <li className="flex gap-2"><span aria-hidden className="text-[#d8b25a]">✓</span><span>{plan.modules.length} módulos inclusos</span></li>
      </ul>
      <div className="mt-6 grid gap-2">
        <Link href={`/checkout/${plan.slug}`} className="rm-btn rm-btn-primary w-full">Contratar {plan.name}</Link>
        <Link href={`/planos/${plan.slug}`} className="rm-btn rm-btn-ghost w-full">Ver detalhes</Link>
      </div>
    </article>
  );
}

export function moduleCatalogFrom(plans: PlanView[]) {
  const map = new Map<string, { key: string; name: string; description: string; category: string; plans: string[] }>();
  for (const plan of plans) for (const item of plan.modules) {
    const current = map.get(item.key) ?? { key: item.key, name: item.name, description: item.description ?? "", category: item.category ?? "Geral", plans: [] };
    current.plans.push(plan.name); map.set(item.key, current);
  }
  return [...map.values()];
}

export function Sections({ sections, boot, planInterest }: { sections: SiteSection[]; boot: BootstrapView | null; planInterest?: string }) {
  return <>{sections.map((section, index) => <SectionBlock key={section.id ?? index} section={section} boot={boot} planInterest={planInterest} />)}</>;
}

function SectionBlock({ section, boot, planInterest }: { section: SiteSection; boot: BootstrapView | null; planInterest?: string }) {
  const plans = boot?.plans ?? [];
  switch (section.type) {
    case "hero":
      return (
        <section className="rm-grid-bg relative overflow-hidden border-b border-white/10">
          <div className="pointer-events-none absolute -top-40 right-[-10%] h-[480px] w-[480px] rounded-full bg-[#d8b25a]/15 blur-[120px]" />
          <div className="relative mx-auto grid max-w-6xl items-center gap-12 px-4 py-20 sm:px-6 lg:grid-cols-[1.15fr_0.85fr] lg:py-28">
            <div>
              {section.eyebrow && <p className="text-xs font-semibold uppercase tracking-[0.24em] text-[#d8b25a]">{section.eyebrow}</p>}
              <h1 className="rm-display mt-4 text-[clamp(2.25rem,5.4vw,4rem)] leading-[1.04]">{section.headline}</h1>
              <p className="mt-5 max-w-[60ch] text-[clamp(1rem,1.5vw,1.15rem)] leading-relaxed text-[#b8b0a1]">{section.body}</p>
              <CtaButtons primary={section.primaryCta} secondary={section.secondaryCta} />
              <ul className="mt-8 flex flex-wrap gap-x-6 gap-y-2 text-sm text-[#d7d0c3]">{(section.highlights ?? []).map((item: string) => <li key={item} className="flex items-center gap-2"><span aria-hidden className="h-1.5 w-1.5 rounded-full bg-[#d8b25a]" />{item}</li>)}</ul>
            </div>
            <div className="rm-card relative p-5">
              <div className="flex items-center justify-between border-b border-white/10 pb-4">
                <div><p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-[#d8b25a]">Planos publicados</p><p className="rm-display mt-1 text-xl">Escolha e contrate on-line</p></div>
                <span className="rounded-full border border-emerald-400/40 bg-emerald-400/10 px-2.5 py-1 text-[10px] font-semibold text-emerald-300">Checkout seguro</span>
              </div>
              <div className="mt-4 grid gap-3">
                {plans.length === 0 ? <p className="text-sm text-[#a79f91]">Planos disponíveis após a publicação no painel administrativo.</p> : plans.slice(0, 4).map(plan => (
                  <Link key={plan.slug} href={`/checkout/${plan.slug}`} className="flex items-center justify-between gap-3 rounded-2xl border border-white/10 bg-black/30 px-4 py-3.5 transition hover:border-[#d8b25a]/60">
                    <div><p className="text-sm font-semibold">{plan.name}</p><p className="text-xs text-[#a79f91]">{plan.modules.length} módulos inclusos</p></div>
                    <div className="text-right"><p className="text-sm font-semibold tabular-nums text-[#f0d58f]">{money(plan.prices?.MONTHLY ?? 0)}<span className="font-normal text-[#a79f91]">/mês</span></p><p className="text-[11px] text-[#a79f91]">+ {money(plan.activationFee)} implantação</p></div>
                  </Link>
                ))}
              </div>
              <p className="mt-4 text-[11px] text-[#8f8779]">A liberação do ambiente ocorre após a confirmação do pagamento pelo provedor.</p>
            </div>
          </div>
        </section>
      );
    case "stats":
      return (
        <section className="border-b border-white/10 bg-[#0b0b0e]">
          <div className="mx-auto grid max-w-6xl grid-cols-2 gap-6 px-4 py-10 sm:px-6 lg:grid-cols-4">
            {(section.items ?? []).map((item: { value: string; label: string }) => <div key={item.label} className="text-center lg:text-left"><p className="rm-display text-2xl text-[#f0d58f] sm:text-3xl">{item.value}</p><p className="mt-1 text-sm text-[#a79f91]">{item.label}</p></div>)}
          </div>
        </section>
      );
    case "modules": {
      const catalog = moduleCatalogFrom(plans);
      const items = catalog.length ? catalog.slice(0, 8).map(item => ({ title: item.name, body: item.description })) : [{ title: "Operação completa", body: "PDV, mesas, cozinha, delivery e financeiro integrados." }, { title: "Vendedor IA", body: "Atendimento e pedidos pelo WhatsApp." }];
      return (
        <section className="rm-section">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <div className="max-w-2xl"><p className="text-xs font-semibold uppercase tracking-[0.24em] text-[#d8b25a]">Módulos integrados</p><h2 className="rm-display mt-3 text-[clamp(1.9rem,3.6vw,2.9rem)] leading-tight">{section.title}</h2><p className="mt-4 leading-relaxed text-[#a79f91]">{section.body}</p></div>
            <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{items.map((item: { title: string; body: string }) => <div key={item.title} className="rm-card p-5"><h3 className="font-semibold">{item.title}</h3><p className="mt-2 text-sm leading-relaxed text-[#a79f91]">{item.body}</p></div>)}</div>
            {section.cta && <Link href={section.cta.href} className="rm-btn rm-btn-ghost mt-8">{section.cta.label}</Link>}
          </div>
        </section>
      );
    }
    case "feature-split":
      return (
        <section className="rm-section border-y border-white/10 bg-[#0b0b0e]">
          <div className="mx-auto grid max-w-6xl items-center gap-10 px-4 sm:px-6 lg:grid-cols-2">
            <div><p className="text-xs font-semibold uppercase tracking-[0.24em] text-[#d8b25a]">Inteligência artificial</p><h2 className="rm-display mt-3 text-[clamp(1.9rem,3.6vw,2.8rem)] leading-tight">{section.title}</h2><p className="mt-4 leading-relaxed text-[#a79f91]">{section.body}</p><CtaButtons primary={section.cta} /></div>
            <ul className="rm-card grid gap-4 p-6">{(section.bullets ?? []).map((item: string) => <li key={item} className="flex gap-3 rounded-xl border border-white/10 bg-black/30 p-4 text-sm text-[#e2dbcd]"><span aria-hidden className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#d8b25a]/15 text-[11px] text-[#f0d58f]">✓</span>{item}</li>)}</ul>
          </div>
        </section>
      );
    case "features":
      return (
        <section className="rm-section">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <div className="max-w-2xl"><h2 className="rm-display text-[clamp(1.9rem,3.6vw,2.8rem)] leading-tight">{section.title}</h2>{section.body && <p className="mt-4 leading-relaxed text-[#a79f91]">{section.body}</p>}</div>
            <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{(section.items ?? []).map((item: { title: string; body: string }) => <div key={item.title} className="rm-card p-6"><h3 className="text-base font-semibold text-[#f4efe4]">{item.title}</h3><p className="mt-2 text-sm leading-relaxed text-[#a79f91]">{item.body}</p></div>)}</div>
            {section.cta && <Link href={section.cta.href} className="rm-btn rm-btn-ghost mt-8">{section.cta.label}</Link>}
          </div>
        </section>
      );
    case "segments":
      return (
        <section className="rm-section border-y border-white/10 bg-[#0b0b0e]">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <div className="max-w-2xl"><h2 className="rm-display text-[clamp(1.9rem,3.6vw,2.8rem)]">{section.title}</h2>{section.body && <p className="mt-4 text-[#a79f91]">{section.body}</p>}</div>
            <div className="mt-8 flex flex-wrap gap-3">{(boot?.segments ?? []).map(segment => <Link key={segment.slug} href={`/${segment.slug}`} className="rm-btn rm-btn-ghost min-h-11 px-5 text-sm">{segment.name}</Link>)}</div>
          </div>
        </section>
      );
    case "module-catalog": {
      const catalog = moduleCatalogFrom(plans);
      return (
        <section className="rm-section">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <h2 className="rm-display text-[clamp(1.9rem,3.6vw,2.8rem)]">{section.title}</h2>
            {section.body && <p className="mt-3 max-w-2xl text-[#a79f91]">{section.body}</p>}
            {catalog.length === 0 ? <div className="rm-card mt-8 p-8 text-center text-sm text-[#a79f91]">Nenhum módulo publicado ainda. <Link href="/planos" className="text-[#f0d58f] underline">Ver planos</Link></div> : (
              <div className="mt-8 overflow-x-auto rounded-2xl border border-white/10">
                <table className="w-full min-w-[640px] text-left text-sm">
                  <thead className="bg-white/[0.04] text-xs uppercase tracking-wider text-[#a79f91]"><tr><th className="px-5 py-3.5">Módulo</th><th className="px-5 py-3.5">Categoria</th><th className="px-5 py-3.5">Incluído em</th></tr></thead>
                  <tbody>{catalog.map(item => <tr key={item.key} className="border-t border-white/10"><td className="px-5 py-3.5"><p className="font-medium">{item.name}</p><p className="mt-0.5 text-xs text-[#a79f91]">{item.description}</p></td><td className="px-5 py-3.5 text-[#c9c1b2]">{item.category}</td><td className="px-5 py-3.5 text-[#f0d58f]">{item.plans.join(", ")}</td></tr>)}</tbody>
                </table>
              </div>
            )}
          </div>
        </section>
      );
    }
    case "plan-pricing":
      return (
        <section className="rm-section">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <div className="max-w-2xl"><h2 className="rm-display text-[clamp(1.9rem,3.6vw,2.8rem)]">{section.title ?? "Planos e preços"}</h2>{section.body && <p className="mt-4 text-[#a79f91]">{section.body}</p>}</div>
            <div className="mt-10 grid gap-5 md:grid-cols-2 xl:grid-cols-4">{plans.map(plan => <PlanCard key={plan.slug} plan={plan} />)}</div>
          </div>
        </section>
      );
    case "faq":
      return (
        <section className="rm-section border-y border-white/10 bg-[#0b0b0e]">
          <div className="mx-auto max-w-3xl px-4 sm:px-6">
            <h2 className="rm-display text-[clamp(1.9rem,3.6vw,2.8rem)]">{section.title ?? "Perguntas frequentes"}</h2>
            <div className="mt-8 grid gap-3">{(section.items ?? []).map((item: { q: string; a: string }) => <details key={item.q} className="rm-card group p-5"><summary className="flex min-h-8 cursor-pointer list-none items-center justify-between gap-4 font-medium">{item.q}<span aria-hidden className="text-[#d8b25a] transition group-open:rotate-45">+</span></summary><p className="mt-3 text-sm leading-relaxed text-[#a79f91]">{item.a}</p></details>)}</div>
          </div>
        </section>
      );
    case "rich-text":
      return (
        <section className="rm-section">
          <div className="mx-auto max-w-3xl px-4 sm:px-6">
            <div className="grid gap-6">{(section.items ?? []).map((item: { title: string; body: string }) => <div key={item.title} className="rm-card p-6"><h2 className="rm-display text-2xl">{item.title}</h2><p className="mt-3 leading-relaxed text-[#b8b0a1]">{item.body}</p></div>)}</div>
          </div>
        </section>
      );
    case "demo-form":
    case "contact":
      return (
        <section className="rm-section">
          <div className="mx-auto grid max-w-6xl gap-10 px-4 sm:px-6 lg:grid-cols-[0.8fr_1.2fr]">
            <div><h2 className="rm-display text-[clamp(1.8rem,3vw,2.5rem)]">{section.title}</h2><p className="mt-4 leading-relaxed text-[#a79f91]">{section.body}</p>
              <ul className="mt-6 space-y-3 text-sm text-[#c9c1b2]"><li>• Retorno em horário comercial</li><li>• Demonstração com exemplos do seu segmento</li><li>• Proposta com valores e condições claras</li></ul></div>
            <div className="rm-card p-6"><LeadForm kind={section.type === "demo-form" ? "DEMO" : "CONTACT"} planInterest={planInterest} /></div>
          </div>
        </section>
      );
    case "cta":
      return (
        <section className="rm-section">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <div className="rm-card relative overflow-hidden px-6 py-12 text-center sm:px-12">
              <div className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-[#d8b25a]/70 to-transparent" />
              <h2 className="rm-display mx-auto max-w-2xl text-[clamp(1.9rem,3.8vw,3rem)] leading-tight">{section.title}</h2>
              {section.body && <p className="mx-auto mt-4 max-w-xl text-[#a79f91]">{section.body}</p>}
              <div className="mt-7 flex flex-wrap justify-center gap-3">{section.cta && <Link href={section.cta.href} className="rm-btn rm-btn-primary">{section.cta.label}</Link>}{section.secondaryCta && <Link href={section.secondaryCta.href} className="rm-btn rm-btn-ghost">{section.secondaryCta.label}</Link>}</div>
            </div>
          </div>
        </section>
      );
    default:
      return null;
  }
}
