import { notFound } from "next/navigation";
import { InfoPageView } from "@/components/layout/InfoPageView";
import { LEGAL_PAGES } from "@/lib/infoPages";

export function generateStaticParams() {
  return Object.keys(LEGAL_PAGES).map((key) => ({ slug: [key] }));
}

export default async function Page({ params }: { params: Promise<{ slug: string[] }> }) {
  const { slug } = await params;
  const page = LEGAL_PAGES[slug[0]];
  if (!page || slug.length > 1) notFound();
  return <InfoPageView page={page} section={{ label: "Help", href: "/help" }} />;
}
