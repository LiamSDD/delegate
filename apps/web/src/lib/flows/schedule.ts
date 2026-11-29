import { isIanaTimeZone, latestScheduledFire } from "@delegate/runtime";
import { z } from "zod";

const SCHEDULE_TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

export const FLOW_SCHEDULE_MIN_EVERY_MINUTES = 5;
export const FLOW_SCHEDULE_MAX_EVERY_MINUTES = 1440;

export const FlowScheduleSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("daily"),
    time: z.string().regex(SCHEDULE_TIME, "Use a 24-hour time such as 08:30."),
    timezone: z.string().max(64).refine(isIanaTimeZone, "Use a time zone such as Europe/Paris."),
  }),
  z.strictObject({
    kind: z.literal("hourly"),
    minute: z.int().min(0).max(59),
  }),
  z.strictObject({
    kind: z.literal("every"),
    minutes: z.int().min(FLOW_SCHEDULE_MIN_EVERY_MINUTES).max(FLOW_SCHEDULE_MAX_EVERY_MINUTES),
  }),
]);
export type FlowSchedule = z.infer<typeof FlowScheduleSchema>;

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

function nextDaily(schedule: Extract<FlowSchedule, { kind: "daily" }>, after: Date): Date {
  const trigger = { kind: "schedule" as const, time: schedule.time, timezone: schedule.timezone };
  for (const hours of [24, 25, 26]) {
    const candidate = latestScheduledFire(trigger, new Date(after.getTime() + hours * HOUR_MS));
    if (candidate.getTime() > after.getTime()) return candidate;
  }
  return new Date(after.getTime() + 24 * HOUR_MS);
}

export function nextScheduledTick(schedule: FlowSchedule, after: Date): Date {
  const at = after.getTime();
  switch (schedule.kind) {
    case "daily":
      return nextDaily(schedule, after);
    case "hourly": {
      const hourStart = Math.floor(at / HOUR_MS) * HOUR_MS;
      const thisHour = hourStart + schedule.minute * MINUTE_MS;
      return new Date(thisHour > at ? thisHour : thisHour + HOUR_MS);
    }
    case "every": {
      const step = schedule.minutes * MINUTE_MS;
      return new Date((Math.floor(at / step) + 1) * step);
    }
  }
}

export function describeSchedule(schedule: FlowSchedule): string {
  switch (schedule.kind) {
    case "daily":
      return `Daily at ${schedule.time} (${schedule.timezone})`;
    case "hourly":
      return `Hourly at minute ${String(schedule.minute).padStart(2, "0")} (UTC)`;
    case "every":
      return `Every ${String(schedule.minutes)} minutes`;
  }
}

export const SCHEDULE_PRECISION_NOTE =
  "On the hosted app each run is queued as a delayed message, so it usually starts within a minute of its time. If the queue is unavailable, it starts on the next visit to the app or at the daily sweep at 04:17 UTC, which can be hours late. Every-N-minutes schedules start at 5 minutes; a missed tick is not replayed, the next one runs.";
