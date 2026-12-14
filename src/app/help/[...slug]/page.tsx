import { notFound, redirect } from "next/navigation";
import { InfoPageView } from "@/components/layout/InfoPageView";
import { HELP_PAGES } from "@/lib/infoPages";

export function generateStaticParams() {
  return Object.keys(HELP_PAGES).map((key) => ({ slug: [key] }));
}

export default async function Page({ params }: { params: Promise<{ slug: string[] }> }) {
  const { slug } = await params;
  // Returns help and the return policy were the same topic; keep one page.
  if (slug[0] === "returns") redirect("/legal/returns");
  const page = HELP_PAGES[slug[0]];
  if (!page || slug.length > 1) notFound();
  return <InfoPageView page={page} section={{ label: "Help", href: "/help" }} />;
}
