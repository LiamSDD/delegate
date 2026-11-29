import Link from "next/link";

import { STUDIO_COPY } from "@delegate/studio";

import { PageHeader, PageShell, Section } from "@/components/ui/page";

export type StudioUnavailableReason = "off" | "building" | "share-off";

const HEADLINES: Record<StudioUnavailableReason, { eyebrow: string; title: string; body: string }> =
  {
    off: {
      eyebrow: "Studio · not available",
      title: STUDIO_COPY.notAvailable.title,
      body: STUDIO_COPY.notAvailable.body,
    },
    building: {
      eyebrow: "Studio · being built",
      title: "Studio is switched on here, but this screen is not built yet",
      body: "The contracts, the database and the routes exist. The workbench, the kit and the builder agents are still being built, so there is nothing real to show.",
    },
    "share-off": {
      eyebrow: "Shared page · not available",
      title: "This shared page is not available",
      body: "Shared Studio pages are switched off on this deployment, or this link has expired, was removed by its author, or was taken down.",
    },
  };

export const STUDIO_WILL_DO: readonly string[] = [
  "Describe a site or a browser-only app and get a real first version in seconds, assembled by code from your own words",
  "Ask for changes in plain language; every change is a new version you can compare, restore and replay",
  "See the evidence: deterministic checks on the exact files, tied to what you asked for",
  "Add an assistant that answers from the project's own content, with citations",
  "Download the project, open it elsewhere, or ship it as a pull request after you approve the exact bytes",
];

export function StudioUnavailable({ reason }: { reason: StudioUnavailableReason }) {
  const copy = HEADLINES[reason];
  return (
    <PageShell width="narrow">
      <PageHeader eyebrow={copy.eyebrow} title={copy.title} description={copy.body} />
      {reason === "share-off" ? null : (
        <Section id="studio-will-do" title="What Studio will do">
          <ol className="card stagger flex flex-col divide-y divide-border">
            {STUDIO_WILL_DO.map((item, index) => (
              <li key={item} className="flex items-start gap-3 px-4 py-3.5 text-sm">
                <span className="badge size-5.5 shrink-0 justify-center px-0 tabular">
                  {index + 1}
                </span>
                <span className="min-w-0 pt-0.5 text-text text-pretty">{item}</span>
              </li>
            ))}
          </ol>
          <p className="text-sm text-text-muted text-pretty">{STUDIO_COPY.outOfScope}</p>
        </Section>
      )}
      <p className="text-sm text-text-muted text-pretty">
        Nothing on this page is simulated: it stays empty rather than showing a sample project.{" "}
        <Link href="/" className="link">
          Back to home
        </Link>
      </p>
    </PageShell>
  );
}
