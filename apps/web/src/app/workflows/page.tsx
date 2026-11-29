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
    <div className="mx-auto flex max-w-content flex-col gap-8 px-4 pt-16 pb-24 sm:px-6 md:pt-24">
      <header className="flex flex-col gap-4">
        <p className="font-mono text-2xs tracking-label text-text-subtle uppercase">Workflows</p>
        <h1 className="font-serif text-display-md tracking-display text-balance">
          Every workflow in this workspace
        </h1>
        <p className="max-w-xl text-md text-pretty text-text-muted">
          Workflows belong to an agent and can call any agent here. Open one to edit its steps or
          read its run log.
        </p>
      </header>
      {workflows.length === 0 ? (
        <p className="text-sm text-text-muted">
          No workflows yet. Open an agent from{" "}
          <Link href="/agents" className="text-accent underline-offset-4 hover:underline">
            Agents
          </Link>{" "}
          and add one from its Workflows tab.
        </p>
      ) : (
        <WorkflowList workflows={workflows} agentNames={names} />
      )}
    </div>
  );
}
