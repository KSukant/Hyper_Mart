import { lazy, Suspense } from "react";
import { useParams } from "react-router";
import { departments } from "@/mocks";
import NotFound from "@/pages/not-found";

const FreshJourneyView = lazy(() =>
  import("@/components/grocery/FreshJourneyView").then((m) => ({ default: m.FreshJourneyView }))
);
const FashionAtelierView = lazy(() =>
  import("@/components/fashion/FashionAtelierView").then((m) => ({ default: m.FashionAtelierView }))
);
const TechStudioView = lazy(() =>
  import("@/components/electronics/TechStudioView").then((m) => ({ default: m.TechStudioView }))
);
const BeautySanctuaryView = lazy(() =>
  import("@/components/beauty/BeautySanctuaryView").then((m) => ({ default: m.BeautySanctuaryView }))
);

export default function Page() {
  const { department = "" } = useParams<{ department: string }>();
  const dept = departments.find((d) => d.id === department);
  if (!dept) return <NotFound />;

  const title =
    department === "food"
      ? "HyperMart Fresh Journey — Food & Groceries | HyperMart"
      : `${dept.name} | HyperMart`;
  const description =
    department === "food"
      ? "From local farms to your kitchen — pure, graded, everyday fresh."
      : dept.tagline;

  if (department === "food") {
    return (
      <>
        <title>{title}</title>
        <meta name="description" content={description} />
        <Suspense fallback={<div className="min-h-screen bg-[#DCEFD5] animate-pulse" />}>
          <FreshJourneyView />
        </Suspense>
      </>
    );
  }

  if (department === "fashion") {
    return (
      <>
        <title>{title}</title>
        <meta name="description" content={description} />
        <Suspense fallback={<div className="min-h-screen bg-[#ECD5E8] animate-pulse" />}>
          <FashionAtelierView />
        </Suspense>
      </>
    );
  }

  if (department === "electronics") {
    return (
      <>
        <title>{title}</title>
        <meta name="description" content={description} />
        <Suspense fallback={<div className="min-h-screen bg-[#D6E5F7] animate-pulse" />}>
          <TechStudioView />
        </Suspense>
      </>
    );
  }

  return (
    <>
      <title>{title}</title>
      <meta name="description" content={description} />
      <Suspense fallback={<div className="min-h-screen bg-[#F8D7E3] animate-pulse" />}>
        <BeautySanctuaryView />
      </Suspense>
    </>
  );
}
