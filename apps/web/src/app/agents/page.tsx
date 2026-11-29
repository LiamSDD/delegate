import type { Metadata } from "next";
import Link from "next/link";

import { AgentAvatar, AgentRows, ImportAgent } from "@/components/studio/agents/agent-entry";
import { EmptyState, PageHeader, PageShell, Section } from "@/components/ui/page";
import { hostOf, passRateLabel } from "@/lib/runs/build-agent";
import { listAgents } from "@/server/agents/api";
import { isAgentBuilderOn, isAgentStudioOn } from "@/server/agents/builder";
import { listAssistants } from "@/server/assistants";
import { currentGuest } from "@/server/page-session";
import { NEW_RUN_HREF } from "@/lib/runs/new-run";

export const metadata: Metadata = { title: "Agents" };

const dateFormat = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeZone: "UTC",
});

function count(value: number, one: string, many: string): string {
  return `${String(value)} ${value === 1 ? one : many}`;
}

export default async function AgentsPage() {
  const guest = await currentGuest();
  const assistants = guest === null ? [] : await listAssistants(guest.app, guest.session);
  const builder = isAgentBuilderOn();
  const studio = isAgentStudioOn();
  const saved = builder && guest !== null ? await listAgents(guest.app, guest.session) : [];
  const empty = saved.length === 0 && assistants.length === 0;

  return (
    <PageShell>
      <PageHeader
        title="Agents"
        description="An agent answers from your knowledge, in your voice: in the test chat, on your site, through a share link and over the API."
        actions={
          <>
            {builder ? (
              <Link href="/studio/agents/new" className="btn btn-primary">
                New agent
              </Link>
            ) : null}
            {studio ? <ImportAgent /> : null}
            <Link href="/agents/playbooks" className="btn btn-ghost">
              Playbooks
            </Link>
          </>
        }
        meta={
          empty ? undefined : (
            <span className="tabular">
              {[
                ...(builder ? [count(saved.length, "agent", "agents")] : []),
                count(assistants.length, "site assistant", "site assistants"),
              ].join(" · ")}
            </span>
          )
        }
      />

      {empty ? (
        <EmptyState
          title={builder ? "No agents yet" : "No assistants yet"}
          description={
            builder
              ? "Start from a template, or press Build it on an opportunity in an Audit."
              : "Run an Audit on a company site and press Build it on an opportunity."
          }
          action={
            builder ? (
              <Link href="/studio/agents/new" className="btn btn-secondary btn-sm">
                Start from a template
              </Link>
            ) : (
              <Link href={NEW_RUN_HREF} className="btn btn-secondary btn-sm">
                Start an Audit
              </Link>
            )
          }
        />
      ) : null}

      {saved.length === 0 ? null : (
        <Section
          id="saved-agents"
          title="Your agents"
          description="Agents you built or imported. Open one to edit it, test it or put it on a site."
        >
          <AgentRows
            agents={saved.map((agent) => ({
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
        </Section>
      )}

      {assistants.length === 0 ? null : (
        <Section
          id="assistants"
          title="Site assistants"
          description="Built from an Audit. Each one answers only from the pages crawled from one site and cites every claim."
        >
          <ul className="auto-grid [--auto-grid-min:17rem]">
            {assistants.map((assistant) => (
              <li key={assistant.id} className="min-w-0">
                <Link
                  href={`/agents/${assistant.id}`}
                  className="card card-interactive flex h-full min-w-0 flex-col gap-3 p-4 -outline-offset-2 focus-visible:rounded-lg"
                >
                  <span className="flex min-w-0 items-start gap-3">
                    <AgentAvatar name={assistant.name} />
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5 pt-0.5">
                      <span className="title-card truncate">{assistant.name}</span>
                      <span className="truncate text-xs text-text-subtle">
                        {hostOf(assistant.url)}
                      </span>
                    </span>
                    <span
                      className={
                        assistant.status === "ready" ? "badge badge-success" : "badge badge-warning"
                      }
                    >
                      {assistant.status === "ready" ? "Ready" : "Draft"}
                    </span>
                  </span>
                  <span className="grid grid-cols-2 gap-3 text-xs text-text-subtle">
                    <span className="flex flex-col gap-0.5">
                      <span>Pages</span>
                      <span className="text-sm font-medium text-text tabular">
                        {assistant.pages}
                      </span>
                    </span>
                    <span className="flex flex-col gap-0.5">
                      <span>Eval pass rate</span>
                      <span className="text-sm font-medium text-text tabular">
                        {passRateLabel(assistant.passRate)}
                      </span>
                    </span>
                  </span>
                  <span className="mt-auto border-t border-border pt-3 text-xs text-text-subtle tabular">
                    Built{" "}
                    <time dateTime={assistant.createdAt}>
                      {dateFormat.format(new Date(assistant.createdAt))}
                    </time>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </Section>
      )}
    </PageShell>
  );
}
