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
    <header className="flex flex-col gap-4">
      <Link href="/agents" className="self-start text-sm text-text-muted hover:text-text">
        Agents
      </Link>
      <h1 className="font-serif text-display-md tracking-display break-words text-balance">
        {agentName}
      </h1>
      <nav
        aria-label="Agent sections"
        className="flex gap-1 overflow-x-auto border-b border-border"
      >
        {TABS.map(([tab, label]) => (
          <Link
            key={tab}
            href={`/agents/${agentId}/${tab}`}
            aria-current={tab === current ? "page" : undefined}
            className={`-mb-px border-b-2 px-3 py-2 text-sm whitespace-nowrap ${
              tab === current
                ? "border-text font-medium text-text"
                : "border-transparent text-text-muted hover:text-text"
            }`}
          >
            {label}
          </Link>
        ))}
      </nav>
    </header>
  );
}
