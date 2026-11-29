import Link from "next/link";

import { PageHeader, PageShell } from "@/components/ui/page";
import { RETENTION_DAYS } from "@/lib/retention";

export default function AssistantNotFound() {
  return (
    <PageShell width="narrow">
      <PageHeader
        eyebrow="Assistant · 404"
        title="This assistant is not available"
        description={`It does not exist, belongs to another browser, or was deleted. Workspaces kept in a browser are deleted ${String(RETENTION_DAYS)} days after they were created.`}
        actions={
          <Link href="/agents" className="btn btn-primary">
            Your agents
          </Link>
        }
      />
    </PageShell>
  );
}
