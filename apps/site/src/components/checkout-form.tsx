"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { money, type PlanView } from "../lib/site-api";

type Options = { online: boolean; methods: { key: string; label: string }[]; message?: string | null };

export function CheckoutForm({ plan, proposalToken }: { plan: PlanView; proposalToken?: string }) {
  const router = useRouter();
  const [period, setPeriod] = useState<"MONTHLY" | "ANNUAL">(plan.prices?.ANNUAL ? "ANNUAL" : "MONTHLY");
  const [options, setOptions] = useState<Options | null>(null);
  const [method, setMethod] = useState("PIX");
  const [form, setForm] = useState({ legalName: "", tradeName: "", document: "", companyEmail: "", phone: "", segment: "restaurantes", responsibleName: "", responsibleCpf: "", zip: "", street: "", number: "", complement: "", district: "", city: "", state: "", adminName: "", adminEmail: "", adminPassword: "", couponCode: "", acceptedTerms: false });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [status, setStatus] = useState<"idle" | "sending" | "error">("idle");
  const [feedback, setFeedback] = useState("");
  const keyRef = useRef("");
  useEffect(() => {
    if (!keyRef.current) keyRef.current = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    fetch("/api/site/payment-options").then(r => r.ok ? r.json() : null).then(data => data && setOptions(data)).catch(() => setOptions(null));
    if (proposalToken) {
      fetch(`/api/site/proposals/${proposalToken}`).then(r => r.ok ? r.json() : null).then(data => {
        const p = data?.proposal;
        if (!p) return;
        setForm(current => ({ ...current, legalName: p.company?.legalName ?? current.legalName, tradeName: p.company?.tradeName ?? current.tradeName, document: p.company?.document ?? current.document, companyEmail: p.company?.email ?? p.email ?? current.companyEmail, phone: p.phone ?? current.phone, adminName: p.contactName ?? current.adminName }));
      }).catch(() => undefined);
    }
  }, [proposalToken]);
  const price = Number(plan.prices?.[period] ?? 0);
  const total = price + Number(plan.activationFee ?? 0);
  const set = (field: keyof typeof form, value: string | boolean) => { setForm(current => ({ ...current, [field]: value })); setErrors(current => ({ ...current, [field]: "" })); };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const next: Record<string, string> = {};
    if (form.legalName.trim().length < 2) next.legalName = "Informe a razão social.";
    if (form.tradeName.trim().length < 2) next.tradeName = "Informe o nome fantasia.";
    if (form.document.replace(/\D/g, "").length < 11) next.document = "Informe CNPJ ou CPF válido.";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.companyEmail)) next.companyEmail = "Informe um e-mail válido.";
    if (form.phone.replace(/\D/g, "").length < 10) next.phone = "Informe DDD + número.";
    if (form.adminName.trim().length < 2) next.adminName = "Informe o nome do administrador.";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.adminEmail)) next.adminEmail = "Informe o e-mail de acesso.";
    if (form.adminPassword.length < 8) next.adminPassword = "Use ao menos 8 caracteres.";
    if (!form.acceptedTerms) next.acceptedTerms = "Aceite os termos para continuar.";
    setErrors(next);
    if (Object.keys(next).length) return;
    setStatus("sending"); setFeedback("");
    try {
      const params = typeof window !== "undefined" ? new URLSearchParams(window.location.search) : new URLSearchParams();
      const response = await fetch("/api/site/checkout", {
        method: "POST", headers: { "content-type": "application/json", "idempotency-key": keyRef.current },
        body: JSON.stringify({
          planSlug: plan.slug, billingPeriod: period, paymentMethod: method, acceptedTerms: form.acceptedTerms, couponCode: form.couponCode.trim() || undefined, proposalToken,
          company: { legalName: form.legalName, tradeName: form.tradeName, document: form.document, email: form.companyEmail, phone: form.phone, segment: form.segment, responsibleName: form.responsibleName, responsibleCpf: form.responsibleCpf, address: { zip: form.zip, street: form.street, number: form.number, complement: form.complement, district: form.district, city: form.city, state: form.state } },
          adminName: form.adminName, adminEmail: form.adminEmail, adminPassword: form.adminPassword,
          source: params.get("utm_source") ?? "site", landingPath: "/checkout/" + plan.slug,
        }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(data?.message ?? "Não foi possível concluir a contratação.");
      router.push(`/checkout/pagamento/${encodeURIComponent(data.protocol)}?token=${encodeURIComponent(data.token)}`);
    } catch (error) {
      setStatus("error"); setFeedback(error instanceof Error ? error.message : "Falha de conexão. Tente novamente.");
    }
  };

  const input = (field: keyof typeof form, label: string, options: { type?: string; placeholder?: string; className?: string; required?: boolean } = {}) => (
    <div className={options.className}>
      <label className="rm-label" htmlFor={`f-${field}`}>{label}{options.required ? " *" : ""}</label>
      <input id={`f-${field}`} type={options.type ?? "text"} className="rm-input" value={String(form[field] ?? "")} onChange={event => set(field, event.target.value)} aria-invalid={Boolean(errors[field])} placeholder={options.placeholder} autoComplete={options.type === "password" ? "new-password" : undefined} />
      {errors[field] && <p className="mt-1 text-xs text-[#f09382]">{errors[field]}</p>}
    </div>
  );

  return (
    <section className="rm-section">
      <div className="mx-auto grid max-w-6xl gap-8 px-4 sm:px-6 lg:grid-cols-[1.35fr_0.65fr]">
        <form onSubmit={submit} noValidate className="grid gap-5">
          <div><Link href={`/planos/${plan.slug}`} className="text-sm text-[#d8b25a] hover:underline">← Voltar ao plano</Link><h1 className="rm-display mt-3 text-[clamp(1.9rem,3.6vw,2.8rem)]">Contratar {plan.name}</h1><p className="mt-2 text-sm text-[#a79f91]">Preencha os dados da empresa e do acesso administrativo. A cobrança é gerada em seguida.</p></div>
          <div className="rm-card grid gap-4 p-5 sm:p-6">
            <h2 className="rm-display text-xl">1. Empresa</h2>
            <div className="grid gap-4 sm:grid-cols-2">{input("legalName", "Razão social", { required: true, placeholder: "Restaurante Exemplo LTDA" })}{input("tradeName", "Nome fantasia", { required: true, placeholder: "Restaurante Exemplo" })}{input("document", "CNPJ ou CPF", { required: true, placeholder: "00.000.000/0000-00" })}{input("companyEmail", "E-mail da empresa", { type: "email", required: true, placeholder: "financeiro@restaurante.com.br" })}{input("phone", "WhatsApp", { required: true, placeholder: "(11) 99999-9999" })}
              <div><label className="rm-label" htmlFor="f-segment">Segmento</label><select id="f-segment" className="rm-input" value={form.segment} onChange={event => set("segment", event.target.value)}>{["restaurantes", "pizzarias", "hamburguerias", "pastelarias", "lanchonetes", "delivery", "franquias"].map(item => <option key={item} value={item}>{item[0].toUpperCase() + item.slice(1)}</option>)}</select></div>
              {input("responsibleName", "Responsável legal", { placeholder: "Nome completo" })}{input("responsibleCpf", "CPF do responsável", { placeholder: "000.000.000-00" })}
            </div>
          </div>
          <div className="rm-card grid gap-4 p-5 sm:p-6">
            <h2 className="rm-display text-xl">2. Endereço</h2>
            <div className="grid gap-4 sm:grid-cols-3">{input("zip", "CEP", { placeholder: "00000-000" })}{input("street", "Logradouro", { className: "sm:col-span-2", placeholder: "Rua, avenida..." })}{input("number", "Número", { placeholder: "123" })}{input("complement", "Complemento", { placeholder: "Sala 2" })}{input("district", "Bairro", { placeholder: "Centro" })}{input("city", "Cidade", { className: "sm:col-span-2", placeholder: "São Paulo" })}{input("state", "UF", { placeholder: "SP" })}</div>
          </div>
          <div className="rm-card grid gap-4 p-5 sm:p-6">
            <h2 className="rm-display text-xl">3. Acesso ao sistema</h2>
            <div className="grid gap-4 sm:grid-cols-2">{input("adminName", "Nome do administrador", { required: true, placeholder: "Maria Silva" })}{input("adminEmail", "E-mail de acesso", { type: "email", required: true, placeholder: "voce@restaurante.com.br" })}{input("adminPassword", "Senha (mínimo 8 caracteres)", { type: "password", required: true })}</div>
          </div>
          <div className="rm-card grid gap-4 p-5 sm:p-6">
            <h2 className="rm-display text-xl">4. Pagamento</h2>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => setPeriod("MONTHLY")} aria-pressed={period === "MONTHLY"} className={`rm-btn min-h-11 px-4 text-sm ${period === "MONTHLY" ? "rm-btn-primary" : "rm-btn-ghost"}`}>Mensal — {money(plan.prices?.MONTHLY ?? 0)}/mês</button>
              {plan.prices?.ANNUAL ? <button type="button" onClick={() => setPeriod("ANNUAL")} aria-pressed={period === "ANNUAL"} className={`rm-btn min-h-11 px-4 text-sm ${period === "ANNUAL" ? "rm-btn-primary" : "rm-btn-ghost"}`}>Anual — {money(plan.prices.ANNUAL)}/ano</button> : null}
            </div>
            <div className="flex flex-wrap gap-2">
              {(options?.methods ?? [{ key: "PIX", label: "Pix" }, { key: "BOLETO", label: "Boleto" }, { key: "CREDIT_CARD", label: "Cartão" }]).map(item => <button key={item.key} type="button" onClick={() => setMethod(item.key)} aria-pressed={method === item.key} className={`rm-btn min-h-11 px-4 text-sm ${method === item.key ? "rm-btn-primary" : "rm-btn-ghost"}`}>{item.label}</button>)}
            </div>
            {options && !options.online && <p className="rounded-xl border border-[#d8b25a]/30 bg-[#d8b25a]/10 px-4 py-3 text-xs leading-relaxed text-[#e9d8a8]">{options.message || "O pagamento on-line ainda está sendo configurado. Sua contratação ficará registrada e a equipe concluirá a cobrança."}</p>}
            <div className="grid gap-4 sm:grid-cols-2">{input("couponCode", "Cupom de desconto", { placeholder: "Opcional" })}</div>
            <label className="flex items-start gap-3 text-sm leading-relaxed text-[#c9c1b2]"><input type="checkbox" checked={form.acceptedTerms} onChange={event => set("acceptedTerms", event.target.checked)} className="mt-1 h-5 w-5 shrink-0 accent-[#d8b25a]" /><span>Li e aceito os <Link href="/termos" className="inline-block text-[#f0d58f] underline">termos de uso</Link> e a <Link href="/privacidade" className="inline-block text-[#f0d58f] underline">política de privacidade</Link>.</span></label>
            {errors.acceptedTerms && <p className="text-xs text-[#f09382]">{errors.acceptedTerms}</p>}
          </div>
          {status === "error" && <p role="alert" className="rounded-xl border border-[#e0705e]/40 bg-[#e0705e]/10 px-4 py-3 text-sm text-[#ffb4a8]">{feedback}</p>}
          <button type="submit" disabled={status === "sending"} className="rm-btn rm-btn-primary w-full disabled:cursor-not-allowed disabled:opacity-60">{status === "sending" ? "Gerando contratação..." : "Confirmar contratação"}</button>
        </form>
        <aside className="rm-card h-fit p-6 lg:sticky lg:top-24">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[#d8b25a]">Resumo</p>
          <h2 className="rm-display mt-2 text-2xl">{plan.name}</h2>
          <p className="mt-1 text-sm text-[#a79f91]">Plano {period === "ANNUAL" ? "anual" : "mensal"} · {plan.modules.length} módulos</p>
          <dl className="mt-5 space-y-2 border-t border-white/10 pt-4 text-sm">
            <div className="flex justify-between gap-4"><dt className="text-[#a79f91]">Assinatura</dt><dd className="tabular-nums">{money(price)}</dd></div>
            <div className="flex justify-between gap-4"><dt className="text-[#a79f91]">Implantação</dt><dd className="tabular-nums">{money(plan.activationFee)}</dd></div>
            <div className="flex justify-between gap-4 border-t border-white/10 pt-2 text-base font-semibold"><dt>Primeiro pagamento</dt><dd className="tabular-nums text-[#f0d58f]">{money(total)}</dd></div>
          </dl>
          <p className="mt-4 text-xs leading-relaxed text-[#8f8779]">Descontos de cupom ou proposta são aplicados pelo servidor na confirmação.</p>
        </aside>
      </div>
    </section>
  );
}
