import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { ReportButton } from "@/components/studio-ship/report-button";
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
    <div className="mx-auto flex max-w-content flex-col gap-6 px-4 pt-16 pb-24 sm:px-6 md:pt-24">
      <header className="flex flex-col gap-3">
        <p className="font-mono text-2xs tracking-label text-text-subtle uppercase">
          Hosted with Delegate
        </p>
        <h1 className="text-2xl font-semibold text-balance">Report this app</h1>
        <p className="max-w-prose text-sm text-pretty text-text-muted">
          <span className="font-mono text-text">{address.replace(/^https:\/\//, "")}</span> was made
          by a visitor with Delegate Studio and is hosted by Delegate. If it is phishing, a scam,
          malware or pretends to be someone else, tell us. After reports from three different people
          the app is taken offline until the owner of Delegate reviews it.
        </p>
        {hosted.status === "suspended" ? (
          <p role="status" className="text-sm text-text-muted">
            This app is already offline after reports.
          </p>
        ) : null}
      </header>
      {hosted.status === "suspended" ? null : (
        <ReportButton
          endpoint={`/api/hosted/${encodeURIComponent(id)}/report`}
          title="Why are you reporting it?"
          initiallyOpen
        />
      )}
    </div>
  );
}
