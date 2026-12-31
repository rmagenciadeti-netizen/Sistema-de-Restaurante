import type { Metadata } from "next";
import Link from "next/link";
import { apiGet, dateBr, money } from "../../../lib/site-api";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Proposta comercial", robots: { index: false, follow: false } };

type Proposal = { number: string; status: string; expired: boolean; contactName: string; company: { tradeName?: string; legalName?: string } | null; plan: { name: string; slug?: string; key?: string }; billingPeriod: string; installFee: number; monthlyPrice: number; discount: number; totalFirstPayment: number; notes?: string | null; validUntil?: string | null; acceptedAt?: string | null };
type Plan = { slug: string; modules: { key: string; name: string }[]; benefits?: string[] };

export default async function ProposalPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const data = await apiGet<{ proposal: Proposal }>(`/site/proposals/${encodeURIComponent(token)}`);
  if (!data?.proposal) return (
    <section className="mx-auto max-w-xl px-4 py-24"><h1 className="rm-display text-3xl">Proposta não encontrada</h1><p className="mt-3 text-[#a79f91]">O link pode ter expirado ou sido substituído. Solicite uma nova proposta à nossa equipe.</p><Link href="/contato" className="rm-btn rm-btn-primary mt-6">Falar com a equipe</Link></section>
  );
  const proposal = data.proposal;
  const plans = await apiGet<{ items: Plan[] }>("/site/plans");
  const plan = (plans?.items ?? []).find(item => item.slug === proposal.plan?.slug || item.slug === proposal.plan?.key);
  const checkoutSlug = plan?.slug ?? proposal.plan?.key ?? "";
  const inactive = proposal.expired || ["CANCELLED", "REJECTED", "EXPIRED"].includes(proposal.status);

  return (
    <section className="rm-section">
      <div className="mx-auto max-w-3xl px-4 sm:px-6">
        <p className="text-xs font-semibold uppercase tracking-[0.22em] text-[#d8b25a]">Proposta {proposal.number}</p>
        <h1 className="rm-display mt-2 text-[clamp(2rem,4vw,3rem)]">Olá, {proposal.contactName}.</h1>
        <p className="mt-3 leading-relaxed text-[#a79f91]">Preparamos uma condição especial para {proposal.company?.tradeName || proposal.company?.legalName || "seu restaurante"} adotar o RM Restaurant Evolution.</p>
        <div className="rm-card mt-8 p-6">
          <h2 className="rm-display text-2xl">{proposal.plan?.name}</h2>
          <dl className="mt-5 grid gap-3 text-sm sm:grid-cols-2">
            <div><dt className="text-[#a79f91]">Plano</dt><dd className="mt-0.5 font-semibold">{proposal.billingPeriod === "ANNUAL" ? "Anual" : "Mensal"}</dd></div>
            <div><dt className="text-[#a79f91]">Implantação</dt><dd className="mt-0.5 font-semibold tabular-nums">{money(proposal.installFee)}</dd></div>
            <div><dt className="text-[#a79f91]">Mensalidade</dt><dd className="mt-0.5 font-semibold tabular-nums">{money(proposal.monthlyPrice)}</dd></div>
            <div><dt className="text-[#a79f91]">Desconto</dt><dd className="mt-0.5 font-semibold tabular-nums">{money(proposal.discount)}</dd></div>
            <div><dt className="text-[#a79f91]">Primeiro pagamento</dt><dd className="mt-0.5 text-lg font-semibold tabular-nums text-[#f0d58f]">{money(proposal.totalFirstPayment)}</dd></div>
            {proposal.validUntil && <div><dt className="text-[#a79f91]">Validade</dt><dd className="mt-0.5 font-semibold">{dateBr(proposal.validUntil)}</dd></div>}
          </dl>
          {proposal.notes && <p className="mt-5 whitespace-pre-line rounded-xl border border-white/10 bg-black/30 p-4 text-sm text-[#c9c1b2]">{proposal.notes}</p>}
          {proposal.acceptedAt ? <div role="status" className="mt-6 rounded-2xl border border-emerald-400/40 bg-emerald-400/10 p-4 text-sm text-emerald-200">Proposta aceita em {dateBr(proposal.acceptedAt)}.</div>
            : inactive ? <p className="mt-6 rounded-2xl border border-[#e0705e]/40 bg-[#e0705e]/10 p-4 text-sm text-[#ffb4a8]">Esta proposta não está mais disponível para aceite. Fale conosco para atualizarmos as condições.</p>
            : <Link href={checkoutSlug ? `/checkout/${checkoutSlug}?proposal=${encodeURIComponent(token)}` : "/contato"} className="rm-btn rm-btn-primary mt-6">Aceitar proposta e contratar</Link>}
        </div>
        <p className="mt-4 text-xs text-[#8f8779]">Ao aceitar, você será levado ao checkout com os valores desta proposta. A liberação do ambiente ocorre após a confirmação do pagamento.</p>
      </div>
    </section>
  );
}
