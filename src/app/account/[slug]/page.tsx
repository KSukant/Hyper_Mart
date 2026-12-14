import { notFound, redirect } from "next/navigation";
import { AccountSection } from "./AccountSection";
import { ACCOUNT_SECTIONS, type AccountSlug } from "./sections";

export function generateStaticParams() {
  return Object.keys(ACCOUNT_SECTIONS).map((slug) => ({ slug }));
}

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  // "Buy again" lives on the orders page; one page per job.
  if (slug === "orders") redirect("/orders");
  if (!(slug in ACCOUNT_SECTIONS)) notFound();
  return <AccountSection slug={slug as AccountSlug} />;
}
