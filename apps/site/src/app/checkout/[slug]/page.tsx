import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getPlan } from "../../../lib/site-api";
import { CheckoutForm } from "../../../components/checkout-form";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Contratar plano" };
type Props = { params: Promise<{ slug: string }> };

export default async function CheckoutPage({ params, searchParams }: Props & { searchParams: Promise<{ proposal?: string }> }) {
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  const data = await getPlan(slug);
  if (!data?.plan) notFound();
  return <CheckoutForm plan={data.plan} proposalToken={typeof query.proposal === "string" ? query.proposal : undefined} />;
}
