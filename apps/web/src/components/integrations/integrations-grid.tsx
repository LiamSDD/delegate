"use client";

import { useMemo, useState } from "react";

import { inputClass } from "@/components/settings/models/shared";
import { exportContext } from "@/lib/integrations/export-context";
import {
  type EnabledFeatures,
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
    <div className="grid min-w-0 grid-cols-1 gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]">
      <div className="flex min-w-0 flex-col gap-6">
        <div className="flex flex-col gap-3 sm:flex-row">
          <label className="flex min-w-0 flex-1 flex-col gap-1 text-xs text-text-subtle">
            Find a tool
            <input
              type="search"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
              }}
              placeholder="n8n, Cursor, Copilot Studio…"
              className={inputClass}
            />
          </label>
          {agents.length === 0 ? null : (
            <label className="flex min-w-0 flex-col gap-1 text-xs text-text-subtle sm:w-64">
              Files for
              <select
                value={agentSlug}
                onChange={(event) => {
                  setAgentSlug(event.target.value);
                }}
                className={inputClass}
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
              className="flex flex-col gap-2"
            >
              <h2 className="font-mono text-2xs tracking-label text-text-subtle uppercase">
                {METHOD_HEADINGS[method]}
              </h2>
              <ul className="flex flex-col divide-y divide-border border-y border-border">
                {rows.map((integration) => (
                  <li key={integration.id} className="flex flex-col">
                    <button
                      type="button"
                      aria-pressed={integration.id === selected}
                      onClick={() => {
                        setSelected(integration.id);
                      }}
                      className={cn(
                        "flex min-w-0 items-center justify-between gap-3 px-2 py-3 text-left text-sm",
                        integration.id === selected
                          ? "bg-surface-2 text-text"
                          : "text-text-muted hover:bg-surface-2 hover:text-text",
                      )}
                    >
                      <span className="min-w-0 truncate">{integration.name}</span>
                      <span className="shrink-0 font-mono text-2xs text-text-subtle">
                        {integration.confirmed ? METHOD_LABELS[integration.method] : "unconfirmed"}
                      </span>
                    </button>
                    {integration.id === selected ? (
                      <div className="pb-4 lg:hidden">
                        <IntegrationSheet integration={integration} ctx={ctx} enabled={enabled} />
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
        {visible.length === 0 ? (
          <p className="text-sm text-text-muted">
            No tool matches “{query.trim()}”. Most agent builders take an MCP server or an OpenAPI
            document; both are listed above when the search is empty.
          </p>
        ) : null}
      </div>
      <div className="hidden min-w-0 lg:block">
        <div className="sticky top-24">
          {current === undefined ? null : (
            <IntegrationSheet integration={current} ctx={ctx} enabled={enabled} />
          )}
        </div>
      </div>
    </div>
  );
}
