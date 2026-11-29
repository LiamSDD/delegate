"use client";

import { Search } from "lucide-react";
import { Fragment, useMemo, useState } from "react";

import { EmptyState } from "@/components/ui/page";
import { exportContext } from "@/lib/integrations/export-context";
import {
  type EnabledFeatures,
  type Integration,
  INTEGRATION_METHODS,
  INTEGRATIONS,
  METHOD_HEADINGS,
  METHOD_LABELS,
} from "@/lib/integrations/catalogue";
import { cn } from "@/lib/utils";

import { IntegrationSheet } from "./integration-sheet";

export interface SavedAgentOption {
  slug: string;
  name: string;
  description: string;
}

const PLATFORM = "";

function ServiceCard({
  integration,
  selected,
  onSelect,
}: {
  integration: Integration;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onSelect}
      className={cn(
        "card flex h-full w-full min-w-0 flex-col gap-2 p-3.5 text-left",
        selected ? "border-ink shadow-[0_0_0_1px_var(--ink)]" : "card-interactive",
      )}
    >
      <span className="flex min-w-0 items-start justify-between gap-2">
        <span className="title-card min-w-0 truncate">{integration.name}</span>
        <span className={cn("badge shrink-0", !integration.confirmed && "badge-warning")}>
          {integration.confirmed ? METHOD_LABELS[integration.method] : "unconfirmed"}
        </span>
      </span>
      <span className="line-clamp-2 min-w-0 text-xs break-words text-text-muted">
        {integration.steps[0]}
      </span>
      <span
        className={cn(
          "mt-auto pt-1 text-xs font-medium",
          selected ? "text-text" : "text-text-subtle",
        )}
      >
        {selected ? "Showing setup" : "Set up"}
      </span>
    </button>
  );
}

export function IntegrationsGrid({
  origin,
  enabled,
  agents,
}: {
  origin: string;
  enabled: EnabledFeatures;
  agents: readonly SavedAgentOption[];
}) {
  const [selected, setSelected] = useState(INTEGRATIONS[0]?.id ?? "");
  const [query, setQuery] = useState("");
  const [agentSlug, setAgentSlug] = useState(PLATFORM);
  const agent = agents.find((option) => option.slug === agentSlug);
  const ctx = useMemo(
    () =>
      exportContext(
        origin,
        agent === undefined
          ? undefined
          : { slug: agent.slug, description: agent.description, spec: { name: agent.name } },
      ),
    [origin, agent],
  );
  const needle = query.trim().toLowerCase();
  const visible = INTEGRATIONS.filter(
    (integration) => needle === "" || integration.name.toLowerCase().includes(needle),
  );
  const current = INTEGRATIONS.find((integration) => integration.id === selected);
  return (
    <div className="@container min-w-0">
      <div className="grid min-w-0 grid-cols-1 gap-6 @4xl:grid-cols-[minmax(0,1fr)_minmax(0,24rem)] @4xl:gap-8">
        <div className="flex min-w-0 flex-col gap-6">
          <div className="grid min-w-0 grid-cols-1 gap-3 @xl:grid-cols-[minmax(0,1fr)_minmax(0,16rem)]">
            <label className="flex min-w-0 flex-col gap-1.5">
              <span className="field-label">Find a tool</span>
              <span className="relative block min-w-0">
                <Search
                  className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-text-subtle"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={query}
                  onChange={(event) => {
                    setQuery(event.target.value);
                  }}
                  placeholder="n8n, Cursor, Copilot Studio…"
                  className="field pl-9"
                />
              </span>
            </label>
            {agents.length === 0 ? null : (
              <label className="flex min-w-0 flex-col gap-1.5">
                <span className="field-label">Files for</span>
                <select
                  value={agentSlug}
                  onChange={(event) => {
                    setAgentSlug(event.target.value);
                  }}
                  className="field"
                >
                  <option value={PLATFORM}>All missions (Autopilot)</option>
                  {agents.map((option) => (
                    <option key={option.slug} value={option.slug}>
                      Saved agent: {option.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
          {INTEGRATION_METHODS.map((method) => {
            const rows = visible.filter((integration) => integration.method === method);
            if (rows.length === 0) return null;
            return (
              <section
                key={method}
                aria-label={METHOD_HEADINGS[method]}
                className="flex min-w-0 flex-col gap-3"
              >
                <div className="flex min-w-0 items-center justify-between gap-2">
                  <h2 className="title-card">{METHOD_HEADINGS[method]}</h2>
                  <span className="badge tabular">{rows.length}</span>
                </div>
                <ul className="auto-grid grid-flow-dense gap-3 [--auto-grid-min:13rem]">
                  {rows.map((integration) => (
                    <Fragment key={integration.id}>
                      <li className="flex min-w-0">
                        <ServiceCard
                          integration={integration}
                          selected={integration.id === selected}
                          onSelect={() => {
                            setSelected(integration.id);
                          }}
                        />
                      </li>
                      {integration.id === selected ? (
                        <li className="col-span-full min-w-0 @4xl:hidden">
                          <IntegrationSheet integration={integration} ctx={ctx} enabled={enabled} />
                        </li>
                      ) : null}
                    </Fragment>
                  ))}
                </ul>
              </section>
            );
          })}
          {visible.length === 0 ? (
            <EmptyState
              title={<span className="break-words">No tool matches “{query.trim()}”.</span>}
              description="Most agent builders also accept the MCP server or the OpenAPI document, both listed once the search is cleared."
              action={
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => {
                    setQuery("");
                  }}
                >
                  Clear the search
                </button>
              }
            />
          ) : null}
        </div>
        <div className="hidden min-w-0 @4xl:block">
          <div className="sticky top-[calc(var(--shell-top)+1rem)]">
            {current === undefined ? null : (
              <div key={current.id} className="animate-fade-in">
                <IntegrationSheet integration={current} ctx={ctx} enabled={enabled} />
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
