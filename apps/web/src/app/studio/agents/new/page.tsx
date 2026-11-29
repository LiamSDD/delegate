import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { NewAgentBuilder } from "@/components/studio/agents/agent-entry";
import { builderConnectors, isAgentStudioOn, isAgentTriggersOn } from "@/server/agents/builder";
import { currentGuest } from "@/server/page-session";

export const metadata: Metadata = { title: "New agent · Studio", robots: { index: false } };

export default async function NewStudioAgentPage() {
  if (!isAgentStudioOn()) notFound();
  const guest = await currentGuest();
  const connectors = guest === null ? [] : await builderConnectors(guest.app, guest.session);
  return (
    <div className="page flex flex-col gap-8 py-8 sm:py-10">
      <header className="flex max-w-3xl flex-col gap-2">
        <Link
          href="/studio/agents"
          className="eyebrow self-start transition-colors hover:text-text"
        >
          Agents
        </Link>
        <h1 className="font-serif text-display-sm tracking-display text-balance">Build an agent</h1>
        <p className="max-w-xl text-md text-pretty text-text-muted">
          Start from a template or from scratch. Once it is saved you can add files and pages to its
          knowledge, try it in the test chat and put it on a site.
        </p>
      </header>
      <NewAgentBuilder connectors={connectors} triggersEnabled={isAgentTriggersOn()} />
    </div>
  );
}
