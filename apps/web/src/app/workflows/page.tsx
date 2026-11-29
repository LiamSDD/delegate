import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";

import { WorkflowViewSchema } from "@/components/flows/client";
import { WorkflowList } from "@/components/flows/workflows-view";
import { EmptyState, PageHeader, PageShell } from "@/components/ui/page";
import { requestOrigin } from "@/lib/agents/embed";
import { listAgents } from "@/server/agents/api";
import { workflowResource } from "@/server/flows/api";
import { isFlowsPageOn } from "@/server/flows/pages";
import { listWorkflows } from "@/server/flows/workflows";
import { currentGuest } from "@/server/page-session";

export const metadata: Metadata = { title: "Workflows" };

export default async function WorkflowsPage() {
  if (!isFlowsPageOn("workflows")) notFound();
  const guest = await currentGuest();
  const origin = requestOrigin(await headers());
  const workflows =
    guest === null
      ? []
      : (await listWorkflows(guest.app, guest.session)).map((workflow) =>
          WorkflowViewSchema.parse(workflowResource(workflow, origin)),
        );
  const agents = guest === null ? [] : await listAgents(guest.app, guest.session);
  const names = new Map(agents.map((agent) => [agent.id, agent.spec.name]));
  return (
    <PageShell>
      <PageHeader
        eyebrow="Workflows"
        title="Every workflow in this workspace"
        description="Workflows belong to an agent and can call any agent here. Open one to edit its steps or read its run log."
        meta={
          workflows.length === 0 ? undefined : (
            <span className="tabular">
              {workflows.length === 1 ? "1 workflow" : `${String(workflows.length)} workflows`}
            </span>
          )
        }
      />
      {workflows.length === 0 ? (
        <EmptyState
          title="No workflows yet"
          description="Open an agent from Agents and add one from its Workflows tab."
          action={
            <Link href="/agents" className="btn btn-secondary btn-sm">
              Agents
            </Link>
          }
        />
      ) : (
        <WorkflowList workflows={workflows} agentNames={names} />
      )}
    </PageShell>
  );
}
