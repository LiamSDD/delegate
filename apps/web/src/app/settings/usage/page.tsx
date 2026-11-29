import type { Metadata } from "next";

import { UsageView } from "@/components/settings/usage-view";
import { currentGuest } from "@/server/page-session";
import { parseUsageWindow, usageReport } from "@/server/usage/report";

export const metadata: Metadata = { title: "Usage" };

export const dynamic = "force-dynamic";

export default async function UsagePage({ searchParams }: PageProps<"/settings/usage">) {
  const windowDays = parseUsageWindow((await searchParams).days);
  const guest = await currentGuest();
  const report = guest === null ? null : await usageReport(guest.app, guest.session, windowDays);
  return <UsageView report={report} hasWorkspace={guest !== null} />;
}
