import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { AgentRows, ImportAgent } from "@/components/studio/agents/agent-entry";
import { listAgents } from "@/server/agents/api";
import { isAgentStudioOn } from "@/server/agents/builder";
import { currentGuest } from "@/server/page-session";

export const metadata: Metadata = { title: "Agents · Studio", robots: { index: false } };

export default async function StudioAgentsPage() {
  if (!isAgentStudioOn()) notFound();
  const guest = await currentGuest();
  const agents = guest === null ? [] : await listAgents(guest.app, guest.session);
  return (
    <div className="page flex flex-col gap-8 py-8 sm:py-10">
      <header className="flex max-w-3xl flex-col gap-4">
        <div className="flex flex-col gap-2">
          <Link href="/studio" className="eyebrow self-start transition-colors hover:text-text">
            Studio
          </Link>
          <h1 className="font-serif text-display-sm tracking-display text-balance">
            Build an agent. Put it anywhere.
          </h1>
          <p className="max-w-xl text-md text-pretty text-text-muted">
            One identity, one work field, your knowledge and memory. The same agent answers in the
            test chat, on any site with one script tag, through a share link and over the API.
          </p>
        </div>
        <div className="flex flex-wrap items-start gap-3">
          <Link href="/studio/agents/new" className="btn btn-primary">
            Build an agent
          </Link>
          <ImportAgent />
        </div>
      </header>
      <section aria-labelledby="agents-list" className="flex flex-col gap-4">
        <h2 id="agents-list" className="font-serif text-xl tracking-heading text-text">
          Your agents
        </h2>
        {agents.length === 0 ? (
          <div className="card flex flex-col items-start gap-3 p-4">
            <p className="text-sm text-text-muted">No agents yet.</p>
            <Link href="/studio/agents/new" className="btn btn-secondary btn-sm">
              Build an agent
            </Link>
          </div>
        ) : (
          <AgentRows
            agents={agents.map((agent) => ({
              id: agent.id,
              name: agent.spec.name,
              slug: agent.slug,
              description: agent.spec.description,
              version: agent.version,
              shared: agent.spec.share?.public === true,
            }))}
          />
        )}
      </section>
    </div>
  );
}
