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
    <div className="page flex flex-col py-12 sm:py-16">
      <div className="mx-auto flex w-full max-w-xl flex-col gap-6">
        <header className="flex flex-col gap-2">
          <p className="eyebrow">Hosted with Delegate</p>
          <h1 className="font-serif text-display-sm tracking-display text-balance">
            Report this app
          </h1>
          <p className="text-base text-pretty text-text-muted">
            <code className="font-mono text-sm break-all text-text">
              {address.replace(/^https:\/\//, "")}
            </code>{" "}
            was made by a visitor with Delegate Studio and is hosted by Delegate. If it is phishing,
            a scam, malware or pretends to be someone else, tell us. After reports from three
            different people the app is taken offline until the owner of Delegate reviews it.
          </p>
          {hosted.status === "suspended" ? (
            <p
              role="status"
              className="rounded-lg border border-border bg-surface-2 px-3 py-2 text-sm text-text-muted"
            >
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
    </div>
  );
}
