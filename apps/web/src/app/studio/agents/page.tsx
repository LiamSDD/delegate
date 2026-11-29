import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { AgentRows, ImportAgent } from "@/components/studio/agents/agent-entry";
import { EmptyState, PageHeader, PageShell, Section } from "@/components/ui/page";
import { listAgents } from "@/server/agents/api";
import { isAgentStudioOn } from "@/server/agents/builder";
import { currentGuest } from "@/server/page-session";

export const metadata: Metadata = { title: "Agents · Studio", robots: { index: false } };

export default async function StudioAgentsPage() {
  if (!isAgentStudioOn()) notFound();
  const guest = await currentGuest();
  const agents = guest === null ? [] : await listAgents(guest.app, guest.session);
  return (
    <PageShell>
      <PageHeader
        eyebrow={
          <Link href="/studio" className="transition-colors hover:text-text">
            Studio
          </Link>
        }
        title="Build an agent. Put it anywhere."
        description="One identity, your knowledge and memory. The same agent answers in the test chat, on any site with one script tag, through a share link and over the API."
        actions={
          <>
            <Link href="/studio/agents/new" className="btn btn-primary">
              New agent
            </Link>
            <ImportAgent />
          </>
        }
      />
      <Section
        id="agents-list"
        title="Your agents"
        actions={
          agents.length === 0 ? undefined : (
            <span className="text-xs text-text-subtle tabular">
              {agents.length === 1 ? "1 agent" : `${String(agents.length)} agents`}
            </span>
          )
        }
      >
        {agents.length === 0 ? (
          <EmptyState
            title="No agents yet"
            description="Start from a template, or import an .agent.json file from another workspace."
            action={
              <Link href="/studio/agents/new" className="btn btn-secondary btn-sm">
                Start from a template
              </Link>
            }
          />
        ) : (
          <AgentRows
            agents={agents.map((agent) => ({
              id: agent.id,
              name: agent.spec.name,
              slug: agent.slug,
              description: agent.spec.description,
              version: agent.version,
              shared: agent.spec.share?.public === true,
              model: agent.spec.model?.kind === "own" ? agent.spec.model.model : "Free models",
              updatedAt: agent.updatedAt.toISOString(),
            }))}
          />
        )}
      </Section>
    </PageShell>
  );
}
