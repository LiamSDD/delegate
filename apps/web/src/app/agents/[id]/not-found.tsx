import Link from "next/link";

import { RETENTION_DAYS } from "@/lib/retention";

export default function AssistantNotFound() {
  return (
    <div className="page flex flex-col items-start gap-4 py-8 sm:py-10">
      <div className="flex flex-col gap-2">
        <p className="eyebrow">Assistant · 404</p>
        <h1 className="font-serif text-display-sm tracking-display text-balance">
          This assistant is not available
        </h1>
        <p className="max-w-xl text-md text-pretty text-text-muted">
          It does not exist, belongs to another browser, or was deleted. Workspaces kept in a
          browser are deleted {String(RETENTION_DAYS)} days after they were created.
        </p>
      </div>
      <Link href="/agents" className="btn btn-primary">
        Your agents
      </Link>
    </div>
  );
}
