import { notFound } from "next/navigation";
import { Suspense } from "react";
import { departments } from "@/mocks";
import { FreshJourneyView } from "@/components/grocery/FreshJourneyView";
import { FashionAtelierView } from "@/components/fashion/FashionAtelierView";
import { TechStudioView } from "@/components/electronics/TechStudioView";
import { BeautySanctuaryView } from "@/components/beauty/BeautySanctuaryView";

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
      <Suspense fallback={<div className="min-h-screen bg-[#FAFDF8] animate-pulse" />}>
        <FreshJourneyView />
      </Suspense>
    );
  }

  if (department === "fashion") {
    return (
      <Suspense fallback={<div className="min-h-screen bg-[#FDFBF7] animate-pulse" />}>
        <FashionAtelierView />
      </Suspense>
    );
  }

  if (department === "electronics") {
    return (
      <Suspense fallback={<div className="min-h-screen bg-[#F7FAFC] animate-pulse" />}>
        <TechStudioView />
      </Suspense>
    );
  }

  return (
    <Suspense fallback={<div className="min-h-screen bg-[#FCF8FC] animate-pulse" />}>
      <BeautySanctuaryView />
    </Suspense>
  );
}
