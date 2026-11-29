import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";

import { WorkflowViewSchema } from "@/components/flows/client";
import { WorkflowBuilder } from "@/components/flows/workflow-builder";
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
    <div className="page flex max-w-[90rem] flex-col gap-6 py-8 sm:py-10">
      <header className="flex min-w-0 flex-col gap-2">
        <Link
          href={`/agents/${agent.id}/workflows`}
          className="eyebrow self-start break-words transition-colors hover:text-text"
        >
          {agent.spec.name} · Workflows
        </Link>
        <h1 className="font-serif text-display-sm tracking-display break-words text-balance">
          {workflow.name}
        </h1>
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-text-subtle">
          <span className="tabular">{`version ${String(workflow.version)}`}</span>
          <span aria-hidden="true">·</span>
          <code className="break-all">{workflow.id}</code>
        </p>
      </header>
      <WorkflowBuilder
        key={`${workflow.id}-${String(workflow.version)}`}
        initial={view}
        agents={options.agents}
        tasks={options.tasks}
        capabilities={flowCapabilities()}
      />
    </div>
  );
}
