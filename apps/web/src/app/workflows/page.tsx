import { listWorkflowRuns } from "@delegate/db/agent-flows";
import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";

import { WorkflowViewSchema } from "@/components/flows/client";
import { type LastRuns, NewWorkflowMenu, WorkflowList } from "@/components/flows/workflows-view";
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
  const lastRuns: LastRuns =
    guest === null
      ? {}
      : Object.fromEntries(
          await Promise.all(
            workflows.map(async (workflow) => {
              const [latest] = await listWorkflowRuns(guest.app.db, guest.session, workflow.id, 1);
              return [
                workflow.id,
                latest === undefined
                  ? null
                  : {
                      status: latest.status,
                      at: (latest.startedAt ?? latest.createdAt).toISOString(),
                    },
              ] as const;
            }),
          ),
        );
  const enabled = workflows.filter((workflow) => workflow.enabled).length;
  return (
    <PageShell>
      <PageHeader
        title="Workflows"
        description="A workflow starts on a trigger (a schedule, a webhook, a form or a message) and runs agents, HTTP calls and notifications in order."
        actions={
          <NewWorkflowMenu
            agents={agents.map((agent) => ({ id: agent.id, name: agent.spec.name }))}
          />
        }
        meta={
          workflows.length === 0 ? undefined : (
            <span className="tabular">
              {workflows.length === 1 ? "1 workflow" : `${String(workflows.length)} workflows`}
              {` · ${String(enabled)} on`}
            </span>
          )
        }
      />
      {workflows.length === 0 ? (
        agents.length === 0 ? (
          <EmptyState
            title="No workflows yet"
            description="Each workflow belongs to an agent. Create an agent first, then add a workflow to it."
            action={
              <Link href="/agents" className="btn btn-secondary btn-sm">
                Open agents
              </Link>
            }
          />
        ) : (
          <EmptyState
            title="No workflows yet"
            description="Press New workflow to start with a manual trigger and one step that asks an agent."
          />
        )
      ) : (
        <WorkflowList workflows={workflows} agentNames={names} lastRuns={lastRuns} />
      )}
    </PageShell>
  );
}
