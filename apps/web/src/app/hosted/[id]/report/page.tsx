import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { ReportButton } from "@/components/studio-ship/report-button";
import { PageHeader, PageShell } from "@/components/ui/page";
import { isStudioEnabled } from "@/flags";
import { apiDeps } from "@/server/deps";
import { resolveHostedAppForReport } from "@/server/studio/hosted-apps";

export const metadata: Metadata = {
  title: "Report a hosted app",
  robots: { index: false, follow: false },
};

export default async function HostedReportPage({ params }: PageProps<"/hosted/[id]/report">) {
  if (!isStudioEnabled(process.env, "hostedApps")) notFound();
  const { id } = await params;
  const hosted = await resolveHostedAppForReport(await apiDeps().app(), id).catch(() => null);
  if (hosted === null) notFound();
  const address = hosted.url ?? `https://${hosted.name}.vercel.app`;
  return (
    <PageShell width="narrow">
      <PageHeader
        eyebrow="Hosted with Delegate"
        title="Report this app"
        description={
          <p>
            <code className="rounded-xs bg-surface-2 px-1 py-0.5 font-mono text-sm break-all text-text">
              {address.replace(/^https:\/\//, "")}
            </code>{" "}
            was made by a visitor with Delegate Studio and is hosted by Delegate. If it is phishing,
            a scam, malware or pretends to be someone else, tell us. After reports from three
            different people the app is taken offline until the owner of Delegate reviews it.
          </p>
        }
      />
      {hosted.status === "suspended" ? (
        <p
          role="status"
          className="rounded-lg border border-border bg-surface-2 px-3 py-2 text-sm text-text-muted"
        >
          This app is already offline after reports.
        </p>
      ) : (
        <ReportButton
          endpoint={`/api/hosted/${encodeURIComponent(id)}/report`}
          title="Why are you reporting it?"
          initiallyOpen
        />
      )}
    </PageShell>
  );
}
