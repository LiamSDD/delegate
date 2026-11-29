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
    <div className="mx-auto flex w-full max-w-content flex-col gap-8 px-4 pt-12 pb-24 sm:px-6 md:pt-20">
      <header className="flex flex-col gap-4">
        <Link href="/studio/agents" className="self-start text-sm text-text-muted hover:text-text">
          Agents
        </Link>
        <h1 className="font-serif text-display-sm tracking-display text-balance sm:text-display-md">
          Build an agent
        </h1>
        <p className="max-w-xl text-md text-pretty text-text-muted">
          Start from a template or from scratch. Once it is saved you can add files and pages to its
          knowledge, try it in the test chat and put it on a site.
        </p>
      </header>
      <NewAgentBuilder connectors={connectors} triggersEnabled={isAgentTriggersOn()} />
    </div>
  );
}
