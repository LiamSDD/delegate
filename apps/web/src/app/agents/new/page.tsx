import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { AgentBuilder } from "@/components/agents/builder/agent-builder";
import { builderConnectors, isAgentBuilderOn, isAgentTriggersOn } from "@/server/agents/builder";
import { currentGuest } from "@/server/page-session";

export const metadata: Metadata = { title: "New agent" };

export default async function NewAgentPage() {
  if (!isAgentBuilderOn()) notFound();
  const guest = await currentGuest();
  const connectors = guest === null ? [] : await builderConnectors(guest.app, guest.session);
  return (
    <div className="mx-auto flex max-w-content flex-col gap-8 px-6 pt-16 pb-24 md:pt-24">
      <header className="flex flex-col gap-4">
        <Link href="/agents" className="self-start text-sm text-text-muted hover:text-text">
          Agents
        </Link>
        <h1 className="font-serif text-display-md tracking-display text-balance">New agent</h1>
        <p className="max-w-xl text-md text-pretty text-text-muted">
          An agent is saved instructions, tools, knowledge and triggers. Every message it gets is a
          run with its own event log, approvals and evals, like any other mission.
        </p>
      </header>
      <AgentBuilder connectors={connectors} triggersEnabled={isAgentTriggersOn()} />
    </div>
  );
}
