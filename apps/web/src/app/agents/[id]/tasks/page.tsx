import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { AgentFlowsHeader } from "@/components/flows/agent-flows-nav";
import { TasksView } from "@/components/flows/tasks-view";
import { PageShell } from "@/components/ui/page";
import { isFlowsPageOn, pageAgent } from "@/server/flows/pages";
import { currentGuest } from "@/server/page-session";

export const metadata: Metadata = { title: "Agent tasks" };

export default async function AgentTasksPage({ params }: { params: Promise<{ id: string }> }) {
  if (!isFlowsPageOn("tasks")) notFound();
  const { id } = await params;
  const guest = await currentGuest();
  if (guest === null) notFound();
  const agent = await pageAgent(guest.app, guest.session, id);
  if (agent === null) notFound();
  return (
    <PageShell>
      <AgentFlowsHeader agentId={agent.id} agentName={agent.spec.name} current="tasks" />
      <TasksView agentId={agent.id} agentName={agent.spec.name} />
    </PageShell>
  );
}
