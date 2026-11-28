import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { StatusView } from "@/components/status/role-status";
import { isHealthEnabled } from "@/flags";
import { loadPublicStatus } from "@/server/health/status";

export const metadata: Metadata = {
  title: "Model status",
  description: "Measured availability of Delegate's free models over the last 24 hours.",
};
export const dynamic = "force-dynamic";

export default async function StatusPage() {
  if (!isHealthEnabled(process.env, "statusPage")) notFound();
  return <StatusView load={await loadPublicStatus()} />;
}
