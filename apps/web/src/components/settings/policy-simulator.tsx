"use client";

import { policyLabel } from "@delegate/policy/display";
import { type SyntheticEvent, useId, useState } from "react";
import { z } from "zod";

import { postJson, readErrorLines } from "@/components/control/http";

import {
  callout,
  checkboxClass,
  fieldGrid,
  fieldStack,
  SettingsBody,
  SettingsEmpty,
  SettingsFooter,
  SettingsSection,
} from "./section";

export const DRY_RUN_TITLE = "Dry run";
export const DRY_RUN_LEDE =
  "Describe a tool call. The server resolves it the way the runtime would and asks the real policy engine. No model is called and nothing leaves Delegate.";

const decisionSchema = z.object({
  decision: z.enum(["allow", "deny", "require_approval"]),
  policyId: z.string(),
  ruleId: z.string(),
  reason: z.string(),
});

const simulationSchema = z.object({
  decision: decisionSchema,
  matched: z.array(decisionSchema),
  call: z.object({
    tool: z.string(),
    capability: z.string(),
    host: z.string().nullable(),
    sideEffect: z.boolean(),
    caller: z.enum(["agent", "system"]),
    provider: z.object({ id: z.string(), terms: z.string() }).nullable(),
    granted: z.boolean(),
  }),
  policies: z.array(z.object({ id: z.string(), name: z.string() })),
  notes: z.array(z.string()),
});
type SimulationResult = z.infer<typeof simulationSchema>;

const DECISION: Record<SimulationResult["decision"]["decision"], { label: string; badge: string }> =
  {
    allow: { label: "Allowed", badge: "badge badge-success" },
    deny: { label: "Denied", badge: "badge badge-danger" },
    require_approval: { label: "Needs approval", badge: "badge badge-warning" },
  };

export interface SimulatorOptions {
  missions: { id: string; label: string }[];
  capabilities: string[];
  sideEffectCapabilities: string[];
  knownTools: string[];
}

function Result({ result }: { result: SimulationResult }) {
  const verdict = DECISION[result.decision.decision];
  const others = result.matched.filter(
    (entry) =>
      entry.policyId !== result.decision.policyId || entry.ruleId !== result.decision.ruleId,
  );
  return (
    <div
      role="status"
      data-simulation={result.decision.decision}
      className="@container card flex min-w-0 flex-col gap-4 p-4 animate-card-in @lg:p-5"
    >
      <div className="flex min-w-0 flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className={verdict.badge}>{verdict.label}</span>
          <span className="min-w-0 text-sm break-all text-text">
            rule <code className="font-mono text-xs">{policyLabel(result.decision.ruleId)}</code>
          </span>
          <span className="min-w-0 text-xs break-all text-text-subtle">
            in policy <code className="font-mono">{policyLabel(result.decision.policyId)}</code>
          </span>
        </div>
        <p className="text-sm break-words text-text">{policyLabel(result.decision.reason)}</p>
      </div>
      <dl className="grid grid-cols-1 gap-x-8 gap-y-3 border-t border-border pt-4 @md:grid-cols-2">
        {(
          [
            ["Tool checked", result.call.tool, true],
            ["Capability", result.call.capability, true],
            ["Target host", result.call.host ?? "none", result.call.host !== null],
            ["Side effect", result.call.sideEffect ? "yes" : "no", false],
            ["Called by", result.call.caller === "system" ? "the runtime" : "an agent", false],
            [
              "Model provider",
              result.call.provider === null
                ? "none involved"
                : `${result.call.provider.id} (${policyLabel(result.call.provider.terms)})`,
              false,
            ],
            ["Mission grants this capability", result.call.granted ? "yes" : "no", false],
            [
              "Policy set",
              result.policies.map((policy) => policyLabel(policy.id)).join(", ") || "none",
              result.policies.length > 0,
            ],
          ] as const
        ).map(([label, value, code]) => (
          <div key={label} className="flex min-w-0 flex-col gap-0.5">
            <dt className="text-xs text-text-subtle">{label}</dt>
            <dd
              className={
                code ? "font-mono text-xs break-all text-text" : "text-sm break-words text-text"
              }
            >
              {value}
            </dd>
          </div>
        ))}
      </dl>
      {result.notes.length === 0 ? null : (
        <ul className="flex flex-col gap-1 text-sm text-text-muted">
          {result.notes.map((note) => (
            <li key={note} className="break-words">
              {note}
            </li>
          ))}
        </ul>
      )}
      {others.length === 0 ? null : (
        <div className="flex min-w-0 flex-col gap-1.5">
          <p className="text-xs text-text-subtle">Other rules that also matched</p>
          <ul className="flex flex-col gap-1.5">
            {others.map((entry) => (
              <li
                key={`${entry.policyId}:${entry.ruleId}`}
                className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5 text-sm"
              >
                <span className={DECISION[entry.decision].badge}>
                  {DECISION[entry.decision].label}
                </span>
                <code className="font-mono text-xs break-all text-text">
                  {policyLabel(entry.ruleId)}
                </code>
                <span className="min-w-0 break-words text-text-muted">
                  {policyLabel(entry.reason)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="field-hint">
        Computed on the server by the policy engine that checks real tool calls. No model was called
        and nothing was written or sent.
      </p>
    </div>
  );
}

export function PolicySimulator({ options }: { options: SimulatorOptions }) {
  const formId = useId();
  const [missionId, setMissionId] = useState(options.missions[0]?.id ?? "");
  const [origin, setOrigin] = useState<"direct" | "autopilot">("direct");
  const [capability, setCapability] = useState("");
  const [tool, setTool] = useState("");
  const [host, setHost] = useState("");
  const [sideEffect, setSideEffect] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<string[] | null>(null);
  const [result, setResult] = useState<SimulationResult | null>(null);

  const submit = async (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    setErrors(null);
    try {
      const response = await postJson("/settings/policies/simulate", {
        missionId,
        origin,
        ...(capability === "" ? {} : { capability }),
        ...(tool.trim() === "" ? {} : { tool: tool.trim() }),
        ...(host.trim() === "" ? {} : { host: host.trim() }),
        sideEffect,
      });
      if (response.ok) {
        const parsed = simulationSchema.safeParse(await response.json().catch(() => null));
        if (parsed.success) setResult(parsed.data);
        else setErrors(["The server answered in a form this page does not understand."]);
      } else {
        setResult(null);
        setErrors(await readErrorLines(response));
      }
    } catch {
      setErrors(["Could not reach the server. Try again."]);
    }
    setBusy(false);
  };

  const needsInput = capability === "" && tool.trim() === "";

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <SettingsSection id="dry-run" title={DRY_RUN_TITLE} lede={DRY_RUN_LEDE}>
        <form
          onSubmit={(event) => {
            void submit(event);
          }}
          className="contents"
        >
          <SettingsBody>
            <div className={fieldGrid}>
              <label className={fieldStack}>
                <span className="field-label">Mission</span>
                <select
                  value={missionId}
                  onChange={(event) => {
                    setMissionId(event.target.value);
                  }}
                  className="field"
                >
                  {options.missions.map((mission) => (
                    <option key={mission.id} value={mission.id}>
                      {mission.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className={fieldStack}>
                <span className="field-label">How the run starts</span>
                <select
                  value={origin}
                  onChange={(event) => {
                    setOrigin(event.target.value === "autopilot" ? "autopilot" : "direct");
                  }}
                  className="field"
                >
                  <option value="direct">Started by you</option>
                  <option value="autopilot">A step of an Autopilot run</option>
                </select>
              </label>
              <label className={fieldStack}>
                <span className="field-label">Capability</span>
                <select
                  value={capability}
                  onChange={(event) => {
                    const next = event.target.value;
                    setCapability(next);
                    if (next !== "") setSideEffect(options.sideEffectCapabilities.includes(next));
                  }}
                  className="field"
                >
                  <option value="">Work it out from the tool</option>
                  {options.capabilities.map((id) => (
                    <option key={id} value={id}>
                      {id}
                    </option>
                  ))}
                </select>
              </label>
              <label className={fieldStack}>
                <span className="field-label">Tool (optional with a capability)</span>
                <input
                  value={tool}
                  maxLength={140}
                  list={`${formId}-tools`}
                  placeholder="mcp__server__tool or github.open_pr"
                  autoComplete="off"
                  spellCheck={false}
                  onChange={(event) => {
                    setTool(event.target.value);
                  }}
                  className="field font-mono"
                />
                <datalist id={`${formId}-tools`}>
                  {options.knownTools.map((name) => (
                    <option key={name} value={name} />
                  ))}
                </datalist>
              </label>
              <label className={`${fieldStack} @md:col-span-2`}>
                <span className="field-label">Target host (optional)</span>
                <input
                  value={host}
                  maxLength={2048}
                  placeholder="api.example.com"
                  autoComplete="off"
                  spellCheck={false}
                  inputMode="url"
                  onChange={(event) => {
                    setHost(event.target.value);
                  }}
                  className="field font-mono"
                />
              </label>
            </div>
            <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-border px-3 py-3">
              <input
                type="checkbox"
                checked={sideEffect}
                onChange={(event) => {
                  setSideEffect(event.target.checked);
                }}
                className={`mt-0.5 ${checkboxClass}`}
              />
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="text-sm text-text">The call has a side effect</span>
                <span className="field-hint">
                  It changes something outside the run: opens a pull request, sends a message,
                  writes through a connector.
                </span>
              </span>
            </label>
          </SettingsBody>
          <SettingsFooter hint={needsInput ? "Choose a capability or name a tool." : null}>
            <button type="submit" disabled={busy || needsInput} className="btn btn-primary">
              {busy ? "Checking…" : "Run the dry run"}
            </button>
          </SettingsFooter>
        </form>
      </SettingsSection>
      {errors === null ? null : (
        <ul role="alert" className={`flex animate-fade-in flex-col gap-1 ${callout.danger}`}>
          {errors.map((line) => (
            <li key={line} className="break-words">
              {line}
            </li>
          ))}
        </ul>
      )}
      {result === null ? (
        errors === null ? (
          <SettingsEmpty>
            The decision will appear here: allowed, denied or needs approval, with the rule that
            produced it and its reason.
          </SettingsEmpty>
        ) : null
      ) : (
        <Result result={result} />
      )}
    </div>
  );
}
