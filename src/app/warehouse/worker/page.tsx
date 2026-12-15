import type { Metadata } from "next";
import { WorkerDesk } from "@/components/hub/WorkerDesk";

export const metadata: Metadata = { title: "My tasks" };

export default function WorkerTaskPage() {
  return <WorkerDesk />;
}
