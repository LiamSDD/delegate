import Link from "next/link";

import { RETENTION_NOTE } from "@/lib/retention";

export default function RunNotFound() {
  return (
    <div className="page flex flex-col gap-4 py-8 sm:py-10">
      <p className="eyebrow">Run · 404</p>
      <h1 className="font-serif text-display-sm tracking-display">This run is not available</h1>
      <p className="max-w-xl text-base text-text-muted">
        It does not exist, belongs to another browser, or was deleted. {RETENTION_NOTE}
      </p>
      <div className="flex flex-wrap gap-2">
        <Link href="/?focus=mission" className="btn btn-primary">
          New run
        </Link>
        <Link href="/runs" className="btn btn-ghost">
          Your runs
        </Link>
      </div>
    </div>
  );
}
