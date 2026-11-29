import { type AgentTrigger } from "./spec";

type ScheduleTrigger = Extract<AgentTrigger, { kind: "schedule" }>;

interface WallClock {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  const cached = formatters.get(timeZone);
  if (cached !== undefined) return cached;
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  formatters.set(timeZone, formatter);
  return formatter;
}

function wallClock(instant: Date, timeZone: string): WallClock {
  const parts = formatterFor(timeZone).formatToParts(instant);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((entry) => entry.type === type)?.value ?? Number.NaN);
  return {
    year: part("year"),
    month: part("month"),
    day: part("day"),
    hour: part("hour"),
    minute: part("minute"),
    second: part("second"),
  };
}

function offsetMs(instant: number, timeZone: string): number {
  const clock = wallClock(new Date(instant), timeZone);
  const asUtc = Date.UTC(
    clock.year,
    clock.month - 1,
    clock.day,
    clock.hour,
    clock.minute,
    clock.second,
  );
  return asUtc - (instant - (((instant % 1000) + 1000) % 1000));
}

function zonedInstant(
  date: { year: number; month: number; day: number },
  hour: number,
  minute: number,
  timeZone: string,
): Date {
  const local = Date.UTC(date.year, date.month - 1, date.day, hour, minute);
  const first = local - offsetMs(local, timeZone);
  return new Date(local - offsetMs(first, timeZone));
}

export function nextScheduledFire(trigger: ScheduleTrigger, now: Date): Date {
  const [hour = 0, minute = 0] = trigger.time.split(":").map(Number);
  const today = wallClock(now, trigger.timezone);
  const todayFire = zonedInstant(today, hour, minute, trigger.timezone);
  if (todayFire.getTime() > now.getTime()) return todayFire;
  const next = new Date(Date.UTC(today.year, today.month - 1, today.day + 1));
  return zonedInstant(
    { year: next.getUTCFullYear(), month: next.getUTCMonth() + 1, day: next.getUTCDate() },
    hour,
    minute,
    trigger.timezone,
  );
}

export function latestScheduledFire(trigger: ScheduleTrigger, now: Date): Date {
  const [hour = 0, minute = 0] = trigger.time.split(":").map(Number);
  const today = wallClock(now, trigger.timezone);
  const todayFire = zonedInstant(today, hour, minute, trigger.timezone);
  if (todayFire.getTime() <= now.getTime()) return todayFire;
  const previous = new Date(Date.UTC(today.year, today.month - 1, today.day - 1));
  return zonedInstant(
    {
      year: previous.getUTCFullYear(),
      month: previous.getUTCMonth() + 1,
      day: previous.getUTCDate(),
    },
    hour,
    minute,
    trigger.timezone,
  );
}
