import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { NewAgentBuilder } from "@/components/studio/agents/agent-entry";
import { PageHeader, PageShell } from "@/components/ui/page";
import { builderConnectors, isAgentStudioOn, isAgentTriggersOn } from "@/server/agents/builder";
import { currentGuest } from "@/server/page-session";

export const metadata: Metadata = { title: "New agent · Studio", robots: { index: false } };

export default async function NewStudioAgentPage() {
  if (!isAgentStudioOn()) notFound();
  const guest = await currentGuest();
  const connectors = guest === null ? [] : await builderConnectors(guest.app, guest.session);
  return (
    <PageShell width="narrow">
      <PageHeader
        eyebrow={
          <Link href="/studio/agents" className="transition-colors hover:text-text">
            Agents
          </Link>
        }
        title="Build an agent"
        description="Start from a template or from scratch. Once it is saved you can add files and pages to its knowledge, try it in the test chat and put it on a site."
      />
      <NewAgentBuilder connectors={connectors} triggersEnabled={isAgentTriggersOn()} />
    </PageShell>
  );
}
