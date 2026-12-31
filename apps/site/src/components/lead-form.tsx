"use client";

import { useState } from "react";

type Status = "idle" | "sending" | "done" | "error";

export function LeadForm({ kind = "CONTACT", planInterest, segment, compact = false }: { kind?: "DEMO" | "CONTACT" | "SITE"; planInterest?: string; segment?: string; compact?: boolean }) {
  const [form, setForm] = useState({ name: "", company: "", email: "", phone: "", city: "", message: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [status, setStatus] = useState<Status>("idle");
  const [feedback, setFeedback] = useState("");
  const [protocol, setProtocol] = useState("");

  const set = (field: keyof typeof form) => (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    setForm(current => ({ ...current, [field]: event.target.value }));
    setErrors(current => ({ ...current, [field]: "" }));
  };

  const validate = () => {
    const next: Record<string, string> = {};
    if (form.name.trim().length < 2) next.name = "Informe seu nome completo.";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) next.email = "Informe um e-mail válido.";
    if (form.phone.replace(/\D/g, "").length < 10) next.phone = "Informe DDD + número (WhatsApp).";
    setErrors(next);
    return Object.keys(next).length === 0;
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!validate()) return;
    setStatus("sending"); setFeedback("");
    try {
      const params = typeof window !== "undefined" ? new URLSearchParams(window.location.search) : new URLSearchParams();
      const response = await fetch("/api/site/leads", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ...form, kind, planInterest, segment,
          source: params.get("utm_source") ?? "site", medium: params.get("utm_medium") ?? undefined, campaign: params.get("utm_campaign") ?? undefined,
          landingPath: typeof window !== "undefined" ? window.location.pathname : "/",
        }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(data?.message ?? "Não foi possível enviar agora.");
      setProtocol(data?.protocol ?? ""); setStatus("done"); setForm({ name: "", company: "", email: "", phone: "", city: "", message: "" });
    } catch (error) {
      setStatus("error"); setFeedback(error instanceof Error ? error.message : "Falha de conexão. Tente novamente.");
    }
  };

  if (status === "done") {
    return (
      <div role="status" className="rounded-2xl border border-[#d8b25a]/40 bg-[#d8b25a]/10 p-6">
        <p className="rm-display text-xl">Recebemos o seu contato.</p>
        <p className="mt-2 text-sm text-[#c9c1b2]">Protocolo <span className="font-mono text-[#f0d58f]">{protocol || "registrado"}</span>. Nossa equipe retorna pelo e-mail ou WhatsApp informado.</p>
        <button type="button" onClick={() => setStatus("idle")} className="rm-btn rm-btn-ghost mt-4 min-h-10 px-4 text-sm">Enviar outra mensagem</button>
      </div>
    );
  }

  return (
    <form onSubmit={submit} noValidate className="grid gap-4">
      <div className={compact ? "grid gap-4" : "grid gap-4 sm:grid-cols-2"}>
        <div><label className="rm-label" htmlFor="lead-name">Nome completo *</label><input id="lead-name" className="rm-input" value={form.name} onChange={set("name")} aria-invalid={Boolean(errors.name)} autoComplete="name" placeholder="Maria Silva" />{errors.name && <p className="mt-1 text-xs text-[#f09382]">{errors.name}</p>}</div>
        <div><label className="rm-label" htmlFor="lead-company">Restaurante / empresa</label><input id="lead-company" className="rm-input" value={form.company} onChange={set("company")} autoComplete="organization" placeholder="Nome do estabelecimento" /></div>
        <div><label className="rm-label" htmlFor="lead-email">E-mail *</label><input id="lead-email" type="email" className="rm-input" value={form.email} onChange={set("email")} aria-invalid={Boolean(errors.email)} autoComplete="email" placeholder="voce@restaurante.com.br" />{errors.email && <p className="mt-1 text-xs text-[#f09382]">{errors.email}</p>}</div>
        <div><label className="rm-label" htmlFor="lead-phone">WhatsApp *</label><input id="lead-phone" className="rm-input" value={form.phone} onChange={set("phone")} aria-invalid={Boolean(errors.phone)} autoComplete="tel" placeholder="(11) 99999-9999" />{errors.phone && <p className="mt-1 text-xs text-[#f09382]">{errors.phone}</p>}</div>
        <div><label className="rm-label" htmlFor="lead-city">Cidade</label><input id="lead-city" className="rm-input" value={form.city} onChange={set("city")} autoComplete="address-level2" placeholder="São Paulo" /></div>
        <div><label className="rm-label" htmlFor="lead-message">O que você precisa?</label><input id="lead-message" className="rm-input" value={form.message} onChange={set("message")} placeholder="Ex.: delivery + PDV para 2 lojas" /></div>
      </div>
      {status === "error" && <p role="alert" className="rounded-xl border border-[#e0705e]/40 bg-[#e0705e]/10 px-4 py-3 text-sm text-[#ffb4a8]">{feedback}</p>}
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={status === "sending"} className="rm-btn rm-btn-primary disabled:cursor-not-allowed disabled:opacity-60">{status === "sending" ? "Enviando..." : kind === "DEMO" ? "Agendar demonstração" : "Enviar mensagem"}</button>
        <span className="text-xs text-[#8f8779]">Seus dados são tratados conforme a LGPD.</span>
      </div>
    </form>
  );
}
