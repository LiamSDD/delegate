import type { Metadata } from "next";
import Link from "next/link";

import { AgentRows } from "@/components/studio/agents/agent-entry";
import { EmptyState, PageHeader, PageShell, Section } from "@/components/ui/page";
import { hostOf, passRateLabel } from "@/lib/runs/build-agent";
import { listAgents } from "@/server/agents/api";
import { isAgentBuilderOn } from "@/server/agents/builder";
import { listAssistants } from "@/server/assistants";
import { currentGuest } from "@/server/page-session";

export const metadata: Metadata = { title: "Agents" };

const dateFormat = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "UTC",
});

export default async function AgentsPage() {
  const guest = await currentGuest();
  const assistants = guest === null ? [] : await listAssistants(guest.app, guest.session);
  const builder = isAgentBuilderOn();
  const saved = builder && guest !== null ? await listAgents(guest.app, guest.session) : [];

  return (
    <PageShell>
      <PageHeader
        eyebrow="Agents"
        title="Assistants you built"
        description="Each assistant answers only from the pages crawled from its company's site, cites every claim and says so when the answer is not there. Built from an Audit with one click on “Build it”."
        actions={
          <>
            {builder ? (
              <Link href="/studio/agents/new" className="btn btn-primary">
                New agent
              </Link>
            ) : null}
            <Link href="/agents/playbooks" className="btn btn-secondary">
              What the agents learned from past runs
            </Link>
          </>
        }
      />

      {saved.length === 0 ? null : (
        <Section id="saved-agents" title="Saved agents">
          <AgentRows
            agents={saved.map((agent) => ({
              id: agent.id,
              name: agent.spec.name,
              slug: agent.slug,
              description: agent.spec.description,
              version: agent.version,
              shared: agent.spec.share?.public === true,
              updatedAt: agent.updatedAt.toISOString(),
            }))}
          />
        </Section>
      )}

      <Section
        id="assistants"
        title="Assistants"
        actions={
          assistants.length === 0 ? undefined : (
            <span className="text-xs text-text-subtle tabular">
              {assistants.length === 1 ? "1 assistant" : `${String(assistants.length)} assistants`}
            </span>
          )
        }
      >
        {assistants.length === 0 ? (
          <EmptyState
            title="No assistants yet"
            description="Run an AI Automation Audit on a company URL, then press “Build it” on an opportunity. Delegate crawls the site within its robots.txt, indexes it, writes an eval set and reports the gaps it found."
            action={
              <Link href="/?focus=mission" className="btn btn-secondary btn-sm">
                Start an Audit
              </Link>
            }
          />
        ) : (
          <ul className="auto-grid [--auto-grid-min:17rem]">
            {assistants.map((assistant) => (
              <li
                key={assistant.id}
                className="card card-interactive relative flex min-w-0 flex-col gap-4 p-4"
              >
                <div className="flex min-w-0 items-start justify-between gap-3">
                  <div className="flex min-w-0 flex-col gap-0.5">
                    <Link
                      href={`/agents/${assistant.id}`}
                      className="title-card truncate -outline-offset-2 after:absolute after:inset-0 after:rounded-lg"
                    >
                      {assistant.name}
                    </Link>
                    <span className="truncate text-xs text-text-subtle">
                      {hostOf(assistant.url)}
                    </span>
                  </div>
                  <span
                    className={
                      assistant.status === "ready" ? "badge badge-success" : "badge badge-warning"
                    }
                  >
                    {assistant.status}
                  </span>
                </div>
                <div className="mt-auto flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-text-muted tabular">
                  <span>
                    <span className="font-medium text-text">{assistant.pages}</span> pages
                  </span>
                  <span>
                    <span className="font-medium text-text">
                      {passRateLabel(assistant.passRate)}
                    </span>{" "}
                    evals
                  </span>
                  <span className="text-text-subtle">
                    <time dateTime={assistant.createdAt}>
                      {dateFormat.format(new Date(assistant.createdAt))}
                    </time>{" "}
                    UTC
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </PageShell>
  );
}
