"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { money } from "../lib/site-api";

type View = { id: string; protocol: string; status: string; plan: { name: string }; email: string; totalDue: number; installFee: number; monthlyPrice: number; discount: number; billingPeriod: string; paymentMethod: string | null; provider: string | null; paidAt: string | null; provisionedAt: string | null; contractId: string | null; lastError: string | null; charge: { method: string; status: string; dueDate: string; pixPayload: string | null; pixQrCode: string | null; boletoUrl: string | null; invoiceUrl: string | null } | null };

const LABELS: Record<string, string> = {
  PENDING_PAYMENT: "Aguardando pagamento", AWAITING_PROVIDER: "Aguardando configuração do provedor", PROVISIONING: "Pagamento confirmado — liberando ambiente",
  PROVISIONED: "Contratação concluída", PAID: "Pagamento confirmado", FAILED: "Falha no provisionamento", CANCELLED: "Contratação cancelada", AWAITING_PAYMENT: "Aguardando pagamento",
};

export function CheckoutStatus({ protocol }: { protocol: string }) {
  const params = useSearchParams();
  const token = params.get("token") ?? "";
  const [view, setView] = useState<View | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [paying, setPaying] = useState(false);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    if (!token) { setError("Link inválido: token ausente."); setLoading(false); return; }
    try {
      const response = await fetch(`/api/site/checkout/${encodeURIComponent(protocol)}?token=${encodeURIComponent(token)}`, { cache: "no-store" });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(data?.message ?? "Contratação não encontrada.");
      setView(data.checkout); setError("");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Falha ao consultar."); }
    finally { setLoading(false); }
  }, [protocol, token]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (!view || ["PROVISIONED", "CANCELLED", "FAILED"].includes(view.status)) return;
    const timer = setInterval(load, 15000);
    return () => clearInterval(timer);
  }, [view, load]);

  const pay = async () => {
    setPaying(true); setError("");
    try {
      const response = await fetch(`/api/site/checkout/${encodeURIComponent(protocol)}/pay?token=${encodeURIComponent(token)}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ method: view?.paymentMethod ?? "PIX", token }) });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(data?.message ?? "Não foi possível gerar a cobrança.");
      setView(data.checkout);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Falha ao gerar cobrança."); }
    finally { setPaying(false); }
  };

  if (loading) return <section className="mx-auto max-w-3xl px-4 py-20"><div className="rm-skeleton h-10 w-64" /><div className="rm-skeleton mt-4 h-40 w-full" /><div className="rm-skeleton mt-3 h-24 w-full" /></section>;
  if (!view) return <section className="mx-auto max-w-xl px-4 py-24"><h1 className="rm-display text-3xl">Contratação não encontrada</h1><p role="alert" className="mt-3 text-[#a79f91]">{error || "Verifique o link recebido."}</p><Link href="/planos" className="rm-btn rm-btn-primary mt-6">Ver planos</Link></section>;

  const done = view.status === "PROVISIONED";
  const pending = ["PENDING_PAYMENT", "AWAITING_PROVIDER"].includes(view.status);
  return (
    <section className="rm-section">
      <div className="mx-auto max-w-3xl px-4 sm:px-6">
        <p className="text-xs font-semibold uppercase tracking-[0.22em] text-[#d8b25a]">Protocolo {view.protocol}</p>
        <h1 className="rm-display mt-2 text-[clamp(1.9rem,4vw,2.9rem)]">{LABELS[view.status] ?? view.status}</h1>
        <p className="mt-2 text-sm text-[#a79f91]">Plano {view.plan.name} · {view.billingPeriod === "ANNUAL" ? "Anual" : "Mensal"} · e-mail {view.email}</p>

        <div className="rm-card mt-8 p-6">
          <dl className="grid gap-3 text-sm sm:grid-cols-2">
            <div><dt className="text-[#a79f91]">Assinatura</dt><dd className="mt-0.5 font-semibold tabular-nums">{money(view.monthlyPrice)}</dd></div>
            <div><dt className="text-[#a79f91]">Implantação</dt><dd className="mt-0.5 font-semibold tabular-nums">{money(view.installFee)}</dd></div>
            <div><dt className="text-[#a79f91]">Desconto</dt><dd className="mt-0.5 font-semibold tabular-nums">{money(view.discount)}</dd></div>
            <div><dt className="text-[#a79f91]">Total</dt><dd className="mt-0.5 font-semibold tabular-nums text-[#f0d58f]">{money(view.totalDue)}</dd></div>
          </dl>
          {view.lastError && <p className="mt-4 rounded-xl border border-[#e0705e]/40 bg-[#e0705e]/10 px-4 py-3 text-xs text-[#ffb4a8]">{view.lastError}</p>}
          {error && <p role="alert" className="mt-4 rounded-xl border border-[#e0705e]/40 bg-[#e0705e]/10 px-4 py-3 text-sm text-[#ffb4a8]">{error}</p>}

          {done && <div role="status" className="mt-6 rounded-2xl border border-emerald-400/40 bg-emerald-400/10 p-5"><p className="font-semibold text-emerald-200">Ambiente liberado com sucesso.</p><p className="mt-1 text-sm text-[#c9c1b2]">Acesse o sistema com o e-mail {view.email} e a senha cadastrada.</p>{view.contractId && <p className="mt-2 text-xs text-[#a79f91]">Contrato gerado e disponível no painel administrativo.</p>}</div>}
          {view.status === "PROVISIONING" && <p className="mt-6 rounded-2xl border border-[#d8b25a]/40 bg-[#d8b25a]/10 p-5 text-sm">Seu pagamento foi confirmado e o ambiente está sendo liberado. Esta página atualiza automaticamente a cada 15 segundos.</p>}
          {view.status === "FAILED" && <p className="mt-6 text-sm text-[#ffb4a8]">O pagamento foi registrado, mas a liberação falhou. A equipe administrativa pode reprocessar o provisionamento com segurança.</p>}
          {pending && (
            <div className="mt-6 grid gap-4">
              {view.charge?.pixPayload && <div className="rounded-2xl border border-white/10 bg-black/30 p-4"><p className="text-xs font-semibold uppercase tracking-wider text-[#d8b25a]">Pix copia e cola</p><p className="mt-2 break-all font-mono text-xs text-[#d7d0c3]">{view.charge.pixPayload}</p><button type="button" onClick={() => { navigator.clipboard?.writeText(view.charge!.pixPayload!).then(() => setCopied(true)).catch(() => undefined); }} className="rm-btn rm-btn-ghost mt-3 min-h-10 px-4 text-sm">{copied ? "Copiado" : "Copiar código Pix"}</button></div>}
              {view.charge?.boletoUrl || view.charge?.invoiceUrl ? <a href={view.charge.boletoUrl || view.charge.invoiceUrl || "#"} target="_blank" rel="noreferrer" className="rm-btn rm-btn-ghost">Abrir boleto / fatura</a> : null}
              {!view.charge && <button type="button" onClick={pay} disabled={paying} className="rm-btn rm-btn-primary disabled:opacity-60">{paying ? "Gerando cobrança..." : "Gerar cobrança e pagar"}</button>}
              <p className="text-xs leading-relaxed text-[#8f8779]">Esta página consulta o pagamento a cada 15 segundos. A liberação só acontece depois da confirmação do provedor.</p>
            </div>
          )}
        </div>
        <div className="mt-6 flex flex-wrap gap-3"><button type="button" onClick={load} className="rm-btn rm-btn-ghost min-h-10 px-4 text-sm">Atualizar status</button><Link href="/" className="rm-btn rm-btn-ghost min-h-10 px-4 text-sm">Ir para o início</Link></div>
      </div>
    </section>
  );
}
