import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";

import { WorkflowViewSchema } from "@/components/flows/client";
import { WorkflowList } from "@/components/flows/workflows-view";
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
    <div className="page flex flex-col gap-8 py-8 sm:py-10">
      <header className="flex max-w-3xl flex-col gap-2">
        <p className="eyebrow">Workflows</p>
        <h1 className="font-serif text-display-sm tracking-display text-balance">
          Every workflow in this workspace
        </h1>
        <p className="max-w-xl text-md text-pretty text-text-muted">
          Workflows belong to an agent and can call any agent here. Open one to edit its steps or
          read its run log.
        </p>
      </header>
      {workflows.length === 0 ? (
        <div className="card flex flex-col items-start gap-3 p-4">
          <p className="text-sm text-pretty text-text-muted">
            No workflows yet. Open an agent from Agents and add one from its Workflows tab.
          </p>
          <Link href="/agents" className="btn btn-secondary btn-sm">
            Agents
          </Link>
        </div>
      ) : (
        <WorkflowList workflows={workflows} agentNames={names} />
      )}
    </div>
  );
}
