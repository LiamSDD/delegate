import type { Metadata } from "next";
import Link from "next/link";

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
    <div className="page flex flex-col gap-8 py-8 sm:py-10">
      <header className="flex max-w-3xl flex-col gap-4">
        <div className="flex flex-col gap-2">
          <p className="eyebrow">Agents</p>
          <h1 className="font-serif text-display-sm tracking-display text-balance">
            Assistants you built
          </h1>
          <p className="max-w-xl text-md text-pretty text-text-muted">
            Each assistant answers only from the pages crawled from its company&apos;s site, cites
            every claim and says so when the answer is not there. Built from an Audit with one click
            on “Build it”.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {builder ? (
            <Link href="/studio/agents/new" className="btn btn-primary">
              New agent
            </Link>
          ) : null}
          <Link href="/agents/playbooks" className="btn btn-ghost">
            What the agents learned from past runs
          </Link>
        </div>
      </header>

      {saved.length === 0 ? null : (
        <section aria-labelledby="saved-agents" className="flex flex-col gap-4">
          <h2 id="saved-agents" className="font-serif text-xl tracking-heading text-text">
            Saved agents
          </h2>
          <ul className="card flex flex-col divide-y divide-border overflow-hidden">
            {saved.map((agent) => (
              <li key={agent.id} className="relative transition-colors hover:bg-surface-2">
                <div className="flex min-w-0 items-center gap-4 px-4 py-3">
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <Link
                      href={`/studio/agents/${agent.id}`}
                      className="truncate text-sm font-medium text-text -outline-offset-2 after:absolute after:inset-0"
                    >
                      {agent.spec.name}
                    </Link>
                    {agent.spec.description === "" ? null : (
                      <span className="truncate text-xs text-text-muted">
                        {agent.spec.description}
                      </span>
                    )}
                  </div>
                  <span className="hidden min-w-0 truncate text-xs text-text-subtle sm:inline">
                    <code>{agent.slug}</code>
                  </span>
                  <span className="badge shrink-0">{`v${String(agent.version)}`}</span>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {assistants.length === 0 ? (
        <div className="card flex flex-col items-start gap-3 p-6">
          <h2 className="text-sm font-medium text-text">No assistants yet</h2>
          <p className="max-w-lg text-sm text-pretty text-text-muted">
            Run an AI Automation Audit on a company URL, then press “Build it” on an opportunity.
            Delegate crawls the site within its robots.txt, indexes it, writes an eval set and
            reports the gaps it found.
          </p>
          <Link href="/?focus=mission" className="btn btn-secondary btn-sm">
            Start an Audit
          </Link>
        </div>
      ) : (
        <ul className="card flex flex-col divide-y divide-border overflow-hidden">
          {assistants.map((assistant) => (
            <li key={assistant.id} className="relative transition-colors hover:bg-surface-2">
              <div className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:gap-6">
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <Link
                    href={`/agents/${assistant.id}`}
                    className="truncate text-sm font-medium text-text -outline-offset-2 after:absolute after:inset-0"
                  >
                    {assistant.name}
                  </Link>
                  <span className="text-xs text-text-subtle tabular">
                    {hostOf(assistant.url)} ·{" "}
                    <time dateTime={assistant.createdAt}>
                      {dateFormat.format(new Date(assistant.createdAt))}
                    </time>{" "}
                    UTC
                  </span>
                </div>
                <div className="flex items-center gap-4 text-xs text-text-muted tabular">
                  <span>
                    <span className="font-medium text-text">{assistant.pages}</span> pages
                  </span>
                  <span>
                    <span className="font-medium text-text">
                      {passRateLabel(assistant.passRate)}
                    </span>{" "}
                    evals
                  </span>
                  <span
                    className={
                      assistant.status === "ready" ? "badge badge-success" : "badge badge-warning"
                    }
                  >
                    {assistant.status}
                  </span>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
