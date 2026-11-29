"use client";

import type { AgentToolRef, ChildMissionId } from "@delegate/runtime";
import Link from "next/link";

import { missionLabel } from "@/lib/m2-contract";

import { BUILDER_COPY } from "./draft";
import { Check, noticeClass, quietButton, toneClass } from "./fields";

export interface ConnectorToolOption {
  name: string;
  readOnly: boolean;
  withheld: boolean;
}

export interface ConnectorOption {
  id: string;
  name: string;
  tools: ConnectorToolOption[];
}

export const AGENT_START_MISSIONS = [
  "custom-goal",
  "company-xray",
  "automation-audit",
  "repo-xray",
  "build-agent",
] as const satisfies readonly ChildMissionId[];

const TOOL_NAME = /^[A-Za-z0-9_.-]{1,64}$/;
const CONNECTOR_NAME = /^[a-z0-9][a-z0-9-]{0,31}$/;

type ConnectorRef = Extract<AgentToolRef, { kind: "connector" }>;

export function offeredTools(connector: ConnectorOption): ConnectorToolOption[] {
  return connector.tools.filter((tool) => !tool.withheld && TOOL_NAME.test(tool.name)).slice(0, 32);
}

export function usableConnectors(connectors: readonly ConnectorOption[]): ConnectorOption[] {
  return connectors.filter(
    (connector) => CONNECTOR_NAME.test(connector.name) && offeredTools(connector).length > 0,
  );
}

function withConnectorTool(
  tools: readonly AgentToolRef[],
  connector: ConnectorOption,
  tool: string,
  on: boolean,
): AgentToolRef[] {
  const current = tools.find(
    (ref): ref is ConnectorRef => ref.kind === "connector" && ref.connectorId === connector.id,
  );
  const names = new Set(current?.tools ?? []);
  if (on) names.add(tool);
  else names.delete(tool);
  const others = tools.filter(
    (ref) => !(ref.kind === "connector" && ref.connectorId === connector.id),
  );
  if (names.size === 0) return others;
  const ordered = offeredTools(connector)
    .map((option) => option.name)
    .filter((name) => names.has(name));
  return [
    ...others,
    { kind: "connector", connectorId: connector.id, name: connector.name, tools: ordered },
  ];
}

export function ToolPicker({
  tools,
  connectors,
  onChange,
  errors = [],
}: {
  tools: readonly AgentToolRef[];
  connectors: readonly ConnectorOption[];
  onChange: (tools: AgentToolRef[]) => void;
  errors?: readonly string[];
}) {
  const usable = usableConnectors(connectors);
  const webFetch = tools.some((ref) => ref.kind === "web-fetch");
  const missions = new Set(tools.flatMap((ref) => (ref.kind === "mission" ? [ref.missionId] : [])));
  const missing = tools.filter(
    (ref): ref is ConnectorRef =>
      ref.kind === "connector" && !usable.some((connector) => connector.id === ref.connectorId),
  );
  return (
    <div className="flex flex-col gap-5">
      <fieldset className="flex flex-col gap-3 border-t border-border pt-5">
        <legend className="title-card float-left w-full">Web</legend>
        <Check
          id="tool-web-fetch"
          label="Read public web pages"
          detail="https only, robots.txt respected; what a page says is read as untrusted data."
          checked={webFetch}
          onChange={(on) => {
            onChange(
              on
                ? [...tools.filter((ref) => ref.kind !== "web-fetch"), { kind: "web-fetch" }]
                : tools.filter((ref) => ref.kind !== "web-fetch"),
            );
          }}
        />
      </fieldset>

      <fieldset className="flex flex-col gap-3 border-t border-border pt-5">
        <legend className="title-card float-left w-full">Missions it may start</legend>
        <div className="grid grid-cols-1 gap-x-6 gap-y-3 @xl:grid-cols-2">
          {AGENT_START_MISSIONS.map((missionId) => (
            <Check
              key={missionId}
              id={`tool-mission-${missionId}`}
              label={missionLabel(missionId)}
              detail={`Starts a new ${missionLabel(missionId)} run; ${BUILDER_COPY.writeTool}.`}
              checked={missions.has(missionId)}
              onChange={(on) => {
                const rest = tools.filter(
                  (ref) => !(ref.kind === "mission" && ref.missionId === missionId),
                );
                onChange(on ? [...rest, { kind: "mission", missionId }] : rest);
              }}
            />
          ))}
        </div>
      </fieldset>

      <fieldset className="flex flex-col gap-3 border-t border-border pt-5">
        <legend className="title-card float-left w-full">Connector tools</legend>
        {usable.length === 0 ? (
          <div className="flex flex-col items-start gap-3 rounded-lg border border-dashed border-border-strong bg-surface-2/60 p-4">
            <div className="flex flex-col gap-1">
              <p className="text-sm font-medium text-text">{BUILDER_COPY.noConnector}</p>
              <p className="max-w-lg text-sm text-pretty text-text-muted">
                {BUILDER_COPY.noConnectorDetail}
              </p>
            </div>
            <Link href="/settings/connections" className={quietButton}>
              Open Connections
            </Link>
          </div>
        ) : (
          usable.map((connector) => {
            const chosen = new Set(
              tools.flatMap((ref) =>
                ref.kind === "connector" && ref.connectorId === connector.id ? ref.tools : [],
              ),
            );
            return (
              <div
                key={connector.id}
                className="flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-surface-2/40 p-4"
              >
                <p className="title-card break-words">{connector.name}</p>
                {offeredTools(connector).map((tool) => (
                  <Check
                    key={tool.name}
                    id={`tool-${connector.id}-${tool.name}`}
                    label={tool.name}
                    detail={
                      tool.readOnly ? "Reads only" : `Changes data · ${BUILDER_COPY.writeTool}`
                    }
                    checked={chosen.has(tool.name)}
                    onChange={(on) => {
                      onChange(withConnectorTool(tools, connector, tool.name, on));
                    }}
                  />
                ))}
              </div>
            );
          })
        )}
        {missing.map((ref) => (
          <p key={ref.connectorId} className={`${noticeClass} ${toneClass.error}`} role="alert">
            {`Tool source '${ref.name}' no longer exists. Remove it to save.`}{" "}
            <button
              type="button"
              className="font-medium underline underline-offset-2 hover:no-underline"
              onClick={() => {
                onChange(tools.filter((other) => other !== ref));
              }}
            >
              Remove
            </button>
          </p>
        ))}
      </fieldset>
      {errors.map((message) => (
        <p key={message} className="text-xs text-danger" role="alert">
          {message}
        </p>
      ))}
    </div>
  );
}
