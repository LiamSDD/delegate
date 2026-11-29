import { ArrowLeft, ArrowRight, ChevronDown } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import { isLiveDirective, type LiveDirective } from "@/lib/docs/directives";
import { loadRedteamSummary } from "@/lib/docs/facts";
import { DOC_SECTIONS } from "@/lib/docs/manifest";
import type { DocEntry, DocsRegistry, LoadedDoc } from "@/lib/docs/registry";

import { AdrIndex } from "./adr-index";
import { ApiReference } from "./api-reference";
import { DocsToc, type TocHeading } from "./docs-toc";
import { Markdown } from "./markdown";
import { RedteamSummaryPanel } from "./redteam-summary";
import { HEADING_SCROLL_MARGIN } from "./styles";

const TOC_MIN_HEADINGS = 2;
const TOC_MAX_DEPTH = 3;

function renderDirective(name: LiveDirective, registry: DocsRegistry, source: string): ReactNode {
  switch (name) {
    case "redteam-summary":
      return <RedteamSummaryPanel summary={loadRedteamSummary()} />;
    case "adr-index":
      return <AdrIndex adrs={registry.adrs} />;
    case "openapi-reference":
      return <ApiReference registry={registry} source={source} />;
  }
}

function kicker(entry: DocEntry): string {
  const section = DOC_SECTIONS.find((candidate) => candidate.id === entry.section)?.title ?? "Docs";
  return entry.adr === null ? section : `${section} · Decision record ${entry.adr.number}`;
}

function PagerLink({ entry, direction }: { entry: DocEntry; direction: "previous" | "next" }) {
  const next = direction === "next";
  return (
    <Link
      href={entry.route}
      rel={next ? "next" : "prev"}
      className={`group card card-interactive flex min-w-0 flex-col gap-1 px-4 py-3.5 ${
        next ? "items-end text-right @md:col-start-2" : "items-start"
      }`}
    >
      <span className="eyebrow inline-flex items-center gap-1.5">
        {next ? null : <ArrowLeft className="size-3" strokeWidth={1.5} aria-hidden="true" />}
        {next ? "Next" : "Previous"}
        {next ? <ArrowRight className="size-3" strokeWidth={1.5} aria-hidden="true" /> : null}
      </span>
      <span className="max-w-full text-sm font-medium break-words text-text transition-colors group-hover:text-accent">
        {entry.adr === null ? entry.label : `ADR ${entry.adr.number}: ${entry.adr.title}`}
      </span>
    </Link>
  );
}

export function DocPage({ doc, registry }: { doc: LoadedDoc; registry: DocsRegistry }) {
  const { entry, markdown } = doc;
  const toc: TocHeading[] = markdown.headings.filter(
    (heading) => heading.depth >= 2 && heading.depth <= TOC_MAX_DEPTH,
  );
  const hasToc = toc.length >= TOC_MIN_HEADINGS;
  const { previous, next } = registry.neighbours(entry);
  const directives: Partial<Record<LiveDirective, ReactNode>> = {};
  for (const name of markdown.directives)
    if (isLiveDirective(name)) directives[name] = renderDirective(name, registry, entry.source);

  return (
    <div className="@container/doc">
      <div className="@3xl/doc:grid @3xl/doc:grid-cols-[minmax(0,1fr)_12rem] @3xl/doc:gap-10 @5xl/doc:gap-16">
        <article className="min-w-0 max-w-prose">
          <header className="flex flex-col gap-2 border-b border-border pb-6">
            <p className="eyebrow">{kicker(entry)}</p>
            <h1
              id={markdown.titleId ?? undefined}
              className={`title-page break-words ${HEADING_SCROLL_MARGIN}`}
            >
              {doc.title}
            </h1>
          </header>
          {hasToc ? (
            <details data-print="hide" className="group card mt-6 @3xl/doc:hidden">
              <summary className="flex h-10 cursor-pointer list-none items-center justify-between gap-3 rounded-lg px-4 text-sm font-medium text-text [&::-webkit-details-marker]:hidden">
                On this page
                <ChevronDown
                  className="size-4 text-text-subtle transition-transform group-open:rotate-180"
                  strokeWidth={1.5}
                  aria-hidden="true"
                />
              </summary>
              <ul className="animate-fade-in border-t border-border px-4 py-2.5">
                {toc.map((heading) => (
                  <li key={heading.id}>
                    <a
                      href={`#${encodeURIComponent(heading.id)}`}
                      className={`block py-1.5 text-sm text-text-muted transition-colors hover:text-text ${
                        heading.depth > 2 ? "pl-4" : ""
                      }`}
                    >
                      {heading.text}
                    </a>
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
          <div className="mt-8">
            <Markdown
              markdown={markdown}
              source={entry.source}
              registry={registry}
              directives={directives}
            />
          </div>
          <footer className="mt-16 flex flex-col gap-4 border-t border-border pt-6 @container">
            <p className="font-mono text-2xs text-text-subtle [overflow-wrap:anywhere]">
              <span className="sr-only">Source file: </span>
              {entry.source}
            </p>
            {previous === null && next === null ? null : (
              <nav
                aria-label="Previous and next page"
                data-print="hide"
                className="grid grid-cols-1 gap-3 @md:grid-cols-2"
              >
                {previous === null ? null : <PagerLink entry={previous} direction="previous" />}
                {next === null ? null : <PagerLink entry={next} direction="next" />}
              </nav>
            )}
          </footer>
        </article>
        {hasToc ? (
          <aside
            data-print="hide"
            className="sticky top-[var(--docs-top)] hidden max-h-[calc(100dvh-var(--docs-top)-var(--shell-gap)-2px)] self-start overflow-y-auto overscroll-contain pt-1 pb-8 @3xl/doc:block"
          >
            <DocsToc headings={toc} />
          </aside>
        ) : null}
      </div>
    </div>
  );
}
