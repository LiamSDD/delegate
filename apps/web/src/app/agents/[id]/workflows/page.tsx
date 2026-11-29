import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";

import { AgentFlowsHeader } from "@/components/flows/agent-flows-nav";
import { WorkflowViewSchema } from "@/components/flows/client";
import { WorkflowsView } from "@/components/flows/workflows-view";
import { requestOrigin } from "@/lib/agents/embed";
import { workflowResource } from "@/server/flows/api";
import { isFlowsPageOn, pageAgent } from "@/server/flows/pages";
import { listWorkflows } from "@/server/flows/workflows";
import { currentGuest } from "@/server/page-session";

export const metadata: Metadata = { title: "Agent workflows" };

export default async function AgentWorkflowsPage({ params }: { params: Promise<{ id: string }> }) {
  if (!isFlowsPageOn("workflows")) notFound();
  const { id } = await params;
  const guest = await currentGuest();
  if (guest === null) notFound();
  const agent = await pageAgent(guest.app, guest.session, id);
  if (agent === null) notFound();
  const origin = requestOrigin(await headers());
  const workflows = (await listWorkflows(guest.app, guest.session, { agentId: agent.id })).map(
    (workflow) => WorkflowViewSchema.parse(workflowResource(workflow, origin)),
  );
  return (
    <div className="mx-auto flex max-w-content flex-col gap-8 px-4 pt-16 pb-24 sm:px-6 md:pt-24">
      <AgentFlowsHeader agentId={agent.id} agentName={agent.spec.name} current="workflows" />
      <WorkflowsView agentId={agent.id} agentName={agent.spec.name} workflows={workflows} />
    </div>
  );
}
