import Link from "next/link";
import { money, type BootstrapView, type PlanView, type SiteSection } from "../lib/site-api";
import { LeadForm } from "./lead-form";

function CtaButtons({ primary, secondary }: { primary?: { label: string; href: string }; secondary?: { label: string; href: string } }) {
  if (!primary && !secondary) return null;
  return (
    <div className="mt-8 flex flex-wrap gap-3">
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
    <article className={`rm-card rm-card-lift flex flex-col p-6 ${plan.highlight ? "rm-card-gold" : ""}`}>
      {plan.highlight && <span className="rm-ribbon">{plan.highlight}</span>}
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="rm-eyebrow">Plano</p>
          <h3 className="rm-display mt-2 text-2xl">{plan.name}</h3>
        </div>
        <span className="rm-icon-badge" aria-hidden="true">{plan.name.slice(0, 1)}</span>
      </div>
      <p className="mt-2 min-h-[44px] text-sm leading-relaxed text-[#b3aa99]">{plan.headline || plan.description}</p>
      <div className="mt-5 border-t border-white/10 pt-5">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
          <span className="rm-price rm-gold-text">{money(shown)}</span>
          {strike ? <span className="text-sm text-[#9c9384] line-through">{money(strike)}</span> : null}
          <span className="text-sm text-[#b3aa99]">/mês</span>
        </div>
        {annual ? <p className="mt-1.5 text-xs text-[#b3aa99]">ou {money(annual)}/ano</p> : null}
        <p className="mt-3 text-xs text-[#d6cebf]">Implantação: <strong className="font-semibold text-[#f1d27a]">{money(plan.activationFee)}</strong>{plan.trialDays ? ` · ${plan.trialDays} dias de teste` : ""}</p>
      </div>
      <ul className="mt-5 flex-1 space-y-2.5 text-sm text-[#e2dbcd]">
        {(plan.benefits ?? []).slice(0, 6).map(item => <li key={item} className="flex gap-2.5"><span aria-hidden className="rm-check">✓</span><span>{item}</span></li>)}
        <li className="flex gap-2.5"><span aria-hidden className="rm-check">✓</span><span>{plan.modules.length} módulos inclusos</span></li>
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

function SectionHeading({ eyebrow, title, body }: { eyebrow?: string; title: string; body?: string }) {
  return (
    <div className="max-w-2xl">
      {eyebrow && <p className="rm-eyebrow">{eyebrow}</p>}
      <h2 className="rm-display mt-3 text-[clamp(1.9rem,3.6vw,2.9rem)] leading-[1.08]">{title}</h2>
      {body && <p className="mt-4 leading-relaxed text-[#b3aa99]">{body}</p>}
    </div>
  );
}

function SectionBlock({ section, boot, planInterest }: { section: SiteSection; boot: BootstrapView | null; planInterest?: string }) {
  const plans = boot?.plans ?? [];
  switch (section.type) {
    case "hero":
      return (
        <section className="rm-hero">
          <div className="rm-hero-ring" style={{ width: 520, height: 520, right: -160, top: -180 }} aria-hidden="true" />
          <div className="rm-hero-ring" style={{ width: 760, height: 760, right: -270, top: -300, animationDelay: "-4s" }} aria-hidden="true" />
          <img className="rm-watermark-logo" src="/brand/rm-logo.png" alt="" aria-hidden="true" />
          <div className="relative mx-auto grid max-w-6xl items-center gap-12 px-4 py-20 sm:px-6 lg:grid-cols-[1.15fr_0.85fr] lg:py-28">
            <div className="rm-reveal">
              <div className="flex flex-wrap items-center gap-3">
                <span className="rm-tag"><img src="/brand/rm-logo.png" alt="" width={18} height={17} /> Plataforma completa</span>
                {section.eyebrow && <p className="rm-eyebrow">{/rm restaurant/i.test(section.eyebrow) ? "RM RESTAURANT" : section.eyebrow}</p>}
              </div>
              <h1 className="rm-display mt-5 text-[clamp(2.35rem,5.4vw,4.15rem)] leading-[1.03]">{section.headline}</h1>
              <p className="mt-5 max-w-[60ch] text-[clamp(1rem,1.5vw,1.16rem)] leading-relaxed text-[#c9c1b2]">{section.body}</p>
              <CtaButtons primary={section.primaryCta} secondary={section.secondaryCta} />
              <ul className="mt-9 flex flex-wrap gap-x-6 gap-y-2.5 text-sm text-[#e2dbcd]">{(section.highlights ?? []).map((item: string) => <li key={item} className="flex items-center gap-2"><span aria-hidden className="rm-check">✓</span>{item}</li>)}</ul>
            </div>
            <div className="rm-card rm-card-gold rm-reveal rm-reveal-2 relative overflow-hidden p-5 sm:p-6">
              <div className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-[#f1d27a] to-transparent" aria-hidden="true" />
              <div className="flex items-center justify-between gap-3 border-b border-white/10 pb-4">
                <div>
                  <p className="rm-eyebrow">Planos publicados</p>
                  <p className="rm-display mt-2 text-xl">Escolha e contrate on-line</p>
                </div>
                <span className="rounded-full border border-emerald-400/40 bg-emerald-400/10 px-2.5 py-1 text-[10px] font-semibold text-emerald-300">Checkout seguro</span>
              </div>
              <div className="mt-4 grid gap-3">
                {plans.length === 0 ? <p className="text-sm text-[#b3aa99]">Planos disponíveis após a publicação no painel administrativo.</p> : plans.slice(0, 4).map(plan => (
                  <Link key={plan.slug} href={`/checkout/${plan.slug}`} className="group flex items-center justify-between gap-3 rounded-2xl border border-white/10 bg-black/35 px-4 py-3.5 transition hover:border-[#d4a73a]/70 hover:bg-[#d4a73a]/[.06]">
                    <div><p className="text-sm font-semibold">{plan.name}</p><p className="text-xs text-[#b3aa99]">{plan.modules.length} módulos inclusos</p></div>
                    <div className="text-right"><p className="text-sm font-semibold tabular-nums text-[#f1d27a]">{money(plan.prices?.MONTHLY ?? 0)}<span className="font-normal text-[#b3aa99]">/mês</span></p><p className="text-[11px] text-[#b3aa99]">+ {money(plan.activationFee)} implantação</p></div>
                  </Link>
                ))}
              </div>
              <p className="mt-4 text-[11px] text-[#9c9384]">A liberação do ambiente ocorre após a confirmação do pagamento pelo provedor.</p>
            </div>
          </div>
        </section>
      );
    case "stats":
      return (
        <section className="border-b border-white/10 bg-[#08080a]">
          <div className="mx-auto grid max-w-6xl grid-cols-2 gap-6 px-4 py-12 sm:px-6 lg:grid-cols-4">
            {(section.items ?? []).map((item: { value: string; label: string }) => (
              <div key={item.label} className="border-l border-[#d4a73a]/35 pl-4 text-left">
                <p className="rm-display text-[clamp(1.7rem,3vw,2.4rem)] text-[#f1d27a]">{item.value}</p>
                <p className="mt-1 text-sm text-[#b3aa99]">{item.label}</p>
              </div>
            ))}
          </div>
        </section>
      );
    case "modules": {
      const catalog = moduleCatalogFrom(plans);
      const items = catalog.length ? catalog.slice(0, 8).map(item => ({ title: item.name, body: item.description })) : [{ title: "Operação completa", body: "PDV, mesas, cozinha, delivery e financeiro integrados." }, { title: "Vendedor IA", body: "Atendimento e pedidos pelo WhatsApp." }];
      return (
        <section className="rm-section">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <SectionHeading eyebrow="Módulos integrados" title={section.title} body={section.body} />
            <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{items.map((item: { title: string; body: string }, index: number) => (
              <div key={item.title} className="rm-card rm-card-lift p-5">
                <span className="rm-icon-badge" aria-hidden="true">{String(index + 1).padStart(2, "0")}</span>
                <h3 className="mt-4 font-semibold text-[#faf7ef]">{item.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-[#b3aa99]">{item.body}</p>
              </div>
            ))}</div>
            {section.cta && <Link href={section.cta.href} className="rm-btn rm-btn-ghost mt-9">{section.cta.label}</Link>}
          </div>
        </section>
      );
    }
    case "feature-split":
      return (
        <section className="rm-section border-y border-white/10 bg-[#08080a]">
          <div className="mx-auto grid max-w-6xl items-center gap-10 px-4 sm:px-6 lg:grid-cols-2">
            <div><p className="rm-eyebrow">Inteligência artificial</p><h2 className="rm-display mt-3 text-[clamp(1.9rem,3.6vw,2.8rem)] leading-[1.08]">{section.title}</h2><p className="mt-4 leading-relaxed text-[#b3aa99]">{section.body}</p><CtaButtons primary={section.cta} /></div>
            <ul className="grid gap-3">{(section.bullets ?? []).map((item: string) => <li key={item} className="rm-card flex gap-3 p-4 text-sm text-[#e9e3d6]"><span aria-hidden className="rm-check mt-0.5">✓</span>{item}</li>)}</ul>
          </div>
        </section>
      );
    case "features":
      return (
        <section className="rm-section">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <SectionHeading title={section.title} body={section.body} />
            <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{(section.items ?? []).map((item: { title: string; body: string }, index: number) => (
              <div key={item.title} className="rm-card rm-card-lift p-6">
                <span className="rm-icon-badge" aria-hidden="true">{String(index + 1).padStart(2, "0")}</span>
                <h3 className="mt-4 text-base font-semibold text-[#faf7ef]">{item.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-[#b3aa99]">{item.body}</p>
              </div>
            ))}</div>
            {section.cta && <Link href={section.cta.href} className="rm-btn rm-btn-ghost mt-9">{section.cta.label}</Link>}
          </div>
        </section>
      );
    case "segments":
      return (
        <section className="rm-section border-y border-white/10 bg-[#08080a]">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <SectionHeading title={section.title} body={section.body} />
            <div className="mt-8 flex flex-wrap gap-3">{(boot?.segments ?? []).map(segment => <Link key={segment.slug} href={`/${segment.slug}`} className="rm-btn rm-btn-ghost min-h-11 px-5 text-sm">{segment.name}</Link>)}</div>
          </div>
        </section>
      );
    case "module-catalog": {
      const catalog = moduleCatalogFrom(plans);
      return (
        <section className="rm-section">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <SectionHeading eyebrow="Catálogo" title={section.title} body={section.body} />
            {catalog.length === 0 ? <div className="rm-card mt-8 p-8 text-center text-sm text-[#b3aa99]">Nenhum módulo publicado ainda. <Link href="/planos" className="text-[#f1d27a] underline">Ver planos</Link></div> : (
              <div className="mt-8 overflow-x-auto rounded-2xl border border-[#d4a73a]/25 bg-[#0b0b0d]">
                <table className="w-full min-w-[640px] text-left text-sm">
                  <thead className="bg-[#d4a73a]/10 text-[11px] uppercase tracking-[0.14em] text-[#f1d27a]"><tr><th className="px-5 py-4">Módulo</th><th className="px-5 py-4">Categoria</th><th className="px-5 py-4">Incluído em</th></tr></thead>
                  <tbody>{catalog.map(item => <tr key={item.key} className="border-t border-white/10 transition hover:bg-white/[0.03]"><td className="px-5 py-4"><p className="font-semibold text-[#faf7ef]">{item.name}</p><p className="mt-0.5 text-xs text-[#b3aa99]">{item.description}</p></td><td className="px-5 py-4"><span className="rm-tag">{item.category}</span></td><td className="px-5 py-4 text-[#f1d27a]">{item.plans.join(", ")}</td></tr>)}</tbody>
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
            <SectionHeading eyebrow="Planos e preços" title={section.title ?? "Planos e preços"} body={section.body} />
            <div className="mt-10 grid gap-5 md:grid-cols-2 xl:grid-cols-4">{plans.map(plan => <PlanCard key={plan.slug} plan={plan} />)}</div>
            <p className="mt-6 text-xs text-[#9c9384]">Valores em reais. Implantação cobrada uma única vez. Contratação on-line com contrato, cobrança e liberação do ambiente.</p>
          </div>
        </section>
      );
    case "faq":
      return (
        <section className="rm-section border-y border-white/10 bg-[#08080a]">
          <div className="mx-auto max-w-3xl px-4 sm:px-6">
            <SectionHeading eyebrow="Dúvidas" title={section.title ?? "Perguntas frequentes"} />
            <div className="mt-8 grid gap-3">{(section.items ?? []).map((item: { q: string; a: string }) => <details key={item.q} className="rm-card group p-5"><summary className="flex min-h-8 cursor-pointer list-none items-center justify-between gap-4 font-medium text-[#faf7ef]">{item.q}<span aria-hidden className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-[#d4a73a]/45 text-[#f1d27a] transition group-open:rotate-45">+</span></summary><p className="mt-3 text-sm leading-relaxed text-[#b3aa99]">{item.a}</p></details>)}</div>
          </div>
        </section>
      );
    case "rich-text":
      return (
        <section className="rm-section">
          <div className="mx-auto max-w-3xl px-4 sm:px-6">
            <div className="grid gap-6">{(section.items ?? []).map((item: { title: string; body: string }) => <div key={item.title} className="rm-card p-6"><h2 className="rm-display text-2xl">{item.title}</h2><p className="mt-3 leading-relaxed text-[#b3aa99]">{item.body}</p></div>)}</div>
          </div>
        </section>
      );
    case "demo-form":
    case "contact":
      return (
        <section className="rm-section">
          <div className="mx-auto grid max-w-6xl gap-10 px-4 sm:px-6 lg:grid-cols-[0.85fr_1.15fr]">
            <div>
              <p className="rm-eyebrow">Fale com a equipe</p>
              <h2 className="rm-display mt-3 text-[clamp(1.8rem,3vw,2.6rem)] leading-[1.08]">{section.title}</h2>
              <p className="mt-4 leading-relaxed text-[#b3aa99]">{section.body}</p>
              <ul className="mt-7 space-y-3 text-sm text-[#e2dbcd]">
                <li className="flex gap-2.5"><span aria-hidden className="rm-check">✓</span>Retorno em horário comercial</li>
                <li className="flex gap-2.5"><span aria-hidden className="rm-check">✓</span>Demonstração com exemplos do seu segmento</li>
                <li className="flex gap-2.5"><span aria-hidden className="rm-check">✓</span>Proposta com valores e condições claras</li>
              </ul>
            </div>
            <div className="rm-card rm-card-gold p-6 sm:p-8"><LeadForm kind={section.type === "demo-form" ? "DEMO" : "CONTACT"} planInterest={planInterest} /></div>
          </div>
        </section>
      );
    case "cta":
      return (
        <section className="rm-section">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <div className="rm-card rm-card-gold relative overflow-hidden px-6 py-14 text-center sm:px-12">
              <img className="pointer-events-none absolute -right-10 -top-16 w-56 opacity-[0.09]" src="/brand/rm-logo.png" alt="" aria-hidden="true" />
              <div className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-[#f1d27a] to-transparent" aria-hidden="true" />
              <p className="rm-eyebrow justify-center">RM RESTAURANT</p>
              <h2 className="rm-display mx-auto mt-4 max-w-2xl text-[clamp(1.9rem,3.8vw,3.1rem)] leading-[1.06]">{section.title}</h2>
              {section.body && <p className="mx-auto mt-4 max-w-xl text-[#c9c1b2]">{section.body}</p>}
              <div className="mt-8 flex flex-wrap justify-center gap-3">{section.cta && <Link href={section.cta.href} className="rm-btn rm-btn-primary">{section.cta.label}</Link>}{section.secondaryCta && <Link href={section.secondaryCta.href} className="rm-btn rm-btn-ghost">{section.secondaryCta.label}</Link>}</div>
            </div>
          </div>
        </section>
      );
    default:
      return null;
  }
}
