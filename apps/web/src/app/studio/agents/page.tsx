import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { Eyebrow } from "@/components/run/primitives";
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
    <div className="mx-auto flex w-full max-w-content flex-col gap-10 px-4 pt-12 pb-24 sm:px-6 md:pt-20">
      <header className="flex max-w-3xl flex-col gap-4">
        <Link href="/studio" className="self-start text-sm text-text-muted hover:text-text">
          Studio
        </Link>
        <Eyebrow>Agents</Eyebrow>
        <h1 className="font-serif text-display-sm tracking-display text-balance sm:text-display-md">
          Build an agent. Put it anywhere.
        </h1>
        <p className="max-w-xl text-md text-text-muted text-pretty">
          One identity, one work field, your knowledge and memory. The same agent answers in the
          test chat, on any site with one script tag, through a share link and over the API.
        </p>
        <div className="flex flex-wrap items-start gap-3">
          <Link
            href="/studio/agents/new"
            className="inline-flex h-9 items-center rounded-md bg-accent px-4 text-sm font-medium text-accent-fg hover:bg-accent/90"
          >
            Build an agent
          </Link>
          <ImportAgent />
        </div>
      </header>
      <section aria-labelledby="agents-list" className="flex flex-col gap-4">
        <h2
          id="agents-list"
          className="border-b border-border pb-3 font-mono text-2xs tracking-label text-text-subtle uppercase"
        >
          Your agents
        </h2>
        {agents.length === 0 ? (
          <p className="text-sm text-text-muted">No agents yet.</p>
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
