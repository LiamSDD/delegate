import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";

import { WorkflowViewSchema } from "@/components/flows/client";
import { WorkflowBuilder } from "@/components/flows/workflow-builder";
import { PageHeader, PageShell } from "@/components/ui/page";
import { requestOrigin } from "@/lib/agents/embed";
import { workflowResource } from "@/server/flows/api";
import { flowCapabilities, isFlowsPageOn, pageAgent, pickerOptions } from "@/server/flows/pages";
import { readWorkflow } from "@/server/flows/workflows";
import { currentGuest } from "@/server/page-session";

export const metadata: Metadata = { title: "Workflow" };

export default async function WorkflowPage({
  params,
}: {
  params: Promise<{ id: string; workflowId: string }>;
}) {
  if (!isFlowsPageOn("workflows")) notFound();
  const { id, workflowId } = await params;
  const guest = await currentGuest();
  if (guest === null) notFound();
  const agent = await pageAgent(guest.app, guest.session, id);
  if (agent === null) notFound();
  const workflow = await readWorkflow(guest.app, guest.session, workflowId);
  if (workflow?.agentId !== agent.id) notFound();
  const options = await pickerOptions(guest.app, guest.session);
  const view = WorkflowViewSchema.parse(workflowResource(workflow, requestOrigin(await headers())));
  return (
    <PageShell width="wide">
      <PageHeader
        eyebrow={
          <Link
            href={`/studio/agents/${agent.id}?tab=workflows`}
            className="break-words transition-colors hover:text-text"
          >
            {agent.spec.name} · Workflows
          </Link>
        }
        title={workflow.name}
        meta={
          <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <span className="tabular">{`version ${String(workflow.version)}`}</span>
            <span aria-hidden="true">·</span>
            <code className="break-all">{workflow.id}</code>
          </span>
        }
      />
      <WorkflowBuilder
        key={`${workflow.id}-${String(workflow.version)}`}
        initial={view}
        agents={options.agents}
        tasks={options.tasks}
        capabilities={flowCapabilities()}
      />
    </PageShell>
  );
}
