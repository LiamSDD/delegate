import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";

import {
  IntegrationsGrid,
  type SavedAgentOption,
} from "@/components/integrations/integrations-grid";
import { INTEROP, type InteropFeature, isInteropEnabled } from "@/flags";
import { listAgents } from "@/server/agents/api";
import { currentGuest } from "@/server/page-session";

export const metadata: Metadata = { title: "Integrations" };

export const dynamic = "force-dynamic";

async function requestOrigin(): Promise<string> {
  const list = await headers();
  const host = list.get("x-forwarded-host") ?? list.get("host") ?? "localhost:3000";
  const proto = list.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${proto.split(",")[0]?.trim() ?? "https"}://${host.split(",")[0]?.trim() ?? host}`;
}

async function savedAgents(): Promise<SavedAgentOption[]> {
  if (!isInteropEnabled("agentBuilder", process.env)) return [];
  const guest = await currentGuest();
  if (guest === null) return [];
  const agents = await listAgents(guest.app, guest.session);
  return agents
    .filter((agent) => agent.status === "active")
    .map((agent) => ({
      slug: agent.slug,
      name: agent.spec.name,
      description: agent.spec.description,
    }));
}

export default async function IntegrationsPage() {
  if (!isInteropEnabled("integrationsPage", process.env)) notFound();
  const features = Object.keys(INTEROP) as InteropFeature[];
  const enabled = Object.fromEntries(
    features.map((feature) => [feature, isInteropEnabled(feature, process.env)]),
  );
  return (
    <div className="mx-auto flex max-w-content min-w-0 flex-col gap-10 px-4 pt-16 pb-24 sm:px-6 md:pt-24">
      <header className="flex flex-col gap-4">
        <p className="font-mono text-2xs tracking-label text-text-subtle uppercase">
          <Link href="/settings" className="hover:text-text">
            Settings
          </Link>{" "}
          <span aria-hidden="true">/</span> Integrations
        </p>
        <h1 className="font-serif text-display-sm tracking-display text-balance sm:text-display-md">
          Use Delegate from the agent builder you already have
        </h1>
        <p className="max-w-2xl text-md text-text-muted text-pretty">
          Every mission and saved agent is reachable over MCP, A2A, the REST API and webhooks. Pick
          your tool for its steps and, where it imports a file, a download made for it. Plans and
          side effects keep their approvals here, whichever tool starts the run.
        </p>
      </header>
      <IntegrationsGrid
        origin={await requestOrigin()}
        enabled={enabled}
        agents={await savedAgents()}
      />
    </div>
  );
}
