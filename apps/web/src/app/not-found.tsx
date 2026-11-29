import Link from "next/link";

import { PageShell } from "@/components/ui/page";

export default function NotFound() {
  return (
    <PageShell width="narrow" className="flex-1 justify-center">
      <div className="flex flex-col items-center gap-6 text-center">
        <span className="badge tabular" aria-hidden="true">
          404
        </span>
        <div className="flex flex-col items-center gap-3">
          <h1 className="title-page">This route is not part of Delegate</h1>
          <p className="lead max-w-md">
            The link may be mistyped, or it points at a screen from a later milestone that does not
            exist yet.
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <Link href="/" className="btn btn-primary">
            Go home
          </Link>
          <Link href="/runs" className="btn btn-ghost">
            Runs
          </Link>
          <Link href="/docs" className="btn btn-ghost">
            Docs
          </Link>
        </div>
      </div>
    </PageShell>
  );
}
