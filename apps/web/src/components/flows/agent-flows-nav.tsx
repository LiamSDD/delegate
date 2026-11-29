import Link from "next/link";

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
    <header className="flex min-w-0 flex-col gap-4">
      <div className="flex min-w-0 flex-col gap-2">
        <Link href="/agents" className="eyebrow self-start transition-colors hover:text-text">
          Agents
        </Link>
        <h1 className="font-serif text-display-sm tracking-display break-words text-balance">
          {agentName}
        </h1>
      </div>
      <nav
        aria-label="Agent sections"
        className="flex min-w-0 items-center gap-1 overflow-x-auto border-b border-border py-1.5"
      >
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
    </header>
  );
}
