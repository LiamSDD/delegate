"use client";

import { STUDIO_COPY, type HostedBundle } from "@delegate/studio";
import { ShieldAlert } from "lucide-react";

import { useNow } from "@/components/run/primitives";
import { expiryDate, linkExpiry } from "@/lib/studio-ship/labels";

import { PreviewFrame } from "../studio-preview/preview-frame";
import { ReportButton } from "./report-button";

export interface SharedShellProps {
  bundle: HostedBundle;
  author: string;
  expiresAt: string;
}

export function SharedShell({ bundle, author, expiresAt }: SharedShellProps) {
  const now = useNow(true, 60_000);
  return (
    <div className="flex min-h-[calc(100dvh-var(--shell-top)-2*var(--shell-gap))] flex-col">
      <aside
        aria-label="About this shared page"
        data-testid="shared-bar"
        className="sticky top-(--shell-top) z-20 border-b border-border bg-surface shadow-xs"
      >
        <div className="page flex flex-col gap-2 py-2 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
          <div className="flex min-w-0 items-start gap-2">
            <ShieldAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
            <div className="min-w-0">
              <p className="text-sm font-medium text-pretty">{STUDIO_COPY.hostedBanner}</p>
              <p className="text-xs text-text-subtle">
                Published by{" "}
                <a
                  href={`https://github.com/${author}`}
                  rel="noopener noreferrer nofollow"
                  target="_blank"
                  className="font-medium text-text underline-offset-4 hover:underline"
                >
                  {`@${author}`}
                </a>{" "}
                on GitHub ·{" "}
                <time dateTime={expiresAt} title={expiryDate(expiresAt)} suppressHydrationWarning>
                  {linkExpiry(expiresAt, now)}
                </time>
              </p>
            </div>
          </div>
          <ReportButton slug={bundle.slug} />
        </div>
      </aside>
      <div className="mx-auto flex w-full max-w-content flex-1 flex-col px-0 sm:px-6 sm:py-4">
        <PreviewFrame
          source={{ mode: "hosted", bundle }}
          path="/"
          width="desktop"
          selectable={false}
          className="min-h-[70dvh] flex-1 rounded-none border-x-0 sm:rounded-lg sm:border-x"
        />
      </div>
    </div>
  );
}
