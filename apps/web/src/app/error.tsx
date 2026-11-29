"use client";

import Link from "next/link";
import { useEffect } from "react";

import { PageShell } from "@/components/ui/page";

function digestOf(error: unknown): string | null {
  if (error instanceof Error && "digest" in error && typeof error.digest === "string")
    return error.digest;
  return null;
}

export default function ErrorBoundary({ error, retry }: { error: unknown; retry: () => void }) {
  const digest = digestOf(error);

  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <PageShell width="narrow" className="flex-1 justify-center">
      <div role="alert" className="flex flex-col items-center gap-6 text-center">
        <span className="badge badge-danger">Error</span>
        <div className="flex flex-col items-center gap-3">
          <h1 className="title-page">This screen failed to render</h1>
          <p className="lead max-w-md">
            The rest of Delegate is unaffected. Try again; if it keeps failing, the reference below
            matches the server log.
          </p>
        </div>
        {digest === null ? null : (
          <p className="max-w-full text-xs text-text-subtle break-words">
            Reference{" "}
            <code className="rounded-xs bg-surface-2 px-1 py-0.5 font-mono text-xs text-text">
              {digest}
            </code>
          </p>
        )}
        <div className="flex flex-wrap items-center justify-center gap-2">
          <button type="button" onClick={retry} className="btn btn-primary">
            Try again
          </button>
          <Link href="/" className="btn btn-ghost">
            Go home
          </Link>
        </div>
      </div>
    </PageShell>
  );
}
