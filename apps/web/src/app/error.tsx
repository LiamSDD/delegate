"use client";

import Link from "next/link";
import { useEffect } from "react";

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
    <div className="page flex flex-col py-16" role="alert">
      <div className="mx-auto flex w-full max-w-xl flex-col items-center gap-4 text-center">
        <p className="eyebrow text-danger">Error</p>
        <h1 className="font-serif text-display-sm tracking-display text-balance">
          This screen failed to render
        </h1>
        <p className="text-base text-text-muted text-pretty">
          The rest of Delegate is unaffected. Try again; if it keeps failing, the reference below
          matches the server log.
        </p>
        {digest === null ? null : (
          <p className="text-xs text-text-muted">
            Reference <code className="font-mono text-text">{digest}</code>
          </p>
        )}
        <div className="mt-2 flex flex-wrap items-center justify-center gap-2">
          <button type="button" onClick={retry} className="btn btn-primary">
            Try again
          </button>
          <Link href="/" className="btn btn-ghost">
            Go home
          </Link>
        </div>
      </div>
    </div>
  );
}
