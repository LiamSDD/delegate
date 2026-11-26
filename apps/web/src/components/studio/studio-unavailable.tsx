import Link from "next/link";

import { STUDIO_COPY } from "@delegate/studio";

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
    <div className="mx-auto flex max-w-content flex-col gap-10 px-6 pt-16 pb-24 md:pt-24">
      <header className="flex flex-col gap-5">
        <p className="font-mono text-2xs tracking-label text-text-subtle uppercase">
          {copy.eyebrow}
        </p>
        <h1 className="font-serif text-display-sm tracking-display text-balance">{copy.title}</h1>
        <p className="max-w-xl text-md text-text-muted text-pretty">{copy.body}</p>
      </header>
      {reason === "share-off" ? null : (
        <section aria-labelledby="studio-will-do" className="flex max-w-2xl flex-col gap-4">
          <h2
            id="studio-will-do"
            className="font-mono text-2xs tracking-label text-text-subtle uppercase"
          >
            What Studio will do
          </h2>
          <ol className="border-b border-border">
            {STUDIO_WILL_DO.map((item, index) => (
              <li key={item} className="flex gap-5 border-t border-border py-3.5 text-base">
                <span className="w-6 shrink-0 pt-px font-mono text-xs leading-6 text-text-subtle tabular">
                  {String(index + 1).padStart(2, "0")}
                </span>
                <span className="text-text">{item}</span>
              </li>
            ))}
          </ol>
          <p className="text-sm text-text-muted">{STUDIO_COPY.outOfScope}</p>
        </section>
      )}
      <p className="text-sm text-text-muted">
        Nothing on this page is simulated: it stays empty rather than showing a sample project.{" "}
        <Link href="/" className="text-text underline underline-offset-4 hover:text-accent">
          Back to home
        </Link>
      </p>
    </div>
  );
}
