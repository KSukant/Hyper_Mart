import { notFound } from "next/navigation";
import { Suspense } from "react";
import { departments } from "@/mocks";
import dynamic from "next/dynamic";

// One department per page: split the four views so /category/food never downloads
// the fashion, electronics and beauty code (they were all in one bundle). Still
// server-rendered, so the HTML is complete on first load.
const FreshJourneyView = dynamic(() => import("@/components/grocery/FreshJourneyView").then((m) => m.FreshJourneyView));
const FashionAtelierView = dynamic(() => import("@/components/fashion/FashionAtelierView").then((m) => m.FashionAtelierView));
const TechStudioView = dynamic(() => import("@/components/electronics/TechStudioView").then((m) => m.TechStudioView));
const BeautySanctuaryView = dynamic(() => import("@/components/beauty/BeautySanctuaryView").then((m) => m.BeautySanctuaryView));

export function generateStaticParams() { return departments.map((d) => ({ department: d.id })); }
export async function generateMetadata({ params }: { params: Promise<{ department: string }> }) {
  const { department } = await params;
  const dept = departments.find((d) => d.id === department);
  if (department === "food") {
    return {
      title: "HyperMart Fresh Journey — Food & Groceries",
      description: "From local farms to your kitchen — pure, graded, everyday fresh.",
    };
  }
  return { title: dept?.name ?? "Category" };
}
export const dynamicParams = false;

export default async function Page({ params }: { params: Promise<{ department: string }> }) {
  const { department } = await params;
  if (!departments.some((d) => d.id === department)) notFound();

  if (department === "food") {
    return (
      <Suspense fallback={<div className="min-h-screen bg-[#DCEFD5] animate-pulse" />}>
        <FreshJourneyView />
      </Suspense>
    );
  }

  if (department === "fashion") {
    return (
      <Suspense fallback={<div className="min-h-screen bg-[#ECD5E8] animate-pulse" />}>
        <FashionAtelierView />
      </Suspense>
    );
  }

  if (department === "electronics") {
    return (
      <Suspense fallback={<div className="min-h-screen bg-[#D6E5F7] animate-pulse" />}>
        <TechStudioView />
      </Suspense>
    );
  }

  return (
    <Suspense fallback={<div className="min-h-screen bg-[#F8D7E3] animate-pulse" />}>
      <BeautySanctuaryView />
    </Suspense>
  );
}
