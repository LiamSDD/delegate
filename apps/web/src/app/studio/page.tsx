import type { Metadata } from "next";

import { GoalHome } from "@/components/goal-home";

export const metadata: Metadata = {
  title: "Studio",
};

export default function StudioPage() {
  return <GoalHome />;
}
