import Link from "next/link";

import { PageHeader } from "@/components/ui/page";

const TABS = [
  ["edit", "Agent"],
  ["tasks", "Tasks"],
  ["workflows", "Workflows"],
] as const;

export function AgentFlowsHeader({
  agentId,
  agentName,
  current,
}: {
  agentId: string;
  agentName: string;
  current: "tasks" | "workflows";
}) {
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        eyebrow={
          <Link href="/agents" className="transition-colors hover:text-text">
            Agents
          </Link>
        }
        title={agentName}
      />
      <div className="flex min-w-0">
        <nav aria-label="Agent sections" className="tablist w-fit">
          {TABS.map(([tab, label]) => (
            <Link
              key={tab}
              href={`/agents/${agentId}/${tab}`}
              aria-current={tab === current ? "page" : undefined}
              className="tab shrink-0 focus-visible:-outline-offset-2"
            >
              {label}
            </Link>
          ))}
        </nav>
      </div>
    </div>
  );
}
