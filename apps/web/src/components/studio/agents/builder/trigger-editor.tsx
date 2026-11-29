"use client";

import type { AgentTrigger } from "@delegate/runtime";
import type { ReactNode } from "react";

import { BUILDER_COPY, browserTimeZone } from "./draft";
import { Check, FieldError, inputClass } from "./fields";

type Schedule = Extract<AgentTrigger, { kind: "schedule" }>;

function without(triggers: readonly AgentTrigger[], kind: AgentTrigger["kind"]): AgentTrigger[] {
  return triggers.filter((trigger) => trigger.kind !== kind);
}

export function TriggerEditor({
  triggers,
  onChange,
  errors = {},
  webhook,
  available = true,
}: {
  triggers: readonly AgentTrigger[];
  onChange: (triggers: AgentTrigger[]) => void;
  errors?: Readonly<Record<string, string>>;
  webhook?: ReactNode;
  available?: boolean;
}) {
  const scheduleIndex = triggers.findIndex((trigger) => trigger.kind === "schedule");
  const schedule = triggers[scheduleIndex] as Schedule | undefined;
  const has = (kind: AgentTrigger["kind"]) => triggers.some((trigger) => trigger.kind === kind);
  const setSchedule = (next: Schedule) => {
    onChange(triggers.map((trigger) => (trigger.kind === "schedule" ? next : trigger)));
  };
  const prefix = `triggers.${String(scheduleIndex)}`;
  return (
    <div className="flex flex-col gap-3">
      {available ? null : (
        <p className="rounded-lg border border-border bg-surface-2 px-3 py-2 text-sm text-pretty text-text-muted">
          {BUILDER_COPY.triggersOff}
        </p>
      )}
      <ul className="flex min-w-0 flex-col divide-y divide-border rounded-lg border border-border">
        <li className="p-3.5">
          <Check
            id="trigger-manual"
            label="When someone messages it"
            detail="From the test chat here, the REST API, the CLI and MCP clients."
            checked
            disabled
            onChange={() => undefined}
          />
        </li>
        <li className="flex flex-col gap-3 p-3.5">
          <Check
            id="trigger-schedule"
            label="On a schedule"
            detail={BUILDER_COPY.schedule}
            checked={schedule !== undefined}
            onChange={(on) => {
              onChange(
                on
                  ? [
                      ...without(triggers, "schedule"),
                      { kind: "schedule", time: "09:00", timezone: browserTimeZone() },
                    ]
                  : without(triggers, "schedule"),
              );
            }}
          />
          {schedule === undefined ? null : (
            <div className="ml-6.5 grid max-w-md animate-fade-in grid-cols-1 gap-3 @sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <label htmlFor="schedule-time" className="field-label">
                  Time
                </label>
                <input
                  id="schedule-time"
                  type="time"
                  className={`${inputClass} tabular`}
                  value={schedule.time}
                  aria-invalid={errors[`${prefix}.time`] !== undefined}
                  aria-describedby="schedule-time-error"
                  onChange={(event) => {
                    setSchedule({ ...schedule, time: event.target.value });
                  }}
                />
                <FieldError id="schedule-time-error" message={errors[`${prefix}.time`]} />
              </div>
              <div className="flex flex-col gap-1.5">
                <label htmlFor="schedule-zone" className="field-label">
                  Time zone
                </label>
                <input
                  id="schedule-zone"
                  className={inputClass}
                  value={schedule.timezone}
                  aria-invalid={errors[`${prefix}.timezone`] !== undefined}
                  aria-describedby="schedule-zone-error"
                  onChange={(event) => {
                    setSchedule({ ...schedule, timezone: event.target.value });
                  }}
                />
                <FieldError id="schedule-zone-error" message={errors[`${prefix}.timezone`]} />
              </div>
            </div>
          )}
        </li>
        <li className="flex flex-col gap-3 p-3.5">
          <Check
            id="trigger-webhook"
            label="From a webhook"
            detail={BUILDER_COPY.webhook}
            checked={has("webhook")}
            onChange={(on) => {
              onChange(
                on
                  ? [...without(triggers, "webhook"), { kind: "webhook" }]
                  : without(triggers, "webhook"),
              );
            }}
          />
          {has("webhook") && webhook !== undefined ? (
            <div className="ml-6.5 animate-fade-in">{webhook}</div>
          ) : null}
        </li>
        <li className="p-3.5">
          <Check
            id="trigger-a2a"
            label="From other agents (A2A)"
            detail={BUILDER_COPY.a2a}
            checked={has("a2a")}
            onChange={(on) => {
              onChange(
                on ? [...without(triggers, "a2a"), { kind: "a2a" }] : without(triggers, "a2a"),
              );
            }}
          />
        </li>
      </ul>
    </div>
  );
}
