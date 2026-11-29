import Link from "next/link";

import { PageHeader, PageShell } from "@/components/ui/page";
import { RETENTION_NOTE } from "@/lib/retention";
import { NEW_RUN_HREF } from "@/lib/runs/new-run";

export default function RunNotFound() {
  return (
    <PageShell width="narrow">
      <PageHeader
        eyebrow="Run · 404"
        title="This run is not available"
        description={
          <>It does not exist, belongs to another browser, or was deleted. {RETENTION_NOTE}</>
        }
        actions={
          <>
            <Link href={NEW_RUN_HREF} className="btn btn-primary">
              New run
            </Link>
            <Link href="/runs" className="btn btn-ghost">
              Your runs
            </Link>
          </>
        }
      />
    </PageShell>
  );
}
