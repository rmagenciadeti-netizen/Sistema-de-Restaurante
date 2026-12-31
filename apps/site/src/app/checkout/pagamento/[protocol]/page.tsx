import type { Metadata } from "next";
import { Suspense } from "react";
import { CheckoutStatus } from "../../../../components/checkout-status";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Acompanhar contratação", robots: { index: false, follow: false } };

export default async function PaymentStatusPage({ params }: { params: Promise<{ protocol: string }> }) {
  const { protocol } = await params;
  return (
    <Suspense fallback={<div className="mx-auto max-w-3xl px-4 py-20 text-sm text-[#a79f91]">Carregando contratação...</div>}>
      <p className="sr-only">Acompanhar contratação</p>
      <CheckoutStatus protocol={decodeURIComponent(protocol)} />
    </Suspense>
  );
}
