"use client";

import { inputClass } from "@/components/studio/agents/builder/fields";
import {
  FLOW_SCHEDULE_MIN_EVERY_MINUTES,
  type FlowSchedule,
  SCHEDULE_PRECISION_NOTE,
} from "@/lib/flows/schedule";

function browserZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return "UTC";
  }
}

export function defaultSchedule(): FlowSchedule {
  return { kind: "daily", time: "09:00", timezone: browserZone() };
}

export function SchedulePicker({
  id,
  value,
  onChange,
}: {
  id: string;
  value: FlowSchedule;
  onChange: (next: FlowSchedule) => void;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-xs text-text-muted" htmlFor={`${id}-kind`}>
          Repeats
          <select
            id={`${id}-kind`}
            className={`${inputClass} w-auto`}
            value={value.kind}
            onChange={(event) => {
              const kind = event.target.value;
              if (kind === "daily") onChange(defaultSchedule());
              else if (kind === "hourly") onChange({ kind: "hourly", minute: 0 });
              else onChange({ kind: "every", minutes: 15 });
            }}
          >
            <option value="daily">Daily at a time</option>
            <option value="hourly">Hourly</option>
            <option value="every">Every N minutes</option>
          </select>
        </label>
        {value.kind === "daily" ? (
          <>
            <label className="flex flex-col gap-1 text-xs text-text-muted" htmlFor={`${id}-time`}>
              Time
              <input
                id={`${id}-time`}
                type="time"
                className={`${inputClass} w-32`}
                value={value.time}
                onChange={(event) => {
                  onChange({ ...value, time: event.target.value });
                }}
              />
            </label>
            <label
              className="flex min-w-0 flex-1 flex-col gap-1 text-xs text-text-muted"
              htmlFor={`${id}-zone`}
            >
              Time zone
              <input
                id={`${id}-zone`}
                className={inputClass}
                value={value.timezone}
                onChange={(event) => {
                  onChange({ ...value, timezone: event.target.value });
                }}
              />
            </label>
          </>
        ) : null}
        {value.kind === "hourly" ? (
          <label className="flex flex-col gap-1 text-xs text-text-muted" htmlFor={`${id}-minute`}>
            Minute past the hour (UTC)
            <input
              id={`${id}-minute`}
              type="number"
              min={0}
              max={59}
              className={`${inputClass} w-24`}
              value={value.minute}
              onChange={(event) => {
                onChange({ kind: "hourly", minute: Number(event.target.value) });
              }}
            />
          </label>
        ) : null}
        {value.kind === "every" ? (
          <label className="flex flex-col gap-1 text-xs text-text-muted" htmlFor={`${id}-minutes`}>
            Minutes between runs
            <input
              id={`${id}-minutes`}
              type="number"
              min={FLOW_SCHEDULE_MIN_EVERY_MINUTES}
              max={1440}
              className={`${inputClass} w-28`}
              value={value.minutes}
              onChange={(event) => {
                onChange({ kind: "every", minutes: Number(event.target.value) });
              }}
            />
          </label>
        ) : null}
      </div>
      <p className="max-w-xl text-xs text-pretty text-text-subtle">{SCHEDULE_PRECISION_NOTE}</p>
    </div>
  );
}
