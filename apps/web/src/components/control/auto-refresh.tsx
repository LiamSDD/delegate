"use client";

import { RefreshCw } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useTransition } from "react";

import { cn } from "@/lib/utils";

import { utcClock } from "./format";

export function RefreshStatus({
  renderedAt,
  intervalMs,
}: {
  renderedAt: string;
  intervalMs: number;
}) {
  return (
    <p role="status" className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <span className="dot text-success" aria-hidden="true" />
      <span>
        Read at{" "}
        <time dateTime={renderedAt} className="text-text-muted tabular">
          {utcClock.format(new Date(renderedAt))} UTC
        </time>
      </span>
      <span aria-hidden="true">·</span>
      <span>refreshes every {Math.round(intervalMs / 1000)} s while this tab is visible</span>
    </p>
  );
}

export function RefreshButton({ disabled = false }: { disabled?: boolean }) {
  return (
    <button type="button" disabled={disabled} className="btn btn-secondary">
      <RefreshCw aria-hidden="true" />
      Refresh now
    </button>
  );
}

export function AutoRefresh({ intervalMs }: { intervalMs: number }) {
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();

  useEffect(() => {
    const refreshWhenVisible = () => {
      if (document.visibilityState === "visible")
        startRefresh(() => {
          router.refresh();
        });
    };
    const timer = setInterval(refreshWhenVisible, intervalMs);
    document.addEventListener("visibilitychange", refreshWhenVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
    };
  }, [router, intervalMs]);

  return (
    <button
      type="button"
      disabled={refreshing}
      onClick={() => {
        startRefresh(() => {
          router.refresh();
        });
      }}
      className="btn btn-secondary"
    >
      <RefreshCw className={cn(refreshing && "motion-safe:animate-spin")} aria-hidden="true" />
      {refreshing ? "Refreshing" : "Refresh now"}
    </button>
  );
}
